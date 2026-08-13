import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resolveProductCogs } from '../../costing/cogs';
import { PrismaService } from '../../database/prisma.service';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';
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
import { readBranchRegionalization } from '../../settings/branch-regionalization';

export const MENU_STATE_KEY = 'menu-engineering';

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
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<MenuMatrix> {
    execution?.signal.throwIfAborted();
    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);

    const [products, sales] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          id: true,
          name: true,
          categoryId: true,
          priceCents: true,
          // A engenharia de cardápio classificava o prato pela margem do custo
          // MANUAL. Um prato com receita completa e `costCents = 0` (o default
          // da coluna) caía em `unknown` e sumia da matriz — enquanto o
          // relatório de produtos, no mesmo dia, mostrava margem para ele.
          // Agora é a mesma autoridade de custo dos relatórios.
          costCents: true,
          recipe: {
            select: {
              items: {
                select: {
                  ingredientId: true,
                  quantity: true,
                  ingredient: {
                    select: { name: true, averageCostCents: true },
                  },
                },
              },
            },
          },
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

    const inputs: MenuItemInput[] = products.map((p) => {
      const cogs = resolveProductCogs(p);
      return {
        productId: p.id,
        name: p.name,
        categoryId: p.categoryId,
        priceCents: p.priceCents,
        // `0` continua significando "sem custo cadastrado" para `classifyMenu`
        // (que devolve `unknown` em vez de inventar margem) — só que agora
        // quem decide o que é "sem custo" é a autoridade única.
        costCents: cogs.known ? cogs.unitCostCents : 0,
        unitsSold: soldByProduct.get(p.id) ?? 0,
      };
    });

    const matrix = classifyMenu(inputs, windowDays, now);
    return this.persist(tenantId, branchId, matrix, now, execution);
  }

  /** Lê a matriz vigente; recalcula on-demand se ausente ou velha (>6h). */
  async latest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<MenuMatrix | null> {
    const current = await this.findCurrent(this.prisma, tenantId, branchId);
    const parsed = current?.state ?? null;
    const stale =
      !current ||
      now.getTime() - current.createdAt.getTime() > MenuIntelService.STALE_MS;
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
          event: 'core_ai_menu_refresh_failed',
          branchRef: opaqueOperationalRef(branchId),
          ...safeErrorDescriptor(error),
        }),
      );
      if (options.throwOnFailure) throw error;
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
    const current = await this.findCurrent(
      this.prisma,
      tenantId,
      branchId,
    ).catch(() => null);
    const matrix = current?.state ?? null;
    if (!matrix) return [];
    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId,
      branchId,
    });
    return menuEvidence(matrix, regionalization, limit);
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
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<MenuMatrix> {
    const data = matrix as unknown as Prisma.InputJsonValue;
    const summary = menuSummary(matrix);
    return this.prisma.$transaction(
      async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        const lockIdentity = `core-ai:menu-engineering:${tenantId}:${branchId}`;
        await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        const current = await this.findCurrent(tx, tenantId, branchId);
        if (current && isMenuAtOrAfter(current.state, now)) {
          return current.state;
        }

        await tx.aiInsight.upsert({
          where: {
            tenantId_branchId_stateKey: {
              tenantId,
              branchId,
              stateKey: MENU_STATE_KEY,
            },
          },
          update: {
            type: 'MENU_ENGINEERING',
            title: MENU_TITLE,
            summary,
            data,
            createdAt: now,
          },
          create: {
            tenantId,
            branchId,
            stateKey: MENU_STATE_KEY,
            type: 'MENU_ENGINEERING',
            title: MENU_TITLE,
            summary,
            data,
            createdAt: now,
          },
        });
        return matrix;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  /** Matriz vigente (gravada pelo PatternMonitor) — leitura para as ações. */
  async currentMatrix(
    tenantId: string,
    branchId: string,
  ): Promise<MenuMatrix | null> {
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
  ): Promise<{ state: MenuMatrix; createdAt: Date } | null> {
    const keyed = await client.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: MENU_STATE_KEY,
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
        type: 'MENU_ENGINEERING',
        title: MENU_TITLE,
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

function isMenuAtOrAfter(matrix: MenuMatrix, scheduledAt: Date): boolean {
  const computedAt = Date.parse(matrix.computedAt);
  return Number.isFinite(computedAt) && computedAt >= scheduledAt.getTime();
}
