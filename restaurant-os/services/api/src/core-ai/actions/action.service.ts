import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../../audit/audit.service';
import { UsersService } from '../../users/users.service';
import { TablesService } from '../../tables/tables.service';
import { BillsService } from '../../bills/bills.service';
import type { Evidence, Statement } from '../guard/truth-guard';

/**
 * Ações com um clique (Fase 8-C): a recomendação vira um AiRecommendation
 * executável — modelo que já existia no schema (actionKey/actionData/status/
 * appliedBy/expiresAt) e estava sem uso.
 *
 * Segurança inegociável:
 * - Catálogo FECHADO: o texto é do Claude, a ação é deste mapeamento
 *   determinístico. O modelo nunca inventa uma ação.
 * - Permissão do USUÁRIO no clique (JWT não carrega permissões — resolvemos
 *   via UsersService, igual ao PermissionGuard).
 * - Estado revalidado no apply pelo SERVIÇO REAL (BillsService/TablesService
 *   mantêm suas próprias regras/eventos).
 * - Transição PENDING→APPLIED atômica (claim) contra duplo clique.
 * - Tudo auditado (AuditLog) e vira veredito de aprendizado (AiFeedback).
 * - Ações financeiras (registrar pagamento, fechar caixa) ficam FORA do v1.
 */

export type ActionKey = 'table.request_bill' | 'table.mark_clean';

export interface ActionCatalogEntry {
  label: string;
  /** Permissão exigida do usuário que clica (mesma dos endpoints reais). */
  permission: string;
}

export const ACTION_CATALOG: Record<ActionKey, ActionCatalogEntry> = {
  'table.request_bill': {
    label: 'Fechar conta',
    permission: 'bill.request_payment',
  },
  'table.mark_clean': {
    label: 'Marcar limpa',
    permission: 'table.manage',
  },
};

/** Mapeamento determinístico: tipo da evidência → ação do catálogo. */
export function actionKeyForKind(kind: string | undefined): ActionKey | null {
  if (kind === 'table_payment') return 'table.request_bill';
  if (kind === 'table_dirty') return 'table.mark_clean';
  return null;
}

export const RECOMMENDATION_TTL_MIN = 15;

/** Ator gravado quando a IA aplica sozinha (Degrau 2). */
export const AUTOPILOT_ACTOR = 'ai-autopilot';

/** Ator-sistema para o executor autônomo (satisfaz o que os serviços usam). */
function systemUser(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: AUTOPILOT_ACTOR,
    tenantId,
    branchId,
    email: 'autopilot@system',
  };
}

type ActionData = {
  tableId: string;
  ref: string;
  decisionId: string;
  actionKey: ActionKey;
};

@Injectable()
export class ActionService {
  private readonly logger = new Logger(ActionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly users: UsersService,
    private readonly tables: TablesService,
    private readonly bills: BillsService,
  ) {}

  /**
   * Materializa recomendações executáveis a partir da EVIDÊNCIA do briefing
   * (estado real do salão) — não do texto do modelo: se a mesa está suja/com
   * conta parada, a ação existe mesmo que o Claude tenha priorizado outra
   * frase. A afirmação que cita a ref (quando houver) vira a descrição.
   * Dedupe: uma PENDING viva por (actionKey, tableId). Nunca derruba o briefing.
   */
  async materializeFromBriefing(
    tenantId: string,
    branchId: string,
    decisionId: string,
    statements: Statement[],
    evidence: Evidence[],
    now: Date = new Date(),
  ): Promise<void> {
    try {
      const candidates: Array<{
        description: string;
        tableId: string;
        actionKey: ActionKey;
      }> = [];
      const seen = new Set<string>();

      for (const item of evidence) {
        if (!item.ref.startsWith('table:')) continue;
        const actionKey = actionKeyForKind(item.kind);
        if (!actionKey) continue;
        const tableId = item.ref.slice('table:'.length);
        const dedupeKey = `${actionKey}|${tableId}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const statement = statements.find((candidate) =>
          candidate.evidenceRefs.includes(item.ref),
        );
        candidates.push({
          description: statement?.text ?? item.summary,
          tableId,
          actionKey,
        });
      }
      if (candidates.length === 0) return;

      const alive = await this.prisma.aiRecommendation.findMany({
        where: {
          tenantId,
          branchId,
          status: 'PENDING',
          expiresAt: { gt: now },
        },
        take: 50,
        select: { actionData: true },
      });
      const aliveKeys = new Set(
        alive.map((row) => {
          const data = row.actionData as ActionData | null;
          return data ? `${data.actionKey}|${data.tableId}` : '';
        }),
      );

      for (const candidate of candidates) {
        const dedupeKey = `${candidate.actionKey}|${candidate.tableId}`;
        if (aliveKeys.has(dedupeKey)) continue;
        await this.prisma.aiRecommendation.create({
          data: {
            tenantId,
            branchId,
            type: 'GENERAL',
            title: ACTION_CATALOG[candidate.actionKey].label,
            description: candidate.description,
            actionKey: candidate.actionKey,
            actionData: {
              tableId: candidate.tableId,
              ref: `table:${candidate.tableId}`,
              decisionId,
              actionKey: candidate.actionKey,
            },
            status: 'PENDING',
            expiresAt: new Date(
              now.getTime() + RECOMMENDATION_TTL_MIN * 60_000,
            ),
          },
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Materialização de ações falhou: ${message}`);
    }
  }

  /** PENDING vivas (expira as vencidas). SÓ ações do catálogo executável —
   *  nada cosmético: todo botão "Aplicar" que aparece REALMENTE executa. */
  async pending(tenantId: string, branchId: string, now: Date = new Date()) {
    await this.prisma.aiRecommendation.updateMany({
      where: { tenantId, branchId, status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    return this.prisma.aiRecommendation.findMany({
      where: {
        tenantId,
        branchId,
        status: 'PENDING',
        actionKey: { in: Object.keys(ACTION_CATALOG) },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        title: true,
        description: true,
        actionKey: true,
        actionData: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
    });
  }

  async apply(user: JwtPayload, recommendationId: string) {
    const { recommendation, data, catalog } = await this.loadPending(
      user.tenantId,
      user.branchId ?? undefined,
      recommendationId,
    );
    await this.requireUserPermission(user, catalog.permission);

    // Claim atômico: só um clique vence (duplo clique/duas abas → conflito).
    const claimed = await this.prisma.aiRecommendation.updateMany({
      where: { id: recommendation.id, status: 'PENDING' },
      data: { status: 'APPLIED', appliedBy: user.sub, appliedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new ConflictException(
        'Recomendação já foi aplicada ou descartada.',
      );
    }

    try {
      await this.execute(user, data);
    } catch (error) {
      // Execução falhou (estado mudou): devolve para PENDING e propaga.
      await this.prisma.aiRecommendation.updateMany({
        where: { id: recommendation.id, status: 'APPLIED' },
        data: { status: 'PENDING', appliedBy: null, appliedAt: null },
      });
      throw error;
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId: user.branchId,
      userId: user.sub,
      action: 'ai.recommendation.apply',
      entity: 'AiRecommendation',
      entityId: recommendation.id,
      metadata: {
        actionKey: data.actionKey,
        tableId: data.tableId,
        decisionId: data.decisionId,
      },
    });
    await this.recordVerdict(user, data.decisionId, 'ACCEPTED', catalog.label);

    return { id: recommendation.id, status: 'APPLIED' as const };
  }

  /**
   * Execução AUTÔNOMA (Degrau 2): mesmo caminho do apply manual, porém sem
   * usuário — o ator é o próprio sistema ("ai-autopilot"). A permissão NÃO é
   * de usuário: quem autoriza é o toggle de governança da filial (Autopilot
   * Service já validou antes de ligar). Estado é revalidado no claim/execute.
   */
  async autoApply(
    tenantId: string,
    branchId: string,
    recommendationId: string,
  ) {
    const { recommendation, data, catalog } = await this.loadPending(
      tenantId,
      branchId,
      recommendationId,
    );

    const systemActor = systemUser(tenantId, branchId);

    const claimed = await this.prisma.aiRecommendation.updateMany({
      where: { id: recommendation.id, status: 'PENDING' },
      data: {
        status: 'APPLIED',
        appliedBy: AUTOPILOT_ACTOR,
        appliedAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      throw new ConflictException(
        'Recomendação já foi aplicada ou descartada.',
      );
    }

    try {
      await this.execute(systemActor, data);
    } catch (error) {
      await this.prisma.aiRecommendation.updateMany({
        where: { id: recommendation.id, status: 'APPLIED' },
        data: { status: 'PENDING', appliedBy: null, appliedAt: null },
      });
      throw error;
    }

    await this.audit.create({
      tenantId,
      branchId,
      userId: null,
      action: 'ai.autopilot.apply',
      entity: 'AiRecommendation',
      entityId: recommendation.id,
      metadata: {
        actionKey: data.actionKey,
        tableId: data.tableId,
        decisionId: data.decisionId,
        label: catalog.label,
      },
    });
    await this.recordVerdict(
      systemActor,
      data.decisionId,
      'ACCEPTED',
      catalog.label,
    );

    return {
      id: recommendation.id,
      status: 'APPLIED' as const,
      actionKey: data.actionKey,
      tableId: data.tableId,
      label: catalog.label,
    };
  }

  async dismiss(user: JwtPayload, recommendationId: string) {
    const { recommendation, data, catalog } = await this.loadPending(
      user.tenantId,
      user.branchId ?? undefined,
      recommendationId,
    );

    const claimed = await this.prisma.aiRecommendation.updateMany({
      where: { id: recommendation.id, status: 'PENDING' },
      data: {
        status: 'DISMISSED',
        dismissedBy: user.sub,
        dismissedAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      throw new ConflictException(
        'Recomendação já foi aplicada ou descartada.',
      );
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId: user.branchId,
      userId: user.sub,
      action: 'ai.recommendation.dismiss',
      entity: 'AiRecommendation',
      entityId: recommendation.id,
      metadata: { actionKey: data.actionKey, tableId: data.tableId },
    });
    await this.recordVerdict(user, data.decisionId, 'REJECTED', catalog.label);

    return { id: recommendation.id, status: 'DISMISSED' as const };
  }

  /* ----- internos ----------------------------------------------------------- */

  private async loadPending(
    tenantId: string,
    branchId: string | undefined,
    recommendationId: string,
  ) {
    const recommendation = await this.prisma.aiRecommendation.findFirst({
      where: {
        id: recommendationId,
        tenantId,
        branchId: branchId ?? undefined,
      },
    });
    if (!recommendation) {
      throw new NotFoundException('Recomendação não encontrada.');
    }
    if (recommendation.status !== 'PENDING') {
      throw new ConflictException(
        'Recomendação já foi aplicada ou descartada.',
      );
    }
    if (recommendation.expiresAt && recommendation.expiresAt <= new Date()) {
      await this.prisma.aiRecommendation.update({
        where: { id: recommendation.id },
        data: { status: 'EXPIRED' },
      });
      throw new ConflictException('Recomendação expirou — o salão já mudou.');
    }

    const data = recommendation.actionData as ActionData | null;
    const catalog = data?.actionKey ? ACTION_CATALOG[data.actionKey] : null;
    if (!data || !catalog) {
      throw new BadRequestException('Recomendação sem ação executável.');
    }
    return { recommendation, data, catalog };
  }

  /** Mesma resolução de permissão do PermissionGuard (JWT não carrega perms). */
  private async requireUserPermission(user: JwtPayload, permission: string) {
    const authUser = await this.users.findAuthUserById(user.sub);
    if (!authUser || !authUser.permissions.includes(permission)) {
      throw new ForbiddenException(`Ação exige a permissão "${permission}".`);
    }
  }

  /** Executa pela via REAL — as regras dos serviços continuam valendo. */
  private async execute(user: JwtPayload, data: ActionData): Promise<void> {
    if (data.actionKey === 'table.mark_clean') {
      const table = await this.prisma.restaurantTable.findFirst({
        where: { id: data.tableId, tenantId: user.tenantId },
        select: { status: true },
      });
      if (table?.status !== 'DIRTY') {
        throw new BadRequestException(
          'A mesa não está mais aguardando limpeza.',
        );
      }
      await this.tables.updateStatus(user, data.tableId, {
        status: 'AVAILABLE',
        reason: 'Recomendação da IA aplicada: mesa limpa e liberada',
      });
      return;
    }

    if (data.actionKey === 'table.request_bill') {
      const session = await this.prisma.tableSession.findFirst({
        where: {
          tenantId: user.tenantId,
          tableId: data.tableId,
          status: 'OPEN',
        },
        orderBy: { openedAt: 'desc' },
        select: { bill: { select: { id: true, status: true } } },
      });
      if (!session?.bill) {
        throw new BadRequestException('A mesa não tem mais conta aberta.');
      }
      if (session.bill.status !== 'OPEN') {
        throw new BadRequestException('A conta já está em fechamento.');
      }
      await this.bills.requestPayment(user, session.bill.id, {
        note: 'Fechamento solicitado via recomendação da IA (mapa do salão)',
      });
      return;
    }

    throw new BadRequestException('Ação desconhecida.');
  }

  /** Apply/dismiss viram veredito de aprendizado na decisão de origem. */
  private async recordVerdict(
    user: JwtPayload,
    decisionId: string,
    verdict: 'ACCEPTED' | 'REJECTED',
    label: string,
  ) {
    const auto = user.sub === AUTOPILOT_ACTOR;
    try {
      const decision = await this.prisma.aiDecisionLog.findFirst({
        where: { id: decisionId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!decision) return;
      await this.prisma.aiFeedback.create({
        data: {
          tenantId: user.tenantId,
          branchId: user.branchId as string,
          decisionLogId: decisionId,
          verdict,
          note:
            verdict === 'REJECTED'
              ? `Ação descartada: ${label}`
              : auto
                ? `Ação aplicada pelo piloto automático: ${label}`
                : `Ação aplicada com 1 clique: ${label}`,
          createdBy: user.sub,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Veredito da ação falhou: ${message}`);
    }
  }
}
