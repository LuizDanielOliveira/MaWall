import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { departureEligibility } from '../../delivery/delivery-kitchen-schedule';
import { activeRunOf } from '../../delivery/delivery-run-state';
import { readCourierRunStates } from '../../delivery/delivery-run-state-reader';
import { resolveScheduledPreparationStart } from '../../integrations/channel-order-materializer';
import {
  fromHaversineEstimate,
  mergeProviderBlocks,
  mergeWithEstimates,
  type DirectionalMatrix,
  type ProviderMatrixBlock,
} from '../routing/directional-matrix';
import type { LatLng } from '../routing/route-optimizer';
import { resolveTimeZone } from '../routing/run-planner';
import {
  effectiveCourierCapacity,
  stopUnits,
  type CapacitySource,
} from './arrival-capacity';
import {
  ArrivalMatrixProvider,
  type MatrixProviderName,
  type MatrixProviderState,
} from './arrival-matrix-provider';
import {
  buildQualityIndex,
  hasQualityRules,
  resolveStopQuality,
  type EffectiveQualityProfile,
  type QualityIndex,
  type StopQuality,
} from './arrival-quality-profile';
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
 *  - estimativa geodesica: 25 km/h efetivos x sinuosidade 1.3;
 *  - cache das amostras de preparo e medias por estacao: 60 s por filial;
 *  - teto de paradas candidatas: 300 por retrato;
 *  - janela de preparo do agendado do link publico:
 *    `publicStorePrepMinutesMax` da filial (padrao 40 min, o mesmo da loja
 *    publica).
 *
 * CUSTO POR CHAMADA (R3-M7, 27/09/2026). A doca e o KDS pollam; cada chamada
 * relia ate 1.500 comandas prontas com itens e produtos so para as amostras
 * de preparo, que mudam na escala de minutos. As amostras e as medias por
 * estacao ficam em cache EM MEMORIA POR FILIAL (chave tenantId + branchId)
 * por `PREP_STATS_CACHE_TTL_MS`, invalidado so pelo TTL; a fila ativa da
 * cozinha (OPEN/IN_PREPARATION) continua lida a cada chamada, porque e ela
 * que muda a previsao de minuto a minuto. Carga em voo e compartilhada: duas
 * chamadas simultaneas da mesma filial fazem UMA leitura.
 *
 * TETO DE PARADAS (R3-M7). Acima de `MAX_CANDIDATE_STOPS` candidatas (quase
 * sempre entrega esquecida em PENDING), entram as de promessa mais antiga e
 * o resto fica fora com `missing: stops:truncated:<n>` (n = quantas ficaram
 * fora) e nota. Nunca em silencio.
 *
 * AGENDADO NAO ENTRA NO PLANO DE AGORA (C02, 27/09/2026). Entrega cujo
 * pedido agendado ainda nao chegou ao inicio do preparo fica fora das
 * candidatas. O inicio do preparo e a politica que ja existe, reusada:
 *  - link publico: `PublicOrderTicket.scheduledFor` menos
 *    `publicStorePrepMinutesMax` da filial — o instante em que a caixa de
 *    entrada promove o ticket e o aceite deixa de recusa-lo;
 *  - canal (iFood): `resolveScheduledPreparationStart` do vinculo —
 *    `preparationStartAt` do parceiro ou, sem ele e com `orderTiming`
 *    SCHEDULED, `scheduledTo` (a mesma barreira da comanda).
 * Quantas ficaram fora vai em `missing: stops:scheduled:<n>` e em nota.
 *
 * LOGISTICA DO PARCEIRO NAO E DA FROTA DA CASA (C08, 27/09/2026). Entrega
 * cujo vinculo de canal tem `deliveredBy === 'IFOOD'` e levada pelo
 * entregador do parceiro; o despacho recusa a frota propria nela (409
 * `DELIVERY_PARTNER_LOGISTICS`), entao ela nao entra nas candidatas — a
 * Sinapse nao sugere "sair agora" com uma parada que nenhum entregador da
 * casa pode levar. Ausente ou `MERCHANT` continua frota propria (a mesma
 * regra do aceite e do despacho). Quantas ficaram fora vai em
 * `missing: stops:partner-logistics:<n>` e em nota. Parada que e do parceiro
 * E agendada conta so como do parceiro.
 */

export const PREP_SAMPLE_WINDOW_DAYS = 7;
export const PREP_SAMPLE_MAX_ROWS = 1500;
export const PREP_STATION_PARALLELISM_DEFAULT = 2;
export const PREP_FALLBACK_MINUTES = 15;
export const COURIER_CAPACITY_UNITS_DEFAULT = 6;
export const COURIER_MAX_STOPS_DEFAULT = 4;
export const MATRIX_ESTIMATE_SPEED_KMH = 25;
export const MATRIX_ESTIMATE_DETOUR_FACTOR = 1.3;

/** As regras da filial que o retrato le (8.3); o resto vai ao planejador. */
export interface SnapshotRules {
  stationParallelism: number;
  prepFallbackMinutes: number;
  estimateSpeedKmh: number;
  /** Padrao da filial (8.4) para quem nao tem capacidade propria. */
  defaultCapacityUnits: number;
  defaultMaxStops: number;
  /**
   * De onde vem o padrao acima: `BRANCH` (a filial tem configuracao gravada)
   * ou `SYSTEM` (sem linha: os numeros de sempre).
   */
  defaultsSource: 'BRANCH' | 'SYSTEM';
  /** Roteirizador da filial (8.6): OFF por padrao, orcamento diario 0. */
  matrixProvider: MatrixProviderName;
  matrixDailyElementBudget: number;
}

export const DEFAULT_SNAPSHOT_RULES: Readonly<SnapshotRules> = Object.freeze({
  stationParallelism: PREP_STATION_PARALLELISM_DEFAULT,
  prepFallbackMinutes: PREP_FALLBACK_MINUTES,
  estimateSpeedKmh: MATRIX_ESTIMATE_SPEED_KMH,
  defaultCapacityUnits: COURIER_CAPACITY_UNITS_DEFAULT,
  defaultMaxStops: COURIER_MAX_STOPS_DEFAULT,
  defaultsSource: 'SYSTEM',
  matrixProvider: 'OFF',
  matrixDailyElementBudget: 0,
});

/** Os estados do roteirizador que viram `missing` (8.6). */
const PROVIDER_TROUBLE = new Set<MatrixProviderState['status']>([
  'UNAVAILABLE',
  'QUOTA_EXHAUSTED',
  'CIRCUIT_OPEN',
]);

function matrixDisabled(
  disabledBy: MatrixProviderState['disabledBy'],
): MatrixProviderState {
  return {
    status: 'DISABLED',
    disabledBy,
    until: null,
    oldestCellAgeSec: null,
    profile: 'driving',
  };
}

/** De onde veio a capacidade de um entregador (8.4). */
export type { CapacitySource };
/**
 * Validade do cache em memoria das amostras de preparo e das medias por
 * estacao, por filial (regra configurada; sem coluna no schema). Invalidado
 * so pelo tempo: uma comanda que fica pronta agora entra na amostra em ate
 * 60 s, e a amostra de 7 dias nao muda de mediana por uma comanda.
 */
export const PREP_STATS_CACHE_TTL_MS = 60_000;
/** Teto defensivo de paradas candidatas por retrato (regra configurada). */
export const MAX_CANDIDATE_STOPS = 300;
/**
 * Janela de preparo do pedido agendado quando a filial nao tem linha de
 * configuracao: o MESMO padrao (40 min) da loja publica, que promove o
 * ticket agendado essa janela antes da hora.
 */
export const SCHEDULED_PREP_WINDOW_DEFAULT_MINUTES = 40;
/** Rotulo da fonte das amostras de preparo (20.3): duracao do ticket, aproximada. */
export const PREP_SAMPLE_SOURCE = 'ticket-duration-approx';
/** Duracao de ticket acima disto e descartada da amostra (ticket esquecido aberto). */
const PREP_SAMPLE_MAX_MINUTES = 6 * 60;
const CANDIDATE_STATUSES: Array<'PENDING' | 'ASSIGNED'> = [
  'PENDING',
  'ASSIGNED',
];
export type ReadyBasis = 'observed' | 'forecast' | 'unknown';

export interface ArrivalStopSnapshot {
  /** `DeliveryOrder.id`. */
  id: string;
  /**
   * A LINHA COMO A APLICACAO VAI CONFERIR (8.7): o estado (so PENDING ou
   * ASSIGNED sao candidatas) e a `version` da linha no retrato. O registro
   * guarda a versao; a aplicacao do plano recusa quem mudou depois.
   */
  /** Opcional so para os retratos montados a mao nos specs anteriores. */
  status?: 'PENDING' | 'ASSIGNED';
  version?: number;
  /**
   * A ATRIBUICAO MANUAL VALE (8.7, PD5): a parada ASSIGNED fica fixada em
   * quem a tem (`pinnedCourierId` do planejador). `null` na PENDING.
   */
  pinnedCourierId?: string | null;
  /** `Order.id` do pedido de cozinha; `null` para entrega criada sem pedido. */
  orderId: string | null;
  position: LatLng;
  readyAt: string | null;
  readyBasis: ReadyBasis;
  /**
   * A PREVISAO JA VENCEU (8.2): `readyBasis` `forecast` e a hora prevista
   * ficou no passado com o pedido ainda nao pronto. `readyAt` continua preso
   * em `ceilToMinute(max(previsao, agora))` (nunca uma hora passada para o
   * planejador); este sinal diz o que a hora esconde fora da virada do minuto.
   */
  forecastExpired: boolean;
  /**
   * A FAIXA ALTA DA PREVISAO (8.8): o P80 do preparo, so quando a prontidao e
   * `forecast` (senao `null`). O planejador nao le; e o registro da decisao
   * que a guarda, para o resultado dizer se o observado ficou dentro dela.
   */
  readyAtP80?: string | null;
  /** `promisedDeadlineAt` (promessa congelada) ou `promisedAt`; `null` sem promessa. */
  promisedAt: string | null;
  /** Ocupacao no bau: soma das quantidades dos itens; 1 quando nao ha itens. */
  units: number;
  categoryIds: string[];
  /**
   * Qualidade (8.5): os perfis efetivos dos itens (regra do produto, senao
   * da categoria), o menor limite e as marcas da carga. Sem regra, vazio —
   * e o indicador diz UNKNOWN.
   */
  quality: StopQuality;
  /** Perna loja->parada medida pelo provedor, quando o pedido ja a tem. */
  providerLeg: { durationSec: number; meters: number | null } | null;
  notes: string[];
}

export interface ArrivalCourierSnapshot {
  id: string;
  status: 'AVAILABLE' | 'ON_ROUTE';
  /** ISO; `null` = hora de disponibilidade desconhecida (fica fora do plano). */
  availableAt: string | null;
  /**
   * `now`: AVAILABLE (esta na loja). `returned` (8.2): ON_ROUTE, mas a
   * ultima corrida teve a volta REGISTRADA (`DeliveryRun.returnedAt`, o
   * Recolher) e nenhuma parada dele segue DISPATCHED — presenca observada,
   * como `now`. As outras bases sao PREVISAO de volta.
   */
  availableBasis:
    'now' | 'returned' | 'run.returnDueAt' | 'stop.returnDueAt' | null;
  capacityUnits: number;
  maxStops: number;
  /**
   * De onde vieram os dois numeros (8.4): o cadastro do entregador, o padrao
   * da filial, ou o do sistema. Um por numero: o entregador pode ter so um.
   */
  capacitySource: CapacitySource;
  maxStopsSource: CapacitySource;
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
  /** Os perfis de qualidade efetivos das paradas, sem repeticao (8.5). */
  qualityProfiles: EffectiveQualityProfile[];
  /**
   * O estado do roteirizador para esta filial (8.6): DISABLED quando ninguem
   * pediu; o motivo (cota, circuito, provedor fora) quando pediram e a
   * matriz saiu estimada.
   */
  matrixProvider: MatrixProviderState;
  /** Nomes do que faltou, estaveis para a tela e para o registro. */
  missing: string[];
  /** Regras configuradas e decisoes de leitura que o leitor precisa saber. */
  notes: string[];
}

/** Agendamento e logistica do pedido do canal, lidos junto com a parada. */
const CHANNEL_LINK_SELECT = {
  select: {
    orderTiming: true,
    scheduledTo: true,
    preparationStartAt: true,
    deliveredBy: true,
  },
} as const;

/** Presenca de quem voltou: as corridas lidas para a base `returned`. */
const RETURNED_RUN_SELECT = {
  courierId: true,
  returnedAt: true,
} satisfies Prisma.DeliveryRunSelect;

const STOP_SELECT = {
  id: true,
  // A atribuicao manual (8.7, PD5): a parada ASSIGNED fica com quem a tem, e a
  // versao da linha vai ao registro — a aplicacao do plano confere as duas.
  status: true,
  courierId: true,
  version: true,
  orderId: true,
  placedAt: true,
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
      // O predicado do despacho (`departureEligibility`, 8.2) le o status.
      status: true,
      items: {
        where: { status: { not: 'CANCELLED' } },
        select: {
          id: true,
          quantity: true,
          kitchenStationId: true,
          // A regra de qualidade do PRODUTO vence a da categoria (8.5).
          productId: true,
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
      channelLink: CHANNEL_LINK_SELECT,
    },
  },
} satisfies Prisma.DeliveryOrderSelect;

type StopRow = Prisma.DeliveryOrderGetPayload<{ select: typeof STOP_SELECT }>;

/**
 * Forma leve da candidata, so para escolher quem entra quando o teto
 * estoura: promessa, ordem de chegada e agendamento, sem itens nem comandas.
 */
const CANDIDATE_SELECT = {
  id: true,
  orderId: true,
  placedAt: true,
  promisedAt: true,
  promisedDeadlineAt: true,
  order: { select: { channelLink: CHANNEL_LINK_SELECT } },
} satisfies Prisma.DeliveryOrderSelect;

interface ActiveTicket {
  orderId: string;
  kitchenStationId: string;
  createdAt: Date;
}

/** O que fica em cache por filial: muda na escala de minutos. */
interface PrepStats {
  stationIds: Set<string>;
  samples: PrepSampleInput[];
  avgTicketMinutesByStation: Map<string, number | null>;
}

interface KitchenContext extends PrepStats {
  /** Lida a cada chamada: e a fila de agora. */
  activeTickets: ActiveTicket[];
}

interface PrepStatsCacheEntry {
  loadedAtMs: number;
  stats: Promise<PrepStats>;
}

/** Promessa usada para ordenar candidatas: a congelada vence a informada. */
function promiseMsOf(row: {
  promisedAt: Date | null;
  promisedDeadlineAt: Date | null;
}): number | null {
  const promise = row.promisedDeadlineAt ?? row.promisedAt ?? null;
  return promise ? promise.getTime() : null;
}

/**
 * O que se le de uma candidata para saber se ela sai do plano de agora:
 * agendamento e logistica do pedido.
 */
interface OutOfPlanShape {
  orderId: string | null;
  order: {
    status?: string | null;
    channelLink: {
      orderTiming: string | null;
      scheduledTo: Date | null;
      preparationStartAt: Date | null;
      deliveredBy: string | null;
    } | null;
  } | null;
}

/**
 * Por que a candidata sai do plano de agora — ou `null` (8.2). A pergunta e o
 * predicado UNICO do despacho (`departureEligibility` em
 * `delivery/delivery-kitchen-schedule.ts`): logistica do parceiro (C08), e o
 * agendado antes do inicio do preparo (C02, `notBefore` desta camada). Uma
 * regra so, para a sugestao e o comando nunca discordarem sobre quem leva o
 * pedido e quando ele pode sair. "Ainda nao pronto" NAO tira a parada do
 * plano: ela entra com previsao.
 */
function outOfPlanReason(
  row: OutOfPlanShape,
  notBeforeMs: number | null,
  now: Date,
): 'PARTNER_LOGISTICS' | 'SCHEDULED_NOT_DUE' | null {
  const reason = departureEligibility(
    {
      orderId: row.orderId,
      channelLink: row.order?.channelLink ?? null,
      notBefore: notBeforeMs === null ? null : new Date(notBeforeMs),
    },
    now,
  );
  return reason === 'ORDER_NOT_READY' ? null : reason;
}

/**
 * Inicio do preparo de um pedido agendado; `null` quando nada diz que o
 * pedido e agendado (o caso de agora). Com mais de uma fonte, vale a mais
 * cedo: na duvida a parada entra no plano, nao some dele.
 */
function scheduledPrepStartMs(
  row: OutOfPlanShape,
  publicScheduledFor: ReadonlyMap<string, Date>,
  prepWindowMinutes: number,
  now: Date,
): number | null {
  const starts: number[] = [];
  const channelStart = resolveScheduledPreparationStart(
    row.order?.channelLink ?? null,
    now,
  );
  if (channelStart) starts.push(channelStart.getTime());
  const scheduledFor = row.orderId
    ? publicScheduledFor.get(row.orderId)
    : undefined;
  if (scheduledFor) {
    starts.push(scheduledFor.getTime() - prepWindowMinutes * 60_000);
  }
  return starts.length > 0 ? Math.min(...starts) : null;
}

function floorToMinute(ms: number): number {
  return Math.floor(ms / 60_000) * 60_000;
}

function ceilToMinute(ms: number): number {
  return Math.ceil(ms / 60_000) * 60_000;
}

@Injectable()
export class ArrivalDataService {
  /** Amostras e medias por filial (chave tenantId + branchId), com TTL. */
  private readonly prepStatsCache = new Map<string, PrepStatsCacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    /**
     * O adaptador da matriz do roteirizador (8.6). Ausente (testes, ou quem
     * so le o retrato), a matriz e a de sempre e o estado e DISABLED.
     */
    @Optional() private readonly matrixProvider?: ArrivalMatrixProvider,
  ) {}

  async loadBranchSnapshot(
    tenantId: string,
    branchId: string,
    now: Date,
    /**
     * As regras da FILIAL que o retrato usa (8.3, `SinapseArrivalBranchConfig`);
     * ausentes, os padroes de sempre.
     */
    rules: SnapshotRules = DEFAULT_SNAPSHOT_RULES,
  ): Promise<ArrivalBranchSnapshot> {
    const missing: string[] = [];
    const notes: string[] = [
      `preparo: amostras dos ultimos ${PREP_SAMPLE_WINDOW_DAYS} dias, minimo de 20 por chave (regra configurada)`,
      // 20.3: a amostra e a duracao do TICKET inteiro, atribuida a cada
      // categoria dele — aproximacao, nao o tempo observado daquele item.
      `preparo: amostra ${PREP_SAMPLE_SOURCE} (duracao do ticket inteiro atribuida a cada categoria dele; aproximacao, nao tempo observado do item)`,
      `preparo: paralelismo ${rules.stationParallelism} por estacao e fallback ${rules.prepFallbackMinutes} min/unidade (regra da filial)`,
      `preparo: amostras e medias por estacao em cache por filial por ${PREP_STATS_CACHE_TTL_MS / 1000} s (regra configurada)`,
      `frota: capacidade em itens (aprox.: soma das quantidades, nao volume nem peso); padrao ${rules.defaultCapacityUnits} itens e ${rules.defaultMaxStops} paradas por corrida (${rules.defaultsSource === 'BRANCH' ? 'padrao da filial' : 'padrao do sistema'}); o cadastro do entregador vence o padrao`,
      'previsao de prontidao usa a mediana (P50), arredondada para o minuto',
    ];

    const [branch, firstRows, couriers, kitchen, quality] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { tenantId, id: branchId },
        select: {
          latitude: true,
          longitude: true,
          timezone: true,
          settings: { select: { publicStorePrepMinutesMax: true } },
        },
      }),
      // Uma a mais que o teto: e assim que se sabe que ele estourou.
      this.prisma.deliveryOrder.findMany({
        where: { tenantId, branchId, status: { in: CANDIDATE_STATUSES } },
        select: STOP_SELECT,
        orderBy: { placedAt: 'asc' },
        take: MAX_CANDIDATE_STOPS + 1,
      }),
      this.loadFleet(tenantId, branchId, now, missing, rules),
      this.loadKitchen(tenantId, branchId, now),
      this.loadQuality(tenantId, branchId, missing, notes),
    ]);

    const prepWindowMinutes =
      branch?.settings?.publicStorePrepMinutesMax ??
      SCHEDULED_PREP_WINDOW_DEFAULT_MINUTES;
    const rows = await this.selectCandidates(
      tenantId,
      branchId,
      now,
      firstRows,
      prepWindowMinutes,
      missing,
      notes,
    );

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

    const profiles = new Map<string, EffectiveQualityProfile>();
    const stops = rows.map((row) =>
      this.toStop(row, kitchen, now, missing, rules, quality, profiles),
    );
    const qualityProfiles = [...profiles.values()].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );

    const built = origin
      ? this.buildMatrix(tenantId, branchId, origin, stops, now, notes, rules)
      : null;
    const matrixProvider = built?.provider ?? matrixDisabled('BRANCH');
    if (PROVIDER_TROUBLE.has(matrixProvider.status)) {
      missing.push(`matrix:provider:${matrixProvider.status.toLowerCase()}`);
    }

    return {
      origin,
      timeZone,
      stops,
      couriers,
      matrix: built?.matrix ?? null,
      qualityProfiles,
      matrixProvider,
      missing,
      notes,
    };
  }

  // -------------------------------------------------------------- candidatas

  /**
   * Quem entra no retrato: sem as de logistica do parceiro, sem os agendados
   * cujo preparo ainda nao comecou e, acima do teto, so as de promessa mais
   * antiga. `firstRows` e a leitura de ate
   * `MAX_CANDIDATE_STOPS + 1` linhas por ordem de chegada; so quando ela
   * estoura o teto as candidatas sao relidas na forma leve, escolhidas por
   * promessa e as escolhidas lidas por inteiro.
   */
  private async selectCandidates(
    tenantId: string,
    branchId: string,
    now: Date,
    firstRows: StopRow[],
    prepWindowMinutes: number,
    missing: string[],
    notes: string[],
  ): Promise<StopRow[]> {
    if (firstRows.length <= MAX_CANDIDATE_STOPS) {
      return this.withoutOutOfPlan(
        tenantId,
        branchId,
        now,
        firstRows,
        prepWindowMinutes,
        missing,
        notes,
      );
    }
    const scanned = await this.prisma.deliveryOrder.findMany({
      where: { tenantId, branchId, status: { in: CANDIDATE_STATUSES } },
      select: CANDIDATE_SELECT,
    });
    const eligible = await this.withoutOutOfPlan(
      tenantId,
      branchId,
      now,
      scanned,
      prepWindowMinutes,
      missing,
      notes,
    );
    const byPromise = [...eligible].sort((a, b) => {
      const pa = promiseMsOf(a);
      const pb = promiseMsOf(b);
      if (pa !== pb) {
        if (pa === null) return 1;
        if (pb === null) return -1;
        return pa - pb;
      }
      const ca = a.placedAt ? a.placedAt.getTime() : 0;
      const cb = b.placedAt ? b.placedAt.getTime() : 0;
      if (ca !== cb) return ca - cb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const kept = byPromise.slice(0, MAX_CANDIDATE_STOPS);
    const truncated = byPromise.length - kept.length;
    if (truncated > 0) {
      missing.push(`stops:truncated:${truncated}`);
      notes.push(
        `paradas: ${byPromise.length} candidatas acima do teto de ${MAX_CANDIDATE_STOPS} (regra configurada); entraram as ${kept.length} de promessa mais antiga, ${truncated} fora do plano`,
      );
    }
    return this.prisma.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        status: { in: CANDIDATE_STATUSES },
        id: { in: kept.map((row) => row.id) },
      },
      select: STOP_SELECT,
      orderBy: { placedAt: 'asc' },
    });
  }

  /**
   * As candidatas sem as entregas de logistica do parceiro e sem os pedidos
   * agendados cujo preparo ainda nao comecou; quantas sairam, por motivo, vai
   * em `missing` e em nota.
   */
  private async withoutOutOfPlan<T extends OutOfPlanShape>(
    tenantId: string,
    branchId: string,
    now: Date,
    rows: T[],
    prepWindowMinutes: number,
    missing: string[],
    notes: string[],
  ): Promise<T[]> {
    const ownFleet = rows.filter(
      (row) => outOfPlanReason(row, null, now) !== 'PARTNER_LOGISTICS',
    );
    const partnerOut = rows.length - ownFleet.length;
    if (partnerOut > 0) {
      missing.push(`stops:partner-logistics:${partnerOut}`);
      notes.push(
        `logistica do parceiro: ${partnerOut} entrega(s) com entregador do parceiro (iFood) fora do plano; a frota da casa nao as leva`,
      );
    }
    const publicScheduledFor = await this.loadPublicSchedule(
      tenantId,
      branchId,
      ownFleet
        .map((row) => row.orderId)
        .filter((id): id is string => typeof id === 'string'),
    );
    const eligible = ownFleet.filter(
      (row) =>
        outOfPlanReason(
          row,
          scheduledPrepStartMs(row, publicScheduledFor, prepWindowMinutes, now),
          now,
        ) === null,
    );
    const scheduledOut = ownFleet.length - eligible.length;
    if (scheduledOut > 0) {
      missing.push(`stops:scheduled:${scheduledOut}`);
      notes.push(
        `agendamento: ${scheduledOut} entrega(s) com pedido agendado cujo preparo ainda nao comecou fora do plano (link publico: janela de ${prepWindowMinutes} min; canal: inicio do preparo do parceiro)`,
      );
    }
    return eligible;
  }

  /** `scheduledFor` do ticket do link publico, por pedido (so os agendados). */
  private async loadPublicSchedule(
    tenantId: string,
    branchId: string,
    orderIds: string[],
  ): Promise<Map<string, Date>> {
    const byOrder = new Map<string, Date>();
    if (orderIds.length === 0) return byOrder;
    const tickets = await this.prisma.publicOrderTicket.findMany({
      where: {
        tenantId,
        branchId,
        orderId: { in: orderIds },
        scheduledFor: { not: null },
      },
      select: { orderId: true, scheduledFor: true },
    });
    for (const ticket of tickets) {
      if (ticket.orderId && ticket.scheduledFor) {
        byOrder.set(ticket.orderId, ticket.scheduledFor);
      }
    }
    return byOrder;
  }

  // ------------------------------------------------------------------ frota

  private async loadFleet(
    tenantId: string,
    branchId: string,
    now: Date,
    missing: string[],
    rules: SnapshotRules,
  ): Promise<ArrivalCourierSnapshot[]> {
    const couriers = await this.prisma.courier.findMany({
      where: {
        tenantId,
        branchId,
        isActive: true,
        status: { in: ['AVAILABLE', 'ON_ROUTE'] },
      },
      select: { id: true, status: true, capacityUnits: true, maxStops: true },
      orderBy: { name: 'asc' },
    });
    const onRoute = couriers
      .filter((c) => c.status === 'ON_ROUTE')
      .map((c) => c.id);

    const returned = await this.returnedCouriers(tenantId, branchId, onRoute);
    const runDue = new Map<string, Date | null>();
    if (onRoute.length > 0) {
      /*
       * A CORRIDA ATUAL E A FISICAMENTE ATIVA (Entregas V3, 5.1, A1), e nao
       * "a aberta mais recente". Aberta nao e na rua: a corrida recolhida com
       * o acerto pendente, ou cujo motoboy ja disse "Voltei", fica sem
       * `closedAt` e emprestava a volta prevista dela a uma pessoa que esta
       * em outra saida (legado de duas corridas) ou na loja. A regra e a
       * MESMA do despacho e da liberacao do entregador (`activeRunOf`).
       */
      const states = await readCourierRunStates(
        this.prisma,
        tenantId,
        branchId,
        onRoute,
      );
      const byId = new Map(states.runs.map((run) => [run.id, run]));
      for (const courierId of onRoute) {
        const active = activeRunOf(
          courierId,
          states.runs,
          states.latestDispatchedAt,
        );
        if (active) {
          runDue.set(courierId, byId.get(active.runId)?.returnDueAt ?? null);
        }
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
      // O cadastro da pessoa vence o padrao da filial, que vence o do sistema
      // (a mesma conta que a aplicacao do plano confere, 8.7).
      const base = {
        id: courier.id,
        ...effectiveCourierCapacity(courier, rules),
      } satisfies Partial<ArrivalCourierSnapshot>;
      if (courier.status === 'AVAILABLE') {
        return {
          ...base,
          status: 'AVAILABLE',
          availableAt: now.toISOString(),
          availableBasis: 'now',
        };
      }
      if (returned.has(courier.id)) {
        return {
          ...base,
          status: 'ON_ROUTE',
          availableAt: now.toISOString(),
          availableBasis: 'returned',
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

  /**
   * QUEM ESTA ON_ROUTE MAS JA VOLTOU (8.2, V3-AI04 item 2). Depois do
   * Recolher, o entregador que ja tem a PROXIMA parada atribuida continua
   * ON_ROUTE (`releaseCourierIfIdle` conta ASSIGNED como ocupado), e a
   * leitura por corrida aberta o deixava sem hora — fora do plano como
   * "desconhecido", embora a presenca tenha sido registrada. Presente e: a
   * corrida MAIS RECENTE dele tem `returnedAt` (quem observou registrou a
   * volta) e nenhuma parada dele segue DISPATCHED (nao ha outra ida na rua).
   * `courierReportedReturnAt` sozinho e relato do motoboy, nao presenca.
   */
  private async returnedCouriers(
    tenantId: string,
    branchId: string,
    onRoute: string[],
  ): Promise<Set<string>> {
    const present = new Set<string>();
    if (onRoute.length === 0) return present;
    // Uma leitura por entregador EM ROTA (poucos), pelo indice
    // (tenantId, branchId, courierId, ...): `distinct` no Prisma leria o
    // historico inteiro de corridas deles para descartar em memoria.
    const [latestRuns, outStops] = await Promise.all([
      Promise.all(
        onRoute.map((courierId) =>
          this.prisma.deliveryRun.findFirst({
            where: { tenantId, branchId, courierId },
            select: RETURNED_RUN_SELECT,
            orderBy: [{ dispatchedAt: 'desc' }, { id: 'desc' }],
          }),
        ),
      ),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          courierId: { in: onRoute },
          status: 'DISPATCHED',
        },
        select: { courierId: true },
      }),
    ]);
    const stillOut = new Set(
      outStops
        .map((stop) => stop.courierId)
        .filter((id): id is string => typeof id === 'string'),
    );
    for (const run of latestRuns) {
      if (!run) continue;
      if (run.returnedAt instanceof Date && !stillOut.has(run.courierId)) {
        present.add(run.courierId);
      }
    }
    return present;
  }

  // --------------------------------------------------------------- qualidade

  /**
   * AS REGRAS DE QUALIDADE DA FILIAL (8.5, V3-AI05): regras e embalagens
   * ATIVAS, lidas a cada retrato (sem cache, como o modo). Regra cujo alvo
   * (produto ou categoria) nao existe mais na filial e ignorada e dita:
   * `quality:rule:<id>:target-missing`.
   */
  private async loadQuality(
    tenantId: string,
    branchId: string,
    missing: string[],
    notes: string[],
  ): Promise<QualityIndex> {
    const [rules, packaging] = await Promise.all([
      this.prisma.sinapseQualityRule.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          id: true,
          targetType: true,
          targetId: true,
          packagingProfileId: true,
          maxMinutesAfterReady: true,
          tags: true,
          isActive: true,
        },
        orderBy: { id: 'asc' },
      }),
      this.prisma.sinapsePackagingProfile.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          id: true,
          name: true,
          maxMinutesAfterReady: true,
          tags: true,
          incompatibleTags: true,
          isActive: true,
        },
      }),
    ]);
    if (rules.length === 0) {
      notes.push(
        'qualidade: nenhuma regra ativa na filial; nivel na chegada desconhecido (UNKNOWN), sem numero inventado',
      );
      return buildQualityIndex([], []);
    }
    const productIds = rules
      .filter((r) => r.targetType === 'PRODUCT')
      .map((r) => r.targetId);
    const categoryIds = rules
      .filter((r) => r.targetType === 'CATEGORY')
      .map((r) => r.targetId);
    const [products, categories] = await Promise.all([
      productIds.length > 0
        ? this.prisma.product.findMany({
            where: { tenantId, branchId, id: { in: productIds } },
            select: { id: true },
          })
        : Promise.resolve([] as Array<{ id: string }>),
      categoryIds.length > 0
        ? this.prisma.category.findMany({
            where: { tenantId, branchId, id: { in: categoryIds } },
            select: { id: true },
          })
        : Promise.resolve([] as Array<{ id: string }>),
    ]);
    const live = new Set([
      ...products.map((p) => `PRODUCT:${p.id}`),
      ...categories.map((c) => `CATEGORY:${c.id}`),
    ]);
    const valid = rules.filter((rule) => {
      if (live.has(`${rule.targetType}:${rule.targetId}`)) return true;
      missing.push(`quality:rule:${rule.id}:target-missing`);
      return false;
    });
    const index = buildQualityIndex(valid, packaging);
    notes.push(
      hasQualityRules(index)
        ? `qualidade: ${valid.length} regra(s) ativa(s) e ${packaging.length} embalagem(ns) ativa(s) da filial; o limite depois de pronto e regra operacional declarada pela loja, nao medicao de temperatura; sem fonte de ocorrencias, nenhuma taxa observada`
        : 'qualidade: nenhuma regra ativa com alvo existente; nivel na chegada desconhecido (UNKNOWN)',
    );
    return index;
  }

  // ---------------------------------------------------------------- cozinha

  private async loadKitchen(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<KitchenContext> {
    const [stats, active] = await Promise.all([
      this.prepStats(tenantId, branchId, now),
      this.prisma.kitchenTicket.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['OPEN', 'IN_PREPARATION'] },
        },
        select: { orderId: true, kitchenStationId: true, createdAt: true },
      }),
    ]);
    return { ...stats, activeTickets: active };
  }

  /**
   * Amostras e medias por estacao da filial, do cache enquanto valem: o
   * `now` desta leitura a menos de `PREP_STATS_CACHE_TTL_MS` do `now` da
   * leitura em cache, para frente ou para tras (duas requisicoes simultaneas
   * chegam com relogios que diferem em milissegundos, em qualquer ordem).
   */
  private prepStats(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<PrepStats> {
    const key = `${tenantId}\u0000${branchId}`;
    const nowMs = now.getTime();
    const fresh = (entry: PrepStatsCacheEntry) =>
      Math.abs(nowMs - entry.loadedAtMs) < PREP_STATS_CACHE_TTL_MS;
    const hit = this.prepStatsCache.get(key);
    if (hit && fresh(hit)) return hit.stats;
    // Entradas vencidas de outras filiais saem aqui: o mapa fica do tamanho
    // das filiais consultadas no ultimo minuto.
    for (const [other, entry] of this.prepStatsCache) {
      if (!fresh(entry)) this.prepStatsCache.delete(other);
    }
    const entry: PrepStatsCacheEntry = {
      loadedAtMs: nowMs,
      stats: this.loadPrepStats(tenantId, branchId, now),
    };
    this.prepStatsCache.set(key, entry);
    // Falha nao fica em cache: a proxima chamada tenta de novo.
    entry.stats.catch(() => {
      if (this.prepStatsCache.get(key) === entry) {
        this.prepStatsCache.delete(key);
      }
    });
    return entry.stats;
  }

  private async loadPrepStats(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<PrepStats> {
    const since = new Date(
      now.getTime() - PREP_SAMPLE_WINDOW_DAYS * 24 * 60 * 60_000,
    );
    const [stations, finished] = await Promise.all([
      this.prisma.kitchenStation.findMany({
        where: { tenantId, branchId, isActive: true },
        select: { id: true },
      }),
      this.prisma.kitchenTicket.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['READY', 'DELIVERED'] },
          startedAt: { not: null },
          readyAt: { gte: since },
          // Pronto pelo tempo (15/11/2026): a amostra e tempo de cozinha
          // medido, entao so o pronto da cozinha (`KITCHEN`) e o de antes da
          // coluna (NULL). O confirmado pelo tempo e o marcado antes dizem
          // quando alguem confirmou, nao quando a comida ficou pronta. Com
          // `OR` e nao `{ not: ... }`, que no SQL deixaria o NULL de fora.
          OR: [{ readyHow: null }, { readyHow: 'KITCHEN' }],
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
    rules: SnapshotRules,
    qualityIndex: QualityIndex,
    profiles: Map<string, EffectiveQualityProfile>,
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
    const units = stopUnits(
      orderItems.map((item) => item.quantity),
      row.items,
    );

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

    const ready = this.readyOf(row, kitchen, now, notes, rules);
    if (ready.readyAt === null) missing.push(`stop:${row.id}:readyAt`);

    const resolved = resolveStopQuality(
      orderItems.map((item) => ({
        productId: item.productId,
        categoryId: item.product.categoryId ?? null,
      })),
      qualityIndex,
    );
    for (const profile of resolved.profiles) {
      profiles.set(profile.id, profile);
    }

    return {
      id: row.id,
      status: row.status === 'ASSIGNED' ? 'ASSIGNED' : 'PENDING',
      version: row.version,
      pinnedCourierId:
        row.status === 'ASSIGNED' && row.courierId ? row.courierId : null,
      orderId: row.orderId,
      position: { lat: row.latitude, lng: row.longitude },
      readyAt: ready.readyAt,
      readyBasis: ready.basis,
      forecastExpired: ready.forecastExpired,
      readyAtP80: ready.readyAtP80,
      promisedAt: promise ? promise.toISOString() : null,
      units,
      categoryIds,
      quality: resolved.quality,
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
    rules: SnapshotRules,
  ): {
    readyAt: string | null;
    basis: ReadyBasis;
    forecastExpired: boolean;
    readyAtP80: string | null;
  } {
    const tickets = row.order?.kitchenTickets ?? [];
    const orderItems = row.order?.items ?? [];

    /*
     * PRONTO E O QUE O DESPACHO ACEITA (8.2, V3-AI04 item 3). Havia duas
     * perguntas: a Sinapse olhava as comandas e o despacho o `Order.status`.
     * Agora "observado" exige as DUAS: o predicado unico do despacho
     * (`departureEligibility`: pedido READY/DELIVERED) libera a parada e as
     * comandas dao a hora. Sem pedido (balcao/telefone) nao ha fato de
     * cozinha nenhum: continua desconhecido — o despacho manual pode leva-la,
     * a Sinapse nao afirma "pronto" sem ter visto.
     */
    const status = row.order?.status;
    const cleared =
      row.orderId !== null &&
      departureEligibility(
        {
          orderId: row.orderId,
          // `undefined` so quando a leitura nao trouxe o status: a leniencia
          // do despacho para o pedido que nao apareceu.
          orderStatus: status ?? undefined,
          channelLink: row.order?.channelLink ?? null,
          notBefore: null,
        },
        now,
      ) === null;
    const ticketsDone =
      tickets.length > 0 &&
      tickets.every((t) => t.status === 'READY' || t.status === 'DELIVERED');

    if (cleared && !ticketsDone && status != null) {
      // O pedido esta PRONTO para o despacho, mas nenhuma comanda diz quando:
      // pronto sem hora nao e "agora" — fica desconhecido, dito.
      notes.push(
        'pedido PRONTO para o despacho sem hora de comanda: prontidao sem hora',
      );
      return {
        readyAt: null,
        basis: 'unknown',
        forecastExpired: false,
        readyAtP80: null,
      };
    }
    if (!cleared && ticketsDone) {
      notes.push(
        'comandas prontas, mas o pedido ainda nao esta PRONTO para o despacho (Order.status): previsao, nao fato',
      );
    }

    // FATO: o despacho libera e toda comanda do pedido ja saiu da cozinha.
    if (cleared && ticketsDone) {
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
          forecastExpired: false,
          readyAtP80: null,
        };
      }
      notes.push(
        'comandas prontas sem hora registrada: prontidao desconhecida',
      );
      return {
        readyAt: null,
        basis: 'unknown',
        forecastExpired: false,
        readyAtP80: null,
      };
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
      return {
        readyAt: null,
        basis: 'unknown',
        forecastExpired: false,
        readyAtP80: null,
      };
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
        parallelism: rules.stationParallelism,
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
      config: { fallbackMinutes: rules.prepFallbackMinutes, quantileP80: true },
    });
    notes.push(
      `previsao de preparo: base ${forecast.basis}`,
      ...forecast.notes,
    );

    // Comanda ainda em preparo nao esta pronta, mesmo com a previsao vencida.
    const forecastMs = Date.parse(forecast.readyAtP50);
    const readyMs = ceilToMinute(Math.max(forecastMs, now.getTime()));
    const forecastExpired = forecastMs < now.getTime();
    if (forecastExpired) {
      notes.push('previsao de preparo vencida; comanda ainda em preparo');
    }
    return {
      readyAt: new Date(readyMs).toISOString(),
      basis: 'forecast',
      forecastExpired,
      // A faixa como a previsao a deu (sem o piso do "agora"): e contra ela
      // que o resultado (8.8) confere a cobertura do P80.
      readyAtP80: forecast.readyAtP80,
    };
  }

  // ----------------------------------------------------------------- matriz

  /**
   * A MATRIZ DO RETRATO. Com o roteirizador ligado (8.6), as celulas que o
   * cache do adaptador ja tem entram rotuladas (`mergeProviderBlocks`: o
   * `null` do provedor fica sem rota), as pernas loja->parada gravadas entram
   * por baixo delas e o resto e estimativa ROTULADA. O adaptador atualiza o
   * cache em segundo plano; esta leitura nunca espera a rede.
   */
  private buildMatrix(
    tenantId: string,
    branchId: string,
    origin: LatLng,
    stops: ArrivalStopSnapshot[],
    now: Date,
    notes: string[],
    rules: SnapshotRules,
  ): { matrix: DirectionalMatrix; provider: MatrixProviderState } {
    const points = [origin, ...stops.map((s) => s.position)];
    const estimate = fromHaversineEstimate(points, {
      speedKmh: rules.estimateSpeedKmh,
      detourFactor: MATRIX_ESTIMATE_DETOUR_FACTOR,
      computedAt: now.toISOString(),
    });
    const view = this.matrixProvider?.view(tenantId, branchId, points, {
      provider: rules.matrixProvider,
      dailyElementBudget: rules.matrixDailyElementBudget,
    }) ?? { blocks: [], state: matrixDisabled('BRANCH') };
    if (view.state.status !== 'DISABLED') {
      const legBlocks: ProviderMatrixBlock[] = [];
      stops.forEach((stop, index) => {
        if (!stop.providerLeg) return;
        legBlocks.push({
          sources: [0],
          destinations: [index + 1],
          durations: [[stop.providerLeg.durationSec]],
          distances: [[stop.providerLeg.meters]],
        });
      });
      const matrix = mergeProviderBlocks(estimate, [
        ...legBlocks,
        ...view.blocks,
      ]);
      notes.push(
        `matriz: roteirizador ${view.state.status} (perfil carro; para a moto e estimativa); ${matrix.quality.estimatedArcs} arco(s) estimado(s) em linha reta (${rules.estimateSpeedKmh} km/h x ${MATRIX_ESTIMATE_DETOUR_FACTOR}), ${matrix.quality.unreachableArcs ?? 0} sem rota`,
      );
      return { matrix, provider: view.state };
    }
    return {
      matrix: this.legacyMatrix(estimate, stops, now, notes, rules),
      provider: view.state,
    };
  }

  /** A matriz de antes de 8.6: estimativa com as pernas loja->parada gravadas. */
  private legacyMatrix(
    estimate: DirectionalMatrix,
    stops: ArrivalStopSnapshot[],
    now: Date,
    notes: string[],
    rules: SnapshotRules,
  ): DirectionalMatrix {
    const withLeg = stops.filter((s) => s.providerLeg !== null);
    if (withLeg.length === 0) {
      notes.push(
        `matriz: estimativa geodesica (${rules.estimateSpeedKmh} km/h x ${MATRIX_ESTIMATE_DETOUR_FACTOR}); roteirizador desligado nesta filial`,
      );
      return estimate;
    }
    const size = estimate.size;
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
