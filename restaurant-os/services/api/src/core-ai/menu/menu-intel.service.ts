import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  classifyMenu,
  menuEvidence,
  menuSummary,
  MENU_TITLE,
  MENU_VERSION,
  type MenuEvidenceItem,
  type MenuItemInput,
  type MenuMatrix,
} from './menu-intel';

/**
 * Engenharia de cardápio (Degrau 4) — serviço. Lê Product (preço/custo) + as
 * vendas reais (OrderItem na janela) e destila a matriz de Kasavana-Smith.
 *
 * Determinístico, zero LLM. Persistência SEM migração: uma linha em AiInsight
 * (type MENU_ENGINEERING — enum já existente no schema, title 'menu-engineering')
 * com a matriz versionada em `data`. Mesmo padrão do PatternService.
 */
@Injectable()
export class MenuIntelService {
  private readonly logger = new Logger(MenuIntelService.name);
  private static readonly STALE_MS = 6 * 60 * 60 * 1000; // recomputa a cada 6h
  private static readonly WINDOW_DAYS = 30;

  constructor(private readonly prisma: PrismaService) {}

  /** Recalcula a matriz do cardápio a partir das vendas reais e persiste. */
  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    windowDays = MenuIntelService.WINDOW_DAYS,
  ): Promise<MenuMatrix> {
    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);

    const [products, sales] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          id: true,
          name: true,
          categoryId: true,
          priceCents: true,
          costCents: true,
        },
      }),
      this.prisma.orderItem.groupBy({
        by: ['productId'],
        where: {
          tenantId,
          branchId,
          cancelledAt: null,
          createdAt: { gte: since },
        },
        _sum: { quantity: true },
      }),
    ]);

    const soldByProduct = new Map<string, number>(
      sales.map((s) => [s.productId, s._sum.quantity ?? 0]),
    );

    const inputs: MenuItemInput[] = products.map((p) => ({
      productId: p.id,
      name: p.name,
      categoryId: p.categoryId,
      priceCents: p.priceCents,
      costCents: p.costCents,
      unitsSold: soldByProduct.get(p.id) ?? 0,
    }));

    const matrix = classifyMenu(inputs, windowDays, now);
    await this.persist(tenantId, branchId, matrix, now);
    return matrix;
  }

  /** Lê a matriz vigente; recalcula on-demand se ausente ou velha (>6h). */
  async latest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<MenuMatrix | null> {
    const row = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'MENU_ENGINEERING',
        title: MENU_TITLE,
      },
      orderBy: { createdAt: 'desc' },
      select: { data: true, createdAt: true },
    });

    const parsed = this.parse(row?.data);
    const stale =
      !row ||
      now.getTime() - row.createdAt.getTime() > MenuIntelService.STALE_MS;
    if (parsed && !stale) return parsed;

    try {
      return await this.computeAndStore(tenantId, branchId, now);
    } catch (error) {
      this.logger.warn(
        `Falha ao computar engenharia de cardápio: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return parsed;
    }
  }

  /**
   * Evidência `menu:` para o briefing (os pratos que pedem ação). SOMENTE
   * LEITURA — não recalcula (o caminho do gather é quente): usa a última matriz
   * gravada pelo PatternMonitor / pela tela. Sem matriz ainda → sem evidência.
   */
  async evidence(
    tenantId: string,
    branchId: string,
    _now: Date = new Date(),
    limit = 3,
  ): Promise<MenuEvidenceItem[]> {
    void _now;
    const row = await this.prisma.aiInsight
      .findFirst({
        where: {
          tenantId,
          branchId,
          type: 'MENU_ENGINEERING',
          title: MENU_TITLE,
        },
        orderBy: { createdAt: 'desc' },
        select: { data: true },
      })
      .catch(() => null);
    const matrix = this.parse(row?.data);
    if (!matrix) return [];
    return menuEvidence(matrix, limit);
  }

  private parse(data: unknown): MenuMatrix | null {
    if (!data || typeof data !== 'object') return null;
    const m = data as MenuMatrix;
    if (m.version !== MENU_VERSION || !Array.isArray(m.items)) return null;
    return m;
  }

  private async persist(
    tenantId: string,
    branchId: string,
    matrix: MenuMatrix,
    now: Date,
  ): Promise<void> {
    const existing = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'MENU_ENGINEERING',
        title: MENU_TITLE,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    const data = matrix as unknown as Prisma.InputJsonValue;
    const summary = menuSummary(matrix);
    if (existing) {
      await this.prisma.aiInsight.update({
        where: { id: existing.id },
        data: { data, summary, createdAt: now },
      });
    } else {
      await this.prisma.aiInsight.create({
        data: {
          tenantId,
          branchId,
          type: 'MENU_ENGINEERING',
          title: MENU_TITLE,
          summary,
          data,
        },
      });
    }
  }
}
