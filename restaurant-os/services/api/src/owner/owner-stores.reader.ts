import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { IntegrationConnectionStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  ChannelMerchantService,
  type MerchantInterruption,
} from '../integrations/channel-merchant.service';
import {
  decideStoreOpen,
  storeStatusStaleAfter,
} from '../public-store/branch-opening-hours';
import { readStoreOpenInput } from '../public-store/branch-opening-hours.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import {
  partnerStateOf,
  type StorePartnerState,
} from '../public-store/storefront-stores.service';
import {
  LIVE_CONNECTION_STATUSES,
  PAUSE_AUDIT_ACTIONS,
  type PauseAuditRow,
  type StoreConnection,
  type StoresInput,
} from './owner-stores.model';
import type { OwnerCan } from './owner.types';

/** A pausa mais longa e 7 dias: a trilha de quem pausou nao precisa de mais. */
const PAUSE_AUDIT_WINDOW_MS = 8 * 86_400_000;
const PAUSE_AUDIT_LIMIT = 200;
/** Ate onde se procura o fim da faixa de hoje (a agenda olha 8 dias). */
const CLOSES_HORIZON_MS = 9 * 86_400_000;

export type OpenSchedule = {
  /** Agenda (sem pausa): aberta agora ou nao. */
  state: 'open' | 'closed';
  /** Ha horario cadastrado. Sem ele, quem decide e o turno. */
  hasHours: boolean;
  opensAt: Date | null;
  closesAt: Date | null;
};

/**
 * A LEITURA DAS LOJAS DO APP DO DONO: o banco numa rodada de consultas e o
 * parceiro pelo `ChannelMerchantService` (cache de 30 s no status e 15 s nas
 * pausas, escopo por tenant e filial), so para as conexoes que podem estar
 * vendendo e com `allSettled` — uma loja fora do ar vira `unknown` na linha
 * dela, nunca derruba as outras. O estado no parceiro sai pela MESMA funcao da
 * central por loja (`partnerStateOf`).
 */
@Injectable()
export class OwnerStoresReader {
  constructor(
    private readonly prisma: PrismaService,
    // OPCIONAL pelo motivo da central por loja: processo sem o modulo de
    // integracoes ainda monta este; sem ele todo parceiro e `unknown`.
    @Optional() private readonly merchant?: ChannelMerchantService,
  ) {}

  scope(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem loja ativa.');
    }
    return { tenantId: user.tenantId, branchId: user.branchId };
  }

  /** O fuso da loja (regionalizacao da filial). */
  async timeZone(user: JwtPayload): Promise<string> {
    return (await readBranchRegionalization(this.prisma, this.scope(user)))
      .timeZone;
  }

  /** A agenda de hoje: aberta, fechada, quando abre e quando fecha. */
  async schedule(user: JwtPayload, now: Date): Promise<OpenSchedule> {
    const scope = this.scope(user);
    const input = await readStoreOpenInput(this.prisma, scope, now);
    // A agenda SEM a pausa: "aberta" aqui e expediente, a pausa e das lojas.
    const plain = { ...input, pausedUntil: null };
    const state = decideStoreOpen(plain);
    const hasHours = input.windows.length > 0;
    if (!state.open) {
      return {
        state: 'closed',
        hasHours,
        opensAt: state.nextOpenAt,
        closesAt: null,
      };
    }
    if (!hasHours) {
      // Aberta pelo turno, sem horario cadastrado: ninguem sabe quando fecha.
      return { state: 'open', hasHours, opensAt: null, closesAt: null };
    }
    const closesAt = storeStatusStaleAfter(plain, state, CLOSES_HORIZON_MS);
    return {
      state: 'open',
      hasHours,
      opensAt: null,
      closesAt:
        closesAt.getTime() < now.getTime() + CLOSES_HORIZON_MS
          ? closesAt
          : null,
    };
  }

  async read(
    user: JwtPayload,
    can: OwnerCan,
    now: Date,
    options: { onlineEnabled: boolean; schedule: OpenSchedule },
  ): Promise<StoresInput> {
    const scope = this.scope(user);
    const [branch, settings, brands, connections, audit] = await Promise.all([
      this.prisma.branch.findUnique({
        where: {
          tenantId_id: { tenantId: scope.tenantId, id: scope.branchId },
        },
        select: { name: true },
      }),
      this.prisma.branchSettings.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { publicStorePausedUntil: true, mainStorePausedUntil: true },
      }),
      this.prisma.brand.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: {
          id: true,
          name: true,
          logoUrl: true,
          isActive: true,
          publicPausedUntil: true,
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
      this.prisma.integrationConnection.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: { not: IntegrationConnectionStatus.DISCONNECTED },
        },
        select: {
          id: true,
          publicId: true,
          provider: true,
          brandId: true,
          status: true,
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
      this.prisma.auditLog.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          action: { in: [...PAUSE_AUDIT_ACTIONS] },
          createdAt: { gte: new Date(now.getTime() - PAUSE_AUDIT_WINDOW_MS) },
        },
        orderBy: [{ createdAt: 'desc' }],
        take: PAUSE_AUDIT_LIMIT,
        select: {
          action: true,
          entity: true,
          entityId: true,
          userId: true,
          after: true,
          createdAt: true,
        },
      }),
    ]);
    if (!branch) throw new BadRequestException('Loja não encontrada.');

    const partners = await Promise.all(
      connections.map((connection) =>
        LIVE_CONNECTION_STATUSES.includes(connection.status)
          ? this.partner(user, connection.publicId, now)
          : Promise.resolve({
              partner: {
                state: 'UNKNOWN',
                pausedUntil: null,
                pauseDescription: null,
                reason: 'CONNECTION_NOT_LIVE',
              } satisfies StorePartnerState,
              interruptions: null,
            }),
      ),
    );
    const storeConnections: StoreConnection[] = connections.map(
      (connection, index) => ({
        ...connection,
        brandId: connection.brandId ?? null,
        partner: partners[index].partner,
        interruptions: partners[index].interruptions,
      }),
    );
    const userNames = await this.userNames(scope.tenantId, audit);
    return {
      now,
      can,
      onlineEnabled: options.onlineEnabled,
      schedule: options.schedule.state,
      branchId: scope.branchId,
      branchName: branch.name,
      branchPausedUntil: settings?.publicStorePausedUntil ?? null,
      mainPausedUntil: settings?.mainStorePausedUntil ?? null,
      brands: brands.map((brand) => ({
        ...brand,
        logoUrl: brand.logoUrl ?? null,
        publicPausedUntil: brand.publicPausedUntil ?? null,
      })),
      connections: storeConnections,
      audit: audit,
      userNames,
    };
  }

  /** O estado no parceiro e as pausas vivas, sem nunca lancar. */
  private async partner(
    user: JwtPayload,
    publicId: string,
    now: Date,
  ): Promise<{
    partner: StorePartnerState;
    interruptions: MerchantInterruption[] | null;
  }> {
    if (!this.merchant) {
      return {
        partner: {
          state: 'UNKNOWN',
          pausedUntil: null,
          pauseDescription: null,
          reason: 'INTEGRATIONS_UNAVAILABLE',
        },
        interruptions: null,
      };
    }
    const [status, interruptions] = await Promise.allSettled([
      this.merchant.status(user, publicId),
      this.merchant.listInterruptions(user, publicId),
    ]);
    if (status.status === 'rejected' || interruptions.status === 'rejected') {
      return {
        partner: {
          state: 'UNKNOWN',
          pausedUntil: null,
          pauseDescription: null,
          reason: 'PROVIDER_ERROR',
        },
        interruptions: null,
      };
    }
    return {
      partner: partnerStateOf(status.value, interruptions.value, now.getTime()),
      interruptions: Array.isArray(interruptions.value)
        ? interruptions.value
        : null,
    };
  }

  private async userNames(tenantId: string, audit: readonly PauseAuditRow[]) {
    const ids = [
      ...new Set(
        audit
          .map((row) => row.userId)
          .filter((id): id is string => typeof id === 'string' && id !== ''),
      ),
    ];
    if (ids.length === 0) return new Map<string, string>();
    const users = await this.prisma.user.findMany({
      where: { tenantId, id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.map((user) => [user.id, user.name]));
  }
}
