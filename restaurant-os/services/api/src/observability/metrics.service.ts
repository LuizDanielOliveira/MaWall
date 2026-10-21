import { Injectable } from '@nestjs/common';
import { authSecuritySignals } from '../auth/auth-security-signals';
import {
  IntegrationConnectionStatus,
  ProviderCommandType,
} from '@prisma/client';
import type { BackgroundWorkerLane } from '../background-jobs/background-jobs.types';
import { resolveBuildIdentity } from '../config/build-identity';
import {
  readTenantGuardActions,
  readTenantGuardPassthroughs,
  readTenantGuardViolations,
} from '../database/tenant-guard.extension';
import { readPagSeguroWebhookVerdicts } from '../payments/pagseguro-webhook-authenticity';
import { readPublicPixExposure } from '../payments/public-pix-exposure';
import {
  RUM_APPS,
  RUM_CONNECTIONS,
  RUM_DEVICE_CLASSES,
  RUM_METRICS,
  RUM_ROUTES,
  type RumApp,
  type RumConnection,
  type RumDeviceClass,
  type RumMetric,
  type RumRoute,
} from './rum-sample.dto';

const HTTP_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

/**
 * OS CORTES SAO OS LIMIARES DO CORE WEB VITALS, e nao uma escala bonita.
 *
 * `0.2` e `0.5` sao a fronteira bom/ruim do INP; `2.5` e `4` a do LCP. Um
 * bucket exatamente no limiar e o que permite ler "que fracao dos clientes
 * ficou dentro do SLO" com uma divisao simples, em vez de interpolar um
 * quantil dentro de um bucket largo e chamar o palpite de medida.
 *
 * LCP e INP dividem a MESMA serie (`metric` e rotulo) porque as duas sao tempo
 * em segundos e a faixa util de uma cabe na da outra. CLS nao entra: escore
 * adimensional entre 0 e ~1 num histograma cujo primeiro corte e 50 ms sairia
 * inteiro no bucket de baixo, o que e o mesmo que nao medir.
 */
const RUM_VITAL_BUCKETS_SECONDS = [
  0.05, 0.1, 0.2, 0.3, 0.5, 1, 1.5, 2, 2.5, 3, 4, 6, 10,
];

/** `0.1` e `0.25` sao a fronteira bom/precisa-melhorar/ruim do CLS. */
const RUM_LAYOUT_SHIFT_BUCKETS = [0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 1];

/**
 * Teto por metrica, depois do teto de forma do DTO.
 *
 * Um `lcp` de dez minutos nao e uma pagina lenta: e uma aba que ficou em
 * segundo plano por meia hora, ou um corpo forjado. Cortar em 60 s mantem a
 * soma do histograma util (a media nao vira refem de um outlier) sem perder a
 * amostra — ela continua contada no bucket `+Inf`, que e onde ela pertence.
 */
const RUM_MAX_VITAL_SECONDS = 60;
const RUM_MAX_LAYOUT_SHIFT = 10;
const MAX_INBOX_METRIC_CONSUMERS = 32;
const WORKER_LANES: readonly BackgroundWorkerLane[] = [
  'legacy',
  'critical',
  'outbound',
  'analytics',
];
/**
 * Derivados do enum do schema e ordenados: o conjunto de rotulos precisa ser
 * exaustivo (toda serie sai sempre, inclusive zerada) e estavel entre scrapes.
 * Ler do enum evita que um tipo novo de comando nasca invisivel ao alerta.
 */
const INTEGRATION_CONNECTION_STATUSES = Object.values(
  IntegrationConnectionStatus,
).sort();
const PROVIDER_COMMAND_TYPES = Object.values(ProviderCommandType).sort();

type HttpObservation = {
  method: string;
  route: string;
  statusCode: number;
  durationSeconds: number;
};

type HttpSeries = {
  method: string;
  route: string;
  statusCode: number;
  count: number;
  sum: number;
  buckets: number[];
};

type DependencySeries = {
  ready: 0 | 1;
  durationSeconds: number;
};

type RumHistogramSeries = {
  count: number;
  sum: number;
  buckets: number[];
};

/**
 * UMA AMOSTRA DE CAMPO — o que o navegador de quem estava com fome mediu.
 *
 * Sem tenant, sem filial, sem visitante e sem sessao, pela MESMA regra ja
 * escrita em `PublicQuoteQuotaOutcome`: este `/metrics` e afirmado por teste
 * como livre de identificador de cliente, e uma serie por loja cresceria com o
 * numero de clientes da plataforma. O que separa "esta loja esta lenta" de "o
 * produto esta lento" e o rotulo `route`, nao o nome de ninguem.
 */
export type RumObservation = {
  version?: 1 | 2;
  app: RumApp;
  route: RumRoute;
  metric: RumMetric;
  /** Milissegundos para `lcp`/`inp`; escore adimensional para `cls`. */
  value: number;
  connection: RumConnection;
  device: RumDeviceClass;
};

export type InboxDeliveryOutcome =
  'processed' | 'duplicate' | 'conflict' | 'failed';

/**
 * O que aconteceu com uma cotacao publica de entrega diante do teto agregado
 * da filial.
 *
 *   `consumed` — passou e vai gastar geocode + rota pagos na Mapbox;
 *   `refused`  — o orcamento da hora acabou e NENHUMA chamada externa saiu;
 *   `reused`   — o teto estourou, mas o cliente trouxe a cotacao anterior dele
 *                e ela foi reaproveitada de graca (ver `DeliveryQuoteService`).
 *
 * `refused + reused` e o tamanho do estrago que o teto evitou; `consumed` e a
 * fatura. Sem rotulo de tenant nem de filial de proposito: o resto deste
 * arquivo e afirmado por teste como livre de identificador de cliente, e uma
 * serie por filial cresceria com o numero de clientes da plataforma. O numero
 * por filial sai autenticado em `GET /v1/storefront/config`.
 */
export type PublicQuoteQuotaOutcome = 'consumed' | 'refused' | 'reused';

const PUBLIC_QUOTE_QUOTA_OUTCOMES: readonly PublicQuoteQuotaOutcome[] = [
  'consumed',
  'refused',
  'reused',
];

/**
 * O que aconteceu com um pedido do link publico.
 *
 *   `created`  — virou linha em `PublicOrderTicket` e vai ocupar a fila;
 *   `refused`  — um teto agregado da filial recusou (503) e NADA foi gravado;
 *   `rejected` — nasceu, o operador olhou e recusou na caixa de entrada.
 *
 * As tres juntas sao a unica leitura que separa "noite cheia" de "enxurrada":
 * `created` sozinho sobe nas duas, `refused` diz que a loja bateu o proprio
 * teto e `rejected` diz que o humano esta descartando o que entrou. Ate aqui
 * nenhuma das tres existia em lugar nenhum — o 503 do teto, que e o sinal mais
 * forte que este sistema tem, morria dentro de uma excecao.
 *
 * Sem rotulo de tenant nem de filial, pela MESMA razao ja escrita em
 * `PublicQuoteQuotaOutcome`: este `/metrics` e afirmado por teste como livre de
 * identificador de cliente. O numero por filial sai autenticado em
 * `GET /v1/storefront/config`.
 */
export type PublicOrderTicketOutcome =
  'created' | 'accepted' | 'cancelled' | 'refused' | 'rejected';

const PUBLIC_ORDER_TICKET_OUTCOMES: readonly PublicOrderTicketOutcome[] = [
  'created',
  'accepted',
  'cancelled',
  'refused',
  'rejected',
];

/**
 * QUAL teto recusou. Serie separada, e nao um rotulo a mais na serie de cima,
 * de proposito: cruzar `outcome` com `reason` produziria series sem sentido
 * (`created` com motivo de recusa) que sairiam zeradas para sempre e ainda
 * assim custariam cardinalidade em todo scrape.
 *
 * `other` existe para que um teto NOVO nunca nasca invisivel: quem acrescentar
 * uma recusa e esquecer de estender esta lista continua contando, so que sem
 * nome — que e melhor que nao contar.
 */
export type PublicOrderRefusalReason =
  'hourly_cap' | 'value_cap' | 'change_cap' | 'other';

const PUBLIC_ORDER_REFUSAL_REASONS: readonly PublicOrderRefusalReason[] = [
  'hourly_cap',
  'value_cap',
  'change_cap',
  'other',
];

/**
 * QUEDA DO ROTEIRIZADOR DE RUA — o contador que nao tinha leitor.
 *
 * `RoutingProvider` ja contava as quedas por host desde o boot, mas o unico
 * consumidor era o getter `routingFailures`, lido so por spec. Contador sem
 * leitor de producao nao e observabilidade: com o provedor fora do ar a
 * cotacao CONTINUA respondendo, so que em linha reta (haversine x
 * sinuosidade). A taxa de entrega vira estimativa e a area de cobertura
 * encolhe sem nenhum erro, que e o pior formato possivel para um defeito de
 * dinheiro.
 *
 * O ROTULO E O PROVEDOR, NUNCA O HOST CRU. `OSRM_URL` vem do ambiente: usar o
 * host abriria uma serie nova a cada troca de configuracao, e o resto deste
 * arquivo trata conjunto de rotulos fechado e estavel entre scrapes como
 * regra. `other` existe para que um provedor novo nunca nasca invisivel.
 *
 * `reason` separa o ramo que era CEGO (`timeout`/`network`) do que ja gritava
 * (`http_error`), porque as acoes do operador sao diferentes: cota estourada
 * se resolve no painel do parceiro, janela lenta se resolve esperando ou
 * trocando de provedor — e sem o rotulo as duas viram o mesmo numero.
 */
export type RoutingProviderLabel = 'mapbox' | 'osrm' | 'other';
export type RoutingFailureReason = 'http_error' | 'network' | 'timeout';

const ROUTING_PROVIDER_LABELS: readonly RoutingProviderLabel[] = [
  'mapbox',
  'osrm',
  'other',
];
const ROUTING_FAILURE_REASONS: readonly RoutingFailureReason[] = [
  'http_error',
  'network',
  'timeout',
];

type InboxDeliverySeries = {
  consumer: string;
  outcome: InboxDeliveryOutcome;
  count: number;
  durationSeconds: number;
};

export type BackgroundJobsMetricSnapshot = {
  observedAtMs: number | null;
  maxSnapshotAgeSeconds: number;
  probeReady: boolean;
  activeWorkers: number;
  workerLanes: Record<
    BackgroundWorkerLane,
    { required: boolean; activeWorkers: number }
  >;
  heartbeatAgeSeconds: number | null;
  queueJobs: {
    waiting: number;
    active: number;
    delayed: number;
    prioritized: number;
    paused: number;
    waitingChildren: number;
  };
  oldestPendingAgeSeconds: number | null;
  completedTotal: number;
  failedTotal: number;
  deadLetterJobs: number;
  schedulerLagSeconds: Record<string, number | null>;
};

export type OutboxMetricSnapshot = {
  observedAtMs: number | null;
  maxSnapshotAgeSeconds: number;
  enabled: boolean;
  probeReady: boolean;
  events: Record<
    | 'PENDING'
    | 'PROCESSING'
    | 'PUBLISHED'
    | 'FAILED'
    | 'DEAD_LETTER'
    | 'SUPERSEDED_NOTIFICATION',
    number
  >;
  oldestUnpublishedAgeSeconds: number | null;
  staleProcessingEvents: number;
  quarantinedPublishers: number;
};

/**
 * Estado das integracoes de canal medido por SONDA NO BANCO.
 *
 * Nada aqui pode ser contador em memoria: o job de sincronizacao roda no
 * worker da lane Outbound e o `/metrics` e servido pela API, entao um
 * contador incrementado durante o envio nunca apareceria no scrape.
 *
 * `oldestDueCommandAgeSeconds` e a serie que prova o R10 (o iFood parar de
 * receber pedido em silencio): um comando que NUNCA foi tentado fica PENDING
 * com `attempts=0`, invisivel a qualquer contagem de FAILED. So a idade do
 * comando ja DEVIDO e nao enviado denuncia o escoamento parado.
 */
export type IntegrationMetricSnapshot = {
  observedAtMs: number | null;
  maxSnapshotAgeSeconds: number;
  probeReady: boolean;
  connections: Record<IntegrationConnectionStatus, number>;
  /** Entre conexoes vivas; `null` quando nao ha nenhuma. */
  oldestSuccessfulSyncAgeSeconds: number | null;
  pendingCommands: Record<ProviderCommandType, number>;
  /** Por tipo; `null` quando nao ha comando devido daquele tipo. */
  oldestDueCommandAgeSeconds: Record<ProviderCommandType, number | null>;
  /**
   * Comandos parados com EFEITO DESCONHECIDO no provedor, por tipo.
   *
   * E a contrapartida obrigatoria de o diario ter parado de reenviar comando
   * de efeito desconhecido: sem esta serie, trocar "efeito duplicado" por
   * "comando parado" trocaria um problema barulhento por um silencioso. Serie
   * de metrica, e nao alerta, de proposito — nao ha (ainda) acao de operador
   * que marque um comando como reconciliado, entao um alerta reabriria a cada
   * varredura depois de cada dispensa. Um gauge nao briga com quem o le.
   */
  unconfirmedCommands: Record<ProviderCommandType, number>;
};

/**
 * Uso da API do iFood nas ultimas 24 h, por conexao — o que a politica de
 * uso indevido do parceiro mede. Alimentado pela sonda de integracoes a
 * partir do gravador (`IfoodMisuseMetricsService.snapshotAll`), que mescla
 * os processos via Redis: o polling roda no worker e o scrape sai da API.
 *
 * Tipo proprio (e nao o snapshot do gravador) de proposito: a serie so
 * carrega numero; `topOrders` e afins ficam na rota.
 */
export type IfoodMisuseMetricSnapshot = {
  observedAtMs: number | null;
  connections: IfoodMisuseConnectionMetric[];
  /**
   * A UNIDADE QUE O PARCEIRO PUNE. O iFood mede o APLICATIVO (Client ID) e o
   * bloqueio de nivel III derruba todos os merchants integrados por ele. Com
   * duas filiais na mesma credencial, cada uma pode estar limpa (abaixo do
   * piso de 20 respostas, por exemplo) enquanto a soma que o parceiro ve ja
   * viola — e o painel por conexao ficaria verde no dia do bloqueio.
   *
   * So entram aplicacoes com MAIS DE UMA conexao: com uma so, o agregado
   * seria a copia da serie por conexao. E a mesma regra da rota e do alerta.
   */
  applications: IfoodMisuseApplicationMetric[];
  /**
   * Quantas aplicacoes compartilhadas a sonda enxergou ANTES do teto por
   * ciclo. Publicada para que o teto agindo seja visivel: `observed` maior
   * que o numero de series e o unico jeito de saber que algo ficou de fora.
   */
  applicationsObserved: number;
};

export type IfoodMisuseApplicationMetric = {
  /**
   * Impressao digital publicavel (`app-` + 24 hex de SHA-256), NUNCA o
   * clientId nem a `secretRef`. Metrica e texto que vai para painel e para
   * disco: material de credencial nao pode virar rotulo.
   */
  applicationRef: string;
  /** Conexoes somadas — o raio do bloqueio. */
  connections: number;
  /**
   * So as familias que a POLITICA MEDE (as que tem limiar). A taxa somada de
   * uma familia sem limiar nao responde nenhuma pergunta que o painel faca, e
   * os numeros crus dela continuam visiveis por conexao.
   */
  families: Array<{ family: string; errorRatePct: number | null }>;
  ackRatioPct: number | null;
  /** Tipo -> 1 quando violado AGORA, 0 caso contrario; todos os tipos saem. */
  violations: Record<string, 0 | 1>;
  /**
   * A FAIXA DE AVISO DO AGREGADO, que nao tem nenhuma outra porta de saida: o
   * motor de alertas so levanta alerta de aplicacao quando ha VIOLACAO
   * (`alerts-engine.service.ts:1290`) e descarta os avisos da uniao. Sem esta
   * serie o aviso do aplicativo e calculado e jogado fora.
   *
   * O caso mais caro e `TOKEN_REFRESH_FAILING`: o token e por Client ID, entao
   * uma credencial revogada derruba a renovacao em TODAS as conexoes de uma
   * vez — cada uma abaixo da tolerancia, a uniao acima dela.
   */
  warnings: Record<string, 0 | 1>;
};

export type IfoodMisuseConnectionMetric = {
  connectionId: string;
  families: Array<{
    family: string;
    requests: number;
    errors4xx: number;
    errors5xx: number;
    transportFailures: number;
    /** `null` = sem resposta do parceiro na janela. */
    errorRatePct: number | null;
  }>;
  eventsReceived: number;
  eventsAcknowledged: number;
  redeliveredEvents: number;
  ackRatioPct: number | null;
  orderDetailOverReadOrders: number;
  orderDetailMaxReads: number;
  pollingMinIntervalMs: number | null;
  /** Tipo -> 1 quando violado AGORA, 0 caso contrario; todos os tipos saem. */
  violations: Record<string, 0 | 1>;
  /**
   * A FAIXA DE AVISO: passou do ponto de olhar, ainda NAO e infracao.
   *
   * Sem ela o painel so enxergava o problema quando ele ja era violacao —
   * chegavamos junto com a punicao, que e exatamente o defeito que a faixa foi
   * criada para corrigir. Dois dos cinco tipos (`POLLING_FAILURE_STREAK` e
   * `TOKEN_REFRESH_FAILING`) nem sequer vem da politica de uso indevido: sao
   * dois dos quatro alertas exigidos pelo criterio do modulo Shipping.
   */
  warnings: Record<string, 0 | 1>;
};

export type DatabaseMetricSnapshot = {
  observedAtMs: number | null;
  maxSnapshotAgeSeconds: number;
  probeReady: boolean;
  databaseSizeBytes: number;
  storageLimitBytes: number;
  serverConnectionsUsed: number;
  databaseConnectionsUsed: number;
  serverConnectionLimit: number;
  poolTotal: number;
  poolIdle: number;
  poolWaiting: number;
  poolLimit: number;
};

export type OutboxReadinessReason =
  | 'disabled'
  | 'ready'
  | 'snapshot_missing'
  | 'probe_failed'
  | 'snapshot_stale'
  | 'publisher_quarantined'
  | 'dead_letter'
  | 'stale_processing';

export type OutboxReadinessStatus = {
  enabled: boolean;
  ready: boolean;
  reason: OutboxReadinessReason;
  snapshotAgeSeconds: number | null;
};

export function evaluateOutboxReadiness(
  snapshot: OutboxMetricSnapshot,
  nowMs = Date.now(),
): OutboxReadinessStatus {
  const observedAtMs = snapshot.observedAtMs;
  const hasObservation = observedAtMs !== null && Number.isFinite(observedAtMs);
  const snapshotAgeSeconds = hasObservation
    ? Math.max(0, (nowMs - observedAtMs) / 1000)
    : null;

  if (!snapshot.enabled) {
    return {
      enabled: false,
      ready: true,
      reason: 'disabled',
      snapshotAgeSeconds,
    };
  }
  if (!hasObservation) {
    return {
      enabled: true,
      ready: false,
      reason: 'snapshot_missing',
      snapshotAgeSeconds,
    };
  }
  if (!snapshot.probeReady) {
    return {
      enabled: true,
      ready: false,
      reason: 'probe_failed',
      snapshotAgeSeconds,
    };
  }
  if (
    snapshotAgeSeconds === null ||
    snapshotAgeSeconds > snapshot.maxSnapshotAgeSeconds
  ) {
    return {
      enabled: true,
      ready: false,
      reason: 'snapshot_stale',
      snapshotAgeSeconds,
    };
  }
  if (snapshot.quarantinedPublishers > 0) {
    return {
      enabled: true,
      ready: false,
      reason: 'publisher_quarantined',
      snapshotAgeSeconds,
    };
  }
  if (snapshot.events.DEAD_LETTER > 0) {
    return {
      enabled: true,
      ready: false,
      reason: 'dead_letter',
      snapshotAgeSeconds,
    };
  }
  if (snapshot.staleProcessingEvents > 0) {
    return {
      enabled: true,
      ready: false,
      reason: 'stale_processing',
      snapshotAgeSeconds,
    };
  }
  return {
    enabled: true,
    ready: true,
    reason: 'ready',
    snapshotAgeSeconds,
  };
}

function escapeLabel(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');
}

function labelSet(labels: Record<string, string>) {
  return `{${Object.entries(labels)
    .map(([key, value]) => `${key}="${escapeLabel(value)}"`)
    .join(',')}}`;
}

@Injectable()
export class MetricsService {
  private readonly httpSeries = new Map<string, HttpSeries>();
  private readonly dependencies = new Map<string, DependencySeries>();
  private readonly inboxDeliveries = new Map<string, InboxDeliverySeries>();
  private readonly inboxConsumers = new Set<string>();
  private readonly publicQuoteQuota = new Map<
    PublicQuoteQuotaOutcome,
    number
  >();
  private publicQuoteQuotaDegraded = 0;
  private readonly publicOrderTickets = new Map<
    PublicOrderTicketOutcome,
    number
  >();
  private readonly publicOrderRefusals = new Map<
    PublicOrderRefusalReason,
    number
  >();
  private readonly routingFailures = new Map<string, number>();
  private readonly rumVitals = new Map<string, RumHistogramSeries>();
  private readonly rumLayoutShifts = new Map<string, RumHistogramSeries>();
  private readonly rumSamples = new Map<string, number>();
  private rateLimitDegraded = 0;
  private rateLimitDependencyDenied = 0;
  private quotesWithoutCartSession = 0;
  private readonly publicAddressLookupFailures = {
    postal_code: 0,
    geocoder: 0,
  };
  private deliveryRunCollectLegacyNullExpected = 0;
  /** `null` ate o primeiro instantaneo do painel neste processo. */
  private deliveryLegacyRunGroups: number | null = null;
  /** Voltas que a derivacao pos-commit desistiu de medir (Entregas V3 5.3). */
  private deliveryReturnLegFailures = 0;
  private backgroundJobs: BackgroundJobsMetricSnapshot | null = null;
  private outbox: OutboxMetricSnapshot | null = null;
  private integrations: IntegrationMetricSnapshot | null = null;
  private ifoodMisuse: IfoodMisuseMetricSnapshot | null = null;
  private database: DatabaseMetricSnapshot | null = null;
  private inFlight = 0;

  /**
   * Identidade do artefato que este processo esta rodando.
   *
   * Resolvida UMA vez: o build nao muda durante a vida do processo, e
   * `resolveBuildIdentity` chega a ler `dist/build-info.json` do disco — repetir
   * isso a cada scrape seria I/O por nada. Delegada ao helper unico de release
   * (o mesmo de `/api/health/version` e `/api/health/fleet`) para que o commit
   * nao seja redigitado numa terceira politica que pode divergir das outras.
   */
  private readonly buildIdentity = resolveBuildIdentity(process.env);

  /**
   * DE QUAL VERSAO O ALERTA ESTA FALANDO.
   *
   * A primeira pergunta as 3 da manha e "isso comecou com o release de ontem?",
   * e ate aqui a resposta so existia atras de `METRICS_TOKEN` em
   * `/api/health/version` — fora do alerta, no exato momento em que ninguem tem
   * paciencia para ir caçar. Esta serie e o que faz o SHA viajar: as 43 regras
   * do Prometheus a consultam na anotacao `release`.
   *
   * Padrao `*_build_info`: o valor e sempre 1 e a informacao esta nos rotulos.
   * Uma serie nova por deploy e o proposito, nao um efeito colateral.
   *
   * SEM COMMIT, SEM SERIE. Publicar `commit="unknown"` tornaria um build sem
   * procedencia indistinguivel de um commit chamado unknown — a mesma razao
   * pela qual `resolveBuildIdentity` devolve `null` em vez de string. A
   * anotacao do alerta ja tem o proprio fallback para esse caso.
   */
  private buildInfoLines(): string[] {
    const { commit, commitSource, builtAt } = this.buildIdentity;
    if (!commit) return [];
    return [
      '# HELP restaurant_os_build_info Identidade do artefato em execução; o valor é sempre 1 e a informação está nos rótulos.',
      '# TYPE restaurant_os_build_info gauge',
      // `built_at` vazio quando o build nao declarou instante: rotulo vazio e
      // ausencia de rotulo sao a mesma coisa para o PromQL, entao a serie nao
      // se parte em duas nem inventa um valor.
      `restaurant_os_build_info${labelSet({
        commit,
        commit_source: commitSource ?? '',
        built_at: builtAt ?? '',
      })} 1`,
    ];
  }

  requestStarted() {
    this.inFlight += 1;
  }

  observeHttp(observation: HttpObservation) {
    this.inFlight = Math.max(0, this.inFlight - 1);

    const method = observation.method.toUpperCase().slice(0, 16) || 'UNKNOWN';
    const route = observation.route.slice(0, 200) || 'unknown';
    const statusCode = Number.isFinite(observation.statusCode)
      ? Math.min(599, Math.max(100, Math.trunc(observation.statusCode)))
      : 500;
    const durationSeconds = Number.isFinite(observation.durationSeconds)
      ? Math.max(0, observation.durationSeconds)
      : 0;
    const key = `${method}\u0000${route}\u0000${statusCode}`;
    const series = this.httpSeries.get(key) ?? {
      method,
      route,
      statusCode,
      count: 0,
      sum: 0,
      buckets: HTTP_DURATION_BUCKETS_SECONDS.map(() => 0),
    };

    series.count += 1;
    series.sum += durationSeconds;
    HTTP_DURATION_BUCKETS_SECONDS.forEach((upperBound, index) => {
      if (durationSeconds <= upperBound) series.buckets[index] += 1;
    });
    this.httpSeries.set(key, series);
  }

  observeDependency(name: string, ready: boolean, durationSeconds: number) {
    // Nomes são definidos pelo código, nunca por input HTTP.
    this.dependencies.set(name.slice(0, 64), {
      ready: ready ? 1 : 0,
      durationSeconds: Number.isFinite(durationSeconds)
        ? Math.max(0, durationSeconds)
        : 0,
    });
  }

  observeBackgroundJobs(snapshot: BackgroundJobsMetricSnapshot) {
    this.backgroundJobs = {
      ...snapshot,
      queueJobs: { ...snapshot.queueJobs },
      schedulerLagSeconds: { ...snapshot.schedulerLagSeconds },
    };
  }

  observeOutbox(snapshot: OutboxMetricSnapshot) {
    this.outbox = {
      ...snapshot,
      events: { ...snapshot.events },
    };
  }

  observeIntegrations(snapshot: IntegrationMetricSnapshot) {
    this.integrations = {
      ...snapshot,
      connections: { ...snapshot.connections },
      pendingCommands: { ...snapshot.pendingCommands },
      unconfirmedCommands: { ...snapshot.unconfirmedCommands },
      oldestDueCommandAgeSeconds: { ...snapshot.oldestDueCommandAgeSeconds },
    };
  }

  observeIfoodMisuse(snapshot: IfoodMisuseMetricSnapshot) {
    this.ifoodMisuse = {
      observedAtMs: snapshot.observedAtMs,
      connections: snapshot.connections.map((connection) => ({
        ...connection,
        families: connection.families.map((family) => ({ ...family })),
        violations: { ...connection.violations },
        warnings: { ...connection.warnings },
      })),
      applications: snapshot.applications.map((application) => ({
        ...application,
        families: application.families.map((family) => ({ ...family })),
        violations: { ...application.violations },
        warnings: { ...application.warnings },
      })),
      applicationsObserved: snapshot.applicationsObserved,
    };
  }

  observeDatabase(snapshot: DatabaseMetricSnapshot) {
    this.database = { ...snapshot };
  }

  observeQuoteQuota(outcome: PublicQuoteQuotaOutcome) {
    // Valor fora da lista vira `refused`: a serie nunca inventa um rotulo, e
    // contar a mais no lado conservador e melhor que perder a contagem.
    const safeOutcome = PUBLIC_QUOTE_QUOTA_OUTCOMES.includes(outcome)
      ? outcome
      : 'refused';
    this.publicQuoteQuota.set(
      safeOutcome,
      (this.publicQuoteQuota.get(safeOutcome) ?? 0) + 1,
    );
  }

  observeQuoteQuotaDegraded() {
    this.publicQuoteQuotaDegraded += 1;
  }

  /** Eventos do funil. A recusa por teto entra por `observePublicOrderRefused`. */
  observePublicOrderTicket(outcome: PublicOrderTicketOutcome) {
    // Mesma politica de `observeQuoteQuota`: rotulo desconhecido nunca cria
    // serie nova; cai no lado conservador e continua sendo contado.
    const safeOutcome = PUBLIC_ORDER_TICKET_OUTCOMES.includes(outcome)
      ? outcome
      : 'refused';
    this.publicOrderTickets.set(
      safeOutcome,
      (this.publicOrderTickets.get(safeOutcome) ?? 0) + 1,
    );
  }

  /**
   * UMA chamada incrementa as DUAS series.
   *
   * O total de recusas e a quebra por motivo sao o mesmo evento visto de duas
   * alturas. Se cada uma tivesse um metodo proprio, bastaria um chamador
   * esquecer um deles para o painel passar a mostrar "recusou 40, sendo 12 por
   * teto horario" — e ninguem descobriria qual dos dois numeros esta errado.
   */
  observePublicOrderRefused(reason: PublicOrderRefusalReason) {
    this.observePublicOrderTicket('refused');
    const safeReason = PUBLIC_ORDER_REFUSAL_REASONS.includes(reason)
      ? reason
      : 'other';
    this.publicOrderRefusals.set(
      safeReason,
      (this.publicOrderRefusals.get(safeReason) ?? 0) + 1,
    );
  }

  /**
   * O throttler por IP contou na memoria DESTE processo porque o Redis nao
   * respondeu.
   *
   * Espelha `observeQuoteQuotaDegraded`, e existe pelo mesmo motivo: a
   * degradacao e silenciosa por desenho (fechar o portao derrubaria toda rota
   * protegida por causa de um contador), entao ela precisa aparecer em algum
   * lugar. Com N instancias da API, 5 pedidos por 10 minutos por IP vira 5xN e
   * nada mais no sistema denuncia isso — nem log, porque a linha de aviso e
   * uma so por queda, e nem erro, porque o pedido segue normalmente.
   */
  /**
   * O roteirizador de rua nao respondeu e a rota desceu um degrau.
   *
   * Mesma politica de `observeQuoteQuota`: rotulo desconhecido nunca cria
   * serie nova — cai no lado conservador (`other`/`network`) e continua sendo
   * contado, porque perder a contagem e pior que contar sob um nome generico.
   */
  observeRoutingFailure(
    provider: RoutingProviderLabel,
    reason: RoutingFailureReason,
  ) {
    const safeProvider = ROUTING_PROVIDER_LABELS.includes(provider)
      ? provider
      : 'other';
    const safeReason = ROUTING_FAILURE_REASONS.includes(reason)
      ? reason
      : 'network';
    const key = `${safeProvider}:${safeReason}`;
    this.routingFailures.set(key, (this.routingFailures.get(key) ?? 0) + 1);
  }

  /**
   * O QUE O CLIENTE SENTIU, e a unica medida do sistema que nao vem do nosso
   * relogio.
   *
   * O DEFEITO QUE ELA FECHA (plano de 02/09/2026, secao 1.10: "RUM / SLO de
   * campo: NAO EXISTE"). Todo numero de desempenho deste repositorio e medido
   * DO LADO DE CA: `restaurant_os_http_request_duration_seconds` conta o tempo
   * do handler, e o TTFB observado de producao fica em 0,27 s. Nada disso diz
   * quanto tempo a foto do prato levou para pintar num Android basico em 4G —
   * e e esse o numero que decide se o cliente espera ou fecha a aba.
   *
   * DUAS SERIES E NAO UMA, e a separacao e por UNIDADE, nao por gosto: `lcp` e
   * `inp` sao tempo e dividem um histograma em segundos; `cls` e escore
   * adimensional e tem o proprio, com os cortes do padrao.
   *
   * O CRUZAMENTO REDE x APARELHO x ROTA NAO EXISTE DE PROPOSITO. Ele seria a
   * leitura mais rica e tambem a mais cara: cinco redes vezes quatro classes de
   * aparelho vezes dez rotas vezes dois apps sao 400 series por metrica, para
   * responder uma pergunta que ninguem faz antes de a primeira responder que
   * ha problema. O histograma leva `app`+`route` (onde doi) e o contador leva
   * `connection`+`device` (para quem doi); quem precisar do cruzamento decide
   * isso com dado na mao, e nao antes.
   *
   * VALOR FORA DA LISTA NUNCA CRIA SERIE NOVA, pela mesma politica de
   * `observeQuoteQuota`: cai no lado conservador e continua sendo contado.
   */
  observeRumSample(observation: RumObservation) {
    const app = (RUM_APPS as readonly string[]).includes(observation.app)
      ? observation.app
      : 'menu';
    const route = (RUM_ROUTES as readonly string[]).includes(observation.route)
      ? observation.route
      : 'other';
    const metric = (RUM_METRICS as readonly string[]).includes(
      observation.metric,
    )
      ? observation.metric
      : 'lcp';
    const connection = (RUM_CONNECTIONS as readonly string[]).includes(
      observation.connection,
    )
      ? observation.connection
      : 'unknown';
    const device = (RUM_DEVICE_CLASSES as readonly string[]).includes(
      observation.device,
    )
      ? observation.device
      : 'unknown';
    const raw = Number.isFinite(observation.value)
      ? Math.max(0, observation.value)
      : 0;

    const definition =
      observation.version === 2 ? '\u0000web_vitals_checkpoint' : '';
    const sampleKey = `${app}\u0000${metric}\u0000${connection}\u0000${device}${definition}`;
    this.rumSamples.set(sampleKey, (this.rumSamples.get(sampleKey) ?? 0) + 1);

    if (metric === 'cls') {
      this.recordRumHistogram(
        this.rumLayoutShifts,
        `${app}\u0000${route}${definition}`,
        Math.min(raw, RUM_MAX_LAYOUT_SHIFT),
        RUM_LAYOUT_SHIFT_BUCKETS,
      );
      return;
    }

    // O fio carrega milissegundos; a serie e em segundos, que e a unidade base
    // do Prometheus e a que os buckets acima assumem.
    this.recordRumHistogram(
      this.rumVitals,
      `${app}\u0000${route}\u0000${metric}${definition}`,
      Math.min(raw / 1000, RUM_MAX_VITAL_SECONDS),
      RUM_VITAL_BUCKETS_SECONDS,
    );
  }

  private recordRumHistogram(
    target: Map<string, RumHistogramSeries>,
    key: string,
    value: number,
    bounds: readonly number[],
  ) {
    const series = target.get(key) ?? {
      count: 0,
      sum: 0,
      buckets: bounds.map(() => 0),
    };
    series.count += 1;
    series.sum += value;
    bounds.forEach((upperBound, index) => {
      if (value <= upperBound) series.buckets[index] += 1;
    });
    target.set(key, series);
  }

  observeRateLimitDegraded() {
    this.rateLimitDegraded += 1;
  }

  observeRateLimitDependencyDenied() {
    this.rateLimitDependencyDenied += 1;
  }

  /**
   * Cotacao aceita SEM sessao de carrinho — o contador que decide quando a
   * sessao pode passar a ser obrigatoria.
   *
   * A sessao nasceu tolerante de proposito: uma aba ja aberta nao conhece o
   * campo, e exigi-la de uma vez quebraria a cotacao de quem esta escolhendo
   * comida agora. Enquanto este numero nao zerar, exigir seria trocar um
   * abuso possivel por uma venda perdida certa. Quando zerar, o `@IsOptional`
   * do DTO sai — e a decisao tera sido medida, nao chutada.
   */
  observeQuoteWithoutCartSession() {
    this.quotesWithoutCartSession += 1;
  }

  /** A cotacao publica nao localizou o endereco (503 ao cliente), por causa. */
  observePublicAddressLookupFailure(cause: 'postal_code' | 'geocoder') {
    this.publicAddressLookupFailures[cause] += 1;
  }

  /**
   * Recolhimento de corrida aceito com `expectedCashCents: null` junto das
   * resolucoes (Entregas V3, P10) — a forma da tela anterior a correcao D-A,
   * que ainda pode estar em cache. Mesmo papel do contador acima: quando
   * zerar, a tolerancia sai e o nulo com resolucao passa a ser 409.
   */
  observeDeliveryRunCollectLegacyNullExpected() {
    this.deliveryRunCollectLegacyNullExpected += 1;
  }

  /**
   * Grupos LEGADOS (paradas sem `DeliveryRun`, agrupadas por entregador +
   * saida) que o ultimo instantaneo do painel montou (Entregas V3, 5.0). Gauge
   * sem rotulo, de proposito: nada de tenant nem filial na serie. Enquanto for
   * maior que zero em algum lugar, o adaptador legado nao pode sair; a conta
   * exata por tenant e filial e do CLI `delivery:legacy-runs --dry-run`.
   */
  /**
   * A volta derivada da parada onde a corrida terminou (Entregas V3 5.3)
   * falhou duas vezes e desistiu: a corrida fica com a volta "pendente" ate
   * um replanejamento explicito. Contador sem rotulo.
   */
  incDeliveryReturnLegFailure() {
    this.deliveryReturnLegFailures += 1;
  }

  setDeliveryLegacyRunGroups(groups: number) {
    if (!Number.isFinite(groups) || groups < 0) return;
    this.deliveryLegacyRunGroups = Math.floor(groups);
  }

  observeInboxDelivery(
    consumer: string,
    outcome: InboxDeliveryOutcome,
    durationSeconds: number,
  ) {
    let safeConsumer = 'invalid';
    if (/^[a-z][a-z0-9._-]{2,127}$/.test(consumer)) {
      if (this.inboxConsumers.has(consumer)) {
        safeConsumer = consumer;
      } else if (this.inboxConsumers.size < MAX_INBOX_METRIC_CONSUMERS) {
        this.inboxConsumers.add(consumer);
        safeConsumer = consumer;
      } else {
        safeConsumer = 'overflow';
      }
    }
    const safeOutcome: InboxDeliveryOutcome = [
      'processed',
      'duplicate',
      'conflict',
      'failed',
    ].includes(outcome)
      ? outcome
      : 'failed';
    const safeDuration = Number.isFinite(durationSeconds)
      ? Math.max(0, durationSeconds)
      : 0;
    const key = `${safeConsumer}\u0000${safeOutcome}`;
    const series = this.inboxDeliveries.get(key) ?? {
      consumer: safeConsumer,
      outcome: safeOutcome,
      count: 0,
      durationSeconds: 0,
    };
    series.count += 1;
    series.durationSeconds += safeDuration;
    this.inboxDeliveries.set(key, series);
  }

  renderPrometheus() {
    const lines: string[] = [
      ...this.buildInfoLines(),
      ...authSecuritySignals.render(),
      '# HELP restaurant_os_process_uptime_seconds Uptime do processo da API em segundos.',
      '# TYPE restaurant_os_process_uptime_seconds gauge',
      `restaurant_os_process_uptime_seconds ${process.uptime().toFixed(3)}`,
      '# HELP restaurant_os_process_resident_memory_bytes Memória residente do processo da API.',
      '# TYPE restaurant_os_process_resident_memory_bytes gauge',
      `restaurant_os_process_resident_memory_bytes ${process.memoryUsage().rss}`,
      '# HELP restaurant_os_http_requests_in_flight Requisições HTTP atualmente em processamento.',
      '# TYPE restaurant_os_http_requests_in_flight gauge',
      `restaurant_os_http_requests_in_flight ${this.inFlight}`,
      '# HELP restaurant_os_http_requests_total Total de requisições HTTP concluídas.',
      '# TYPE restaurant_os_http_requests_total counter',
    ];

    const series = [...this.httpSeries.values()].sort((a, b) =>
      `${a.method}:${a.route}:${a.statusCode}`.localeCompare(
        `${b.method}:${b.route}:${b.statusCode}`,
      ),
    );

    for (const item of series) {
      const labels = {
        method: item.method,
        route: item.route,
        status_code: String(item.statusCode),
      };
      lines.push(
        `restaurant_os_http_requests_total${labelSet(labels)} ${item.count}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_http_request_duration_seconds Duração das requisições HTTP em segundos.',
      '# TYPE restaurant_os_http_request_duration_seconds histogram',
    );

    for (const item of series) {
      const baseLabels = {
        method: item.method,
        route: item.route,
        status_code: String(item.statusCode),
      };
      HTTP_DURATION_BUCKETS_SECONDS.forEach((upperBound, index) => {
        lines.push(
          `restaurant_os_http_request_duration_seconds_bucket${labelSet({ ...baseLabels, le: String(upperBound) })} ${item.buckets[index]}`,
        );
      });
      lines.push(
        `restaurant_os_http_request_duration_seconds_bucket${labelSet({ ...baseLabels, le: '+Inf' })} ${item.count}`,
        `restaurant_os_http_request_duration_seconds_sum${labelSet(baseLabels)} ${item.sum.toFixed(6)}`,
        `restaurant_os_http_request_duration_seconds_count${labelSet(baseLabels)} ${item.count}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_dependency_ready Último resultado conhecido da dependência: 1 disponível, 0 indisponível.',
      '# TYPE restaurant_os_dependency_ready gauge',
      '# HELP restaurant_os_dependency_probe_duration_seconds Duração do último probe da dependência.',
      '# TYPE restaurant_os_dependency_probe_duration_seconds gauge',
    );

    for (const [name, dependency] of [...this.dependencies.entries()].sort()) {
      const labels = labelSet({ dependency: name });
      lines.push(
        `restaurant_os_dependency_ready${labels} ${dependency.ready}`,
        `restaurant_os_dependency_probe_duration_seconds${labels} ${dependency.durationSeconds.toFixed(6)}`,
      );
    }

    // Isolamento entre clientes. Em modo `log` o guard entrega a resposta e so
    // registra; sem esta serie a violacao morre num logger que ninguem le.
    // A serie e SEMPRE emitida, mesmo zerada, para que o alerta consiga
    // distinguir "nenhuma violacao" de "metrica ausente".
    const violations = readTenantGuardViolations();
    lines.push(
      '# HELP restaurant_os_tenant_guard_violations_total Consultas que tocaram dados de outro tenant num contexto autenticado.',
      '# TYPE restaurant_os_tenant_guard_violations_total counter',
    );
    if (violations.length === 0) {
      lines.push('restaurant_os_tenant_guard_violations_total 0');
    }
    for (const violation of violations) {
      lines.push(
        `restaurant_os_tenant_guard_violations_total${labelSet({
          model: violation.model,
          operation: violation.operation,
          kind: violation.kind,
        })} ${violation.count}`,
      );
    }
    // CALLBACK DO PROVEDOR DE PAGAMENTO: o denominador (aceitos) sai junto com
    // o numerador (recusados) de proposito. Uma serie so de recusa nao permite
    // distinguir "o provedor parou de assinar" de "o provedor parou de chamar",
    // e as duas exigem acoes opostas.
    lines.push(
      '# HELP restaurant_os_pagseguro_webhook_verdicts_total Vereditos de autenticidade do callback PagSeguro, sem corpo nem header.',
      '# TYPE restaurant_os_pagseguro_webhook_verdicts_total counter',
    );
    for (const item of readPagSeguroWebhookVerdicts()) {
      lines.push(
        `restaurant_os_pagseguro_webhook_verdicts_total${labelSet({ verdict: item.verdict })} ${item.count}`,
      );
    }

    /*
     * EXPOSICAO DO PIX PUBLICO — quantas filiais podem receber Pix de um
     * cliente ANONIMO agora. A serie so sai depois da primeira medicao, e essa
     * ausencia e deliberada: "nunca medido" nao pode ser lido como "zero
     * filiais expostas", que e o alivio falso que este medidor existe para nao
     * dar. Ausencia de serie e detectavel; um zero mentiroso nao e.
     */
    const exposicaoPix = readPublicPixExposure();
    if (exposicaoPix) {
      lines.push(
        '# HELP restaurant_os_public_pix_exposed_branches Filiais com publicOrderOnlinePixMode diferente de DISABLED, isto e, capazes de cobrar Pix de cliente anonimo.',
        '# TYPE restaurant_os_public_pix_exposed_branches gauge',
        `restaurant_os_public_pix_exposed_branches ${exposicaoPix.branches}`,
        '# HELP restaurant_os_public_pix_exposed_tenants Contas distintas com ao menos uma filial nessa condicao.',
        '# TYPE restaurant_os_public_pix_exposed_tenants gauge',
        `restaurant_os_public_pix_exposed_tenants ${exposicaoPix.tenants}`,
        '# HELP restaurant_os_public_pix_exposure_measured_at_seconds Instante da ultima medicao, para distinguir medidor parado de exposicao zero.',
        '# TYPE restaurant_os_public_pix_exposure_measured_at_seconds gauge',
        `restaurant_os_public_pix_exposure_measured_at_seconds ${Math.floor(exposicaoPix.measuredAtMs / 1000)}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_tenant_guard_actions_total Violacoes do tenant guard por decisao de policy, sem identificador de cliente.',
      '# TYPE restaurant_os_tenant_guard_actions_total counter',
    );
    for (const item of readTenantGuardActions()) {
      lines.push(
        `restaurant_os_tenant_guard_actions_total${labelSet({ action: item.action })} ${item.count}`,
      );
    }

    // A outra metade da decisao de `enforce`: quanta consulta tenant-scoped
    // roda SEM contexto (worker/seed/boot) e portanto fora do alcance do
    // guard. Nao e violacao — e a superficie que o enforce NAO cobre.
    const passthroughs = readTenantGuardPassthroughs();
    lines.push(
      '# HELP restaurant_os_tenant_guard_passthrough_total Consultas a modelos tenant-scoped executadas sem contexto de tenant (fora do alcance do guard).',
      '# TYPE restaurant_os_tenant_guard_passthrough_total counter',
    );
    if (passthroughs.length === 0) {
      lines.push('restaurant_os_tenant_guard_passthrough_total 0');
    }
    for (const passthrough of passthroughs) {
      lines.push(
        `restaurant_os_tenant_guard_passthrough_total${labelSet({
          model: passthrough.model,
          operation: passthrough.operation,
        })} ${passthrough.count}`,
      );
    }

    this.renderBackgroundJobs(lines);
    this.renderDatabase(lines);
    this.renderOutbox(lines);
    this.renderIntegrations(lines);
    this.renderIfoodMisuse(lines);
    this.renderInbox(lines);
    this.renderPublicQuoteQuota(lines);
    this.renderPublicOrder(lines);
    this.renderRouting(lines);
    this.renderDeliveryRunCollect(lines);
    this.renderRateLimit(lines);
    this.renderRum(lines);

    return `${lines.join('\n')}\n`;
  }

  private renderDatabase(lines: string[]) {
    const snapshot = this.database;
    const ageSeconds =
      snapshot?.observedAtMs != null && Number.isFinite(snapshot.observedAtMs)
        ? Math.max(0, (Date.now() - snapshot.observedAtMs) / 1000)
        : -1;
    const ready = Boolean(
      snapshot?.probeReady &&
      ageSeconds >= 0 &&
      ageSeconds <= snapshot.maxSnapshotAgeSeconds,
    );
    const size = snapshot?.databaseSizeBytes ?? -1;
    const storageLimit = snapshot?.storageLimitBytes ?? -1;
    const storageRatio =
      size >= 0 && storageLimit > 0 ? size / storageLimit : -1;
    const serverUsed = snapshot?.serverConnectionsUsed ?? -1;
    const databaseUsed = snapshot?.databaseConnectionsUsed ?? -1;
    const connectionLimit = snapshot?.serverConnectionLimit ?? -1;
    const connectionRatio =
      serverUsed >= 0 && connectionLimit > 0
        ? serverUsed / connectionLimit
        : -1;
    const poolTotal = snapshot?.poolTotal ?? -1;
    const poolIdle = snapshot?.poolIdle ?? -1;
    const poolBusy =
      poolTotal >= 0 && poolIdle >= 0 ? Math.max(0, poolTotal - poolIdle) : -1;
    const poolWaiting = snapshot?.poolWaiting ?? -1;
    const poolLimit = snapshot?.poolLimit ?? -1;
    const poolRatio =
      poolBusy >= 0 && poolLimit > 0 ? poolBusy / poolLimit : -1;

    lines.push(
      '# HELP restaurant_os_postgres_observability_ready Snapshot PostgreSQL recente e consultavel.',
      '# TYPE restaurant_os_postgres_observability_ready gauge',
      `restaurant_os_postgres_observability_ready ${ready ? 1 : 0}`,
      '# HELP restaurant_os_postgres_snapshot_age_seconds Idade do ultimo snapshot PostgreSQL valido; -1 significa nunca observado.',
      '# TYPE restaurant_os_postgres_snapshot_age_seconds gauge',
      `restaurant_os_postgres_snapshot_age_seconds ${ageSeconds.toFixed(3)}`,
      '# HELP restaurant_os_postgres_database_size_bytes Tamanho do banco corrente em bytes.',
      '# TYPE restaurant_os_postgres_database_size_bytes gauge',
      `restaurant_os_postgres_database_size_bytes ${size}`,
      '# HELP restaurant_os_postgres_storage_limit_bytes Limite operacional de armazenamento configurado em bytes.',
      '# TYPE restaurant_os_postgres_storage_limit_bytes gauge',
      `restaurant_os_postgres_storage_limit_bytes ${storageLimit}`,
      '# HELP restaurant_os_postgres_storage_usage_ratio Fracao do limite operacional de armazenamento utilizada.',
      '# TYPE restaurant_os_postgres_storage_usage_ratio gauge',
      `restaurant_os_postgres_storage_usage_ratio ${storageRatio.toFixed(6)}`,
      '# HELP restaurant_os_postgres_connections_used Conexoes PostgreSQL usadas por escopo fixo.',
      '# TYPE restaurant_os_postgres_connections_used gauge',
      `restaurant_os_postgres_connections_used${labelSet({ scope: 'server' })} ${serverUsed}`,
      `restaurant_os_postgres_connections_used${labelSet({ scope: 'database' })} ${databaseUsed}`,
      '# HELP restaurant_os_postgres_connections_limit Limite max_connections do servidor PostgreSQL.',
      '# TYPE restaurant_os_postgres_connections_limit gauge',
      `restaurant_os_postgres_connections_limit ${connectionLimit}`,
      '# HELP restaurant_os_postgres_connection_usage_ratio Fracao de max_connections usada no servidor.',
      '# TYPE restaurant_os_postgres_connection_usage_ratio gauge',
      `restaurant_os_postgres_connection_usage_ratio ${connectionRatio.toFixed(6)}`,
      '# HELP restaurant_os_postgres_pool_connections Conexoes do pool API por estado fixo.',
      '# TYPE restaurant_os_postgres_pool_connections gauge',
      `restaurant_os_postgres_pool_connections${labelSet({ state: 'total' })} ${poolTotal}`,
      `restaurant_os_postgres_pool_connections${labelSet({ state: 'idle' })} ${poolIdle}`,
      `restaurant_os_postgres_pool_connections${labelSet({ state: 'busy' })} ${poolBusy}`,
      '# HELP restaurant_os_postgres_pool_waiting_requests Requisicoes aguardando slot no pool da API.',
      '# TYPE restaurant_os_postgres_pool_waiting_requests gauge',
      `restaurant_os_postgres_pool_waiting_requests ${poolWaiting}`,
      '# HELP restaurant_os_postgres_pool_usage_ratio Fracao do limite do pool ocupada.',
      '# TYPE restaurant_os_postgres_pool_usage_ratio gauge',
      `restaurant_os_postgres_pool_usage_ratio ${poolRatio.toFixed(6)}`,
    );
  }

  /**
   * Todas as combinacoes saem SEMPRE, inclusive zeradas, pelo mesmo motivo das
   * series da cota de cotacao: um alerta que nao encontra a serie nao consegue
   * separar "nenhuma recusa" de "a metrica sumiu", e o silencio seria lido
   * como saude — que e exatamente o estado em que este link publico estava.
   */
  private renderPublicOrder(lines: string[]) {
    lines.push(
      '# HELP restaurant_os_public_order_tickets_total Pedidos do link publico por evento do funil: criado, aceito, cancelado pelo cliente, recusado por teto agregado ou rejeitado pelo operador.',
      '# TYPE restaurant_os_public_order_tickets_total counter',
    );
    for (const outcome of PUBLIC_ORDER_TICKET_OUTCOMES) {
      lines.push(
        `restaurant_os_public_order_tickets_total${labelSet({ outcome })} ${
          this.publicOrderTickets.get(outcome) ?? 0
        }`,
      );
    }
    lines.push(
      '# HELP restaurant_os_public_order_refusals_total Quebra por motivo do desfecho "refused" da serie acima; a soma desta serie e igual ao rotulo outcome="refused".',
      '# TYPE restaurant_os_public_order_refusals_total counter',
    );
    for (const reason of PUBLIC_ORDER_REFUSAL_REASONS) {
      lines.push(
        `restaurant_os_public_order_refusals_total${labelSet({ reason })} ${
          this.publicOrderRefusals.get(reason) ?? 0
        }`,
      );
    }
  }

  /**
   * As nove combinacoes saem SEMPRE, inclusive zeradas, pelo mesmo motivo das
   * series do link publico: sem a serie presente o alerta nao consegue separar
   * "o roteirizador esta de pe" de "a metrica sumiu" — e o silencio seria lido
   * como saude, que e exatamente o estado em que esta queda vivia.
   */
  private renderRouting(lines: string[]) {
    lines.push(
      '# HELP restaurant_os_routing_provider_failures_total Quedas do roteirizador de rua por provedor e familia de causa; enquanto sobem, a rota e a taxa de entrega saem em linha reta em vez de rua real.',
      '# TYPE restaurant_os_routing_provider_failures_total counter',
    );
    for (const provider of ROUTING_PROVIDER_LABELS) {
      for (const reason of ROUTING_FAILURE_REASONS) {
        lines.push(
          `restaurant_os_routing_provider_failures_total${labelSet({
            provider,
            reason,
          })} ${this.routingFailures.get(`${provider}:${reason}`) ?? 0}`,
        );
      }
    }
  }

  private renderDeliveryRunCollect(lines: string[]) {
    lines.push(
      '# HELP restaurant_os_delivery_run_collect_legacy_null_expected_total Recolhimentos aceitos com expectedCashCents nulo junto das resolucoes (tela antiga em cache); enquanto for maior que zero, recusar o nulo derrubaria o recolhimento dessa tela.',
      '# TYPE restaurant_os_delivery_run_collect_legacy_null_expected_total counter',
      `restaurant_os_delivery_run_collect_legacy_null_expected_total ${this.deliveryRunCollectLegacyNullExpected}`,
    );
    // So depois do primeiro instantaneo: um zero antes dele afirmaria "sem
    // legado" sem ninguem ter olhado.
    lines.push(
      '# HELP restaurant_os_delivery_return_leg_failures_total Voltas de corrida que a derivacao pos-commit (a partir da parada onde a execucao terminou) desistiu de medir depois de duas tentativas; a volta fica pendente ate o replanejamento.',
      '# TYPE restaurant_os_delivery_return_leg_failures_total counter',
      `restaurant_os_delivery_return_leg_failures_total ${this.deliveryReturnLegFailures}`,
    );
    if (this.deliveryLegacyRunGroups !== null) {
      lines.push(
        '# HELP restaurant_os_delivery_legacy_run_groups Grupos de paradas sem DeliveryRun (adaptador legado) no ultimo instantaneo do painel de entregas; o adaptador so sai quando isto e o CLI delivery:legacy-runs ficarem em zero.',
        '# TYPE restaurant_os_delivery_legacy_run_groups gauge',
        `restaurant_os_delivery_legacy_run_groups ${this.deliveryLegacyRunGroups}`,
      );
    }
  }

  private renderRateLimit(lines: string[]) {
    lines.push(
      '# HELP restaurant_os_rate_limit_degraded_total Requisicoes cujo teto por IP foi contado na memoria do processo porque o Redis estava indisponivel; com N instancias o teto efetivo vira N vezes o configurado.',
      '# TYPE restaurant_os_rate_limit_degraded_total counter',
      `restaurant_os_rate_limit_degraded_total ${this.rateLimitDegraded}`,
      '# HELP restaurant_os_rate_limit_dependency_denied_total Requisicoes criticas recusadas porque o contador Redis compartilhado estava indisponivel.',
      '# TYPE restaurant_os_rate_limit_dependency_denied_total counter',
      `restaurant_os_rate_limit_dependency_denied_total ${this.rateLimitDependencyDenied}`,
      '# HELP restaurant_os_public_quote_without_cart_session_total Cotacoes aceitas sem sessao de carrinho; enquanto for maior que zero, exigir a sessao derrubaria cliente com a aba ja aberta.',
      '# TYPE restaurant_os_public_quote_without_cart_session_total counter',
      `restaurant_os_public_quote_without_cart_session_total ${this.quotesWithoutCartSession}`,
      // As duas causas saem SEMPRE, zeradas inclusive: sem isso "nenhuma
      // falha" e "a metrica sumiu" teriam a mesma cara.
      '# HELP restaurant_os_public_address_lookup_failures_total Cotacoes publicas que nao localizaram o endereco (503 ao cliente): postal_code = nenhuma base de CEP respondeu; geocoder = o CEP resolveu e o mapa nao devolveu ponto.',
      '# TYPE restaurant_os_public_address_lookup_failures_total counter',
      `restaurant_os_public_address_lookup_failures_total{cause="postal_code"} ${this.publicAddressLookupFailures.postal_code}`,
      `restaurant_os_public_address_lookup_failures_total{cause="geocoder"} ${this.publicAddressLookupFailures.geocoder}`,
    );
  }

  /**
   * As tres series saem SEMPRE, inclusive zeradas, pelo mesmo motivo das
   * series de integracao: sem isso o alerta nao consegue separar "nenhuma
   * recusa" de "a metrica sumiu" — e o silencio seria lido como saude.
   */
  private renderPublicQuoteQuota(lines: string[]) {
    lines.push(
      '# HELP restaurant_os_public_quote_quota_total Cotacoes publicas de entrega decididas pelo teto agregado da filial.',
      '# TYPE restaurant_os_public_quote_quota_total counter',
    );
    for (const outcome of PUBLIC_QUOTE_QUOTA_OUTCOMES) {
      lines.push(
        `restaurant_os_public_quote_quota_total${labelSet({ outcome })} ${
          this.publicQuoteQuota.get(outcome) ?? 0
        }`,
      );
    }
    lines.push(
      '# HELP restaurant_os_public_quote_quota_degraded_total Reservas contadas na memoria do processo porque o Redis estava indisponivel; com N instancias o teto efetivo vira N vezes o configurado.',
      '# TYPE restaurant_os_public_quote_quota_degraded_total counter',
      `restaurant_os_public_quote_quota_degraded_total ${this.publicQuoteQuotaDegraded}`,
    );
  }

  private renderIntegrations(lines: string[]) {
    const snapshot = this.integrations;
    if (!snapshot) return;

    const observedAtMs = snapshot.observedAtMs;
    const hasObservation =
      observedAtMs !== null && Number.isFinite(observedAtMs);
    const snapshotAgeSeconds = hasObservation
      ? Math.max(0, (Date.now() - observedAtMs) / 1000)
      : -1;

    lines.push(
      '# HELP restaurant_os_integration_probe_ready A ultima sonda de integracoes leu o banco e ainda esta fresca.',
      '# TYPE restaurant_os_integration_probe_ready gauge',
      `restaurant_os_integration_probe_ready ${
        snapshot.probeReady &&
        hasObservation &&
        snapshotAgeSeconds <= snapshot.maxSnapshotAgeSeconds
          ? 1
          : 0
      }`,
      '# HELP restaurant_os_integration_snapshot_age_seconds Idade da ultima sonda de integracoes; -1 significa nunca observada.',
      '# TYPE restaurant_os_integration_snapshot_age_seconds gauge',
      `restaurant_os_integration_snapshot_age_seconds ${snapshotAgeSeconds.toFixed(3)}`,
      '# HELP restaurant_os_integration_connections Conexoes de canal por estado.',
      '# TYPE restaurant_os_integration_connections gauge',
    );
    for (const status of INTEGRATION_CONNECTION_STATUSES) {
      lines.push(
        `restaurant_os_integration_connections${labelSet({ status })} ${snapshot.connections[status] ?? 0}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_integration_oldest_successful_sync_age_seconds Idade da sincronizacao bem-sucedida mais antiga entre as conexoes vivas; -1 significa nenhuma conexao viva.',
      '# TYPE restaurant_os_integration_oldest_successful_sync_age_seconds gauge',
      `restaurant_os_integration_oldest_successful_sync_age_seconds ${(snapshot.oldestSuccessfulSyncAgeSeconds ?? -1).toFixed(3)}`,
      '# HELP restaurant_os_integration_pending_commands Comandos de saida aguardando envio ao provedor, por tipo.',
      '# TYPE restaurant_os_integration_pending_commands gauge',
    );
    for (const type of PROVIDER_COMMAND_TYPES) {
      lines.push(
        `restaurant_os_integration_pending_commands${labelSet({ type })} ${snapshot.pendingCommands[type] ?? 0}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_integration_oldest_due_command_age_seconds Idade do comando ja devido e ainda nao enviado, por tipo; -1 significa nada devido.',
      '# TYPE restaurant_os_integration_oldest_due_command_age_seconds gauge',
    );
    for (const type of PROVIDER_COMMAND_TYPES) {
      lines.push(
        `restaurant_os_integration_oldest_due_command_age_seconds${labelSet({ type })} ${(
          snapshot.oldestDueCommandAgeSeconds[type] ?? -1
        ).toFixed(3)}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_integration_unconfirmed_commands Comandos parados com efeito desconhecido no provedor, aguardando reconciliacao, por tipo.',
      '# TYPE restaurant_os_integration_unconfirmed_commands gauge',
    );
    for (const type of PROVIDER_COMMAND_TYPES) {
      lines.push(
        `restaurant_os_integration_unconfirmed_commands${labelSet({ type })} ${snapshot.unconfirmedCommands[type] ?? 0}`,
      );
    }
  }

  private renderIfoodMisuse(lines: string[]) {
    const snapshot = this.ifoodMisuse;
    if (!snapshot) return;
    const connections = [...snapshot.connections].sort((a, b) =>
      a.connectionId.localeCompare(b.connectionId),
    );
    lines.push(
      '# HELP restaurant_os_ifood_api_requests_24h Chamadas a API do iFood nas ultimas 24 h, por conexao e familia de endpoint.',
      '# TYPE restaurant_os_ifood_api_requests_24h gauge',
    );
    for (const connection of connections) {
      for (const family of connection.families) {
        lines.push(
          `restaurant_os_ifood_api_requests_24h${labelSet({ connection: connection.connectionId, family: family.family })} ${family.requests}`,
        );
      }
    }
    lines.push(
      '# HELP restaurant_os_ifood_api_errors_24h Respostas de erro da API do iFood nas ultimas 24 h, por conexao, familia e classe (4xx, 5xx, transport).',
      '# TYPE restaurant_os_ifood_api_errors_24h gauge',
    );
    for (const connection of connections) {
      for (const family of connection.families) {
        const base = {
          connection: connection.connectionId,
          family: family.family,
        };
        lines.push(
          `restaurant_os_ifood_api_errors_24h${labelSet({ ...base, class: '4xx' })} ${family.errors4xx}`,
          `restaurant_os_ifood_api_errors_24h${labelSet({ ...base, class: '5xx' })} ${family.errors5xx}`,
          `restaurant_os_ifood_api_errors_24h${labelSet({ ...base, class: 'transport' })} ${family.transportFailures}`,
        );
      }
    }
    lines.push(
      '# HELP restaurant_os_ifood_api_error_rate_pct Taxa de erro (4xx+5xx sobre respostas) na API do iFood nas ultimas 24 h; -1 significa sem resposta na janela.',
      '# TYPE restaurant_os_ifood_api_error_rate_pct gauge',
    );
    for (const connection of connections) {
      for (const family of connection.families) {
        lines.push(
          `restaurant_os_ifood_api_error_rate_pct${labelSet({ connection: connection.connectionId, family: family.family })} ${(family.errorRatePct ?? -1).toFixed(2)}`,
        );
      }
    }
    lines.push(
      '# HELP restaurant_os_ifood_events_received_24h Eventos entregues pelo polling do iFood nas ultimas 24 h.',
      '# TYPE restaurant_os_ifood_events_received_24h gauge',
      '# HELP restaurant_os_ifood_events_acknowledged_24h Eventos confirmados (acknowledgment) ao iFood nas ultimas 24 h.',
      '# TYPE restaurant_os_ifood_events_acknowledged_24h gauge',
      '# HELP restaurant_os_ifood_events_redelivered_24h Eventos que o iFood reentregou por falta de ack (strike) nas ultimas 24 h.',
      '# TYPE restaurant_os_ifood_events_redelivered_24h gauge',
      '# HELP restaurant_os_ifood_ack_ratio_pct Eventos confirmados sobre entregues nas ultimas 24 h; -1 significa nenhum evento.',
      '# TYPE restaurant_os_ifood_ack_ratio_pct gauge',
      '# HELP restaurant_os_ifood_order_detail_overread_orders Pedidos cujo detalhe foi lido mais de 10 vezes nas ultimas 24 h.',
      '# TYPE restaurant_os_ifood_order_detail_overread_orders gauge',
      '# HELP restaurant_os_ifood_order_detail_max_reads Maior numero de leituras do detalhe de um mesmo pedido nas ultimas 24 h.',
      '# TYPE restaurant_os_ifood_order_detail_max_reads gauge',
      '# HELP restaurant_os_ifood_polling_min_interval_seconds Menor intervalo entre dois pollings respondidos nas ultimas 24 h; -1 significa menos de dois pollings.',
      '# TYPE restaurant_os_ifood_polling_min_interval_seconds gauge',
    );
    for (const connection of connections) {
      const labels = labelSet({ connection: connection.connectionId });
      lines.push(
        `restaurant_os_ifood_events_received_24h${labels} ${connection.eventsReceived}`,
        `restaurant_os_ifood_events_acknowledged_24h${labels} ${connection.eventsAcknowledged}`,
        `restaurant_os_ifood_events_redelivered_24h${labels} ${connection.redeliveredEvents}`,
        `restaurant_os_ifood_ack_ratio_pct${labels} ${(connection.ackRatioPct ?? -1).toFixed(2)}`,
        `restaurant_os_ifood_order_detail_overread_orders${labels} ${connection.orderDetailOverReadOrders}`,
        `restaurant_os_ifood_order_detail_max_reads${labels} ${connection.orderDetailMaxReads}`,
        `restaurant_os_ifood_polling_min_interval_seconds${labels} ${
          connection.pollingMinIntervalMs === null
            ? '-1'
            : (connection.pollingMinIntervalMs / 1000).toFixed(3)
        }`,
      );
    }
    lines.push(
      '# HELP restaurant_os_ifood_misuse_violation A politica de uso indevido do iFood esta sendo violada AGORA (1) por esta conexao e tipo.',
      '# TYPE restaurant_os_ifood_misuse_violation gauge',
    );
    for (const connection of connections) {
      for (const type of Object.keys(connection.violations).sort()) {
        lines.push(
          `restaurant_os_ifood_misuse_violation${labelSet({ connection: connection.connectionId, type })} ${connection.violations[type]}`,
        );
      }
    }
    // NOME DE METRICA PROPRIO, e nao um rotulo `severity` na serie de violacao
    // acima. Acrescentar rotulo muda o conjunto de rotulos de uma serie que ja
    // existe (quebrando `sum by` e painel), e — pior — a regra que hoje acende
    // com `max by (...) (..._misuse_violation) > 0` passaria a acender tambem
    // no aviso: uma inversao de severidade silenciosa, com o critico da
    // politica e o "ainda da tempo" no mesmo alarme. E o mesmo motivo escrito
    // em `renderIfoodApplications`.
    lines.push(
      '# HELP restaurant_os_ifood_misuse_warning A conexao entrou na faixa de AVISO (1) deste tipo: ainda dentro da politica do iFood, ou um dos alertas do criterio Shipping (polling falhando em serie, token sem renovar).',
      '# TYPE restaurant_os_ifood_misuse_warning gauge',
    );
    for (const connection of connections) {
      for (const type of Object.keys(connection.warnings).sort()) {
        lines.push(
          `restaurant_os_ifood_misuse_warning${labelSet({ connection: connection.connectionId, type })} ${connection.warnings[type]}`,
        );
      }
    }
    this.renderIfoodApplications(lines, snapshot);
  }

  /**
   * AS SERIES DA APLICACAO (Client ID compartilhado).
   *
   * NOME DE METRICA PROPRIO, e nao um rotulo `application` a mais nas series
   * por conexao: uma metrica cujo conjunto de rotulos muda de amostra para
   * amostra quebra qualquer `sum by`, e somar conexao com aplicacao contaria
   * a mesma chamada duas vezes.
   *
   * O ROTULO E A IMPRESSAO DIGITAL. `applicationRef` e `app-` + 24 hex de
   * SHA-256 com separador de dominio, produzido em
   * `ifoodApplicationRef(...)`. O clientId e credencial e nao entra aqui em
   * nenhuma hipotese — este texto vai para o painel e para o disco do
   * Prometheus.
   */
  private renderIfoodApplications(
    lines: string[],
    snapshot: IfoodMisuseMetricSnapshot,
  ) {
    const applications = [...snapshot.applications].sort((a, b) =>
      a.applicationRef.localeCompare(b.applicationRef),
    );
    lines.push(
      '# HELP restaurant_os_ifood_applications_observed Aplicativos do iFood (Client ID compartilhado por mais de uma conexao) que a sonda enxergou; maior que o numero de series abaixo significa teto por ciclo agindo.',
      '# TYPE restaurant_os_ifood_applications_observed gauge',
      `restaurant_os_ifood_applications_observed ${snapshot.applicationsObserved}`,
      '# HELP restaurant_os_ifood_application_connections Conexoes que compartilham o mesmo Client ID do iFood; e o raio do bloqueio, que atinge todas de uma vez.',
      '# TYPE restaurant_os_ifood_application_connections gauge',
    );
    for (const application of applications) {
      lines.push(
        `restaurant_os_ifood_application_connections${labelSet({ application: application.applicationRef })} ${application.connections}`,
      );
    }
    lines.push(
      '# HELP restaurant_os_ifood_application_error_rate_pct Taxa de erro do APLICATIVO inteiro nas ultimas 24 h, por familia com limiar na politica; -1 significa sem resposta na janela.',
      '# TYPE restaurant_os_ifood_application_error_rate_pct gauge',
    );
    for (const application of applications) {
      for (const family of application.families) {
        lines.push(
          `restaurant_os_ifood_application_error_rate_pct${labelSet({ application: application.applicationRef, family: family.family })} ${(family.errorRatePct ?? -1).toFixed(2)}`,
        );
      }
    }
    lines.push(
      '# HELP restaurant_os_ifood_application_ack_ratio_pct Eventos confirmados sobre entregues no APLICATIVO inteiro nas ultimas 24 h; -1 significa nenhum evento.',
      '# TYPE restaurant_os_ifood_application_ack_ratio_pct gauge',
    );
    for (const application of applications) {
      lines.push(
        `restaurant_os_ifood_application_ack_ratio_pct${labelSet({ application: application.applicationRef })} ${(application.ackRatioPct ?? -1).toFixed(2)}`,
      );
    }
    lines.push(
      '# HELP restaurant_os_ifood_application_misuse_violation A politica de uso indevido do iFood esta sendo violada AGORA (1) pelo APLICATIVO inteiro, somando as conexoes que compartilham o Client ID.',
      '# TYPE restaurant_os_ifood_application_misuse_violation gauge',
    );
    for (const application of applications) {
      for (const type of Object.keys(application.violations).sort()) {
        lines.push(
          `restaurant_os_ifood_application_misuse_violation${labelSet({ application: application.applicationRef, type })} ${application.violations[type]}`,
        );
      }
    }
    // O AVISO DO AGREGADO E A UNICA SAIDA QUE ELE TEM. O motor de alertas
    // levanta alerta de aplicacao so quando ha violacao
    // (`alerts-engine.service.ts:1290`): o aviso da uniao era calculado e
    // descartado. Aqui ele vira serie.
    //
    // `POLLING_FAILURE_STREAK` na uniao MEDE MENOS, nunca mais: qualquer
    // polling respondido de qualquer conexao zera a sequencia, entao a serie so
    // acende quando o rabo do fluxo somado e falha em TODAS elas — que e
    // justamente o aplicativo inteiro cego. Falso negativo possivel, falso
    // positivo nao; o oposto do que acontecia com `POLLING_TOO_FAST`, que por
    // isso e filtrado no nucleo.
    lines.push(
      '# HELP restaurant_os_ifood_application_misuse_warning O APLICATIVO inteiro entrou na faixa de AVISO (1) deste tipo, somando as conexoes que compartilham o Client ID; ainda dentro da politica.',
      '# TYPE restaurant_os_ifood_application_misuse_warning gauge',
    );
    for (const application of applications) {
      for (const type of Object.keys(application.warnings).sort()) {
        lines.push(
          `restaurant_os_ifood_application_misuse_warning${labelSet({ application: application.applicationRef, type })} ${application.warnings[type]}`,
        );
      }
    }
  }

  private renderInbox(lines: string[]) {
    lines.push(
      '# HELP restaurant_os_inbox_deliveries_total Entregas recebidas pela Inbox por consumidor e resultado.',
      '# TYPE restaurant_os_inbox_deliveries_total counter',
      '# HELP restaurant_os_inbox_processing_duration_seconds_sum Tempo acumulado das transacoes da Inbox.',
      '# TYPE restaurant_os_inbox_processing_duration_seconds_sum counter',
      '# HELP restaurant_os_inbox_processing_duration_seconds_count Quantidade de transacoes cronometradas da Inbox.',
      '# TYPE restaurant_os_inbox_processing_duration_seconds_count counter',
    );

    for (const series of [...this.inboxDeliveries.values()].sort((a, b) =>
      `${a.consumer}:${a.outcome}`.localeCompare(`${b.consumer}:${b.outcome}`),
    )) {
      const labels = labelSet({
        consumer: series.consumer,
        outcome: series.outcome,
      });
      lines.push(
        `restaurant_os_inbox_deliveries_total${labels} ${series.count}`,
        `restaurant_os_inbox_processing_duration_seconds_sum${labels} ${series.durationSeconds.toFixed(6)}`,
        `restaurant_os_inbox_processing_duration_seconds_count${labels} ${series.count}`,
      );
    }
  }

  private renderOutbox(lines: string[]) {
    const snapshot = this.outbox;
    if (!snapshot) return;
    const readiness = evaluateOutboxReadiness(snapshot);
    const snapshotAgeSeconds = readiness.snapshotAgeSeconds ?? -1;

    lines.push(
      '# HELP restaurant_os_outbox_enabled O relay Kafka/outbox esta habilitado neste ambiente.',
      '# TYPE restaurant_os_outbox_enabled gauge',
      `restaurant_os_outbox_enabled ${snapshot.enabled ? 1 : 0}`,
      '# HELP restaurant_os_outbox_ready O snapshot esta fresco e sem dead-letter, leases expirados ou quarentena.',
      '# TYPE restaurant_os_outbox_ready gauge',
      `restaurant_os_outbox_ready ${readiness.ready ? 1 : 0}`,
      '# HELP restaurant_os_outbox_snapshot_age_seconds Idade do snapshot; -1 significa nunca observado.',
      '# TYPE restaurant_os_outbox_snapshot_age_seconds gauge',
      `restaurant_os_outbox_snapshot_age_seconds ${snapshotAgeSeconds.toFixed(3)}`,
      '# HELP restaurant_os_outbox_events Eventos persistidos por estado.',
      '# TYPE restaurant_os_outbox_events gauge',
    );
    for (const status of [
      'PENDING',
      'PROCESSING',
      'PUBLISHED',
      'FAILED',
      'DEAD_LETTER',
      'SUPERSEDED_NOTIFICATION',
    ] as const) {
      lines.push(
        `restaurant_os_outbox_events${labelSet({ status })} ${snapshot.events[status]}`,
      );
    }
    lines.push(
      '# HELP restaurant_os_outbox_oldest_unpublished_age_seconds Idade do evento nao publicado mais antigo; -1 significa backlog vazio.',
      '# TYPE restaurant_os_outbox_oldest_unpublished_age_seconds gauge',
      `restaurant_os_outbox_oldest_unpublished_age_seconds ${(snapshot.oldestUnpublishedAgeSeconds ?? -1).toFixed(3)}`,
      '# HELP restaurant_os_outbox_stale_processing_events Leases PROCESSING expirados aguardando recovery.',
      '# TYPE restaurant_os_outbox_stale_processing_events gauge',
      `restaurant_os_outbox_stale_processing_events ${snapshot.staleProcessingEvents}`,
      '# HELP restaurant_os_outbox_quarantined_publishers Publishers em quarentena distribuida apos timeout ambiguo.',
      '# TYPE restaurant_os_outbox_quarantined_publishers gauge',
      `restaurant_os_outbox_quarantined_publishers ${snapshot.quarantinedPublishers}`,
    );
  }

  /**
   * SO SAI DEPOIS DA PRIMEIRA AMOSTRA, e a ausencia e deliberada.
   *
   * Mesma regra escrita em `readPublicPixExposure`: "nunca medido" nao pode ser
   * lido como "todo mundo dentro do SLO". Uma serie zerada aqui diria que
   * ninguem passou do limiar; a ausencia diz que ninguem mediu — e so a segunda
   * e verdade enquanto o coletor do navegador estiver desligado por amostragem.
   */
  private renderRum(lines: string[]) {
    if (
      this.rumVitals.size === 0 &&
      this.rumLayoutShifts.size === 0 &&
      this.rumSamples.size === 0
    ) {
      return;
    }

    lines.push(
      '# HELP restaurant_os_rum_web_vital_seconds Medida de campo do navegador do cliente (LCP e INP) em segundos, por app e classe de rota.',
      '# TYPE restaurant_os_rum_web_vital_seconds histogram',
    );
    for (const [key, series] of [...this.rumVitals.entries()].sort()) {
      const [app, route, metric, definition] = key.split('\u0000');
      const baseLabels = {
        app,
        route,
        metric,
        ...(definition ? { definition } : {}),
      };
      RUM_VITAL_BUCKETS_SECONDS.forEach((upperBound, index) => {
        lines.push(
          `restaurant_os_rum_web_vital_seconds_bucket${labelSet({ ...baseLabels, le: String(upperBound) })} ${series.buckets[index]}`,
        );
      });
      lines.push(
        `restaurant_os_rum_web_vital_seconds_bucket${labelSet({ ...baseLabels, le: '+Inf' })} ${series.count}`,
        `restaurant_os_rum_web_vital_seconds_sum${labelSet(baseLabels)} ${series.sum.toFixed(6)}`,
        `restaurant_os_rum_web_vital_seconds_count${labelSet(baseLabels)} ${series.count}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_rum_layout_shift_score Deslocamento cumulativo de layout (CLS) medido no navegador do cliente; adimensional.',
      '# TYPE restaurant_os_rum_layout_shift_score histogram',
    );
    for (const [key, series] of [...this.rumLayoutShifts.entries()].sort()) {
      const [app, route, definition] = key.split('\u0000');
      const baseLabels = { app, route, ...(definition ? { definition } : {}) };
      RUM_LAYOUT_SHIFT_BUCKETS.forEach((upperBound, index) => {
        lines.push(
          `restaurant_os_rum_layout_shift_score_bucket${labelSet({ ...baseLabels, le: String(upperBound) })} ${series.buckets[index]}`,
        );
      });
      lines.push(
        `restaurant_os_rum_layout_shift_score_bucket${labelSet({ ...baseLabels, le: '+Inf' })} ${series.count}`,
        `restaurant_os_rum_layout_shift_score_sum${labelSet(baseLabels)} ${series.sum.toFixed(6)}`,
        `restaurant_os_rum_layout_shift_score_count${labelSet(baseLabels)} ${series.count}`,
      );
    }

    // QUEM mediu, sem cruzar com a rota. E o denominador honesto do numero
    // acima: um p75 excelente colhido so de aparelho bom em 4G nao descreve a
    // clientela de um bairro, e sem esta serie nao ha como perceber isso.
    lines.push(
      '# HELP restaurant_os_rum_samples_total Amostras de campo recebidas, por app, metrica, classe de rede e classe de aparelho.',
      '# TYPE restaurant_os_rum_samples_total counter',
    );
    for (const [key, count] of [...this.rumSamples.entries()].sort()) {
      const [app, metric, connection, device, definition] = key.split('\u0000');
      lines.push(
        `restaurant_os_rum_samples_total${labelSet({
          app,
          metric,
          connection,
          device_class: device,
          ...(definition ? { definition } : {}),
        })} ${count}`,
      );
    }
  }

  private renderBackgroundJobs(lines: string[]) {
    const snapshot = this.backgroundJobs;
    if (!snapshot) return;

    const observedAtMs = snapshot.observedAtMs;
    const hasValidObservation =
      observedAtMs !== null && Number.isFinite(observedAtMs);
    const snapshotAgeSeconds = hasValidObservation
      ? Math.max(0, (Date.now() - observedAtMs) / 1000)
      : -1;
    lines.push(
      '# HELP restaurant_os_background_jobs_ready Ultimo probe BullMQ e heartbeat distribuido estao saudaveis.',
      '# TYPE restaurant_os_background_jobs_ready gauge',
      `restaurant_os_background_jobs_ready ${snapshot.probeReady && hasValidObservation && snapshotAgeSeconds <= snapshot.maxSnapshotAgeSeconds ? 1 : 0}`,
      '# HELP restaurant_os_background_jobs_snapshot_age_seconds Idade do ultimo snapshot BullMQ valido; -1 significa nunca observado.',
      '# TYPE restaurant_os_background_jobs_snapshot_age_seconds gauge',
      `restaurant_os_background_jobs_snapshot_age_seconds ${snapshotAgeSeconds.toFixed(3)}`,
      '# HELP restaurant_os_background_jobs_workers_active Workers com heartbeat ainda valido.',
      '# TYPE restaurant_os_background_jobs_workers_active gauge',
      `restaurant_os_background_jobs_workers_active ${snapshot.activeWorkers}`,
      '# HELP restaurant_os_background_jobs_worker_heartbeat_age_seconds Idade do heartbeat mais recente; -1 significa ausente.',
      '# TYPE restaurant_os_background_jobs_worker_heartbeat_age_seconds gauge',
      `restaurant_os_background_jobs_worker_heartbeat_age_seconds ${(snapshot.heartbeatAgeSeconds ?? -1).toFixed(3)}`,
      '# HELP restaurant_os_background_jobs_worker_lane_required Lane de worker exigida pela configuracao efetiva.',
      '# TYPE restaurant_os_background_jobs_worker_lane_required gauge',
      '# HELP restaurant_os_background_jobs_worker_lane_active Workers com heartbeat valido por lane.',
      '# TYPE restaurant_os_background_jobs_worker_lane_active gauge',
      '# HELP restaurant_os_background_jobs_queue_jobs Jobs retidos por estado na fila operacional.',
      '# TYPE restaurant_os_background_jobs_queue_jobs gauge',
    );
    for (const lane of WORKER_LANES) {
      const state = snapshot.workerLanes[lane];
      lines.push(
        `restaurant_os_background_jobs_worker_lane_required${labelSet({ lane })} ${state.required ? 1 : 0}`,
        `restaurant_os_background_jobs_worker_lane_active${labelSet({ lane })} ${state.activeWorkers}`,
      );
    }

    const states: Array<[string, number]> = [
      ['waiting', snapshot.queueJobs.waiting],
      ['active', snapshot.queueJobs.active],
      ['delayed', snapshot.queueJobs.delayed],
      ['prioritized', snapshot.queueJobs.prioritized],
      ['paused', snapshot.queueJobs.paused],
      ['waiting_children', snapshot.queueJobs.waitingChildren],
    ];
    for (const [state, count] of states) {
      lines.push(
        `restaurant_os_background_jobs_queue_jobs${labelSet({ state })} ${count}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_background_jobs_oldest_pending_age_seconds Idade do job pendente mais antigo; -1 significa fila vazia.',
      '# TYPE restaurant_os_background_jobs_oldest_pending_age_seconds gauge',
      `restaurant_os_background_jobs_oldest_pending_age_seconds ${(snapshot.oldestPendingAgeSeconds ?? -1).toFixed(3)}`,
      '# HELP restaurant_os_background_jobs_processed_total Jobs processados segundo o contador distribuido do BullMQ.',
      '# TYPE restaurant_os_background_jobs_processed_total counter',
      `restaurant_os_background_jobs_processed_total${labelSet({ outcome: 'completed' })} ${snapshot.completedTotal}`,
      `restaurant_os_background_jobs_processed_total${labelSet({ outcome: 'failed' })} ${snapshot.failedTotal}`,
      '# HELP restaurant_os_background_jobs_dead_letter_jobs Jobs aguardando revisao manual na DLQ.',
      '# TYPE restaurant_os_background_jobs_dead_letter_jobs gauge',
      `restaurant_os_background_jobs_dead_letter_jobs ${snapshot.deadLetterJobs}`,
      '# HELP restaurant_os_background_jobs_scheduler_lag_seconds Atraso alem do intervalo esperado por job; -1 significa sem baseline.',
      '# TYPE restaurant_os_background_jobs_scheduler_lag_seconds gauge',
    );
    for (const [job, lag] of Object.entries(
      snapshot.schedulerLagSeconds,
    ).sort()) {
      lines.push(
        `restaurant_os_background_jobs_scheduler_lag_seconds${labelSet({ job })} ${(lag ?? -1).toFixed(3)}`,
      );
    }
  }
}
