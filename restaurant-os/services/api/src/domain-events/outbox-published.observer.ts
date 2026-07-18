import { Injectable, Logger } from '@nestjs/common';
import { safeErrorDescriptor } from '../observability/safe-log';

export interface PublishedDomainEvent {
  tenantId: string;
  branchId: string | null;
  aggregateType: string;
  eventType: string;
}

type OutboxPublishedListener = (
  events: readonly PublishedDomainEvent[],
) => void;

/**
 * Ponto de escuta pos-commit do pipeline de eventos: o OutboxService notifica
 * DEPOIS de publicar cada lote. Como a linha de outbox so fica visivel apos o
 * commit da transacao de dominio, quem assina reage somente a fatos
 * confirmados — nunca a transacoes abortadas. Erros de listener sao isolados:
 * nunca voltam para o publisher.
 */
@Injectable()
export class OutboxPublishedObserver {
  private readonly logger = new Logger(OutboxPublishedObserver.name);
  private readonly listeners = new Set<OutboxPublishedListener>();

  subscribe(listener: OutboxPublishedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify(events: readonly PublishedDomainEvent[]): void {
    if (events.length === 0) return;
    for (const listener of this.listeners) {
      try {
        listener(events);
      } catch (error) {
        const descriptor = safeErrorDescriptor(error);
        this.logger.warn(
          `Listener de outbox publicado falhou: ${descriptor.errorType}:${descriptor.errorFingerprint}`,
        );
      }
    }
  }
}
