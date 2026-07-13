import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  rankKitchenItems,
  type RankableItem,
  type RankedItem,
} from './kitchen-ranking.score';

/**
 * Ranking de cozinha/bar (Fase 4) SERVIDO da projeção item-level
 * (OrderItemStateView) — não toca as tabelas mutáveis do caminho crítico.
 * Fila determinística e explicável: cada item diz por que está na posição.
 */
@Injectable()
export class KitchenRankingService {
  constructor(private readonly prisma: PrismaService) {}

  async rank(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<RankedItem[]> {
    // Itens em produção, lidos do read model derivado de eventos.
    const items = await this.prisma.orderItemStateView.findMany({
      where: { tenantId, branchId, status: 'IN_PREPARATION' },
      select: {
        orderItemId: true,
        orderId: true,
        productId: true,
        quantity: true,
        sentAt: true,
      },
    });

    if (items.length === 0) {
      return [];
    }

    // Junta tempo de preparo + nome do produto (leitura off-critical-path).
    const productIds = [
      ...new Set(
        items.map((i) => i.productId).filter((id): id is string => !!id),
      ),
    ];
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true, preparationTimeMinutes: true },
    });
    const byProduct = new Map(products.map((p) => [p.id, p]));

    // Prazo autoritativo por item (OperationalDeadline ainda não resolvido).
    const deadlines = await this.prisma.operationalDeadline.findMany({
      where: {
        streamType: 'OrderItem',
        streamId: { in: items.map((i) => i.orderItemId) },
        status: { in: ['PENDING', 'BREACHED'] },
      },
      select: { streamId: true, expectedAt: true, status: true },
    });
    const byItemDeadline = new Map(deadlines.map((d) => [d.streamId, d]));

    const rankable: RankableItem[] = items.map((i) => {
      const product = i.productId ? byProduct.get(i.productId) : undefined;
      const deadline = byItemDeadline.get(i.orderItemId);
      return {
        orderItemId: i.orderItemId,
        orderId: i.orderId,
        productId: i.productId,
        productName: product?.name ?? null,
        quantity: i.quantity,
        sentAt: i.sentAt,
        prepTargetMinutes: product?.preparationTimeMinutes ?? null,
        deadlineAt: deadline?.expectedAt ?? null,
        breached: deadline?.status === 'BREACHED',
      };
    });

    return rankKitchenItems(rankable, now);
  }
}
