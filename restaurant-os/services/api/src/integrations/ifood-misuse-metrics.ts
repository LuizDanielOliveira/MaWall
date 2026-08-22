/**
 * METRICAS DE USO INDEVIDO DA API DO IFOOD — nucleo puro.
 *
 * A politica do parceiro pune a integracao (e nao a loja) por comportamento
 * medido nas ULTIMAS 24 H. O que ela mede, e o que este gravador espelha do
 * nosso lado para avisar ANTES do bloqueio:
 * - taxa de erro por endpoint: >2% em /orders/{id}, /confirm,
 *   /requestCancellation, /merchants e /interruptions; >1% em
 *   /events:polling e /merchants/{id}/status;
 * - ACK de eventos abaixo de 95% (e 100 strikes de ack = 5 min bloqueado);
 * - o MESMO pedido lido mais de 10 vezes;
 * - polling mais rapido que 30 s;
 * - aplicativo inativo por 90 dias.
 *
 * Nada aqui conhece Nest, Prisma, Redis ou relogio proprio: `nowMs` entra
 * por parametro em tudo, para o spec fixar o tempo. O lado com efeito
 * colateral (injecao, espelho entre processos, alerta) mora em
 * `ifood-misuse-metrics.service.ts`.
 *
 * A CONTAGEM E POR RESPOSTA DO PARCEIRO, como a do proprio iFood: falha de
 * transporte (timeout, socket cortado, rejeicao pre-flight do limiter) nao
 * entra na taxa de erro — o parceiro nao serviu essa resposta e nao a conta.
 * Ela fica em `transportFailures`, separada, porque e diagnostico nosso.
 */

export type IfoodEndpointFamily =
  | 'polling'
  | 'ack'
  | 'order-detail'
  | 'confirm'
  | 'startPreparation'
  | 'readyToPickup'
  | 'dispatch'
  | 'requestCancellation'
  | 'merchants'
  | 'merchant-status'
  | 'interruptions'
  | 'catalog'
  | 'financial'
  | 'other';

export const IFOOD_ENDPOINT_FAMILIES: readonly IfoodEndpointFamily[] = [
  'polling',
  'ack',
  'order-detail',
  'confirm',
  'startPreparation',
  'readyToPickup',
  'dispatch',
  'requestCancellation',
  'merchants',
  'merchant-status',
  'interruptions',
  'catalog',
  'financial',
  'other',
];

/**
 * Limiares da politica, num lugar so. Quem ler a tela ou o alerta precisa
 * encontrar o numero AQUI, nao espalhado por ifs.
 *
 * `errorRatePctByFamily`: familia ausente = a politica nao mede taxa ali (a
 * taxa ainda e calculada e exibida, mas nunca vira violacao).
 * `minRequestsForErrorRate`: abaixo disto a taxa nao e significativa — um
 * unico 4xx numa conexao recem-ligada seria "100% de erro".
 * `minEventsForAckRatio`: o ack e assincrono (diario de comandos), entao os
 * eventos do ULTIMO polling ainda nao confirmados nao podem virar violacao.
 * `pollingFastIntervalsTolerated`: ZERO desde 22/08/2026. A tolerancia de 2
 * existia para o "Sincronizar agora" logo apos o polling agendado — mas esse
 * botao agora AGENDA a execucao para `ultimo polling + 30 s` em vez de
 * disparar um GET dentro da janela (integration-sync `start`), e a
 * retentativa do run falho tem piso de 30 s. Nao sobrou intervalo curto
 * legitimo: o primeiro ja e a violacao que o parceiro contaria.
 */
export const IFOOD_MISUSE_THRESHOLDS = {
  windowMs: 24 * 60 * 60 * 1_000,
  errorRatePctByFamily: {
    polling: 1,
    'merchant-status': 1,
    'order-detail': 2,
    confirm: 2,
    requestCancellation: 2,
    merchants: 2,
    interruptions: 2,
  } as Partial<Record<IfoodEndpointFamily, number>>,
  minRequestsForErrorRate: 20,
  ackRatioMinPct: 95,
  minEventsForAckRatio: 20,
  orderDetailMaxReads: 10,
  pollingMinIntervalMs: 30_000,
  pollingFastIntervalsTolerated: 0,
  inactivityMs: 90 * 24 * 60 * 60 * 1_000,
  /** Teto de amostras por conexao: acima disto as mais antigas caem. */
  maxSamplesPerConnection: 100_000,
} as const;

export type IfoodMisuseThresholds = typeof IFOOD_MISUSE_THRESHOLDS;

/**
 * Uma chamada ao parceiro, ja classificada. `status: 0` = nao respondeu.
 *
 * Compacta de proposito (contagens, nunca a lista de ids): e o que atravessa
 * o espelho entre processos a cada flush, e a lista de ids de 24 h de
 * polling multiplicaria o payload por dez sem mudar nenhum veredito.
 */
export type IfoodRequestSample = {
  atMs: number;
  family: IfoodEndpointFamily;
  status: number;
  orderId: string | null;
  /** Quantos eventos este polling ENTREGOU (2xx com lista). */
  eventsReceived: number | null;
  /** Quantos deles ja tinham sido entregues antes (strike de ack). */
  redeliveredEvents: number | null;
  /** Quantos ids este ack CONFIRMOU (2xx). */
  ackedEvents: number | null;
};

export type IfoodRequestObservation = {
  connectionId: string;
  method: string;
  url: string;
  /** 0 quando o transporte falhou antes de uma resposta do parceiro. */
  status: number;
  requestBody?: string | null;
  responseBody?: unknown;
  atMs?: number;
};

/**
 * O que o adapter enxerga do gravador: so `record`. Token de injecao
 * opcional — o spec constroi `new IfoodAdapter(secrets, transport)` sem ele
 * e nada muda; com ele, cada resposta do parceiro vira amostra.
 */
export interface IfoodMisuseMetricsSink {
  record(observation: IfoodRequestObservation): void;
}

export const IFOOD_MISUSE_METRICS = Symbol('IFOOD_MISUSE_METRICS');

export type IfoodFamilyStats = {
  requests: number;
  ok: number;
  errors4xx: number;
  errors5xx: number;
  status401: number;
  status404: number;
  status429: number;
  transportFailures: number;
  /** `null` quando nao houve resposta do parceiro na janela. */
  errorRatePct: number | null;
  /** `null` = a politica nao mede taxa nesta familia. */
  thresholdPct: number | null;
  violated: boolean;
};

export type IfoodMisuseViolation =
  | {
      type: 'ERROR_RATE_ENDPOINT';
      family: IfoodEndpointFamily;
      ratePct: number;
      thresholdPct: number;
      requests: number;
      errors: number;
    }
  | {
      type: 'ACK_RATIO_LOW';
      ratioPct: number;
      thresholdPct: number;
      received: number;
      acknowledged: number;
    }
  | {
      type: 'ORDER_DETAIL_OVERREAD';
      orders: number;
      maxReads: number;
      limit: number;
    }
  | {
      type: 'POLLING_TOO_FAST';
      minIntervalMs: number;
      limitMs: number;
      fastIntervals: number;
    }
  | {
      type: 'INACTIVITY';
      lastActivityAtMs: number | null;
      limitMs: number;
    };

export type IfoodMisuseViolationType = IfoodMisuseViolation['type'];

export const IFOOD_MISUSE_VIOLATION_TYPES: readonly IfoodMisuseViolationType[] =
  [
    'ERROR_RATE_ENDPOINT',
    'ACK_RATIO_LOW',
    'ORDER_DETAIL_OVERREAD',
    'POLLING_TOO_FAST',
    'INACTIVITY',
  ];

export type IfoodMisuseSnapshot = {
  connectionId: string;
  observedAtMs: number;
  windowMs: number;
  /** Houve ao menos uma chamada na janela. Sem amostra, tudo abaixo e zero. */
  sampled: boolean;
  firstSampleAtMs: number | null;
  lastActivityAtMs: number | null;
  totals: {
    requests: number;
    errors4xx: number;
    errors5xx: number;
    transportFailures: number;
  };
  families: Record<IfoodEndpointFamily, IfoodFamilyStats>;
  ack: {
    eventsReceived: number;
    eventsAcknowledged: number;
    /** `null` sem evento recebido; limitado a 100 (ack repetido nao passa). */
    ratioPct: number | null;
    /** Evento que voltou no polling depois de ja ter sido entregue: o strike. */
    redeliveredEvents: number;
  };
  orderDetail: {
    orders: number;
    reads: number;
    overReadOrders: number;
    maxReadsPerOrder: number;
    topOrders: Array<{ orderId: string; reads: number }>;
  };
  polling: {
    requests: number;
    lastAtMs: number | null;
    /** Entre pollings consecutivos que o parceiro respondeu (401 fora). */
    minIntervalMs: number | null;
    fastIntervals: number;
  };
  violations: IfoodMisuseViolation[];
  thresholds: {
    errorRatePctByFamily: Partial<Record<IfoodEndpointFamily, number>>;
    minRequestsForErrorRate: number;
    ackRatioMinPct: number;
    minEventsForAckRatio: number;
    orderDetailMaxReads: number;
    pollingMinIntervalMs: number;
    pollingFastIntervalsTolerated: number;
    inactivityMs: number;
  };
};

const ORDER_ACTION_FAMILIES: Record<string, IfoodEndpointFamily> = {
  confirm: 'confirm',
  startPreparation: 'startPreparation',
  readyToPickup: 'readyToPickup',
  dispatch: 'dispatch',
  requestCancellation: 'requestCancellation',
};

/**
 * URL -> familia da politica. Recebe a URL COMPLETA ou so o caminho; query
 * string e ignorada. Nunca lanca: o que nao reconhece e `other`.
 *
 * `orderId` so sai no DETALHE (`GET /order/v1.0/orders/{id}` sem sufixo):
 * e a unica leitura que a politica conta por pedido.
 */
export function classifyIfoodEndpoint(
  method: string,
  url: string,
): { family: IfoodEndpointFamily; orderId: string | null } {
  const path = pathOf(url);
  const segments = path.split('/').filter(Boolean);
  const verb = method.toUpperCase();

  if (path === '/events/v1.0/events:polling') {
    return { family: 'polling', orderId: null };
  }
  if (path === '/events/v1.0/events/acknowledgment') {
    return { family: 'ack', orderId: null };
  }
  if (segments[0] === 'order' && segments[2] === 'orders' && segments[3]) {
    const orderId = safeDecode(segments[3]);
    if (segments.length === 4) {
      return verb === 'GET'
        ? { family: 'order-detail', orderId }
        : { family: 'other', orderId: null };
    }
    const action = segments[4];
    if (segments.length === 5 && action && ORDER_ACTION_FAMILIES[action]) {
      return { family: ORDER_ACTION_FAMILIES[action], orderId: null };
    }
    return { family: 'other', orderId: null };
  }
  if (segments[0] === 'merchant' && segments[2] === 'merchants') {
    const sub = segments[4];
    if (sub === 'status') return { family: 'merchant-status', orderId: null };
    if (sub === 'interruptions') {
      return { family: 'interruptions', orderId: null };
    }
    return { family: 'merchants', orderId: null };
  }
  if (segments[0] === 'catalog') return { family: 'catalog', orderId: null };
  if (segments[0] === 'financial') {
    return { family: 'financial', orderId: null };
  }
  return { family: 'other', orderId: null };
}

/**
 * Observacao crua do transporte -> amostra. Le o corpo da RESPOSTA do polling
 * (lista de eventos) e o corpo da REQUISICAO do ack (lista de `{id}`) para o
 * ACK ratio; tudo tolerante a corpo estranho, porque a amostra nunca pode
 * derrubar a chamada que ela observa.
 */
export function toIfoodRequestSample(
  observation: IfoodRequestObservation,
  nowMs: number,
  /** Marca os ids entregues e devolve quantos ja eram conhecidos. */
  markDelivered: (eventIds: string[], atMs: number) => number = () => 0,
): IfoodRequestSample {
  const { family, orderId } = classifyIfoodEndpoint(
    observation.method,
    observation.url,
  );
  const status = Number.isFinite(observation.status)
    ? Math.max(0, Math.trunc(observation.status))
    : 0;
  const ok = status >= 200 && status < 300;
  const atMs =
    typeof observation.atMs === 'number' && Number.isFinite(observation.atMs)
      ? observation.atMs
      : nowMs;
  let eventsReceived: number | null = null;
  let redeliveredEvents: number | null = null;
  let ackedEvents: number | null = null;
  if (family === 'polling' && ok) {
    const eventIds = polledEventIds(observation.responseBody);
    eventsReceived = eventIds.length;
    redeliveredEvents = eventIds.length ? markDelivered(eventIds, atMs) : 0;
  }
  if (family === 'ack' && ok) {
    ackedEvents = countAckIds(observation.requestBody);
  }
  return {
    atMs,
    family,
    status,
    orderId,
    eventsReceived,
    redeliveredEvents,
    ackedEvents,
  };
}

function polledEventIds(body: unknown): string[] {
  if (!Array.isArray(body)) return [];
  const ids: string[] = [];
  for (const entry of body) {
    const id =
      entry && typeof entry === 'object' && !Array.isArray(entry)
        ? (entry as { id?: unknown }).id
        : null;
    if (typeof id === 'string' && id !== '') ids.push(id);
  }
  return ids;
}

/**
 * Janela deslizante de 24 h por conexao, em memoria.
 *
 * Amostra por chamada (nao bucket): o que a politica pergunta — "o mesmo
 * pedido mais de 10 vezes", "intervalo entre pollings" — precisa do evento
 * individual, e o volume (um polling a cada 30 s + detalhes) cabe folgado.
 */
export class IfoodMisuseMetricsRecorder {
  private readonly samples = new Map<string, IfoodRequestSample[]>();
  /** Ids de evento entregues por conexao, com o instante, para o strike. */
  private readonly deliveredEvents = new Map<string, Map<string, number>>();

  constructor(
    private readonly thresholds: IfoodMisuseThresholds = IFOOD_MISUSE_THRESHOLDS,
  ) {}

  record(observation: IfoodRequestObservation, nowMs = Date.now()) {
    const connectionId = observation.connectionId;
    if (!connectionId) return;
    const sample = toIfoodRequestSample(observation, nowMs, (ids, atMs) =>
      this.markDelivered(connectionId, ids, atMs),
    );
    this.push(connectionId, sample, nowMs);
  }

  /** Entrada de amostras ja prontas (espelho de outro processo). */
  ingest(
    connectionId: string,
    samples: readonly IfoodRequestSample[],
    nowMs = Date.now(),
  ) {
    for (const sample of samples) this.push(connectionId, sample, nowMs);
  }

  connectionIds(): string[] {
    return [...this.samples.keys()].sort();
  }

  /** Amostras vivas da conexao, em ordem de tempo. Copia: nunca o array vivo. */
  exportSamples(
    connectionId: string,
    nowMs = Date.now(),
  ): IfoodRequestSample[] {
    return this.prune(connectionId, nowMs).map((sample) => ({ ...sample }));
  }

  snapshot(connectionId: string, nowMs = Date.now()): IfoodMisuseSnapshot {
    const list = this.prune(connectionId, nowMs);
    return computeIfoodMisuseSnapshot(
      connectionId,
      list,
      nowMs,
      this.thresholds,
    );
  }

  clear(connectionId?: string) {
    if (connectionId === undefined) {
      this.samples.clear();
      this.deliveredEvents.clear();
    } else {
      this.samples.delete(connectionId);
      this.deliveredEvents.delete(connectionId);
    }
  }

  private markDelivered(connectionId: string, ids: string[], atMs: number) {
    const seen =
      this.deliveredEvents.get(connectionId) ?? new Map<string, number>();
    const floor = atMs - this.thresholds.windowMs;
    let redelivered = 0;
    for (const id of ids) {
      const last = seen.get(id);
      if (last !== undefined && last >= floor) redelivered += 1;
      seen.set(id, atMs);
    }
    // Varredura ocasional: o mapa cresce com os eventos de 24 h e so isso.
    if (seen.size > 5_000) {
      for (const [id, last] of seen) if (last < floor) seen.delete(id);
    }
    this.deliveredEvents.set(connectionId, seen);
    return redelivered;
  }

  private push(
    connectionId: string,
    sample: IfoodRequestSample,
    nowMs: number,
  ) {
    const list = this.samples.get(connectionId) ?? [];
    // Ordem por tempo mesmo quando uma amostra chega atrasada (espelho de
    // outro processo): o intervalo de polling depende da sequencia real.
    if (list.length > 0 && list[list.length - 1].atMs > sample.atMs) {
      let index = list.length - 1;
      while (index > 0 && list[index - 1].atMs > sample.atMs) index -= 1;
      list.splice(index, 0, sample);
    } else {
      list.push(sample);
    }
    this.samples.set(connectionId, list);
    this.prune(connectionId, nowMs);
  }

  private prune(connectionId: string, nowMs: number): IfoodRequestSample[] {
    const list = this.samples.get(connectionId);
    if (!list) return [];
    const floor = nowMs - this.thresholds.windowMs;
    let drop = 0;
    while (drop < list.length && list[drop].atMs < floor) drop += 1;
    if (drop > 0) list.splice(0, drop);
    const excess = list.length - this.thresholds.maxSamplesPerConnection;
    if (excess > 0) list.splice(0, excess);
    if (list.length === 0) this.samples.delete(connectionId);
    return list;
  }
}

function emptyFamilyStats(thresholdPct: number | null): IfoodFamilyStats {
  return {
    requests: 0,
    ok: 0,
    errors4xx: 0,
    errors5xx: 0,
    status401: 0,
    status404: 0,
    status429: 0,
    transportFailures: 0,
    errorRatePct: null,
    thresholdPct,
    violated: false,
  };
}

/**
 * O calculo, separado do armazenamento: o servico que mescla processos
 * chama isto sobre a uniao das amostras.
 *
 * As amostras DEVEM estar dentro da janela e em ordem de tempo.
 */
export function computeIfoodMisuseSnapshot(
  connectionId: string,
  samples: readonly IfoodRequestSample[],
  nowMs: number,
  thresholds: IfoodMisuseThresholds = IFOOD_MISUSE_THRESHOLDS,
): IfoodMisuseSnapshot {
  const families = {} as Record<IfoodEndpointFamily, IfoodFamilyStats>;
  for (const family of IFOOD_ENDPOINT_FAMILIES) {
    families[family] = emptyFamilyStats(
      thresholds.errorRatePctByFamily[family] ?? null,
    );
  }
  const totals = {
    requests: 0,
    errors4xx: 0,
    errors5xx: 0,
    transportFailures: 0,
  };
  let eventsReceived = 0;
  let eventsAcknowledged = 0;
  let redeliveredEvents = 0;
  const readsByOrder = new Map<string, number>();
  let pollingRequests = 0;
  let lastPollingAtMs: number | null = null;
  let lastAnsweredPollingAtMs: number | null = null;
  let minIntervalMs: number | null = null;
  let fastIntervals = 0;
  let firstSampleAtMs: number | null = null;
  let lastActivityAtMs: number | null = null;

  for (const sample of samples) {
    const stats = families[sample.family] ?? families.other;
    totals.requests += 1;
    stats.requests += 1;
    if (firstSampleAtMs === null || sample.atMs < firstSampleAtMs) {
      firstSampleAtMs = sample.atMs;
    }
    if (lastActivityAtMs === null || sample.atMs > lastActivityAtMs) {
      lastActivityAtMs = sample.atMs;
    }
    if (sample.status === 0) {
      stats.transportFailures += 1;
      totals.transportFailures += 1;
    } else if (sample.status >= 500) {
      stats.errors5xx += 1;
      totals.errors5xx += 1;
    } else if (sample.status >= 400) {
      stats.errors4xx += 1;
      totals.errors4xx += 1;
      if (sample.status === 401) stats.status401 += 1;
      if (sample.status === 404) stats.status404 += 1;
      if (sample.status === 429) stats.status429 += 1;
    } else {
      stats.ok += 1;
    }

    if (sample.family === 'polling') {
      pollingRequests += 1;
      lastPollingAtMs = sample.atMs;
      // 401 e o token revogado: o adapter repolla na hora com token novo, e
      // esse par nao e "polling rapido demais" — e UMA leitura com retry.
      if (sample.status !== 401 && sample.status !== 0) {
        if (lastAnsweredPollingAtMs !== null) {
          const interval = sample.atMs - lastAnsweredPollingAtMs;
          if (minIntervalMs === null || interval < minIntervalMs) {
            minIntervalMs = interval;
          }
          if (interval < thresholds.pollingMinIntervalMs) fastIntervals += 1;
        }
        lastAnsweredPollingAtMs = sample.atMs;
      }
      if (sample.eventsReceived) eventsReceived += sample.eventsReceived;
      if (sample.redeliveredEvents) {
        redeliveredEvents += sample.redeliveredEvents;
      }
    } else if (sample.family === 'ack') {
      if (sample.ackedEvents) eventsAcknowledged += sample.ackedEvents;
    } else if (sample.family === 'order-detail' && sample.orderId) {
      readsByOrder.set(
        sample.orderId,
        (readsByOrder.get(sample.orderId) ?? 0) + 1,
      );
    }
  }

  const violations: IfoodMisuseViolation[] = [];

  for (const family of IFOOD_ENDPOINT_FAMILIES) {
    const stats = families[family];
    const answered = stats.requests - stats.transportFailures;
    const errors = stats.errors4xx + stats.errors5xx;
    stats.errorRatePct =
      answered > 0 ? round2((errors / answered) * 100) : null;
    if (
      stats.thresholdPct !== null &&
      stats.errorRatePct !== null &&
      answered >= thresholds.minRequestsForErrorRate &&
      stats.errorRatePct > stats.thresholdPct
    ) {
      stats.violated = true;
      violations.push({
        type: 'ERROR_RATE_ENDPOINT',
        family,
        ratePct: stats.errorRatePct,
        thresholdPct: stats.thresholdPct,
        requests: answered,
        errors,
      });
    }
  }

  const ackRatioPct =
    eventsReceived > 0
      ? round2(Math.min(100, (eventsAcknowledged / eventsReceived) * 100))
      : null;
  if (
    ackRatioPct !== null &&
    eventsReceived >= thresholds.minEventsForAckRatio &&
    ackRatioPct < thresholds.ackRatioMinPct
  ) {
    violations.push({
      type: 'ACK_RATIO_LOW',
      ratioPct: ackRatioPct,
      thresholdPct: thresholds.ackRatioMinPct,
      received: eventsReceived,
      acknowledged: eventsAcknowledged,
    });
  }

  let reads = 0;
  let maxReadsPerOrder = 0;
  let overReadOrders = 0;
  const ranked: Array<{ orderId: string; reads: number }> = [];
  for (const [orderId, count] of readsByOrder) {
    reads += count;
    if (count > maxReadsPerOrder) maxReadsPerOrder = count;
    if (count > thresholds.orderDetailMaxReads) overReadOrders += 1;
    ranked.push({ orderId, reads: count });
  }
  ranked.sort(
    (left, right) =>
      right.reads - left.reads || left.orderId.localeCompare(right.orderId),
  );
  if (overReadOrders > 0) {
    violations.push({
      type: 'ORDER_DETAIL_OVERREAD',
      orders: overReadOrders,
      maxReads: maxReadsPerOrder,
      limit: thresholds.orderDetailMaxReads,
    });
  }

  if (
    minIntervalMs !== null &&
    fastIntervals > thresholds.pollingFastIntervalsTolerated
  ) {
    violations.push({
      type: 'POLLING_TOO_FAST',
      minIntervalMs,
      limitMs: thresholds.pollingMinIntervalMs,
      fastIntervals,
    });
  }

  if (
    lastActivityAtMs !== null &&
    nowMs - lastActivityAtMs > thresholds.inactivityMs
  ) {
    violations.push({
      type: 'INACTIVITY',
      lastActivityAtMs,
      limitMs: thresholds.inactivityMs,
    });
  }

  return {
    connectionId,
    observedAtMs: nowMs,
    windowMs: thresholds.windowMs,
    sampled: samples.length > 0,
    firstSampleAtMs,
    lastActivityAtMs,
    totals,
    families,
    ack: {
      eventsReceived,
      eventsAcknowledged,
      ratioPct: ackRatioPct,
      redeliveredEvents,
    },
    orderDetail: {
      orders: readsByOrder.size,
      reads,
      overReadOrders,
      maxReadsPerOrder,
      topOrders: ranked.slice(0, 5),
    },
    polling: {
      requests: pollingRequests,
      lastAtMs: lastPollingAtMs,
      minIntervalMs,
      fastIntervals,
    },
    violations,
    thresholds: {
      errorRatePctByFamily: { ...thresholds.errorRatePctByFamily },
      minRequestsForErrorRate: thresholds.minRequestsForErrorRate,
      ackRatioMinPct: thresholds.ackRatioMinPct,
      minEventsForAckRatio: thresholds.minEventsForAckRatio,
      orderDetailMaxReads: thresholds.orderDetailMaxReads,
      pollingMinIntervalMs: thresholds.pollingMinIntervalMs,
      pollingFastIntervalsTolerated: thresholds.pollingFastIntervalsTolerated,
      inactivityMs: thresholds.inactivityMs,
    },
  };
}

/**
 * Inatividade pelo ULTIMO sinal conhecido fora da janela do gravador.
 *
 * O gravador so sabe o que viu desde que o processo subiu; a conexao parada
 * ha 90 dias nao tem amostra nenhuma. Quem tem o `lastSuccessfulSyncAt` do
 * banco chama isto para completar o veredito. Devolve o snapshot intacto
 * quando ja ha amostra (a amostra e a verdade mais recente).
 */
export function withInactivityFallback(
  snapshot: IfoodMisuseSnapshot,
  lastKnownActivityAtMs: number | null,
  thresholds: IfoodMisuseThresholds = IFOOD_MISUSE_THRESHOLDS,
): IfoodMisuseSnapshot {
  if (snapshot.sampled || lastKnownActivityAtMs === null) return snapshot;
  if (
    snapshot.observedAtMs - lastKnownActivityAtMs <=
    thresholds.inactivityMs
  ) {
    return snapshot;
  }
  return {
    ...snapshot,
    lastActivityAtMs: lastKnownActivityAtMs,
    violations: [
      ...snapshot.violations.filter((entry) => entry.type !== 'INACTIVITY'),
      {
        type: 'INACTIVITY',
        lastActivityAtMs: lastKnownActivityAtMs,
        limitMs: thresholds.inactivityMs,
      },
    ],
  };
}

/**
 * Texto de UMA violacao para o alerta operacional (pt-BR, linguagem do
 * operador). A tela tem os proprios textos traduzidos; este e o do motor de
 * alertas, que escreve direto no banco.
 */
export function describeIfoodMisuseViolation(
  violation: IfoodMisuseViolation,
): string {
  switch (violation.type) {
    case 'ERROR_RATE_ENDPOINT':
      return `taxa de erro de ${violation.ratePct}% em ${violation.family} (limite ${violation.thresholdPct}%, ${violation.errors} de ${violation.requests} chamadas)`;
    case 'ACK_RATIO_LOW':
      return `só ${violation.ratioPct}% dos eventos confirmados (mínimo ${violation.thresholdPct}%: ${violation.acknowledged} de ${violation.received})`;
    case 'ORDER_DETAIL_OVERREAD':
      return `${violation.orders} pedido(s) lido(s) mais de ${violation.limit} vezes (máximo ${violation.maxReads})`;
    case 'POLLING_TOO_FAST':
      return `polling abaixo de ${Math.round(violation.limitMs / 1000)} s (${violation.fastIntervals} vezes; mínimo ${Math.round(violation.minIntervalMs / 1000)} s)`;
    case 'INACTIVITY':
      return `sem uso há mais de ${Math.round(violation.limitMs / 86_400_000)} dias`;
    default:
      return 'violação desconhecida';
  }
}

/**
 * Forma COMPACTA para o espelho entre processos: tupla por amostra
 * `[atMs, familia, status, orderId|0, recebidos|-1, reentregues|-1, ack|-1]`.
 * Um polling a cada 30 s mais os detalhes de um dia cabem em poucas centenas
 * de KB; o objeto com chaves multiplicaria isso.
 */
export function packIfoodRequestSamples(
  samples: readonly IfoodRequestSample[],
): string {
  return JSON.stringify(
    samples.map((sample) => [
      sample.atMs,
      IFOOD_ENDPOINT_FAMILIES.indexOf(sample.family),
      sample.status,
      sample.orderId ?? 0,
      sample.eventsReceived ?? -1,
      sample.redeliveredEvents ?? -1,
      sample.ackedEvents ?? -1,
    ]),
  );
}

/** Tolerante: lixo vira lista vazia, tupla quebrada e pulada. */
export function unpackIfoodRequestSamples(raw: unknown): IfoodRequestSample[] {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: IfoodRequestSample[] = [];
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length < 7) continue;
    const [atMs, familyIndex, status, orderId, received, redelivered, acked] =
      entry as unknown[];
    const family =
      typeof familyIndex === 'number'
        ? IFOOD_ENDPOINT_FAMILIES[familyIndex]
        : undefined;
    if (typeof atMs !== 'number' || !Number.isFinite(atMs) || !family) {
      continue;
    }
    out.push({
      atMs,
      family,
      status: typeof status === 'number' ? status : 0,
      orderId: typeof orderId === 'string' ? orderId : null,
      eventsReceived:
        typeof received === 'number' && received >= 0 ? received : null,
      redeliveredEvents:
        typeof redelivered === 'number' && redelivered >= 0
          ? redelivered
          : null,
      ackedEvents: typeof acked === 'number' && acked >= 0 ? acked : null,
    });
  }
  return out;
}

function countAckIds(body: string | null | undefined): number {
  if (typeof body !== 'string' || !body) return 0;
  try {
    const parsed = JSON.parse(body) as unknown;
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function pathOf(url: string): string {
  const withoutQuery = url.split('?')[0] ?? '';
  const schemeIndex = withoutQuery.indexOf('://');
  if (schemeIndex < 0) {
    return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  }
  const afterHost = withoutQuery.indexOf('/', schemeIndex + 3);
  return afterHost < 0 ? '/' : withoutQuery.slice(afterHost);
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
