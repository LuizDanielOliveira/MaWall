import { BadRequestException, Injectable } from '@nestjs/common';
import { BranchSettings, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { UpdateBranchSettingsDto } from './dto/update-branch-settings.dto';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  /** Garante que a filial tenha configurações, criando com os padrões se faltar. */
  async ensureBranchSettings(
    tenantId: string,
    branchId: string,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<BranchSettings> {
    execution?.signal.throwIfAborted();
    const existing = await this.prisma.branchSettings.findUnique({
      where: { branchId },
    });
    if (existing) return existing;
    if (execution) {
      return this.prisma.$transaction(async (tx) => {
        await execution.assertOwnedWithin(tx);
        execution.signal.throwIfAborted();
        return tx.branchSettings.upsert({
          where: { branchId },
          create: { tenantId, branchId },
          update: {},
        });
      });
    }
    return this.prisma.branchSettings.create({
      data: { tenantId, branchId },
    });
  }

  async getBranchSettings(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    return this.ensureBranchSettings(user.tenantId, branchId);
  }

  /** Configurações efetivas (hoje = filial; preparado para camada de tenant). */
  async getEffectiveSettings(user: JwtPayload) {
    return this.getBranchSettings(user);
  }

  /**
   * Flags operacionais que a UI precisa para esconder/mostrar ações (cortesia,
   * desconto, pagamento parcial...). Disponível a qualquer usuário autenticado
   * (não exige settings.view), pois é a experiência da operação.
   */
  async getOperationalFlags(user: JwtPayload) {
    const s = await this.getBranchSettings(user);
    return {
      allowCourtesy: s.allowCourtesy,
      requireCourtesyReason: s.requireCourtesyReason,
      allowDiscounts: s.allowDiscounts,
      requireDiscountReason: s.requireDiscountReason,
      allowPartialPayments: s.allowPartialPayments,
      allowOverpayment: s.allowOverpayment,
      requireOpenCashRegisterForPayments: s.requireOpenCashRegisterForPayments,
      blockBillRequestWithPendingProduction:
        s.blockBillRequestWithPendingProduction,
      allowNewOrdersAfterBillRequested: s.allowNewOrdersAfterBillRequested,
      allowNegativeStock: s.allowNegativeStock,
    };
  }

  async updateBranchSettings(user: JwtPayload, dto: UpdateBranchSettingsDto) {
    const branchId = this.getBranchId(user);
    const current = await this.ensureBranchSettings(user.tenantId, branchId);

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

    const reservationTolerance =
      dto.reservationArrivalToleranceMinutes ??
      current.reservationArrivalToleranceMinutes;
    const noShowAfter =
      dto.reservationNoShowAfterMinutes ??
      current.reservationNoShowAfterMinutes;
    if (noShowAfter < reservationTolerance) {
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

    const data = this.pickDefined(dto);
    const changedFields = Object.keys(data);

    const updated = await this.prisma.branchSettings.update({
      where: { branchId },
      data,
    });

    if (changedFields.length > 0) {
      await this.auditLogService.create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'settings.branch.updated',
        entity: 'BranchSettings',
        entityId: updated.id,
        before: this.toJson(this.subset(current, changedFields)),
        after: this.toJson(this.subset(updated, changedFields)),
        metadata: this.toJson({ changedFields }),
      });
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'settings.updated',
        { changedFields },
      );
    }

    return updated;
  }

  private pickDefined(dto: UpdateBranchSettingsDto): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined) result[key] = value;
    }
    return result;
  }

  private subset(settings: BranchSettings, keys: string[]) {
    const record = settings as unknown as Record<string, unknown>;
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
