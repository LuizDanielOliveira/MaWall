import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { Prisma, UsageReservationStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  decideUsage,
  type ReserveUsageForCurrentPeriodInput,
  type ReserveUsageInput,
  type UsageWindow,
} from './commercial.types';
import { EntitlementsService } from './entitlements.service';

export class QuotaExceededException extends ConflictException {
  constructor(readonly decision: ReturnType<typeof decideUsage>) {
    super({
      code: 'COMMERCIAL_QUOTA_EXCEEDED',
      message: 'A cota contratada nao comporta esta operacao.',
      ...decision,
    });
  }
}

@Injectable()
export class UsageReservationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  reserveForCurrentPeriod(input: ReserveUsageForCurrentPeriodInput) {
    return this.reserve(input);
  }

  reserveForWindow(
    input: ReserveUsageForCurrentPeriodInput,
    window: UsageWindow,
  ) {
    return this.prisma.$transaction((tx) =>
      this.reserveWithin(tx, input, window),
    );
  }

  async reserve(input: ReserveUsageInput) {
    return this.prisma.$transaction((tx) => this.reserveWithin(tx, input));
  }

  async reserveWithin(
    tx: Prisma.TransactionClient,
    input: ReserveUsageForCurrentPeriodInput,
    requestedWindow?: UsageWindow,
  ) {
    this.validateReservation(input);
    this.validateWindow(requestedWindow);
    await this.lock(tx, `${input.tenantId}:${input.metric}`);
    const existing = await tx.usageReservation.findUnique({
      where: {
        tenantId_metric_reservationKey: {
          tenantId: input.tenantId,
          metric: input.metric,
          reservationKey: input.reservationKey,
        },
      },
    });
    const now = new Date();
    if (existing?.status === UsageReservationStatus.FINALIZED) {
      this.assertSameReservation(existing, input);
      return existing;
    }
    if (
      existing?.status === UsageReservationStatus.ACTIVE &&
      existing.expiresAt <= now
    ) {
      await tx.usageReservation.update({
        where: { id: existing.id },
        data: { status: UsageReservationStatus.EXPIRED },
      });
    }

    if (existing) this.assertSameReservation(existing, input);

    const entitlement = await this.entitlements.resolveWithin(
      tx,
      input.tenantId,
      input.metric,
    );
    if (
      !entitlement.enabled ||
      !entitlement.subscriptionId ||
      !entitlement.periodStart ||
      !entitlement.periodEnd
    ) {
      throw new QuotaExceededException(decideUsage(0, 0, 0, input.quantity));
    }
    const currentPeriodStart = requestedWindow
      ? new Date(
          Math.max(
            requestedWindow.periodStart.getTime(),
            entitlement.periodStart.getTime(),
          ),
        )
      : entitlement.periodStart;
    const currentPeriodEnd = requestedWindow
      ? new Date(
          Math.min(
            requestedWindow.periodEnd.getTime(),
            entitlement.periodEnd.getTime(),
          ),
        )
      : entitlement.periodEnd;
    if (currentPeriodEnd <= currentPeriodStart) {
      throw new QuotaExceededException(decideUsage(0, 0, 0, input.quantity));
    }
    const subscriptionId = entitlement.subscriptionId;
    if (
      existing &&
      (existing.periodStart.getTime() !== currentPeriodStart.getTime() ||
        existing.periodEnd.getTime() !== currentPeriodEnd.getTime() ||
        existing.subscriptionId !== entitlement.subscriptionId)
    ) {
      throw new ConflictException({
        code: 'USAGE_RESERVATION_PERIOD_EXPIRED',
        message:
          'A reserva expirada pertence a outro ciclo; use uma nova chave idempotente.',
      });
    }
    if (
      existing?.status === UsageReservationStatus.ACTIVE &&
      existing.expiresAt > now
    ) {
      return existing;
    }
    const periodStart = existing?.periodStart ?? currentPeriodStart;
    const periodEnd = existing?.periodEnd ?? currentPeriodEnd;

    const [consumed, active] = await Promise.all([
      tx.usageEvent.aggregate({
        where: {
          tenantId: input.tenantId,
          subscriptionId,
          metric: input.metric,
          periodStart,
          periodEnd,
        },
        _sum: { quantity: true },
      }),
      tx.usageReservation.aggregate({
        where: {
          tenantId: input.tenantId,
          subscriptionId,
          metric: input.metric,
          status: UsageReservationStatus.ACTIVE,
          expiresAt: { gt: now },
          periodStart,
          periodEnd,
        },
        _sum: { reserved: true },
      }),
    ]);

    const decision = decideUsage(
      entitlement.limit,
      consumed._sum.quantity ?? 0,
      active._sum.reserved ?? 0,
      input.quantity,
    );
    if (!decision.allowed) throw new QuotaExceededException(decision);

    const data = {
      tenantId: input.tenantId,
      branchId: input.branchId ?? null,
      subscriptionId,
      metric: input.metric,
      reservationKey: input.reservationKey,
      reserved: input.quantity,
      periodStart,
      periodEnd,
      expiresAt:
        currentPeriodEnd > now && input.expiresAt > currentPeriodEnd
          ? currentPeriodEnd
          : input.expiresAt,
    };
    if (existing) {
      return tx.usageReservation.update({
        where: { id: existing.id },
        data: {
          branchId: data.branchId,
          subscriptionId: data.subscriptionId,
          reserved: data.reserved,
          actual: null,
          status: UsageReservationStatus.ACTIVE,
          periodStart: data.periodStart,
          periodEnd: data.periodEnd,
          expiresAt: data.expiresAt,
          finalizedAt: null,
        },
      });
    }
    return tx.usageReservation.create({ data });
  }

  async finalize(
    tenantId: string,
    metric: string,
    reservationKey: string,
    actual: number,
    metadata?: Prisma.InputJsonValue,
  ) {
    const outcome = await this.prisma.$transaction((tx) =>
      this.finalizeWithin(
        tx,
        tenantId,
        metric,
        reservationKey,
        actual,
        metadata,
      ),
    );
    if (outcome.expired) {
      throw new ConflictException({
        code: 'USAGE_RESERVATION_EXPIRED',
        message: 'A reserva de uso expirou antes da finalizacao.',
      });
    }
    return outcome.reservation;
  }

  async finalizeWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    metric: string,
    reservationKey: string,
    actual: number,
    metadata?: Prisma.InputJsonValue,
  ) {
    if (!Number.isSafeInteger(actual) || actual < 0) {
      throw new BadRequestException(
        'O consumo realizado deve ser inteiro e positivo.',
      );
    }
    await this.lock(tx, `${tenantId}:${metric}`);
    const reservation = await tx.usageReservation.findUnique({
      where: {
        tenantId_metric_reservationKey: { tenantId, metric, reservationKey },
      },
    });
    if (!reservation) {
      throw new BadRequestException('Reserva de uso nao encontrada.');
    }
    if (reservation.status === UsageReservationStatus.FINALIZED) {
      if (reservation.actual !== actual) {
        throw new ConflictException({
          code: 'USAGE_FINALIZATION_MISMATCH',
          message:
            'A mesma reserva ja foi finalizada com outro consumo realizado.',
        });
      }
      return { expired: false as const, reservation };
    }
    if (reservation.status !== UsageReservationStatus.ACTIVE) {
      throw new ConflictException('A reserva de uso nao esta ativa.');
    }
    const finalizedAt = new Date();
    if (reservation.expiresAt <= finalizedAt) {
      const expired = await tx.usageReservation.update({
        where: { id: reservation.id },
        data: { status: UsageReservationStatus.EXPIRED },
      });
      return { expired: true as const, reservation: expired };
    }
    if (actual > reservation.reserved) {
      throw new ConflictException({
        code: 'USAGE_EXCEEDS_RESERVATION',
        message: 'O consumo realizado excede o valor previamente reservado.',
      });
    }

    await tx.usageEvent.upsert({
      where: {
        tenantId_metric_sourceType_sourceId: {
          tenantId,
          metric,
          sourceType: 'quota_reservation',
          sourceId: reservation.id,
        },
      },
      create: {
        tenantId,
        branchId: reservation.branchId,
        subscriptionId: reservation.subscriptionId,
        metric,
        quantity: actual,
        sourceType: 'quota_reservation',
        sourceId: reservation.id,
        periodStart: reservation.periodStart,
        periodEnd: reservation.periodEnd,
        metadata: usageMetadata(reservation, reservationKey, metadata),
      },
      update: {},
    });

    const finalized = await tx.usageReservation.update({
      where: { id: reservation.id },
      data: {
        actual,
        status: UsageReservationStatus.FINALIZED,
        finalizedAt,
      },
    });
    return { expired: false as const, reservation: finalized };
  }

  async release(tenantId: string, metric: string, reservationKey: string) {
    return this.prisma.$transaction((tx) =>
      this.releaseWithin(tx, tenantId, metric, reservationKey),
    );
  }

  async releaseWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    metric: string,
    reservationKey: string,
  ) {
    await this.lock(tx, `${tenantId}:${metric}`);
    return tx.usageReservation.updateMany({
      where: {
        tenantId,
        metric,
        reservationKey,
        status: UsageReservationStatus.ACTIVE,
      },
      data: { status: UsageReservationStatus.RELEASED },
    });
  }

  expireStale(now = new Date()) {
    return this.prisma.usageReservation.updateMany({
      where: {
        status: UsageReservationStatus.ACTIVE,
        expiresAt: { lte: now },
      },
      data: { status: UsageReservationStatus.EXPIRED },
    });
  }

  private validateReservation(input: ReserveUsageInput) {
    if (!input.tenantId || !input.metric || !input.reservationKey) {
      throw new BadRequestException(
        'Tenant, metrica e chave de reserva sao obrigatorios.',
      );
    }
    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
      throw new BadRequestException(
        'A quantidade reservada deve ser um inteiro positivo.',
      );
    }
    if (input.expiresAt <= new Date()) {
      throw new BadRequestException('A reserva precisa expirar no futuro.');
    }
  }

  private validateWindow(window?: UsageWindow) {
    if (!window) return;
    if (
      Number.isNaN(window.periodStart.getTime()) ||
      Number.isNaN(window.periodEnd.getTime()) ||
      window.periodEnd <= window.periodStart
    ) {
      throw new BadRequestException('A janela de consumo e invalida.');
    }
  }

  private assertSameReservation(
    existing: {
      branchId: string | null;
      reserved: number;
    },
    input: ReserveUsageInput,
  ) {
    if (
      existing.branchId !== (input.branchId ?? null) ||
      existing.reserved !== input.quantity
    ) {
      throw new ConflictException({
        code: 'USAGE_RESERVATION_KEY_REUSED',
        message: 'A chave idempotente foi reutilizada com outra reserva.',
      });
    }
  }

  private async lock(tx: Prisma.TransactionClient, identity: string) {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0)) IS NULL AS "locked"`,
    );
  }
}

function usageMetadata(
  reservation: {
    subscriptionId: string;
    periodStart: Date;
    periodEnd: Date;
  },
  reservationKey: string,
  metadata?: Prisma.InputJsonValue,
): Prisma.InputJsonObject {
  let callerMetadata: Prisma.InputJsonObject = {};
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    callerMetadata = JSON.parse(
      JSON.stringify(metadata),
    ) as Prisma.InputJsonObject;
  } else if (metadata !== undefined) {
    callerMetadata = { value: metadata };
  }
  return {
    ...callerMetadata,
    commercialSubscriptionId: reservation.subscriptionId,
    commercialPeriodStart: reservation.periodStart.toISOString(),
    commercialPeriodEnd: reservation.periodEnd.toISOString(),
    commercialReservationKey: reservationKey,
  };
}
