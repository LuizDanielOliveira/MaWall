import { BadRequestException, Injectable } from '@nestjs/common';
import { BranchSettings, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  readBranchRegionalization,
  type BranchRegionalization,
} from './branch-regionalization';
import { ensureBranchSettingsWithin } from './ensure-branch-settings';
import { UpdateBranchSettingsDto } from './dto/update-branch-settings.dto';

type EffectiveBranchSettings = BranchSettings & {
  timezone: string;
  currency: string;
  locale: string;
};

/**
 * Os campos desta tela que o relogio do pronto le (`GET /kitchen/ready-clock`).
 * Quando um deles MUDA, sai tambem `kitchen.ready_clock.updated`: o
 * `settings.updated` so chega a quem tem `settings.view`, e a Cozinha e o Bar
 * nao tem. O `kitchen.*` vai para a sala da filial inteira e nao leva dado
 * pessoal (so os nomes dos campos).
 */
const READY_CLOCK_SETTING_FIELDS = [
  'readyAuthority',
  'readyClockCounter',
  'readyOverdueAlert',
  'lateOrderThresholdMinutes',
] as const;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  /** Ensures operational settings exist without inventing regional defaults. */
  async ensureBranchSettings(
    tenantId: string,
    branchId: string,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<BranchSettings> {
    execution?.signal.throwIfAborted();
    if (execution) {
      return this.prisma.$transaction(async (tx) => {
        await execution.assertOwnedWithin(tx);
        execution.signal.throwIfAborted();
        return ensureBranchSettingsWithin(tx, { tenantId, branchId });
      });
    }

    return ensureBranchSettingsWithin(this.prisma, { tenantId, branchId });
  }

  async getBranchSettings(user: JwtPayload): Promise<EffectiveBranchSettings> {
    const branchId = this.getBranchId(user);
    const [settings, regionalization] = await Promise.all([
      this.ensureBranchSettings(user.tenantId, branchId),
      this.getRegionalization(user),
    ]);
    return this.mergeRegionalization(settings, regionalization);
  }

  /** Minimal non-sensitive branch context available to any authenticated user. */
  async getRegionalization(user: JwtPayload): Promise<BranchRegionalization> {
    return this.getRegionalizationByScope(
      user.tenantId,
      this.getBranchId(user),
    );
  }

  async getRegionalizationByScope(
    tenantId: string,
    branchId: string,
  ): Promise<BranchRegionalization> {
    return readBranchRegionalization(this.prisma, { tenantId, branchId });
  }

  async getEffectiveSettings(user: JwtPayload) {
    return this.getBranchSettings(user);
  }

  async getOperationalFlags(user: JwtPayload) {
    const settings = await this.getBranchSettings(user);
    return {
      allowCourtesy: settings.allowCourtesy,
      requireCourtesyReason: settings.requireCourtesyReason,
      allowDiscounts: settings.allowDiscounts,
      // O teto do desconto (% dos itens): o novo pedido avisa antes do envio.
      defaultDiscountLimitPercent: settings.defaultDiscountLimitPercent,
      requireDiscountReason: settings.requireDiscountReason,
      allowPartialPayments: settings.allowPartialPayments,
      allowOverpayment: settings.allowOverpayment,
      requireOpenCashRegisterForPayments:
        settings.requireOpenCashRegisterForPayments,
      blockBillRequestWithPendingProduction:
        settings.blockBillRequestWithPendingProduction,
      allowNewOrdersAfterBillRequested:
        settings.allowNewOrdersAfterBillRequested,
      allowNegativeStock: settings.allowNegativeStock,
    };
  }

  async updateBranchSettings(user: JwtPayload, dto: UpdateBranchSettingsDto) {
    const branchId = this.getBranchId(user);
    const changedFields = Object.keys(this.pickDefined(dto));
    if (changedFields.length === 0) return this.getBranchSettings(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      // Expand-window lock order: BranchSettings -> Branch. Old binaries still
      // write BranchSettings and the compatibility trigger then reaches Branch;
      // using the same order prevents a cross-version deadlock during rollout.
      const existingSettings = await tx.branchSettings.findUnique({
        where: {
          tenantId_branchId: { tenantId: user.tenantId, branchId },
        },
      });
      if (!existingSettings) {
        // Mesma receita do provisionamento e do `ensureBranchSettings`: linha
        // nova de filial nasce em UM lugar so.
        await ensureBranchSettingsWithin(tx, {
          tenantId: user.tenantId,
          branchId,
        });
      }

      await tx.$queryRaw(Prisma.sql`
        SELECT "id"
        FROM "BranchSettings"
        WHERE "tenantId" = ${user.tenantId} AND "branchId" = ${branchId}
        FOR UPDATE
      `);
      // FOR NO KEY UPDATE, e nao FOR UPDATE (16/11/2026): o recibo
      // `IdempotencyKey` deste comando, e o de outro em curso, nascem na mesma
      // transacao com FK para Branch e seguram FOR KEY SHARE na filial. O
      // FOR UPDATE colidia com esse KEY SHARE: dois PATCH (ou PATCH e PUT da
      // Loja) fechavam o ciclo com a linha de BranchSettings e um levava 40P01
      // (500). Este modo ainda serializa quem grava a filial, e nenhuma escrita
      // daqui muda a chave dela.
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          tenantId: string;
          timezone: string;
          currency: string;
          locale: string;
        }>
      >(Prisma.sql`
        SELECT "id", "tenantId", "timezone", "currency", "locale"
        FROM "Branch"
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${branchId}
        FOR NO KEY UPDATE
      `);
      const branch = rows[0];
      if (!branch) {
        throw new BadRequestException('Filial ativa não encontrada.');
      }

      const currentSettings = await tx.branchSettings.findUniqueOrThrow({
        where: {
          tenantId_branchId: { tenantId: user.tenantId, branchId },
        },
      });
      const current = this.mergeRegionalization(currentSettings, {
        tenantId: user.tenantId,
        branchId,
        timeZone: branch.timezone,
        currency: branch.currency,
        locale: branch.locale,
      });
      this.validateSettings(dto, current);

      const branchData: Prisma.BranchUpdateInput = {};
      if (dto.timezone !== undefined) branchData.timezone = dto.timezone;
      if (dto.currency !== undefined) branchData.currency = dto.currency;
      if (dto.locale !== undefined) branchData.locale = dto.locale;
      const updatedBranch =
        Object.keys(branchData).length > 0
          ? await tx.branch.update({
              where: {
                tenantId_id: { tenantId: user.tenantId, id: branchId },
              },
              data: branchData,
              select: { timezone: true, currency: true, locale: true },
            })
          : branch;

      const settingsData = this.pickOperationalSettings(dto);
      // Compatibility mirror for old binaries during the expand window.
      settingsData.timezone = updatedBranch.timezone;
      settingsData.currency = updatedBranch.currency;
      settingsData.locale = updatedBranch.locale;
      const updatedSettings = await tx.branchSettings.update({
        where: {
          tenantId_branchId: { tenantId: user.tenantId, branchId },
        },
        data: settingsData,
      });
      const composite = this.mergeRegionalization(updatedSettings, {
        tenantId: user.tenantId,
        branchId,
        timeZone: updatedBranch.timezone,
        currency: updatedBranch.currency,
        locale: updatedBranch.locale,
      });

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'settings.branch.updated',
        entity: 'BranchSettings',
        entityId: updatedSettings.id,
        before: this.toJson(this.subset(current, changedFields)),
        after: this.toJson(this.subset(composite, changedFields)),
        metadata: this.toJson({ changedFields }),
      });
      const readyClockChanged = READY_CLOCK_SETTING_FIELDS.filter(
        (field) =>
          changedFields.includes(field) && current[field] !== composite[field],
      );
      return { composite, readyClockChanged };
    });

    // Depois do commit: quem recebe e rele nunca le o valor antigo.
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'settings.updated',
      { changedFields },
    );
    if (updated.readyClockChanged.length > 0) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'kitchen.ready_clock.updated',
        { changedFields: updated.readyClockChanged },
      );
    }
    return updated.composite;
  }

  private validateSettings(
    dto: UpdateBranchSettingsDto,
    current: EffectiveBranchSettings,
  ): void {
    const late =
      dto.lateOrderThresholdMinutes ?? current.lateOrderThresholdMinutes;
    const critical =
      dto.criticalOrderThresholdMinutes ??
      current.criticalOrderThresholdMinutes;
    if (critical < late) {
      throw new BadRequestException(
        'O tempo de pedido crítico deve ser maior ou igual ao tempo de atraso.',
      );
    }

    const tolerance =
      dto.reservationArrivalToleranceMinutes ??
      current.reservationArrivalToleranceMinutes;
    const noShowAfter =
      dto.reservationNoShowAfterMinutes ??
      current.reservationNoShowAfterMinutes;
    if (noShowAfter < tolerance) {
      throw new BadRequestException(
        'O prazo de no-show deve ser maior ou igual à tolerância de chegada.',
      );
    }

    const allowNegativeStock =
      dto.allowNegativeStock ?? current.allowNegativeStock;
    const blockWithoutStock =
      dto.blockSaleWithoutStock ?? current.blockSaleWithoutStock;
    if (allowNegativeStock && blockWithoutStock) {
      throw new BadRequestException(
        'Escolha entre permitir estoque negativo ou bloquear venda sem estoque; as duas regras são incompatíveis.',
      );
    }

    const printKitchen = dto.printKitchenTickets ?? current.printKitchenTickets;
    const autoPrintKitchen =
      dto.autoPrintKitchenOnOrderSent ?? current.autoPrintKitchenOnOrderSent;
    if (autoPrintKitchen && !printKitchen) {
      throw new BadRequestException(
        'Ative a impressão da cozinha antes da auto-impressão.',
      );
    }
    const printBar = dto.printBarTickets ?? current.printBarTickets;
    const autoPrintBar =
      dto.autoPrintBarOnOrderSent ?? current.autoPrintBarOnOrderSent;
    if (autoPrintBar && !printBar) {
      throw new BadRequestException(
        'Ative a impressão do bar antes da auto-impressão.',
      );
    }
  }

  private mergeRegionalization(
    settings: BranchSettings,
    regionalization: BranchRegionalization,
  ): EffectiveBranchSettings {
    return {
      ...settings,
      timezone: regionalization.timeZone,
      currency: regionalization.currency,
      locale: regionalization.locale,
    };
  }

  private pickDefined(dto: UpdateBranchSettingsDto): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
  }

  private pickOperationalSettings(
    dto: UpdateBranchSettingsDto,
  ): Prisma.BranchSettingsUpdateInput {
    return Object.fromEntries(
      Object.entries(dto).filter(
        ([key, value]) =>
          value !== undefined &&
          key !== 'timezone' &&
          key !== 'currency' &&
          key !== 'locale',
      ),
    );
  }

  private subset(settings: object, keys: string[]) {
    const record = settings as Record<string, unknown>;
    return Object.fromEntries(keys.map((key) => [key, record[key]]));
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
