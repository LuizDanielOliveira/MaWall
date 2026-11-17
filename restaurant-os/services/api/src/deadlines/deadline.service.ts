import { Injectable, Logger } from '@nestjs/common';
import { AlertSeverity, DeadlineStatus } from '@prisma/client';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';

export interface BreachScanResult {
  scanned: number;
  breached: number;
}

// Tipo do alerta de prazo estourado (usado p/ dedup e resolução por referência).
export const DEADLINE_BREACH_ALERT_TYPE = 'DEADLINE_BREACHED';

/**
 * Núcleo do monitor de prazos: varre PENDING vencidos, marca BREACHED e emite
 * `deadline.breached` no event store (stream próprio "Deadline"). Roda fora do
 * caminho crítico. Idempotente: só toca PENDING com expectedAt < now.
 */
@Injectable()
export class DeadlineService {
  private readonly logger = new Logger(DeadlineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
    private readonly alerts: OperationalAlertsService,
  ) {}

  async scanBreaches(
    now: Date = new Date(),
    limit = 200,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<BreachScanResult> {
    execution?.signal.throwIfAborted();
    const due = await this.prisma.operationalDeadline.findMany({
      where: { status: DeadlineStatus.PENDING, expectedAt: { lt: now } },
      take: limit,
    });

    if (due.length === 0) {
      return { scanned: 0, breached: 0 };
    }

    let breached = 0;
    for (const deadline of due) {
      execution?.signal.throwIfAborted();
      // marca BREACHED só se ainda PENDING (evita corrida com a resolução)
      const transitioned = await this.prisma.$transaction(async (tx) => {
        // Fence e efeito compartilham a mesma transacao. O lock da lease
        // impede takeover ate deadline, evento e alerta estarem confirmados.
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        const updated = await tx.operationalDeadline.updateMany({
          where: { id: deadline.id, status: DeadlineStatus.PENDING },
          data: { status: DeadlineStatus.BREACHED, breachedAt: now },
        });
        if (updated.count === 0) return false;

        execution?.signal.throwIfAborted();
        await this.domainEvents.appendWithin(tx, {
          tenantId: deadline.tenantId,
          branchId: deadline.branchId,
          aggregateType: 'Deadline',
          aggregateId: deadline.id,
          eventType: 'deadline.breached',
          payload: {
            deadlineId: deadline.id,
            streamType: deadline.streamType,
            streamId: deadline.streamId,
            eventType: deadline.eventType,
            expectedAt: deadline.expectedAt.toISOString(),
            breachedAt: now.toISOString(),
          },
          metadata: { source: 'DeadlineService.scanBreaches' },
          occurredAt: now,
        });
        execution?.signal.throwIfAborted();
        if (!deadline.branchId) return { breached: true, alert: null };
        // Pronto pelo tempo (15/11/2026): o prazo de um item de comanda com
        // relogio (`metadata.readyClock`, gravado pela projecao) e o prazo da
        // loja. Ele vira BREACHED e o `deadline.breached` fica no historico,
        // mas a Central ouve o vigia do pronto (`ORDER_READY_OVERDUE`, um
        // aviso por pedido, com o desvio da filial), e nao um aviso por item.
        if (this.isReadyClockDeadline(deadline.metadata)) {
          return { breached: true, alert: null };
        }

        const orderId =
          this.isJsonObject(deadline.metadata) &&
          typeof deadline.metadata.orderId === 'string'
            ? deadline.metadata.orderId
            : undefined;
        const alertInput = {
          tenantId: deadline.tenantId,
          branchId: deadline.branchId,
          type: DEADLINE_BREACH_ALERT_TYPE,
          severity:
            deadline.severity === 'CRITICAL'
              ? AlertSeverity.CRITICAL
              : AlertSeverity.WARNING,
          title: 'Prazo de preparo estourado',
          message: `Item ${deadline.streamId} não ficou pronto no prazo.`,
          entity: deadline.streamType,
          entityId: deadline.streamId,
          metadata: { deadlineId: deadline.id, orderId },
        };
        const alert = await this.alerts.createOrUpdate(alertInput, tx, false);
        return { breached: true, alert: { input: alertInput, record: alert } };
      });
      if (!transitioned) continue;

      execution?.signal.throwIfAborted();
      breached += 1;
      if (transitioned.alert) {
        this.alerts.publishUpsert(
          transitioned.alert.input,
          transitioned.alert.record,
        );
      }
    }

    if (breached > 0) {
      this.logger.warn(`Deadlines violados: ${breached}/${due.length}`);
    }
    return { scanned: due.length, breached };
  }

  private isReadyClockDeadline(metadata: unknown): boolean {
    return this.isJsonObject(metadata) && metadata.readyClock === true;
  }

  private isJsonObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
  }
}
