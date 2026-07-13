import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  buildSessionForensics,
  type ForensicEvent,
  type SessionForensics,
} from './session-forensics';

/**
 * Forense operacional. Reúne os eventos relacionados a uma sessão de mesa
 * (TableSession por aggregateId; Order/Bill via payload.tableSessionId) e roda
 * o analisador puro. Só leitura do event store, fora do caminho crítico.
 */
@Injectable()
export class ForensicsService {
  constructor(private readonly prisma: PrismaService) {}

  async explainSession(
    tenantId: string,
    branchId: string,
    tableSessionId: string,
  ): Promise<SessionForensics> {
    return buildSessionForensics(
      tableSessionId,
      await this.loadStory(tenantId, branchId, tableSessionId),
    );
  }

  /**
   * Timeline causal BRUTA: todos os eventos que compartilham o correlationId
   * (a história inteira da sessão, do open ao pagamento), na ordem de negócio.
   */
  async timeline(tenantId: string, branchId: string, correlationId: string) {
    const events = await this.loadStory(tenantId, branchId, correlationId);
    return events
      .slice()
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
      .map((e) => ({
        aggregateType: e.aggregateType,
        eventType: e.eventType,
        occurredAt: e.occurredAt,
      }));
  }

  /**
   * Carrega a história da sessão por correlationId (a coluna é populada com o
   * tableSessionId em todos os eventos da sessão). Fallback: eventos legados
   * (correlationId null) ainda são alcançados pelo aggregateId da TableSession
   * e por payload.tableSessionId em Order/Bill.
   */
  private async loadStory(
    tenantId: string,
    branchId: string,
    tableSessionId: string,
  ): Promise<ForensicEvent[]> {
    const base = { tenantId, branchId } as const;

    const rows = await this.prisma.eventStoreEntry.findMany({
      where: {
        ...base,
        OR: [
          { correlationId: tableSessionId },
          { aggregateType: 'TableSession', aggregateId: tableSessionId },
          {
            aggregateType: { in: ['Order', 'Bill'] },
            payload: { path: ['tableSessionId'], equals: tableSessionId },
          },
        ],
      },
      select: {
        aggregateType: true,
        eventType: true,
        occurredAt: true,
        payload: true,
      },
    });

    return rows.map((r) => ({
      aggregateType: r.aggregateType,
      eventType: r.eventType,
      occurredAt: r.occurredAt,
      payload: (r.payload ?? {}) as Record<string, unknown>,
    }));
  }
}
