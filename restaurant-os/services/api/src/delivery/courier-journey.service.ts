import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { CourierRunContext } from './courier-link.guard';
import { lockCourierJourney } from './courier-journey-lock';
import {
  appendTracePoint,
  COURIER_TRACE_RETENTION_DAYS,
  COURIER_TRACKING_CONSENT_VERSION,
  emptyTraceLeg,
  journeyCoordinate,
  journeyGeometry,
  readTraceLeg,
  traceLegView,
  usableTraceSample,
  type CourierJourneyView,
  type CourierTrackingView,
} from './courier-journey';

const DAY_MS = 86_400_000;

/** Private route evidence. No money/payment columns are written by this service. */
@Injectable()
export class CourierJourneyService {
  constructor(private readonly prisma: PrismaService) {}

  async tracking(run: CourierRunContext): Promise<CourierTrackingView> {
    const token = await this.prisma.courierRunToken.findFirst({
      where: {
        id: run.linkId,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
      },
      select: {
        trackingEnabled: true,
        trackingConsentAt: true,
        trackingConsentVersion: true,
      },
    });
    return {
      enabled:
        token?.trackingEnabled === true &&
        token.trackingConsentVersion === COURIER_TRACKING_CONSENT_VERSION,
      consentVersion: COURIER_TRACKING_CONSENT_VERSION,
      acceptedAt: token?.trackingConsentAt?.toISOString() ?? null,
      retentionDays: COURIER_TRACE_RETENTION_DAYS,
    };
  }

  async setTracking(
    run: CourierRunContext,
    input: { enabled: boolean; consentVersion: string },
    now = new Date(),
  ): Promise<CourierTrackingView> {
    if (
      input.enabled &&
      input.consentVersion !== COURIER_TRACKING_CONSENT_VERSION
    ) {
      throw new BadRequestException({
        code: 'COURIER_TRACKING_CONSENT_OUTDATED',
        message: 'Confira o aviso de trajeto atualizado antes de autorizar.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await lockCourierJourney(tx, run);
      const result = await tx.courierRunToken.updateMany({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          trackingEnabled: input.enabled,
          trackingConsentVersion: COURIER_TRACKING_CONSENT_VERSION,
          ...(input.enabled
            ? { trackingConsentAt: now }
            : { trackingRevokedAt: now }),
        },
      });
      if (result.count !== 1)
        throw new NotFoundException('Link não encontrado');
    });
    return this.tracking(run);
  }

  /** One sample belongs to one outbound leg, or the final return leg, never all stops. */
  async record(
    run: CourierRunContext,
    input: {
      lat: unknown;
      lng: unknown;
      accuracyMeters?: unknown;
      recordedAt?: unknown;
    },
    now = new Date(),
  ): Promise<void> {
    const sample = usableTraceSample(input, now);
    if (!sample) return;
    await this.prisma.$transaction(async (tx) => {
      await lockCourierJourney(tx, run);
      const token = await tx.courierRunToken.findFirst({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          revokedAt: null,
          expiresAt: { gt: now },
          trackingEnabled: true,
          trackingConsentVersion: COURIER_TRACKING_CONSENT_VERSION,
        },
        select: { trackingConsentAt: true },
      });
      if (
        !token?.trackingConsentAt ||
        Date.parse(sample.at) < token.trackingConsentAt.getTime()
      )
        return;
      const courier = await tx.courier.findFirst({
        where: {
          id: run.courierId,
          tenantId: run.tenantId,
          branchId: run.branchId,
          isActive: true,
        },
        select: { id: true },
      });
      if (!courier) return;
      const stops = await tx.deliveryOrder.findMany({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          status: { in: ['DISPATCHED', 'DELIVERED'] },
          returnedAt: null,
          courierReportedReturnAt: null,
          dispatchedAt: { gte: new Date(now.getTime() - DAY_MS) },
        },
        select: {
          id: true,
          status: true,
          courierReportedDeliveredAt: true,
          deliveredAt: true,
          dispatchedAt: true,
          routeSeq: true,
        },
        orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
      });
      const outbound = stops.find(
        (stop) =>
          stop.status === 'DISPATCHED' && !stop.courierReportedDeliveredAt,
      );
      const completedAt = (stop: (typeof stops)[number]) =>
        stop.courierReportedDeliveredAt?.getTime() ??
        stop.deliveredAt?.getTime() ??
        0;
      // The restaurant may close stops out of route order. The return belongs
      // to the last actual delivery, not necessarily the last planned sequence.
      const target =
        outbound ??
        stops.reduce<(typeof stops)[number] | undefined>(
          (latest, stop) =>
            !latest || completedAt(stop) >= completedAt(latest) ? stop : latest,
          undefined,
        );
      if (
        !target ||
        !target.dispatchedAt ||
        Date.parse(sample.at) < target.dispatchedAt.getTime()
      )
        return;
      // A delayed device fix from the previous stop must not become evidence
      // for the next leg merely because delivery changed while it was in flight.
      const phaseStartedAt = stops.reduce(
        (latest, stop) => Math.max(latest, completedAt(stop)),
        target.dispatchedAt.getTime(),
      );
      if (Date.parse(sample.at) < phaseStartedAt) return;
      const leg = outbound ? 'outbound' : 'returning';
      const trace = await tx.courierDeliveryTrace.findFirst({
        where: {
          deliveryId: target.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
      });
      const existing = readTraceLeg(trace?.[leg]);
      const updated = appendTracePoint(
        existing,
        sample,
        token.trackingConsentAt.toISOString(),
      );
      if (updated === existing) return;
      const data: Prisma.InputJsonValue = updated;
      if (trace) {
        await tx.courierDeliveryTrace.updateMany({
          where: {
            id: trace.id,
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
          },
          data: { [leg]: data },
        });
      } else {
        await tx.courierDeliveryTrace.create({
          data: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
            deliveryId: target.id,
            outbound: leg === 'outbound' ? updated : emptyTraceLeg(),
            returning: leg === 'returning' ? updated : emptyTraceLeg(),
            createdAt: now,
          },
        });
      }
    });
  }

  async readJourney(
    run: CourierRunContext,
    deliveryId: string,
    now = new Date(),
  ): Promise<CourierJourneyView> {
    const since = new Date(
      now.getTime() - COURIER_TRACE_RETENTION_DAYS * DAY_MS,
    );
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: {
        id: deliveryId,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        dispatchedAt: { gte: since },
      },
      select: {
        id: true,
        code: true,
        neighborhood: true,
        latitude: true,
        longitude: true,
        routeGeometry: true,
        returnGeometry: true,
        routeSource: true,
        distanceMeters: true,
        plannedLegMeters: true,
        returnDistanceMeters: true,
        dispatchedAt: true,
        arrivedAt: true,
        deliveredAt: true,
        courierReportedReturnAt: true,
        returnedAt: true,
      },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    const [branch, trace, courier] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: run.branchId, tenantId: run.tenantId },
        select: { latitude: true, longitude: true },
      }),
      this.prisma.courierDeliveryTrace.findFirst({
        where: {
          deliveryId,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          createdAt: { gte: since },
        },
      }),
      this.prisma.courier.findFirst({
        where: {
          id: run.courierId,
          tenantId: run.tenantId,
          branchId: run.branchId,
          isActive: true,
        },
        select: { id: true },
      }),
    ]);
    if (!courier) throw new NotFoundException('Link não encontrado');
    const outbound = traceLegView(readTraceLeg(trace?.outbound));
    const returning = traceLegView(readTraceLeg(trace?.returning));
    const plannedOutbound = journeyGeometry(delivery.routeGeometry);
    return {
      deliveryId: delivery.id,
      code: delivery.code,
      neighborhood: delivery.neighborhood,
      origin:
        plannedOutbound.length > 0
          ? journeyCoordinate(plannedOutbound[0][1], plannedOutbound[0][0])
          : journeyCoordinate(branch?.latitude, branch?.longitude),
      destination: journeyCoordinate(delivery.latitude, delivery.longitude),
      planned: {
        outbound: plannedOutbound,
        returning: journeyGeometry(delivery.returnGeometry),
        outboundMeters: delivery.plannedLegMeters ?? delivery.distanceMeters,
        returnMeters: delivery.returnDistanceMeters,
        source: delivery.routeSource,
      },
      observed: {
        outbound,
        returning,
        totalMeters: outbound.meters + returning.meters,
        expiresAt: trace
          ? new Date(
              trace.createdAt.getTime() + COURIER_TRACE_RETENTION_DAYS * DAY_MS,
            ).toISOString()
          : null,
        completeness:
          outbound.samples + returning.samples > 0 ? 'partial' : 'none',
        affectsPay: false,
      },
      timeline: {
        dispatchedAt: delivery.dispatchedAt?.toISOString() ?? null,
        arrivedAt: delivery.arrivedAt?.toISOString() ?? null,
        deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
        reportedReturnAt:
          delivery.courierReportedReturnAt?.toISOString() ?? null,
        returnedAt: delivery.returnedAt?.toISOString() ?? null,
      },
    };
  }
}
