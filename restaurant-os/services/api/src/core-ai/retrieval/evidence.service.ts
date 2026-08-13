import { Injectable } from '@nestjs/common';
import { formatMoney, type Regionalization } from '@restaurant-os/money-core';
import { PrismaService } from '../../database/prisma.service';
import { KitchenRankingService } from '../../kitchen/kitchen-ranking.service';
import type { Evidence } from '../guard/truth-guard';
import { PatternService, curveAverage } from '../patterns/pattern.service';
import { ForecastService } from '../patterns/forecast.service';
import { MenuIntelService } from '../menu/menu-intel.service';
import { DemandService } from '../stock/demand.service';
import { CrmService } from '../crm/crm.service';
import { EpisodeService } from '../memory/episode.service';
import { recallSummary } from '../memory/episode.recall';
import { ConsolidationService } from '../consolidation/consolidation.service';
import { readBranchRegionalization } from '../../settings/branch-regionalization';

const WEEKDAY_NAMES = [
  'domingo',
  'segunda',
  'terça',
  'quarta',
  'quinta',
  'sexta',
  'sábado',
];

const STALE_ACTIVE_SESSION_MIN = 12 * 60;

export interface RetrievedEvidence {
  riskLevel: string;
  evidence: Evidence[];
}

/**
 * Retrieval do CoreAI (Fase 6): reúne EVIDÊNCIA estruturada e rastreável do
 * spine (projeções, prazos, ranking) — não vector-search de texto. Cada peça
 * tem um `ref` estável para o Guard validar. Só leitura, off-critical-path.
 */
@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ranking: KitchenRankingService,
    private readonly patterns: PatternService,
    private readonly forecastService: ForecastService,
    private readonly menu: MenuIntelService,
    private readonly demand: DemandService,
    private readonly crm: CrmService,
    private readonly episodes: EpisodeService,
    private readonly consolidation: ConsolidationService,
  ) {}

  async gather(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<RetrievedEvidence> {
    const [snapshot, breached, ranked, tables, regionalization] =
      await Promise.all([
        this.prisma.operationalMetricSnapshot.findFirst({
          where: { tenantId, branchId },
          orderBy: { capturedAt: 'desc' },
        }),
        this.prisma.operationalDeadline.findMany({
          where: { tenantId, branchId, status: 'BREACHED' },
          orderBy: { breachedAt: 'desc' },
          take: 10,
        }),
        this.ranking.rank(tenantId, branchId, now),
        this.gatherTables(tenantId, branchId),
        readBranchRegionalization(this.prisma, { tenantId, branchId }),
      ]);

    const evidence: Evidence[] = [];

    const riskLevel = snapshot?.riskLevel ?? 'NORMAL';
    evidence.push({
      ref: `load:${branchId}`,
      kind: 'load',
      summary: `Risco ${riskLevel}: ${snapshot?.pendingItems ?? 0} em preparo, ${snapshot?.lateItems ?? 0} atrasados, ${snapshot?.breachedDeadlines ?? 0} prazos estourados`,
    });

    for (const deadline of breached) {
      evidence.push({
        ref: `deadline:${deadline.id}`,
        kind: 'deadline_breach',
        summary: `Prazo estourado no item ${deadline.streamId}`,
      });
    }

    for (const item of ranked.slice(0, 3)) {
      const reason = item.factors.map((f) => f.detail).join(' · ');
      evidence.push({
        ref: `rank:${item.orderItemId}`,
        kind: 'ranking',
        summary: `${item.productName ?? 'Item'} (score ${item.score}): ${reason}`,
      });
    }

    evidence.push(
      ...this.buildTableEvidence(branchId, tables, now, regionalization),
    );
    evidence.push(
      ...(await this.buildTemporalEvidence(tenantId, branchId, tables, now)),
    );
    evidence.push(...(await this.buildHypothesisEvidence(tenantId, branchId)));
    evidence.push(
      ...(await this.buildEpisodeEvidence(tenantId, branchId, now)),
    );
    evidence.push(
      ...(await this.buildCustomerEvidence(tenantId, branchId, now)),
    );
    evidence.push(...(await this.buildStockEvidence(tenantId, branchId, now)));
    evidence.push(...(await this.buildMenuEvidence(tenantId, branchId, now)));
    evidence.push(
      ...(await this.buildDeliveryEvidence(tenantId, branchId, now)),
    );

    return { riskLevel, evidence };
  }

  /**
   * Evidência de ENTREGAS (Rotas & Entregas): o cérebro operacional enxerga o
   * delivery — entrega em rota que estourou o ETA prometido e fila de pendentes
   * sem entregador. Cada `delivery:<id>` é rastreável (guard); o kind `delivery`
   * entra no bandit/uplift como qualquer outro tipo. Fail-silent.
   */
  private async buildDeliveryEvidence(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Evidence[]> {
    try {
      const [dispatched, pending] = await Promise.all([
        this.prisma.deliveryOrder.findMany({
          where: { tenantId, branchId, status: 'DISPATCHED' },
          select: {
            id: true,
            code: true,
            dispatchedAt: true,
            etaMinutes: true,
          },
          take: 20,
        }),
        this.prisma.deliveryOrder.findMany({
          where: {
            tenantId,
            branchId,
            status: 'PENDING',
            // AGENDADA para o futuro NÃO é backlog. A entrega de um pedido
            // marcado para amanhã às 20h nasce PENDING com `placedAt` = hora
            // do aceite; medir a fila só pelo `placedAt` fazia três agendados
            // aceitos de manhã virarem "N entregas pendentes sem entregador,
            // a mais antiga há 600 min" — e a Sinapse agia sobre um atraso
            // que não existe. `promisedAt` null = imediata (o caso comum) e
            // continua contando normalmente.
            OR: [{ promisedAt: null }, { promisedAt: { lte: now } }],
          },
          select: { placedAt: true },
          orderBy: { placedAt: 'asc' },
          take: 30,
        }),
      ]);

      const evidence: Evidence[] = [];
      const GRACE_MIN = 5;
      for (const d of dispatched) {
        if (!d.dispatchedAt) continue;
        const limitMin = (d.etaMinutes ?? 45) + GRACE_MIN;
        const outMin = Math.round(
          (now.getTime() - d.dispatchedAt.getTime()) / 60_000,
        );
        if (outMin > limitMin) {
          evidence.push({
            ref: `delivery:${d.id}`,
            kind: 'delivery_late',
            // Código e atraso bastam para agir. Nome e localização permanecem
            // no módulo de delivery, protegido pela permissão própria.
            summary: `entrega ${d.code} atrasada ${outMin - limitMin} min`,
          });
        }
      }

      if (pending.length >= 3) {
        const oldestMin = Math.round(
          (now.getTime() - pending[0].placedAt.getTime()) / 60_000,
        );
        evidence.push({
          ref: `delivery:backlog`,
          kind: 'delivery_backlog',
          summary: `${pending.length} entregas pendentes sem entregador, a mais antiga há ${oldestMin} min`,
        });
      }

      return evidence.slice(0, 4);
    } catch {
      return [];
    }
  }

  /**
   * CONSOLIDAÇÃO: padrões observacionais recorrentes no histórico da filial.
   * Só recorrências entram, cada `hypothesis:<key>` rastreável para o guard.
   */
  private async buildHypothesisEvidence(
    tenantId: string,
    branchId: string,
  ): Promise<Evidence[]> {
    try {
      const items = await this.consolidation.evidence(tenantId, branchId, 2);
      return items.map((i) => ({
        ref: i.ref,
        kind: 'hypothesis',
        summary: i.summary,
      }));
    } catch {
      return [];
    }
  }

  /**
   * MEMÓRIA EPISÓDICA (Fase 9): recorda situações passadas parecidas com a de
   * agora — "isso lembra a sexta 20/06". Cada `episode:<id>` é rastreável, então
   * o Claude só pode citar uma memória que o recall REALMENTE trouxe (guard).
   */
  private async buildEpisodeEvidence(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Evidence[]> {
    try {
      const recalled = await this.episodes.recall(tenantId, branchId, now, 2);
      return recalled.map((r) => ({
        ref: `episode:${r.episode.id}`,
        kind: 'episode',
        summary: recallSummary(r),
      }));
    } catch {
      return [];
    }
  }

  /**
   * Evidência de CRM (Degrau 4): cliente VIP/recorrente chegando na próxima ~2h
   * — a Sinapse avisa a recepção antes. Tempo real, só leitura, fail-silent.
   */
  private async buildCustomerEvidence(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Evidence[]> {
    try {
      const items = await this.crm.upcomingGuestEvidence(
        tenantId,
        branchId,
        now,
      );
      return items.map((i) => ({
        ref: i.ref,
        kind: 'customer',
        summary: i.summary,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Evidência de ESTOQUE (Degrau 4): ingredientes em risco de ruptura antes do
   * turno (com sugestão de compra advisória). Só leitura; falha silenciosa.
   * Cada `stock:<id>` é rastreável para o guard.
   */
  private async buildStockEvidence(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Evidence[]> {
    try {
      const items = await this.demand.evidence(tenantId, branchId, now, 3);
      return items.map((i) => ({
        ref: i.ref,
        kind: 'stock',
        summary: i.summary,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Evidência ESTRATÉGICA de cardápio (Degrau 4): os pratos que pedem ação
   * (cavalo-de-carga/abacaxi/quebra-cabeça). Entra depois da operacional — o
   * urgente vem primeiro. Só leitura (o PatternMonitor mantém a matriz fresca);
   * falha silenciosa. Cada `menu:<id>` é rastreável para o guard.
   */
  private async buildMenuEvidence(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Evidence[]> {
    try {
      const items = await this.menu.evidence(tenantId, branchId, now, 2);
      return items.map((i) => ({
        ref: i.ref,
        kind: 'menu',
        summary: i.summary,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Evidência TEMPORAL (Fase 8-A): desvio contra o padrão histórico da filial
   * e previsão de lotação — o cérebro deixa de raciocinar só sobre o agora.
   * Falha silenciosa: sem perfil/forecast, simplesmente não há evidência.
   */
  private async buildTemporalEvidence(
    tenantId: string,
    branchId: string,
    tables: Awaited<ReturnType<EvidenceService['gatherTables']>>,
    now: Date,
  ): Promise<Evidence[]> {
    const evidence: Evidence[] = [];
    const activeStatuses = new Set([
      'OCCUPIED',
      'WAITING_SERVICE',
      'ORDER_IN_PROGRESS',
      'WAITING_PAYMENT',
    ]);
    const active = tables.filter((table) =>
      activeStatuses.has(table.status),
    ).length;

    try {
      const [profile, forecast] = await Promise.all([
        this.patterns.peekProfile(tenantId, branchId),
        this.forecastService.peekLatest(tenantId, branchId),
      ]);

      const curve = curveAverage(profile, now.getDay(), now.getHours());
      if (curve && curve.avgActive > 0 && active >= 2) {
        const deviationPct = Math.round((active / curve.avgActive - 1) * 100);
        if (deviationPct >= 25 && active - curve.avgActive >= 2) {
          evidence.push({
            ref: `pattern:${branchId}`,
            kind: 'pattern_deviation',
            summary: `Movimento ${deviationPct}% acima do padrão de ${WEEKDAY_NAMES[now.getDay()]} às ${now.getHours()}h (${active} mesas ativas vs média ${curve.avgActive})`,
          });
        }
      }

      if (forecast && forecast.fillsInMin !== null) {
        evidence.push({
          ref: `forecast:${branchId}`,
          kind: 'forecast',
          summary: `Previsão: salão lota em ~${forecast.fillsInMin}min (${forecast.freeingBeforeFill} mesa(s) devem liberar antes; confiança ${Math.round(forecast.confidence * 100)}%)`,
        });
      }
    } catch {
      // Perfil/forecast são enriquecimento — nunca derrubam o briefing.
    }

    return evidence;
  }

  /**
   * Evidência do SALÃO (redesign 2026-07): mesas com sessão aberta, conta e
   * pedidos — dá olhos ao cérebro sobre o que o Mapa do salão mostra. Cada ref
   * `table:<id>` é rastreável e o guard impede o modelo de citar mesa que
   * não veio daqui.
   */
  private gatherTables(tenantId: string, branchId: string) {
    return this.prisma.restaurantTable.findMany({
      where: { tenantId, branchId },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        capacity: true,
        sessions: {
          where: { status: 'OPEN' },
          take: 1,
          orderBy: { openedAt: 'desc' },
          select: {
            openedAt: true,
            bill: {
              select: { status: true, totalCents: true, paidCents: true },
            },
            orders: { select: { status: true } },
          },
        },
      },
    });
  }

  private buildTableEvidence(
    branchId: string,
    tables: Awaited<ReturnType<EvidenceService['gatherTables']>>,
    now: Date,
    regionalization: Regionalization,
  ): Evidence[] {
    type TableSignal = { urgency: number; evidence: Evidence };
    const signals: TableSignal[] = [];

    let active = 0;
    let free = 0;
    let freeSeats = 0;
    let dirty = 0;

    for (const table of tables) {
      const label = table.name ?? `Mesa ${table.code}`;
      const session = table.sessions[0] ?? null;
      const elapsedMin = session
        ? Math.max(
            0,
            Math.floor((now.getTime() - session.openedAt.getTime()) / 60_000),
          )
        : 0;
      const sentOrders = session
        ? session.orders.filter(
            (order) => order.status !== 'DRAFT' && order.status !== 'CANCELLED',
          ).length
        : 0;
      const remainingCents = session?.bill
        ? Math.max(0, session.bill.totalCents - session.bill.paidCents)
        : 0;

      if (table.status === 'AVAILABLE') {
        free += 1;
        freeSeats += table.capacity;
      } else if (table.status === 'DIRTY') {
        dirty += 1;
        signals.push({
          urgency: 20,
          evidence: {
            ref: `table:${table.id}`,
            kind: 'table_dirty',
            summary: `${label} suja aguardando limpeza (segura o giro do salão)`,
          },
        });
        continue;
      }

      if (session) active += 1;

      if (session && elapsedMin > STALE_ACTIVE_SESSION_MIN) {
        signals.push({
          urgency: 180,
          evidence: {
            ref: `table:${table.id}`,
            kind: 'data_quality',
            summary: `${label}: sessão pendente aberta há ${formatMinutes(elapsedMin)}; revisar ou encerrar antes de usar previsões de giro`,
          },
        });
        continue;
      }

      if (table.status === 'WAITING_SERVICE') {
        signals.push({
          urgency: 100 + elapsedMin,
          evidence: {
            ref: `table:${table.id}`,
            kind: 'table_service',
            summary: `${label} chamando atendimento há ${formatMinutes(elapsedMin)}`,
          },
        });
        continue;
      }

      if (session && sentOrders === 0 && elapsedMin > 7) {
        signals.push({
          urgency: 90 + elapsedMin,
          evidence: {
            ref: `table:${table.id}`,
            kind: 'table_service',
            summary: `${label}: cliente sentado há ${formatMinutes(elapsedMin)} sem nenhum pedido`,
          },
        });
        continue;
      }

      const billWaiting =
        table.status === 'WAITING_PAYMENT' ||
        session?.bill?.status === 'PAYMENT_REQUESTED' ||
        session?.bill?.status === 'PARTIALLY_PAID';
      if (session && billWaiting) {
        signals.push({
          urgency: 60 + elapsedMin / 10,
          evidence: {
            ref: `table:${table.id}`,
            kind: 'table_payment',
            summary: `${label} aguardando fechamento há ${formatMinutes(elapsedMin)}${
              remainingCents > 0
                ? ` — ${formatMoney(remainingCents, regionalization)} a receber`
                : ''
            }`,
          },
        });
      }
    }

    const evidence = signals
      .sort((a, b) => b.urgency - a.urgency)
      .slice(0, 8)
      .map((signal) => signal.evidence);

    if (tables.length > 0) {
      const occupancyPct = Math.round((active / tables.length) * 100);
      evidence.push({
        ref: `salon:${branchId}`,
        kind: 'salon',
        summary: `Salão: ${active} de ${tables.length} mesas ativas (${occupancyPct}%), ${free} livres (${freeSeats} lugares), ${dirty} em limpeza`,
      });
    }

    return evidence;
  }
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `mais de ${Math.floor(hours / 24)} dia(s)`;
  return `${hours}h${String(minutes % 60).padStart(2, '0')}`;
}
