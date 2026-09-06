import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';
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
import { readBranchRegionalization } from '../../settings/branch-regionalization';

export const STOCK_STATE_KEY = 'stock-risk';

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

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    windowDays = DemandService.WINDOW_DAYS,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<StockForecast> {
    execution?.signal.throwIfAborted();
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
    return this.persist(tenantId, branchId, forecast, now, execution);
  }

  async latest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<StockForecast | null> {
    const current = await this.findCurrent(this.prisma, tenantId, branchId);
    const parsed = current?.state ?? null;
    const stale =
      !current ||
      now.getTime() - current.createdAt.getTime() > DemandService.STALE_MS;
    if (parsed && !stale) return parsed;

    try {
      return options.execution
        ? await this.computeAndStore(
            tenantId,
            branchId,
            now,
            undefined,
            options.execution,
          )
        : await this.computeAndStore(tenantId, branchId, now);
    } catch (error) {
      options.execution?.signal.throwIfAborted();
      this.logger.warn(
        JSON.stringify({
          event: 'core_ai_stock_refresh_failed',
          branchRef: opaqueOperationalRef(branchId),
          ...safeErrorDescriptor(error),
        }),
      );
      if (options.throwOnFailure) throw error;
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
    const current = await this.findCurrent(
      this.prisma,
      tenantId,
      branchId,
    ).catch(() => null);
    const forecast = current?.state ?? null;
    if (!forecast) return [];
    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId,
      branchId,
    });
    return stockEvidence(forecast, regionalization, limit);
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
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<StockForecast> {
    const data = forecast as unknown as Prisma.InputJsonValue;
    const summary = stockSummary(forecast);
    return this.prisma.$transaction(
      async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        const lockIdentity = `core-ai:stock-risk:${tenantId}:${branchId}`;
        await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        const current = await this.findCurrent(tx, tenantId, branchId);
        if (current && isStockForecastAtOrAfter(current.state, now)) {
          return current.state;
        }

        await tx.aiInsight.upsert({
          where: {
            tenantId_branchId_stateKey: {
              tenantId,
              branchId,
              stateKey: STOCK_STATE_KEY,
            },
          },
          update: {
            type: 'STOCK_RISK',
            title: STOCK_TITLE,
            summary,
            data,
            createdAt: now,
          },
          create: {
            tenantId,
            branchId,
            stateKey: STOCK_STATE_KEY,
            type: 'STOCK_RISK',
            title: STOCK_TITLE,
            summary,
            data,
            createdAt: now,
          },
        });
        emitAiRevision(
          this.realtime,
          tenantId,
          branchId,
          AI_REVISION_EVENTS.stockUpdated,
          { computedAt: now.toISOString() },
          now,
        );
        return forecast;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  /** Previsão vigente de ruptura — leitura para as ações (compra 1-clique). */
  async currentForecast(
    tenantId: string,
    branchId: string,
  ): Promise<StockForecast | null> {
    const current = await this.findCurrent(
      this.prisma,
      tenantId,
      branchId,
    ).catch(() => null);
    return current?.state ?? null;
  }

  private async findCurrent(
    client: Pick<PrismaService, 'aiInsight'> | Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ): Promise<{ state: StockForecast; createdAt: Date } | null> {
    const keyed = await client.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: STOCK_STATE_KEY,
        },
      },
      select: { data: true, createdAt: true },
    });
    const keyedState = this.parse(keyed?.data);
    if (keyed && keyedState)
      return { state: keyedState, createdAt: keyed.createdAt };

    const legacy = await client.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        stateKey: null,
        type: 'STOCK_RISK',
        title: STOCK_TITLE,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { data: true, createdAt: true },
    });
    const legacyState = this.parse(legacy?.data);
    return legacy && legacyState
      ? { state: legacyState, createdAt: legacy.createdAt }
      : null;
  }
}

function isStockForecastAtOrAfter(
  forecast: StockForecast,
  scheduledAt: Date,
): boolean {
  const computedAt = Date.parse(forecast.computedAt);
  return Number.isFinite(computedAt) && computedAt >= scheduledAt.getTime();
}
