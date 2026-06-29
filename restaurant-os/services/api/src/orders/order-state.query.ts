import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  summarizeConsistency,
  type OrderConsistencyReport,
  type OrderStateProjectionRow,
  type OrderSourceRow,
} from './order-state.diff';

/**
 * Lado de LEITURA do read model Order (OrderStateView) + diagnóstico de
 * consistência projeção × verdade CRUD. Provar que a projeção serve leituras e
 * bate com a fonte é o pré-requisito para inverter a fonte da verdade.
 */
@Injectable()
export class OrderStateQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Resumo dos pedidos de uma sessão LIDO da projeção (não das tabelas mutáveis). */
  bySession(tenantId: string, branchId: string, tableSessionId: string) {
    return this.prisma.orderStateView.findMany({
      where: { tenantId, branchId, tableSessionId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Compara cada linha de OrderStateView (apenas pedidos já eventados) com a
   * tabela Order. Separa bug real (contagem) de gap conhecido (status pós-send).
   */
  async checkConsistency(
    tenantId: string,
    branchId?: string,
  ): Promise<OrderConsistencyReport> {
    const views = await this.prisma.orderStateView.findMany({
      where: { tenantId, ...(branchId ? { branchId } : {}) },
      select: {
        orderId: true,
        status: true,
        itemCount: true,
        cancelledItems: true,
      },
    });

    if (views.length === 0) {
      return { checked: 0, bugs: [], knownGaps: [] };
    }

    const orders = await this.prisma.order.findMany({
      where: { id: { in: views.map((v) => v.orderId) } },
      select: { id: true, status: true, items: { select: { status: true } } },
    });
    const byId = new Map(orders.map((o) => [o.id, o]));

    const pairs = views.map((view) => {
      const order = byId.get(view.orderId);
      const source: OrderSourceRow | null = order
        ? { status: order.status, items: order.items }
        : null;
      return { view: view as OrderStateProjectionRow, source };
    });

    return summarizeConsistency(pairs);
  }
}
