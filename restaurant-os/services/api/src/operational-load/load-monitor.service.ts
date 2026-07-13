import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import {
  buildLoadSnapshot,
  extractPrepDurations,
  isOverloaded,
  type LoadSnapshot,
} from './load-metrics';

const PREP_WINDOW_MIN = 120;

/**
 * Núcleo do worker de carga (Fase 3): captura um snapshot de risco por filial a
 * partir das projeções/event store e emite `overload.detected` na TRANSIÇÃO
 * para sobrecarga (não a cada tick). Fora do caminho crítico, só leitura +
 * grava snapshot.
 */
@Injectable()
export class LoadMonitorService {
  private readonly logger = new Logger(LoadMonitorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
  ) {}

  async captureBranch(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<LoadSnapshot> {
    const since = new Date(now.getTime() - PREP_WINDOW_MIN * 60000);

    const [pendingItems, lateItems, breachedDeadlines, prevRisk, recentEvents] =
      await Promise.all([
        this.prisma.orderItemStateView.count({
          where: { tenantId, branchId, status: 'IN_PREPARATION' },
        }),
        this.prisma.operationalDeadline.count({
          where: {
            tenantId,
            branchId,
            status: 'PENDING',
            expectedAt: { lt: now },
          },
        }),
        this.prisma.operationalDeadline.count({
          where: { tenantId, branchId, status: 'BREACHED' },
        }),
        this.lastRiskLevel(tenantId, branchId),
        this.prisma.eventStoreEntry.findMany({
          where: {
            tenantId,
            branchId,
            aggregateType: 'Order',
            eventType: { in: ['order.sent', 'order.item.ready'] },
            occurredAt: { gte: since },
          },
          orderBy: { occurredAt: 'asc' },
          select: { eventType: true, occurredAt: true, payload: true },
        }),
      ]);

    const prepDurations = extractPrepDurations(
      recentEvents.map((e) => ({
        eventType: e.eventType,
        occurredAt: e.occurredAt,
        payload: (e.payload ?? {}) as Record<string, unknown>,
      })),
    );

    const snapshot = buildLoadSnapshot({
      pendingItems,
      lateItems,
      breachedDeadlines,
      prepDurations,
    });

    await this.prisma.operationalMetricSnapshot.create({
      data: {
        tenantId,
        branchId,
        capturedAt: now,
        riskLevel: snapshot.riskLevel,
        pendingItems: snapshot.pendingItems,
        lateItems: snapshot.lateItems,
        breachedDeadlines: snapshot.breachedDeadlines,
        prepP50: snapshot.prepP50,
        prepP90: snapshot.prepP90,
        prepP95: snapshot.prepP95,
        prepP99: snapshot.prepP99,
        sampleSize: snapshot.sampleSize,
      },
    });

    // Emite só na TRANSIÇÃO para sobrecarga (evita evento a cada tick).
    if (
      isOverloaded(snapshot.riskLevel) &&
      !isOverloaded(prevRisk ?? 'NORMAL')
    ) {
      await this.domainEvents.append({
        tenantId,
        branchId,
        aggregateType: 'OperationalLoad',
        aggregateId: branchId,
        eventType: 'overload.detected',
        payload: {
          riskLevel: snapshot.riskLevel,
          pendingItems,
          lateItems,
          breachedDeadlines,
        },
        metadata: { source: 'LoadMonitorService.captureBranch' },
        occurredAt: now,
      });
      this.logger.warn(
        `OVERLOAD em branch=${branchId} risk=${snapshot.riskLevel} pending=${pendingItems} late=${lateItems} breached=${breachedDeadlines}`,
      );
    }

    return snapshot;
  }

  async tick(now: Date = new Date()): Promise<void> {
    const branches = await this.prisma.branch.findMany({
      select: { id: true, tenantId: true },
    });
    for (const branch of branches) {
      try {
        await this.captureBranch(branch.tenantId, branch.id, now);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Captura de carga falhou branch=${branch.id}: ${message}`,
        );
      }
    }
  }

  private async lastRiskLevel(tenantId: string, branchId: string) {
    const last = await this.prisma.operationalMetricSnapshot.findFirst({
      where: { tenantId, branchId },
      orderBy: { capturedAt: 'desc' },
      select: { riskLevel: true },
    });
    return last?.riskLevel as
      | 'NORMAL'
      | 'ATTENTION'
      | 'OVERLOAD'
      | 'CRITICAL'
      | undefined;
  }
}
