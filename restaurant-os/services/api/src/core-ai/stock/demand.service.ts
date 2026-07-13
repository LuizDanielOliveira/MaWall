import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  assessStock,
  stockEvidence,
  stockSummary,
  STOCK_TITLE,
  STOCK_VERSION,
  type IngredientInput,
  type StockEvidenceItem,
  type StockForecast,
} from './demand-intel';

/**
 * Demanda + estoque (Degrau 4) — serviço. Projeta o consumo de cada ingrediente
 * pela curva de vendas × receita e cruza com o estoque atual → risco de ruptura
 * antes do turno + sugestão de compra.
 *
 * Determinístico, zero LLM. Persistência SEM migração: AiInsight type STOCK_RISK
 * (enum já existente), title 'stock-risk'. A sugestão de COMPRA é advisória (o
 * financeiro nunca entra no catálogo executável do autopilot).
 */
@Injectable()
export class DemandService {
  private readonly logger = new Logger(DemandService.name);
  private static readonly STALE_MS = 6 * 60 * 60 * 1000;
  private static readonly WINDOW_DAYS = 30;

  constructor(private readonly prisma: PrismaService) {}

  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    windowDays = DemandService.WINDOW_DAYS,
  ): Promise<StockForecast> {
    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);

    const [ingredients, recipes, sales] = await Promise.all([
      this.prisma.ingredient.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          id: true,
          name: true,
          unit: true,
          currentStock: true,
          minimumStock: true,
          averageCostCents: true,
        },
      }),
      this.prisma.recipe.findMany({
        where: { tenantId, branchId },
        select: {
          productId: true,
          items: { select: { ingredientId: true, quantity: true } },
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

    // Consumo por ingrediente = Σ (unidades vendidas do prato × qtd na receita).
    const consumedByIngredient = new Map<string, number>();
    for (const recipe of recipes) {
      const units = soldByProduct.get(recipe.productId) ?? 0;
      if (units <= 0) continue;
      for (const item of recipe.items) {
        const add = units * Number(item.quantity);
        consumedByIngredient.set(
          item.ingredientId,
          (consumedByIngredient.get(item.ingredientId) ?? 0) + add,
        );
      }
    }

    const inputs: IngredientInput[] = ingredients.map((i) => ({
      ingredientId: i.id,
      name: i.name,
      unit: i.unit,
      currentStock: Number(i.currentStock),
      minimumStock: Number(i.minimumStock),
      averageCostCents: i.averageCostCents,
      consumedInWindow: consumedByIngredient.get(i.id) ?? 0,
    }));

    const forecast = assessStock(inputs, windowDays, now);
    await this.persist(tenantId, branchId, forecast, now);
    return forecast;
  }

  async latest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<StockForecast | null> {
    const row = await this.prisma.aiInsight.findFirst({
      where: { tenantId, branchId, type: 'STOCK_RISK', title: STOCK_TITLE },
      orderBy: { createdAt: 'desc' },
      select: { data: true, createdAt: true },
    });

    const parsed = this.parse(row?.data);
    const stale =
      !row || now.getTime() - row.createdAt.getTime() > DemandService.STALE_MS;
    if (parsed && !stale) return parsed;

    try {
      return await this.computeAndStore(tenantId, branchId, now);
    } catch (error) {
      this.logger.warn(
        `Falha ao computar demanda/estoque: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return parsed;
    }
  }

  /** Evidência `stock:` para o briefing. SOMENTE LEITURA (caminho quente). */
  async evidence(
    tenantId: string,
    branchId: string,
    _now: Date = new Date(),
    limit = 3,
  ): Promise<StockEvidenceItem[]> {
    void _now;
    const row = await this.prisma.aiInsight
      .findFirst({
        where: { tenantId, branchId, type: 'STOCK_RISK', title: STOCK_TITLE },
        orderBy: { createdAt: 'desc' },
        select: { data: true },
      })
      .catch(() => null);
    const forecast = this.parse(row?.data);
    if (!forecast) return [];
    return stockEvidence(forecast, limit);
  }

  private parse(data: unknown): StockForecast | null {
    if (!data || typeof data !== 'object') return null;
    const f = data as StockForecast;
    if (f.version !== STOCK_VERSION || !Array.isArray(f.items)) return null;
    return f;
  }

  private async persist(
    tenantId: string,
    branchId: string,
    forecast: StockForecast,
    now: Date,
  ): Promise<void> {
    const existing = await this.prisma.aiInsight.findFirst({
      where: { tenantId, branchId, type: 'STOCK_RISK', title: STOCK_TITLE },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    const data = forecast as unknown as Prisma.InputJsonValue;
    const summary = stockSummary(forecast);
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
          type: 'STOCK_RISK',
          title: STOCK_TITLE,
          summary,
          data,
        },
      });
    }
  }
}
