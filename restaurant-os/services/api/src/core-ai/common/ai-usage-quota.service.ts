import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { UsageReservationsService } from '../../commercial/usage-reservations.service';
import { PrismaService } from '../../database/prisma.service';
import { localDate, resolveImpactWindows } from '../../impact/impact-window';

export const AI_REQUESTS_METRIC = 'ai.requests.month';
export const AI_COST_METRIC = 'ai.cost.daily.cents';
const AI_RESERVATION_TTL_MS = 15 * 60_000;

export interface AiCallQuotaLease {
  tenantId: string;
  requestReservationKey: string;
  costReservationKey: string;
  maximumCostCents: number;
}

@Injectable()
export class AiUsageQuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageReservationsService,
  ) {}

  async reserveCall(input: {
    tenantId: string;
    branchId: string;
    maximumCostCents: number;
    now?: Date;
  }): Promise<AiCallQuotaLease> {
    const now = input.now ?? new Date();
    const operationId = randomUUID();
    const requestReservationKey = `ai-request:${operationId}`;
    const costReservationKey = `ai-cost:${operationId}`;
    const maximumCostCents = Math.max(1, Math.ceil(input.maximumCostCents));
    const expiresAt = new Date(now.getTime() + AI_RESERVATION_TTL_MS);
    const window = await this.dayWindow(input.tenantId, input.branchId, now);

    await this.prisma.$transaction(async (tx) => {
      await this.usage.reserveWithin(
        tx,
        {
          tenantId: input.tenantId,
          branchId: input.branchId,
          metric: AI_COST_METRIC,
          reservationKey: costReservationKey,
          quantity: maximumCostCents,
          expiresAt,
        },
        window,
      );
      await this.usage.reserveWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        metric: AI_REQUESTS_METRIC,
        reservationKey: requestReservationKey,
        quantity: 1,
        expiresAt,
      });
    });

    return {
      tenantId: input.tenantId,
      requestReservationKey,
      costReservationKey,
      maximumCostCents,
    };
  }

  async finalizeCall(lease: AiCallQuotaLease, actualCostCents: number) {
    const actual = Math.max(0, Math.ceil(actualCostCents));
    const outcomes = await this.prisma.$transaction(async (tx) => [
      await this.usage.finalizeWithin(
        tx,
        lease.tenantId,
        AI_COST_METRIC,
        lease.costReservationKey,
        actual,
        { kind: 'ai_provider_cost' },
      ),
      await this.usage.finalizeWithin(
        tx,
        lease.tenantId,
        AI_REQUESTS_METRIC,
        lease.requestReservationKey,
        1,
        { kind: 'ai_provider_request' },
      ),
    ]);
    if (outcomes.some((outcome) => outcome.expired)) {
      throw new ConflictException({
        code: 'AI_USAGE_RESERVATION_EXPIRED',
        message: 'A reserva de uso da IA expirou antes da finalizacao.',
      });
    }
    return outcomes.map((outcome) => outcome.reservation);
  }

  finalizeFailedCall(lease: AiCallQuotaLease) {
    // A falha pode acontecer depois de o provedor ter aceitado e faturado a
    // requisicao. Sem uma resposta de usage nao existe valor confirmado, entao
    // consumimos o teto previamente reservado para nunca subcontabilizar custo.
    return this.finalizeCall(lease, lease.maximumCostCents);
  }

  async releaseCall(lease: AiCallQuotaLease) {
    return this.prisma.$transaction(async (tx) => [
      await this.usage.releaseWithin(
        tx,
        lease.tenantId,
        AI_COST_METRIC,
        lease.costReservationKey,
      ),
      await this.usage.releaseWithin(
        tx,
        lease.tenantId,
        AI_REQUESTS_METRIC,
        lease.requestReservationKey,
      ),
    ]);
  }

  private async dayWindow(tenantId: string, branchId: string, now: Date) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { timezone: true },
    });
    if (!branch) throw new Error('AI quota branch scope not found');
    const timezone = branch.timezone;
    const day = localDate(now, timezone);
    const window = resolveImpactWindows({
      from: day,
      to: day,
      timezone,
      now,
    }).current;
    return {
      periodStart: window.startAt,
      periodEnd: window.endExclusiveAt,
    };
  }
}
