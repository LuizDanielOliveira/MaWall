import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  fromHaversineEstimate,
  mergeWithEstimates,
  type DirectionalMatrix,
} from '../routing/directional-matrix';
import type { LatLng } from '../routing/route-optimizer';
import { resolveTimeZone } from '../routing/run-planner';
import {
  forecastPrep,
  type PrepItemInput,
  type PrepSampleInput,
  type PrepStationInput,
} from './prep-forecast';

/**
 * DADOS DA SINAPSE CHEGADA — a unica camada que le o banco.
 *
 * O nucleo (`run-planner`, `prep-forecast`, `arrival-quality`, `decision-log`)
 * nao conhece Prisma nem relogio: recebe tudo por parametro. Este servico
 * traduz as linhas da filial para essa entrada, e faz isso declarando, por
 * campo, se o numero e FATO (observado no banco), PREVISAO (calculada por
 * regra ou amostra) ou AUSENTE (`null` + nome em `missing`). Nada aqui inventa
 * um valor para preencher um campo obrigatorio do nucleo: quando falta, a
 * parada ou o entregador saem da entrada e a ausencia fica registrada.
 *
 * Toda consulta leva `tenantId` e `branchId` literais no `where`
 * (`scripts/check-tenant-query-scoping.mjs`).
 *
 * O que e fato e o que e previsao, por campo:
 *  - `readyAt` da parada: FATO quando todo KitchenTicket do pedido esta
 *    READY/DELIVERED (maior `readyAt`); PREVISAO via `forecastPrep` quando ha
 *    itens com categoria/estacao; senao `null` (+ `missing`).
 *  - `availableAt` do entregador: FATO `now` para AVAILABLE; para ON_ROUTE, o
 *    `returnDueAt` da corrida aberta (ou da ultima parada despachada). Sem
 *    nenhum dos dois, `null` — e `null` NUNCA vira "agora".
 *  - matriz de tempos: ESTIMATIVA geodesica; onde o pedido ja tem a perna
 *    loja->parada medida pelo provedor (`routeDurationSec`), ela entra e a
 *    fonte vira `mixed`. Nenhuma chamada ao provedor de rotas acontece aqui.
 *
 * REGRAS CONFIGURADAS (constantes exportadas; nao ha coluna no schema para
 * nenhuma delas — ver FOLLOWUPS em docs/reviews/entregas-v2-2026-09-26/
 * sinapse-chegada.md):
 *  - janela de amostras de preparo: 7 dias; minimo de 20 amostras por chave
 *    (padrao do nucleo, `PREP_DEFAULT_MIN_SAMPLES`);
 *  - paralelismo por estacao: 2 trabalhos simultaneos;
 *  - fallback de preparo sem regra nem amostra: 15 min por unidade;
 *  - bau do entregador: 6 unidades e 4 paradas por corrida;
 *  - estimativa geodesica: 25 km/h efetivos x sinuosidade 1.3.
 */

export const PREP_SAMPLE_WINDOW_DAYS = 7;
export const PREP_SAMPLE_MAX_ROWS = 1500;
export const PREP_STATION_PARALLELISM_DEFAULT = 2;
export const PREP_FALLBACK_MINUTES = 15;
export const COURIER_CAPACITY_UNITS_DEFAULT = 6;
export const COURIER_MAX_STOPS_DEFAULT = 4;
export const MATRIX_ESTIMATE_SPEED_KMH = 25;
export const MATRIX_ESTIMATE_DETOUR_FACTOR = 1.3;
/** Duracao de ticket acima disto e descartada da amostra (ticket esquecido aberto). */
const PREP_SAMPLE_MAX_MINUTES = 6 * 60;

export type ReadyBasis = 'observed' | 'forecast' | 'unknown';

export interface ArrivalStopSnapshot {
  /** `DeliveryOrder.id`. */
  id: string;
  /** `Order.id` do pedido de cozinha; `null` para entrega criada sem pedido. */
  orderId: string | null;
  position: LatLng;
  readyAt: string | null;
  readyBasis: ReadyBasis;
  /** `promisedDeadlineAt` (promessa congelada) ou `promisedAt`; `null` sem promessa. */
  promisedAt: string | null;
  /** Ocupacao no bau: soma das quantidades dos itens; 1 quando nao ha itens. */
  units: number;
  categoryIds: string[];
  /** Perna loja->parada medida pelo provedor, quando o pedido ja a tem. */
  providerLeg: { durationSec: number; meters: number | null } | null;
  notes: string[];
}

export interface ArrivalCourierSnapshot {
  id: string;
  status: 'AVAILABLE' | 'ON_ROUTE';
  /** ISO; `null` = hora de disponibilidade desconhecida (fica fora do plano). */
  availableAt: string | null;
  availableBasis: 'now' | 'run.returnDueAt' | 'stop.returnDueAt' | null;
  capacityUnits: number;
  maxStops: number;
}

export interface ArrivalBranchSnapshot {
  origin: LatLng | null;
  /**
   * Fuso IANA da filial (`Branch.timezone`) para as horas legiveis dos
   * motivos; `null` quando ausente ou nao reconhecido pelo runtime — e ai as
   * horas saem em UTC, com nota.
   */
  timeZone: string | null;
  stops: ArrivalStopSnapshot[];
  couriers: ArrivalCourierSnapshot[];
  /** Indice 0 = origem; 1..n = `stops` na ordem dada. `null` sem origem. */
  matrix: DirectionalMatrix | null;
  /** Nomes do que faltou, estaveis para a tela e para o registro. */
  missing: string[];
  /** Regras configuradas e decisoes de leitura que o leitor precisa saber. */
  notes: string[];
}

const STOP_SELECT = {
  id: true,
  orderId: true,
  latitude: true,
  longitude: true,
  items: true,
  routeSeq: true,
  routeDurationSec: true,
  routeSource: true,
  plannedLegMeters: true,
  distanceMeters: true,
  promisedAt: true,
  promisedDeadlineAt: true,
  order: {
    select: {
      items: {
        where: { status: { not: 'CANCELLED' } },
        select: {
          id: true,
          quantity: true,
          kitchenStationId: true,
          product: {
            select: {
              categoryId: true,
              kitchenStationId: true,
              preparationTimeMinutes: true,
            },
          },
        },
      },
      kitchenTickets: {
        where: { status: { not: 'CANCELLED' } },
        select: {
          id: true,
          status: true,
          kitchenStationId: true,
          createdAt: true,
          startedAt: true,
          readyAt: true,
          deliveredAt: true,
        },
      },
    },
  },
} satisfies Prisma.DeliveryOrderSelect;

type StopRow = Prisma.DeliveryOrderGetPayload<{ select: typeof STOP_SELECT }>;

interface ActiveTicket {
  orderId: string;
  kitchenStationId: string;
  createdAt: Date;
}

interface KitchenContext {
  stationIds: Set<string>;
  activeTickets: ActiveTicket[];
  samples: PrepSampleInput[];
  avgTicketMinutesByStation: Map<string, number | null>;
}

function floorToMinute(ms: number): number {
  return Math.floor(ms / 60_000) * 60_000;
}

function ceilToMinute(ms: number): number {
  return Math.ceil(ms / 60_000) * 60_000;
}

function unitsFromItemsJson(items: Prisma.JsonValue | null): number | null {
  if (!Array.isArray(items)) return null;
  let total = 0;
  let counted = 0;
  for (const entry of items) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const qty = (entry as { qty?: unknown }).qty;
    if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
      total += qty;
      counted += 1;
    }
  }
  return counted > 0 ? total : null;
}

@Injectable()
export class ArrivalDataService {
  constructor(private readonly prisma: PrismaService) {}

  async loadBranchSnapshot(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<ArrivalBranchSnapshot> {
    const missing: string[] = [];
    const notes: string[] = [
      `preparo: amostras dos ultimos ${PREP_SAMPLE_WINDOW_DAYS} dias, minimo de 20 por chave (regra configurada)`,
      `preparo: paralelismo ${PREP_STATION_PARALLELISM_DEFAULT} por estacao e fallback ${PREP_FALLBACK_MINUTES} min/unidade (regra configurada; sem coluna no schema)`,
      `frota: ${COURIER_CAPACITY_UNITS_DEFAULT} unidades e ${COURIER_MAX_STOPS_DEFAULT} paradas por corrida (regra configurada; sem coluna no schema)`,
      'previsao de prontidao usa a mediana (P50), arredondada para o minuto',
    ];

    const [branch, rows, couriers, kitchen] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { tenantId, id: branchId },
        select: { latitude: true, longitude: true, timezone: true },
      }),
      this.prisma.deliveryOrder.findMany({
        where: { tenantId, branchId, status: { in: ['PENDING', 'ASSIGNED'] } },
        select: STOP_SELECT,
        orderBy: { placedAt: 'asc' },
      }),
      this.loadFleet(tenantId, branchId, now, missing),
      this.loadKitchen(tenantId, branchId, now),
    ]);

    const origin: LatLng | null =
      branch && branch.latitude != null && branch.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude }
        : null;
    if (!origin) missing.push('origin');

    // O fuso da filial: horas dos motivos no relogio da parede do operador.
    // Sem fuso reconhecido, UTC — dito em nota, nao em silencio.
    const timeZone = resolveTimeZone(branch?.timezone ?? null);
    if (!timeZone) {
      notes.push(
        'fuso da filial ausente ou nao reconhecido: horas dos motivos em UTC',
      );
    }

    const stops = rows.map((row) => this.toStop(row, kitchen, now, missing));

    const matrix = origin ? this.buildMatrix(origin, stops, now, notes) : null;

    return { origin, timeZone, stops, couriers, matrix, missing, notes };
  }

  // ------------------------------------------------------------------ frota

  private async loadFleet(
    tenantId: string,
    branchId: string,
    now: Date,
    missing: string[],
  ): Promise<ArrivalCourierSnapshot[]> {
    const couriers = await this.prisma.courier.findMany({
      where: {
        tenantId,
        branchId,
        isActive: true,
        status: { in: ['AVAILABLE', 'ON_ROUTE'] },
      },
      select: { id: true, status: true },
      orderBy: { name: 'asc' },
    });
    const onRoute = couriers
      .filter((c) => c.status === 'ON_ROUTE')
      .map((c) => c.id);

    const runDue = new Map<string, Date | null>();
    if (onRoute.length > 0) {
      const runs = await this.prisma.deliveryRun.findMany({
        where: {
          tenantId,
          branchId,
          closedAt: null,
          courierId: { in: onRoute },
        },
        select: { courierId: true, returnDueAt: true },
        orderBy: { dispatchedAt: 'desc' },
      });
      // A corrida mais recente de cada entregador e a atual.
      for (const run of runs) {
        if (!runDue.has(run.courierId))
          runDue.set(run.courierId, run.returnDueAt);
      }
    }
    const unresolved = onRoute.filter((id) => !runDue.get(id));
    const stopDue = new Map<string, Date>();
    if (unresolved.length > 0) {
      const dispatched = await this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          courierId: { in: unresolved },
          status: { in: ['DISPATCHED', 'DELIVERED'] },
          returnedAt: null,
          returnDueAt: { not: null },
        },
        select: { courierId: true, returnDueAt: true },
        orderBy: { dispatchedAt: 'desc' },
      });
      for (const stop of dispatched) {
        if (
          stop.courierId &&
          stop.returnDueAt &&
          !stopDue.has(stop.courierId)
        ) {
          stopDue.set(stop.courierId, stop.returnDueAt);
        }
      }
    }

    return couriers.map((courier): ArrivalCourierSnapshot => {
      const base = {
        id: courier.id,
        capacityUnits: COURIER_CAPACITY_UNITS_DEFAULT,
        maxStops: COURIER_MAX_STOPS_DEFAULT,
      };
      if (courier.status === 'AVAILABLE') {
        return {
          ...base,
          status: 'AVAILABLE',
          availableAt: now.toISOString(),
          availableBasis: 'now',
        };
      }
      const fromRun = runDue.get(courier.id);
      if (fromRun) {
        return {
          ...base,
          status: 'ON_ROUTE',
          availableAt: fromRun.toISOString(),
          availableBasis: 'run.returnDueAt',
        };
      }
      const fromStop = stopDue.get(courier.id);
      if (fromStop) {
        return {
          ...base,
          status: 'ON_ROUTE',
          availableAt: fromStop.toISOString(),
          availableBasis: 'stop.returnDueAt',
        };
      }
      missing.push(`courier:${courier.id}:availableAt`);
      return {
        ...base,
        status: 'ON_ROUTE',
        availableAt: null,
        availableBasis: null,
      };
    });
  }

  // ---------------------------------------------------------------- cozinha

  private async loadKitchen(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<KitchenContext> {
    const since = new Date(
      now.getTime() - PREP_SAMPLE_WINDOW_DAYS * 24 * 60 * 60_000,
    );
    const [stations, active, finished] = await Promise.all([
      this.prisma.kitchenStation.findMany({
        where: { tenantId, branchId, isActive: true },
        select: { id: true },
      }),
      this.prisma.kitchenTicket.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['OPEN', 'IN_PREPARATION'] },
        },
        select: { orderId: true, kitchenStationId: true, createdAt: true },
      }),
      this.prisma.kitchenTicket.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['READY', 'DELIVERED'] },
          startedAt: { not: null },
          readyAt: { gte: since },
        },
        select: {
          kitchenStationId: true,
          startedAt: true,
          readyAt: true,
          items: {
            select: {
              orderItem: {
                select: { product: { select: { categoryId: true } } },
              },
            },
          },
        },
        orderBy: { readyAt: 'desc' },
        take: PREP_SAMPLE_MAX_ROWS,
      }),
    ]);

    const samples: PrepSampleInput[] = [];
    const durationsByStation = new Map<string, number[]>();
    for (const ticket of finished) {
      if (!ticket.startedAt || !ticket.readyAt) continue;
      const minutes =
        (ticket.readyAt.getTime() - ticket.startedAt.getTime()) / 60_000;
      if (!(minutes > 0) || minutes > PREP_SAMPLE_MAX_MINUTES) continue;
      const list = durationsByStation.get(ticket.kitchenStationId) ?? [];
      list.push(minutes);
      durationsByStation.set(ticket.kitchenStationId, list);
      const categories = new Set<string | null>();
      for (const item of ticket.items) {
        categories.add(item.orderItem.product.categoryId ?? null);
      }
      if (categories.size === 0) categories.add(null);
      for (const categoryId of categories) {
        samples.push({
          categoryId,
          stationId: ticket.kitchenStationId,
          minutes,
        });
      }
    }
    const avgTicketMinutesByStation = new Map<string, number | null>();
    for (const station of stations) {
      const list = durationsByStation.get(station.id);
      avgTicketMinutesByStation.set(
        station.id,
        list && list.length > 0
          ? list.reduce((sum, m) => sum + m, 0) / list.length
          : null,
      );
    }

    return {
      stationIds: new Set(stations.map((s) => s.id)),
      activeTickets: active,
      samples,
      avgTicketMinutesByStation,
    };
  }

  // ----------------------------------------------------------------- parada

  private toStop(
    row: StopRow,
    kitchen: KitchenContext,
    now: Date,
    missing: string[],
  ): ArrivalStopSnapshot {
    const notes: string[] = [];
    const promise = row.promisedDeadlineAt ?? row.promisedAt ?? null;
    const orderItems = row.order?.items ?? [];
    const tickets = row.order?.kitchenTickets ?? [];

    const categoryIds = [
      ...new Set(
        orderItems
          .map((item) => item.product.categoryId)
          .filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const unitsFromOrder = orderItems.reduce(
      (sum, item) => sum + Math.max(0, item.quantity),
      0,
    );
    const units =
      unitsFromOrder > 0
        ? unitsFromOrder
        : (unitsFromItemsJson(row.items) ?? 1);

    // Perna loja->parada medida pelo provedor. `routeSeq` > 1 significa que a
    // perna guardada vem da parada ANTERIOR da rota otimizada, nao da loja;
    // essa nao serve para a celula [0][j] e fica de fora.
    const legFromStore = row.routeSeq == null || row.routeSeq === 1;
    const providerLeg =
      legFromStore &&
      typeof row.routeDurationSec === 'number' &&
      row.routeDurationSec > 0 &&
      row.routeSource !== 'straight'
        ? {
            durationSec: row.routeDurationSec,
            meters: row.plannedLegMeters ?? row.distanceMeters ?? null,
          }
        : null;

    const ready = this.readyOf(row, kitchen, now, notes);
    if (ready.readyAt === null) missing.push(`stop:${row.id}:readyAt`);

    return {
      id: row.id,
      orderId: row.orderId,
      position: { lat: row.latitude, lng: row.longitude },
      readyAt: ready.readyAt,
      readyBasis: ready.basis,
      promisedAt: promise ? promise.toISOString() : null,
      units,
      categoryIds,
      providerLeg,
      notes: [
        ...notes,
        ...(tickets.length === 0 && row.orderId
          ? ['pedido ainda sem comanda na cozinha']
          : []),
      ],
    };
  }

  private readyOf(
    row: StopRow,
    kitchen: KitchenContext,
    now: Date,
    notes: string[],
  ): { readyAt: string | null; basis: ReadyBasis } {
    const tickets = row.order?.kitchenTickets ?? [];
    const orderItems = row.order?.items ?? [];

    // FATO: toda comanda do pedido ja saiu da cozinha.
    if (
      tickets.length > 0 &&
      tickets.every((t) => t.status === 'READY' || t.status === 'DELIVERED')
    ) {
      const stamps = tickets
        .map((t) => t.readyAt ?? t.deliveredAt)
        .filter((d): d is Date => d instanceof Date)
        .map((d) => d.getTime());
      if (stamps.length === tickets.length) {
        // Comanda DELIVERED sem `readyAt`: a entrega ao expedidor e o que se
        // sabe. Ela e um TETO da prontidao (a comanda ficou pronta ate ali),
        // nao o instante — e o leitor precisa saber que a hora e inferida.
        if (tickets.some((t) => !t.readyAt && t.deliveredAt)) {
          notes.push(
            'readyAt de comanda DELIVERED inferido de deliveredAt (teto, nao instante)',
          );
        }
        return {
          readyAt: new Date(Math.max(...stamps)).toISOString(),
          basis: 'observed',
        };
      }
      notes.push(
        'comandas prontas sem hora registrada: prontidao desconhecida',
      );
      return { readyAt: null, basis: 'unknown' };
    }

    // PREVISAO: precisa de itens com estacao ou categoria.
    const items: PrepItemInput[] = orderItems
      .filter((item) => item.quantity > 0)
      .map((item) => ({
        id: item.id,
        categoryId: item.product.categoryId ?? null,
        stationId:
          item.kitchenStationId ?? item.product.kitchenStationId ?? null,
        quantity: item.quantity,
        ruleMinutes:
          typeof item.product.preparationTimeMinutes === 'number' &&
          item.product.preparationTimeMinutes > 0
            ? item.product.preparationTimeMinutes
            : null,
      }));
    if (
      items.length === 0 ||
      items.every((i) => i.categoryId === null && i.stationId === null)
    ) {
      return { readyAt: null, basis: 'unknown' };
    }

    // Ancora: a comanda ja em preparo comeca do `startedAt` (fato); sem isso,
    // do minuto atual (estavel dentro do minuto, para o digest do registro).
    const inPreparation = tickets.filter(
      (t) => t.status === 'IN_PREPARATION' && t.startedAt,
    );
    const anchorMs =
      inPreparation.length > 0
        ? Math.min(...inPreparation.map((t) => t.startedAt!.getTime()))
        : floorToMinute(now.getTime());
    const startedStations = new Set(
      inPreparation.map((t) => t.kitchenStationId),
    );

    const stationIds = new Set(
      items.map((i) => i.stationId).filter((id): id is string => id !== null),
    );
    const stations: PrepStationInput[] = [...stationIds].map((stationId) => {
      const ownTicket = tickets.find((t) => t.kitchenStationId === stationId);
      const queueAhead = startedStations.has(stationId)
        ? 0
        : kitchen.activeTickets.filter(
            (t) =>
              t.kitchenStationId === stationId &&
              t.orderId !== row.orderId &&
              (!ownTicket || t.createdAt < ownTicket.createdAt),
          ).length;
      return {
        id: stationId,
        parallelism: PREP_STATION_PARALLELISM_DEFAULT,
        queueAhead,
        avgTicketMinutes:
          kitchen.avgTicketMinutesByStation.get(stationId) ?? null,
      };
    });

    const forecast = forecastPrep({
      now: new Date(anchorMs).toISOString(),
      items,
      stations,
      samples: kitchen.samples,
      config: { fallbackMinutes: PREP_FALLBACK_MINUTES, quantileP80: true },
    });
    notes.push(
      `previsao de preparo: base ${forecast.basis}`,
      ...forecast.notes,
    );

    // Comanda ainda em preparo nao esta pronta, mesmo com a previsao vencida.
    const forecastMs = Date.parse(forecast.readyAtP50);
    const readyMs = ceilToMinute(Math.max(forecastMs, now.getTime()));
    if (forecastMs < now.getTime()) {
      notes.push('previsao de preparo vencida; comanda ainda em preparo');
    }
    return { readyAt: new Date(readyMs).toISOString(), basis: 'forecast' };
  }

  // ----------------------------------------------------------------- matriz

  private buildMatrix(
    origin: LatLng,
    stops: ArrivalStopSnapshot[],
    now: Date,
    notes: string[],
  ): DirectionalMatrix {
    const points = [origin, ...stops.map((s) => s.position)];
    const estimate = fromHaversineEstimate(points, {
      speedKmh: MATRIX_ESTIMATE_SPEED_KMH,
      detourFactor: MATRIX_ESTIMATE_DETOUR_FACTOR,
      computedAt: now.toISOString(),
    });
    const withLeg = stops.filter((s) => s.providerLeg !== null);
    if (withLeg.length === 0) {
      notes.push(
        `matriz: estimativa geodesica (${MATRIX_ESTIMATE_SPEED_KMH} km/h x ${MATRIX_ESTIMATE_DETOUR_FACTOR}); sem API de matriz no provedor`,
      );
      return estimate;
    }
    const size = points.length;
    const durationsSec: (number | null)[][] = [];
    const metersByArc: (number | null)[][] = [];
    for (let i = 0; i < size; i++) {
      durationsSec.push(
        Array.from({ length: size }, (_, j) => (i === j ? 0 : null)),
      );
      metersByArc.push(
        Array.from({ length: size }, (_, j) => (i === j ? 0 : null)),
      );
    }
    stops.forEach((stop, index) => {
      if (!stop.providerLeg) return;
      durationsSec[0][index + 1] = stop.providerLeg.durationSec;
      metersByArc[0][index + 1] = stop.providerLeg.meters;
    });
    const provider: DirectionalMatrix = {
      size,
      durationsSec,
      metersByArc,
      source: 'provider',
      computedAt: now.toISOString(),
      quality: {
        missingArcs: size * (size - 1) - withLeg.length,
        estimatedArcs: 0,
      },
    };
    notes.push(
      `matriz: ${withLeg.length} perna(s) loja->parada do provedor; demais arcos por estimativa geodesica`,
    );
    return mergeWithEstimates(provider, estimate);
  }
}
