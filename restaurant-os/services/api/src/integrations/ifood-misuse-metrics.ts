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
 *
 * 29/08/2026 — A UNIDADE QUE O PARCEIRO MEDE E A APLICACAO, NAO A CONEXAO.
 * A politica de uso indevido pune o APLICATIVO (Client ID): o nivel III
 * bloqueia as APIs para TODOS os merchants integrados por aquele app. Se duas
 * filiais compartilham o mesmo Client ID, cada uma pode aparecer em 0,8%
 * enquanto o total que o iFood soma esta em 1,6% — a tela verde no dia do
 * bloqueio. Por isso existe, alem do retrato por conexao,
 * `computeIfoodApplicationSnapshot`, que avalia os mesmos limiares sobre a
 * UNIAO das amostras das conexoes da mesma aplicacao.
 *
 * O identificador da aplicacao NUNCA e o clientId: ele e credencial (mora no
 * segredo selado, ou em `config.clientId` ao lado dele). O que circula em
 * metrica, log, rota e tela e `ifoodApplicationRef(...)` — uma impressao
 * digital SHA-256 truncada, estavel entre processos e irreversivel.
 */

import { createHash } from 'node:crypto';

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
  | 'other'
  | 'opening-hours'
  | 'token';

/**
 * A ORDEM E FORMATO DE FIO: `packIfoodRequestSamples` grava o INDICE desta
 * lista, e o espelho no Redis sobrevive 25 h a um deploy. Inserir familia no
 * meio faria o processo novo ler as amostras do antigo com a familia trocada
 * durante toda a janela. Familia nova entra NO FIM, sempre.
 */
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
  'opening-hours',
  'token',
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
 *
 * 29/08/2026 — A FAIXA DE AVISO (`*Warn*`). Ate aqui o unico limiar era o da
 * punicao: o alerta chegava JUNTO com o bloqueio, nunca na frente dele.
 * `errorRateWarnPctByFamily` e 70% do limite da politica (0,7% onde o iFood
 * corta em 1%, 1,4% onde corta em 2%) e `ackRatioWarnPct` e 97% (o corte e
 * 95%): passar dali ainda nao e infracao, mas e a hora de olhar.
 *
 * DUAS CONDICOES NAO GANHARAM FAIXA DE AVISO, E DE PROPOSITO:
 * - polling rapido demais: a tolerancia ja e ZERO e a punicao do iFood e por
 *   cadencia acumulada; o primeiro intervalo curto JA e o aviso previo;
 * - releitura de pedido: a politica corta em "mais de 10 vezes o mesmo
 *   pedido" e pune por reincidencia, entao a 11a leitura de UM pedido ja e o
 *   aviso — avisar na 8a so ensinaria a ignorar a lista.
 *
 * `inactivityWarnMs`: 60 dias. O corte da politica (90) era tambem o unico
 * aviso — chegar aos 90 e o bloqueio, nao o alarme.
 *
 * `pollingFailureStreakTolerated` e `tokenFailureStreakTolerated` nao vem da
 * politica de uso indevido, e sim do criterio de homologacao do modulo
 * Shipping ("Alertas para: falhas consecutivas de polling (> 5) ... falta de
 * renovacao de token"). Um token que falha uma vez pode ser rede; duas
 * seguidas significa que a renovacao parou e TODA chamada seguinte sera 401.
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
  errorRateWarnPctByFamily: {
    polling: 0.7,
    'merchant-status': 0.7,
    'order-detail': 1.4,
    confirm: 1.4,
    requestCancellation: 1.4,
    merchants: 1.4,
    interruptions: 1.4,
  } as Partial<Record<IfoodEndpointFamily, number>>,
  minRequestsForErrorRate: 20,
  ackRatioMinPct: 95,
  ackRatioWarnPct: 97,
  minEventsForAckRatio: 20,
  orderDetailMaxReads: 10,
  pollingMinIntervalMs: 30_000,
  pollingFastIntervalsTolerated: 0,
  pollingFailureStreakTolerated: 5,
  tokenFailureStreakTolerated: 1,
  inactivityMs: 90 * 24 * 60 * 60 * 1_000,
  inactivityWarnMs: 60 * 24 * 60 * 60 * 1_000,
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
  /**
   * 400 e 403 saem do balde generico desde 29/08/2026: a politica NOMEIA as
   * duas como infracoes distintas ("enviar requisicoes com formato invalido"
   * e "consultar merchants nao autorizados"). Quem recebe o e-mail do iFood
   * precisa saber QUAL das duas, e `errors4xx` sozinho nao diz.
   */
  status400: number;
  status401: number;
  status403: number;
  status404: number;
  status429: number;
  transportFailures: number;
  /** `null` quando nao houve resposta do parceiro na janela. */
  errorRatePct: number | null;
  /** `null` = a politica nao mede taxa nesta familia. */
  thresholdPct: number | null;
  /** Faixa de aviso (70% do limite); `null` onde nao ha limite. */
  warnThresholdPct: number | null;
  violated: boolean;
  /** Passou do aviso mas ainda nao do limite. */
  warned: boolean;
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

/**
 * AVISO: ainda NAO e infracao. Chega antes do limite da politica (ou vem de
 * um criterio de homologacao que nao e a politica de uso indevido), e por
 * isso mora numa lista propria — misturar com `violations` faria a tela e o
 * alerta dizerem "fora da politica" para quem ainda esta dentro.
 *
 * `POLLING_FAILURE_STREAK` e `TOKEN_REFRESH_FAILING` sao os dois alertas que
 * o modulo Shipping exige e que nao existiam: o disjuntor por host do
 * transporte tem limiar 5, mas e memoria de processo, por HOST, e nao emite
 * alerta nenhum; e as falhas de token colapsavam num alerta generico de
 * degradacao cuja mensagem nem citava a causa.
 */
export type IfoodMisuseWarning =
  | {
      type: 'ERROR_RATE_NEAR_LIMIT';
      family: IfoodEndpointFamily;
      ratePct: number;
      warnThresholdPct: number;
      thresholdPct: number;
      requests: number;
      errors: number;
    }
  | {
      type: 'ACK_RATIO_NEAR_LIMIT';
      ratioPct: number;
      warnThresholdPct: number;
      thresholdPct: number;
      received: number;
      acknowledged: number;
    }
  | {
      type: 'INACTIVITY_NEAR';
      lastActivityAtMs: number | null;
      warnLimitMs: number;
      limitMs: number;
    }
  | {
      type: 'POLLING_FAILURE_STREAK';
      consecutiveFailures: number;
      limit: number;
      lastStatus: number;
    }
  | {
      type: 'TOKEN_REFRESH_FAILING';
      consecutiveFailures: number;
      failures: number;
      requests: number;
      lastStatus: number;
    };

export type IfoodMisuseWarningType = IfoodMisuseWarning['type'];

export const IFOOD_MISUSE_WARNING_TYPES: readonly IfoodMisuseWarningType[] = [
  'ERROR_RATE_NEAR_LIMIT',
  'ACK_RATIO_NEAR_LIMIT',
  'INACTIVITY_NEAR',
  'POLLING_FAILURE_STREAK',
  'TOKEN_REFRESH_FAILING',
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
    /** Falhas seguidas ATE O FIM da janela (2xx zera). Shipping pede > 5. */
    consecutiveFailures: number;
    /** Maior sequencia de falhas vista na janela. */
    maxConsecutiveFailures: number;
    /** Status da ultima falha de polling; 0 = transporte nao respondeu. */
    lastFailureStatus: number | null;
  };
  /**
   * `POST /authentication/v1.0/oauth/token`. Sem isto a falta de renovacao de
   * token era invisivel: as chamadas ao token caiam na familia `other`,
   * misturadas com tracking e cancellationReasons.
   */
  token: {
    requests: number;
    failures: number;
    consecutiveFailures: number;
    lastFailureStatus: number | null;
    lastSuccessAtMs: number | null;
  };
  violations: IfoodMisuseViolation[];
  warnings: IfoodMisuseWarning[];
  thresholds: {
    errorRatePctByFamily: Partial<Record<IfoodEndpointFamily, number>>;
    errorRateWarnPctByFamily: Partial<Record<IfoodEndpointFamily, number>>;
    minRequestsForErrorRate: number;
    ackRatioMinPct: number;
    ackRatioWarnPct: number;
    minEventsForAckRatio: number;
    orderDetailMaxReads: number;
    pollingMinIntervalMs: number;
    pollingFastIntervalsTolerated: number;
    pollingFailureStreakTolerated: number;
    tokenFailureStreakTolerated: number;
    inactivityMs: number;
    inactivityWarnMs: number;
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
    // 29/08/2026 — `opening-hours` SAIU de `merchants`. A tabela de limites do
    // portal nao lista este endpoint: somado a /merchants, um PUT recusado
    // (turnos sobrepostos -> 400) inflava uma taxa que o iFood corta em 2% e
    // podia acender alerta falso; e o volume de horarios tambem podia diluir
    // e MASCARAR a taxa real de /merchants. Familia propria, sem limiar.
    if (sub === 'opening-hours') {
      return { family: 'opening-hours', orderId: null };
    }
    return { family: 'merchants', orderId: null };
  }
  if (segments[0] === 'catalog') return { family: 'catalog', orderId: null };
  if (segments[0] === 'financial') {
    return { family: 'financial', orderId: null };
  }
  // O token tem familia propria para que a FALTA DE RENOVACAO seja mensuravel
  // (criterio do modulo Shipping); a politica de uso indevido tambem nomeia
  // "tokens invalidos ou expirados (401)" como infracao.
  if (segments[0] === 'authentication') {
    return { family: 'token', orderId: null };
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

function emptyFamilyStats(
  thresholdPct: number | null,
  warnThresholdPct: number | null,
): IfoodFamilyStats {
  return {
    requests: 0,
    ok: 0,
    errors4xx: 0,
    errors5xx: 0,
    status400: 0,
    status401: 0,
    status403: 0,
    status404: 0,
    status429: 0,
    transportFailures: 0,
    errorRatePct: null,
    thresholdPct,
    warnThresholdPct,
    violated: false,
    warned: false,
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
      thresholds.errorRateWarnPctByFamily[family] ?? null,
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
  let pollingFailureStreak = 0;
  let pollingMaxFailureStreak = 0;
  let pollingLastFailureStatus: number | null = null;
  let tokenRequests = 0;
  let tokenFailures = 0;
  let tokenFailureStreak = 0;
  let tokenLastFailureStatus: number | null = null;
  let tokenLastSuccessAtMs: number | null = null;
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
      if (sample.status === 400) stats.status400 += 1;
      if (sample.status === 401) stats.status401 += 1;
      if (sample.status === 403) stats.status403 += 1;
      if (sample.status === 404) stats.status404 += 1;
      if (sample.status === 429) stats.status429 += 1;
    } else {
      stats.ok += 1;
    }
    const failed = sample.status === 0 || sample.status >= 400;

    if (sample.family === 'token') {
      tokenRequests += 1;
      if (failed) {
        tokenFailures += 1;
        tokenFailureStreak += 1;
        tokenLastFailureStatus = sample.status;
      } else {
        tokenFailureStreak = 0;
        tokenLastSuccessAtMs = sample.atMs;
      }
    }

    if (sample.family === 'polling') {
      pollingRequests += 1;
      lastPollingAtMs = sample.atMs;
      // Sequencia de falhas ATE O FIM da janela: 2xx zera. O criterio do
      // Shipping fala de falhas CONSECUTIVAS, nao de total — cinco falhas
      // espalhadas em 24 h e rede ruim, cinco seguidas e a loja sem pedido.
      if (failed) {
        pollingFailureStreak += 1;
        pollingLastFailureStatus = sample.status;
        if (pollingFailureStreak > pollingMaxFailureStreak) {
          pollingMaxFailureStreak = pollingFailureStreak;
        }
      } else {
        pollingFailureStreak = 0;
      }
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
  const warnings: IfoodMisuseWarning[] = [];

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
    } else if (
      stats.warnThresholdPct !== null &&
      stats.thresholdPct !== null &&
      stats.errorRatePct !== null &&
      answered >= thresholds.minRequestsForErrorRate &&
      stats.errorRatePct > stats.warnThresholdPct
    ) {
      // `else if`: passar do limite ja produziu a violacao; repetir como aviso
      // faria a tela listar a mesma taxa duas vezes com dois nomes.
      stats.warned = true;
      warnings.push({
        type: 'ERROR_RATE_NEAR_LIMIT',
        family,
        ratePct: stats.errorRatePct,
        warnThresholdPct: stats.warnThresholdPct,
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
  } else if (
    ackRatioPct !== null &&
    eventsReceived >= thresholds.minEventsForAckRatio &&
    ackRatioPct < thresholds.ackRatioWarnPct
  ) {
    warnings.push({
      type: 'ACK_RATIO_NEAR_LIMIT',
      ratioPct: ackRatioPct,
      warnThresholdPct: thresholds.ackRatioWarnPct,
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
  } else if (
    lastActivityAtMs !== null &&
    nowMs - lastActivityAtMs > thresholds.inactivityWarnMs
  ) {
    warnings.push({
      type: 'INACTIVITY_NEAR',
      lastActivityAtMs,
      warnLimitMs: thresholds.inactivityWarnMs,
      limitMs: thresholds.inactivityMs,
    });
  }

  if (pollingFailureStreak > thresholds.pollingFailureStreakTolerated) {
    warnings.push({
      type: 'POLLING_FAILURE_STREAK',
      consecutiveFailures: pollingFailureStreak,
      limit: thresholds.pollingFailureStreakTolerated,
      lastStatus: pollingLastFailureStatus ?? 0,
    });
  }

  if (tokenFailureStreak > thresholds.tokenFailureStreakTolerated) {
    warnings.push({
      type: 'TOKEN_REFRESH_FAILING',
      consecutiveFailures: tokenFailureStreak,
      failures: tokenFailures,
      requests: tokenRequests,
      lastStatus: tokenLastFailureStatus ?? 0,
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
      consecutiveFailures: pollingFailureStreak,
      maxConsecutiveFailures: pollingMaxFailureStreak,
      lastFailureStatus: pollingLastFailureStatus,
    },
    token: {
      requests: tokenRequests,
      failures: tokenFailures,
      consecutiveFailures: tokenFailureStreak,
      lastFailureStatus: tokenLastFailureStatus,
      lastSuccessAtMs: tokenLastSuccessAtMs,
    },
    violations,
    warnings,
    thresholds: {
      errorRatePctByFamily: { ...thresholds.errorRatePctByFamily },
      errorRateWarnPctByFamily: { ...thresholds.errorRateWarnPctByFamily },
      minRequestsForErrorRate: thresholds.minRequestsForErrorRate,
      ackRatioMinPct: thresholds.ackRatioMinPct,
      ackRatioWarnPct: thresholds.ackRatioWarnPct,
      minEventsForAckRatio: thresholds.minEventsForAckRatio,
      orderDetailMaxReads: thresholds.orderDetailMaxReads,
      pollingMinIntervalMs: thresholds.pollingMinIntervalMs,
      pollingFastIntervalsTolerated: thresholds.pollingFastIntervalsTolerated,
      pollingFailureStreakTolerated: thresholds.pollingFailureStreakTolerated,
      tokenFailureStreakTolerated: thresholds.tokenFailureStreakTolerated,
      inactivityMs: thresholds.inactivityMs,
      inactivityWarnMs: thresholds.inactivityWarnMs,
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
  const idleMs = snapshot.observedAtMs - lastKnownActivityAtMs;
  if (idleMs <= thresholds.inactivityWarnMs) return snapshot;
  if (idleMs <= thresholds.inactivityMs) {
    // 29/08/2026 — a faixa de aviso. Ate aqui o unico sinal saia aos 90 dias,
    // que e o proprio prazo em que o iFood desativa o aplicativo: o alerta
    // chegava junto com o bloqueio. Aos 60 ainda ha um mes para religar.
    return {
      ...snapshot,
      lastActivityAtMs: lastKnownActivityAtMs,
      warnings: [
        ...snapshot.warnings.filter(
          (entry) => entry.type !== 'INACTIVITY_NEAR',
        ),
        {
          type: 'INACTIVITY_NEAR',
          lastActivityAtMs: lastKnownActivityAtMs,
          warnLimitMs: thresholds.inactivityWarnMs,
          limitMs: thresholds.inactivityMs,
        },
      ],
    };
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
    warnings: snapshot.warnings.filter(
      (entry) => entry.type !== 'INACTIVITY_NEAR',
    ),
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

/** O mesmo, para a faixa de aviso: linguagem de quem AINDA pode consertar. */
export function describeIfoodMisuseWarning(
  warning: IfoodMisuseWarning,
): string {
  switch (warning.type) {
    case 'ERROR_RATE_NEAR_LIMIT':
      return `taxa de erro de ${warning.ratePct}% em ${warning.family} se aproximando do limite de ${warning.thresholdPct}% (${warning.errors} de ${warning.requests} chamadas)`;
    case 'ACK_RATIO_NEAR_LIMIT':
      return `${warning.ratioPct}% dos eventos confirmados, perto do mínimo de ${warning.thresholdPct}% (${warning.acknowledged} de ${warning.received})`;
    case 'INACTIVITY_NEAR':
      return `sem uso há mais de ${Math.round(warning.warnLimitMs / 86_400_000)} dias; o iFood desativa aos ${Math.round(warning.limitMs / 86_400_000)}`;
    case 'POLLING_FAILURE_STREAK':
      return `${warning.consecutiveFailures} falhas seguidas no polling (limite ${warning.limit}; última resposta ${warning.lastStatus || 'sem resposta'})`;
    case 'TOKEN_REFRESH_FAILING':
      return `token não renovado: ${warning.consecutiveFailures} falhas seguidas em ${warning.requests} pedidos de token (última resposta ${warning.lastStatus || 'sem resposta'})`;
    default:
      return 'aviso desconhecido';
  }
}

// ---- Agregacao por APLICACAO (Client ID) ---------------------------------

/**
 * Prefixo de dominio da impressao digital. Fixo de proposito: o retrato e
 * montado por processos diferentes (a API serve a rota, o worker faz o
 * polling) e um sal por processo faria a MESMA aplicacao virar duas.
 */
const IFOOD_APPLICATION_FINGERPRINT_DOMAIN = 'restaurant-os:ifood-application:';

/** Aplicacao que nao pode ser identificada (conexao sem credencial ainda). */
export const IFOOD_APPLICATION_REF_UNKNOWN = 'app-desconhecida';

/**
 * Material identificador -> referencia PUBLICAVEL da aplicacao.
 *
 * O clientId do iFood e credencial: ele viaja no corpo do POST /oauth/token
 * junto do clientSecret e mora dentro do segredo selado (ou em
 * `config.clientId`, ao lado dele). Ele NUNCA pode aparecer em metrica, log,
 * rota, tela ou linha de banco — e por isso o que sai daqui e um SHA-256
 * truncado com separador de dominio, irreversivel e estavel.
 *
 * 12 bytes (24 hex) e folga enorme para o numero de aplicacoes que uma conta
 * tem, e o `app-` na frente existe para que ninguem confunda a impressao
 * digital com o proprio identificador do parceiro.
 */
export function ifoodApplicationRef(
  material: string | null | undefined,
): string {
  const trimmed = typeof material === 'string' ? material.trim() : '';
  if (!trimmed) return IFOOD_APPLICATION_REF_UNKNOWN;
  const digest = createHash('sha256')
    .update(`${IFOOD_APPLICATION_FINGERPRINT_DOMAIN}${trimmed}`)
    .digest('hex');
  return `app-${digest.slice(0, 24)}`;
}

/**
 * Material identificador da aplicacao — a ENTRADA de `ifoodApplicationRef`.
 *
 * `config.clientId` e o caminho normal do assistente de conexao. Quando o
 * segredo selado guarda o JSON `{clientId, clientSecret}`, o clientId esta
 * inacessivel sem abrir o cofre, e ali a `secretRef` serve de aproximacao:
 * conexoes que apontam para a MESMA ref selada sao a mesma credencial, e as
 * demais ficam separadas. Esse e o lado seguro do erro — mede-se menos, nunca
 * se inventa um total que nenhum aplicativo tem.
 *
 * O QUE SAI DAQUI E CREDENCIAL e nao pode circular: quem viaja em metrica,
 * log, rota, tela ou linha de banco e sempre `ifoodApplicationRef(...)`.
 *
 * 29/08/2026 — CONSOLIDACAO. Esta funcao existia em TRES copias privadas
 * identicas (`ifood-misuse.controller.ts`, `alerts-engine.service.ts` e
 * `integration-observability.service.ts`). Divergir uma delas faria a serie
 * Prometheus agrupar diferente do alerta operacional e da rota — duas
 * verdades sobre o mesmo aplicativo, sem nada acusando a discordancia. O lugar
 * natural e aqui, coladinha em `ifoodApplicationRef`, que e a unica coisa que
 * consome o retorno.
 *
 * O parametro e tipado ESTRUTURALMENTE (`config: unknown`), e nao com
 * `Prisma.JsonValue`: este nucleo nao conhece Nest, Prisma nem Redis, e
 * `unknown` e a assinatura mais frouxa que serve as tres chamadoras — a
 * controller passava `unknown` e as outras duas `Prisma.JsonValue | null`,
 * que e atribuivel a `unknown`.
 */
export function ifoodApplicationMaterial(connection: {
  config: unknown;
  secretRef: string | null;
}): string | null {
  const config = connection.config;
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const clientId = (config as Record<string, unknown>).clientId;
    if (typeof clientId === 'string' && clientId.trim()) {
      return clientId.trim();
    }
  }
  return connection.secretRef ?? null;
}

export type IfoodApplicationMisuseSnapshot = Omit<
  IfoodMisuseSnapshot,
  'connectionId'
> & {
  applicationRef: string;
  /** Conexoes cujas amostras foram somadas, em ordem. */
  connectionIds: string[];
};

/**
 * O RETRATO QUE O IFOOD ENXERGA. Mesmos limiares, outra unidade: a uniao das
 * amostras de todas as conexoes que compartilham o Client ID.
 *
 * UMA EXCECAO DELIBERADA — `POLLING_TOO_FAST` nao e emitida quando a
 * aplicacao tem mais de uma conexao. Com N conexoes polando a cada 30 s cada,
 * o intervalo da UNIAO e estruturalmente ~30/N s, e isso nao e a infracao que
 * a politica descreve (um laco de polling martelando): o proprio portal
 * recomenda `x-polling-merchants` justamente porque varias lojas por
 * aplicativo e o desenho normal. A cadencia continua sendo julgada por
 * conexao, onde ela significa alguma coisa; os NUMEROS do agregado seguem
 * visiveis em `polling` para quem quiser conferir.
 */
export function computeIfoodApplicationSnapshot(
  applicationRef: string,
  connectionIds: readonly string[],
  samples: readonly IfoodRequestSample[],
  nowMs: number,
  thresholds: IfoodMisuseThresholds = IFOOD_MISUSE_THRESHOLDS,
): IfoodApplicationMisuseSnapshot {
  const base = computeIfoodMisuseSnapshot(
    applicationRef,
    samples,
    nowMs,
    thresholds,
  );
  const ids = [...connectionIds].sort();
  // Campos LISTADOS um a um, e nao `...base`: espalhar carregaria junto o
  // `connectionId` do retrato por conexao, que aqui valeria a referencia da
  // aplicacao — um campo com nome errado numa resposta que vai para a tela.
  return {
    applicationRef,
    connectionIds: ids,
    observedAtMs: base.observedAtMs,
    windowMs: base.windowMs,
    sampled: base.sampled,
    firstSampleAtMs: base.firstSampleAtMs,
    lastActivityAtMs: base.lastActivityAtMs,
    totals: base.totals,
    families: base.families,
    ack: base.ack,
    orderDetail: base.orderDetail,
    polling: base.polling,
    token: base.token,
    violations:
      ids.length > 1
        ? base.violations.filter((entry) => entry.type !== 'POLLING_TOO_FAST')
        : base.violations,
    warnings: base.warnings,
    thresholds: base.thresholds,
  };
}

/**
 * Agrupa amostras por aplicacao. `refOf` traduz conexao -> impressao digital
 * (quem tem banco resolve; quem nao tem cai em `app-desconhecida`).
 *
 * Conexoes sem aplicacao conhecida ficam CADA UMA na sua chave, e nao todas
 * juntas em `app-desconhecida`: somar credenciais possivelmente diferentes
 * inventaria uma taxa que nenhum aplicativo tem.
 */
export function groupIfoodSamplesByApplication(
  bySource: ReadonlyMap<string, readonly IfoodRequestSample[]>,
  refOf: (connectionId: string) => string,
): Map<string, { connectionIds: string[]; samples: IfoodRequestSample[] }> {
  const grouped = new Map<
    string,
    { connectionIds: string[]; samples: IfoodRequestSample[] }
  >();
  for (const [connectionId, samples] of bySource) {
    const ref = refOf(connectionId);
    const key =
      ref === IFOOD_APPLICATION_REF_UNKNOWN
        ? `${IFOOD_APPLICATION_REF_UNKNOWN}:${connectionId}`
        : ref;
    const bucket = grouped.get(key) ?? { connectionIds: [], samples: [] };
    bucket.connectionIds.push(connectionId);
    bucket.samples.push(...samples);
    grouped.set(key, bucket);
  }
  for (const bucket of grouped.values()) {
    bucket.connectionIds.sort();
    bucket.samples.sort((left, right) => left.atMs - right.atMs);
  }
  return grouped;
}

// ---- Resumo diario persistido --------------------------------------------

/**
 * UMA LINHA DO LIVRO DIARIO. A memoria + espelho Redis morrem em ~25 h e o
 * flush SOBRESCREVE a chave do processo: um deploy no meio do dia apaga as
 * 24 h anteriores. Se o iFood mandar e-mail hoje sobre a taxa de ontem, sem
 * isto nao ha o que conferir — e o modulo Shipping ainda exige "manter logs
 * por no minimo 30 dias".
 *
 * A janela do retrato e ROLANTE de 24 h, que e exatamente o que a politica
 * mede; por isso a linha guarda `windowStartAt`/`windowEndAt` alem do `day`,
 * e nao finge ser um fechamento de meia-noite.
 */
export type IfoodUsageDailyRow = {
  /** `YYYY-MM-DD` em UTC do INICIO da janela. */
  day: string;
  applicationRef: string;
  connectionId: string;
  family: IfoodEndpointFamily;
  windowStartAtMs: number;
  windowEndAtMs: number;
  requests: number;
  successes: number;
  status400: number;
  status401: number;
  status403: number;
  status404: number;
  status429: number;
  errors4xx: number;
  errors5xx: number;
  transportFailures: number;
  eventsReceived: number;
  eventsAcknowledged: number;
  redeliveredEvents: number;
  orderDetailMaxReads: number;
  pollingMinIntervalMs: number | null;
};

/** `YYYY-MM-DD` em UTC. Data do parceiro e a nossa: sem fuso, sem discussao. */
export function ifoodUsageDay(atMs: number): string {
  return new Date(atMs).toISOString().slice(0, 10);
}

/**
 * Retrato -> linhas do livro, UMA POR FAMILIA QUE TEVE CHAMADA.
 *
 * As quatro grandezas de CONEXAO (eventos recebidos/confirmados, reentregas,
 * maior releitura de um pedido, menor intervalo de polling) repetem em cada
 * linha da mesma conexao/dia de proposito: a linha e prova para responder um
 * e-mail, e quem a le precisa do quadro inteiro sem uma segunda consulta.
 */
export function toIfoodUsageDailyRows(
  snapshot: IfoodMisuseSnapshot,
  applicationRef: string,
  connectionId: string = snapshot.connectionId,
): IfoodUsageDailyRow[] {
  const windowEndAtMs = snapshot.observedAtMs;
  const windowStartAtMs = windowEndAtMs - snapshot.windowMs;
  const day = ifoodUsageDay(windowStartAtMs);
  const rows: IfoodUsageDailyRow[] = [];
  for (const family of IFOOD_ENDPOINT_FAMILIES) {
    const stats = snapshot.families[family];
    if (!stats || stats.requests === 0) continue;
    rows.push({
      day,
      applicationRef,
      connectionId,
      family,
      windowStartAtMs,
      windowEndAtMs,
      requests: stats.requests,
      successes: stats.ok,
      status400: stats.status400,
      status401: stats.status401,
      status403: stats.status403,
      status404: stats.status404,
      status429: stats.status429,
      errors4xx: stats.errors4xx,
      errors5xx: stats.errors5xx,
      transportFailures: stats.transportFailures,
      eventsReceived: snapshot.ack.eventsReceived,
      eventsAcknowledged: snapshot.ack.eventsAcknowledged,
      redeliveredEvents: snapshot.ack.redeliveredEvents,
      orderDetailMaxReads: snapshot.orderDetail.maxReadsPerOrder,
      pollingMinIntervalMs: snapshot.polling.minIntervalMs,
    });
  }
  return rows;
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
