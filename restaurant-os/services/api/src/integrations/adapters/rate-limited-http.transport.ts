import {
  IntegrationAdapterError,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../contracts/integration-adapter';

/**
 * Orcamento padrao de LEITURA por faixa (host x lane). O laco de paginas de um
 * pull pode bater dezenas de vezes no mesmo host num ciclo; 30 de capacidade
 * com 10/s de recarga cobre o ciclo normal de polling com folga e ainda corta
 * o degenerado (retry burro, laco de paginacao quebrado) antes de o PROVEDOR
 * cortar com 429 — que custa reputacao de parceiro, nao so uma requisicao.
 */
const DEFAULT_CAPACITY = 30;
const DEFAULT_REFILL_PER_SECOND = 10;
/**
 * 429 sem Retry-After: janela padrao alinhada a do disjuntor (20s), pelo mesmo
 * motivo — o parceiro exige polling em no maximo 30s para manter a loja
 * online, e um embargo mais longo que isso tiraria a loja do ar por conta
 * propria.
 */
const RETRY_AFTER_FALLBACK_MS = 20_000;
/**
 * Teto do embargo mesmo quando o provedor pede mais. Um Retry-After de horas
 * (bug ou hostilidade do outro lado) nao pode congelar a integracao inteira:
 * apos o teto tentamos UMA requisicao — se o provedor mantiver o 429, o
 * embargo recomeca, entao o custo de discordar dele e uma requisicao a cada
 * cinco minutos.
 */
const RETRY_AFTER_MAX_MS = 5 * 60_000;
/**
 * Mesmo racional do disjuntor: as faixas derivam da configuracao das
 * conexoes; acima do teto o limiter FALHA ABERTO (deixa passar), porque
 * bloquear por falta de memoria de contabilidade e pior que nao proteger.
 */
const MAX_TRACKED_LANES = 128;

type LaneState = {
  tokens: number;
  lastRefillAtMs: number;
  /** Embargo imposto PELO PROVEDOR via 429 (+Retry-After). */
  blockedUntilMs: number | null;
};

export type RateLimitBudget = { capacity: number; refillPerSecond: number };

export type RateLimitedHttpTransportOptions = {
  /** Orcamento padrao de leitura; escrita nao tem orcamento local (ver doc). */
  read?: Partial<RateLimitBudget>;
  /** Relogio injetavel para os testes provarem recarga/embargo sem esperar. */
  now?: () => number;
};

/**
 * Token bucket por provider x capability SOBRE o disjuntor de circuito.
 *
 * A chave e (host, lane): o host e o dominio real do provedor — duas filiais
 * no mesmo parceiro dividem o MESMO rate limit do outro lado, entao devem
 * dividir o mesmo balde aqui. A lane traduz capability no vocabulario que o
 * transporte enxerga: `GET` e leitura (pull/espelho), o resto e comando
 * (aceite, despacho, catalogo, merchant). Granularidade mais fina que isso
 * (por stream, por tipo de comando) pertence ao chamador, que conhece o
 * dominio — o transporte protege o PROVEDOR, nao a semantica.
 *
 * Duas regras, com origens diferentes:
 *
 * 1. ORCAMENTO LOCAL (token bucket) — so para LEITURA. E a mesma assimetria
 *    do disjuntor: barrar um GET economiza timeout; barrar um ACCEPT_ORDER
 *    reproduziria a falha que o diario de comandos existe para impedir (o
 *    aceite que nunca sai). Leitura sem token falha RAPIDO com erro retryable
 *    — o runner de sync trata como ciclo adiado, nunca como credencial morta.
 *
 * 2. EMBARGO DO PROVEDOR (429 + Retry-After) — para a lane INTEIRA, leitura
 *    ou escrita. Aqui a ordem veio DO PARCEIRO, nao de inferencia nossa:
 *    insistir custa penalidade de parceria. Bloquear escrita e seguro neste
 *    caso porque o erro e `retryable: true` e a requisicao comprovadamente
 *    NAO saiu — o adapter classifica TRANSIENT (nunca UNKNOWN), o diario
 *    reagenda com backoff e nenhum caso de reconciliacao humana e aberto.
 *
 * O limiter fica POR FORA do disjuntor de proposito: um bloqueio local nunca
 * chega ao disjuntor, entao nao conta como "falha do provedor" — contar
 * abriria o circuito por causa de um freio nosso.
 */
export class RateLimitedHttpTransport implements IntegrationHttpTransport {
  private readonly lanes = new Map<string, LaneState>();
  private readonly budget: RateLimitBudget;
  private readonly now: () => number;

  constructor(
    private readonly inner: IntegrationHttpTransport,
    options: RateLimitedHttpTransportOptions = {},
  ) {
    this.budget = {
      capacity: options.read?.capacity ?? DEFAULT_CAPACITY,
      refillPerSecond:
        options.read?.refillPerSecond ?? DEFAULT_REFILL_PER_SECOND,
    };
    this.now = options.now ?? Date.now;
  }

  async request(request: HttpRequest): Promise<HttpResponse> {
    const host = hostOf(request.url);
    const readOnly = request.method === 'GET';
    const lane = host
      ? this.laneFor(`${host}|${readOnly ? 'read' : 'write'}`)
      : null;
    const nowMs = this.now();

    if (lane) {
      if (lane.blockedUntilMs !== null && nowMs < lane.blockedUntilMs) {
        throw rateLimited(
          'O provedor pediu silencio (429/Retry-After); a requisicao foi segurada ate o prazo.',
        );
      }
      // Prazo vencido: a proxima requisicao e a sondagem que decide se o
      // embargo acabou (o 429 dela reabriria o embargo la embaixo).
      lane.blockedUntilMs = null;

      if (readOnly) {
        this.refill(lane, nowMs);
        if (lane.tokens < 1) {
          throw rateLimited(
            'O orcamento local de leitura deste provedor esgotou; a leitura volta na proxima recarga.',
          );
        }
        lane.tokens -= 1;
      }
    }

    const response = await this.inner.request(request);
    if (lane && response.status === 429) {
      const retryAfterMs = retryAfterMsOf(response.headers, nowMs);
      lane.blockedUntilMs = nowMs + retryAfterMs;
    }
    return response;
  }

  private laneFor(key: string): LaneState | null {
    const existing = this.lanes.get(key);
    if (existing) return existing;
    if (this.lanes.size >= MAX_TRACKED_LANES) return null;
    const created: LaneState = {
      tokens: this.budget.capacity,
      lastRefillAtMs: this.now(),
      blockedUntilMs: null,
    };
    this.lanes.set(key, created);
    return created;
  }

  private refill(lane: LaneState, nowMs: number): void {
    const elapsedMs = Math.max(0, nowMs - lane.lastRefillAtMs);
    if (elapsedMs === 0) return;
    lane.tokens = Math.min(
      this.budget.capacity,
      lane.tokens + (elapsedMs / 1_000) * this.budget.refillPerSecond,
    );
    lane.lastRefillAtMs = nowMs;
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    // URL ilegivel: sem host nao ha faixa — o limiter falha ABERTO e deixa o
    // transporte real recusar do jeito dele.
    return null;
  }
}

/**
 * `retryable: true` + `neverDispatched: true` sao a espinha do desenho: o
 * adapter traduz em TRANSIENT (retentativa com backoff), nunca em UNKNOWN — a
 * requisicao nunca saiu daqui, entao abrir reconciliacao humana seria alarme
 * falso por definicao. A flag `neverDispatched` e o que carrega essa garantia
 * ate os catch genericos dos comandos de escrita (ver
 * `commandOutcomeFromError`): `retryable` sozinho nao basta, porque um timeout
 * em voo tambem e retryable e la o efeito e desconhecido.
 */
function rateLimited(message: string): IntegrationAdapterError {
  return new IntegrationAdapterError(
    'INTEGRATION_HTTP_RATE_LIMITED',
    message,
    true,
    true,
  );
}

/**
 * Retry-After em segundos ("120") ou HTTP-date, com piso de 1s e teto de 5min.
 * Ausente ou ilegivel cai na janela padrao — 429 sem prazo continua sendo uma
 * ordem de silencio, so que de duracao nossa.
 */
export function retryAfterMsOf(
  headers: Record<string, string> | undefined,
  nowMs: number,
): number {
  const raw = headers?.['retry-after']?.trim();
  if (!raw) return RETRY_AFTER_FALLBACK_MS;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) {
    return clampRetryAfter(seconds * 1_000);
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return clampRetryAfter(dateMs - nowMs);
  }
  return RETRY_AFTER_FALLBACK_MS;
}

function clampRetryAfter(ms: number): number {
  return Math.min(RETRY_AFTER_MAX_MS, Math.max(1_000, ms));
}
