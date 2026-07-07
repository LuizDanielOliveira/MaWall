import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  computeOrderMetrics,
  simulateWhatIf,
  type OrderSimMetrics,
  type SimEvent,
  type WhatIfOptions,
  type WhatIfResult,
} from './order-metrics';

/**
 * Simulador / Digital Twin (Fase 5). Carrega o stream do Order do event store
 * (replay até T opcional) e roda o núcleo puro. Tudo em memória, fora do
 * caminho crítico — nunca toca os read models nem as tabelas operacionais.
 */
@Injectable()
export class SimulatorService {
  constructor(private readonly prisma: PrismaService) {}

  /** Reconstrói métricas do Order replayando eventos até `until` (ou todos). */
  async replay(
    tenantId: string,
    branchId: string,
    until?: Date,
  ): Promise<OrderSimMetrics> {
    return computeOrderMetrics(
      await this.loadOrderEvents(tenantId, branchId, until),
    );
  }

  /** Replay + fork + injeção contrafactual + diff de métricas. */
  async whatIf(
    tenantId: string,
    branchId: string,
    options: WhatIfOptions & { until?: Date },
  ): Promise<WhatIfResult> {
    const events = await this.loadOrderEvents(
      tenantId,
      branchId,
      options.until,
    );
    return simulateWhatIf(events, options);
  }

  private async loadOrderEvents(
    tenantId: string,
    branchId: string,
    until?: Date,
  ): Promise<SimEvent[]> {
    const where: Prisma.EventStoreEntryWhereInput = {
      aggregateType: 'Order',
      tenantId,
      branchId,
      ...(until ? { occurredAt: { lte: until } } : {}),
    };
    const rows = await this.prisma.eventStoreEntry.findMany({
      where,
      orderBy: { occurredAt: 'asc' },
      select: { eventType: true, occurredAt: true, payload: true },
    });
    return rows.map((r) => ({
      eventType: r.eventType,
      occurredAt: r.occurredAt,
      payload: (r.payload ?? {}) as Record<string, unknown>,
    }));
  }
}
