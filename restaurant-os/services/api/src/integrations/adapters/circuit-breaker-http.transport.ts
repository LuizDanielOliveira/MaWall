import {
  IntegrationAdapterError,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../contracts/integration-adapter';

/**
 * Cinco falhas seguidas de transporte descrevem provedor fora do ar, nao azar.
 */
const FAILURE_THRESHOLD = 5;
/**
 * Janela curta DE PROPOSITO. O parceiro exige polling em no maximo 30s para
 * manter a LOJA ONLINE: um circuito que ficasse aberto mais que isso tiraria a
 * loja do ar por conta propria. Com 20s o proximo ciclo de polling sempre
 * encontra o circuito ja em meia-abertura — o que o disjuntor corta e a
 * repeticao DENTRO de um mesmo ciclo (o laco de paginas de um pull pode bater
 * dezenas de vezes no mesmo host morto, cada uma esperando o timeout inteiro).
 */
const OPEN_WINDOW_MS = 20_000;
/**
 * Os hosts vem da configuracao da conexao, entao o mapa e limitado: sem teto,
 * uma configuracao errada (ou hostil) faria o estado crescer sem limite. Acima
 * do teto o disjuntor FALHA ABERTO — deixa passar — porque bloquear e sempre
 * pior do que nao proteger.
 */
const MAX_TRACKED_HOSTS = 64;

type BreakerState = {
  consecutiveFailures: number;
  openedAtMs: number | null;
  probeInFlight: boolean;
};

/**
 * Disjuntor ASSIMETRICO sobre o transporte HTTP das integracoes.
 *
 * POR QUE ASSIMETRICO. Interromper LEITURA quando o provedor esta fora do ar
 * economiza timeout e devolve o worker para o que importa. Interromper ESCRITA
 * seria reproduzir exatamente a falha que este trabalho existe para consertar:
 * o aceite do pedido que nunca sai. Por isso so `GET` pode ser barrado —
 * `POST`, `PUT`, `PATCH` e `DELETE` (aceite, ack de eventos, preparo,
 * despacho, catalogo) passam SEMPRE, mesmo com o circuito aberto, e o diario
 * de comandos continua sendo quem decide retentativa.
 *
 * A chave e o HOST, nao a conexao: o transporte nao ve `connectionId`, e o
 * dominio de falha real e o provedor. Duas filiais no mesmo parceiro
 * compartilham o mesmo destino fora do ar — e devem mesmo compartilhar o
 * circuito.
 *
 * O erro do circuito aberto e `IntegrationAdapterError` com `retryable: true`
 * e `neverDispatched: true` de proposito: qualquer outro erro seria traduzido
 * em desfecho `UNKNOWN` e abriria caso de reconciliacao humana para uma
 * requisicao que comprovadamente nunca saiu daqui.
 */
export class CircuitBreakerHttpTransport implements IntegrationHttpTransport {
  private readonly states = new Map<string, BreakerState>();

  constructor(private readonly inner: IntegrationHttpTransport) {}

  async request(request: HttpRequest): Promise<HttpResponse> {
    const host = hostOf(request.url);
    const state = host ? this.stateFor(host) : null;
    const readOnly = request.method === 'GET';
    const nowMs = Date.now();

    if (state && readOnly && this.shouldBlock(state, nowMs)) {
      throw new IntegrationAdapterError(
        'INTEGRATION_HTTP_CIRCUIT_OPEN',
        'O provedor falhou em sequencia; a leitura foi interrompida ate a proxima sondagem.',
        true,
        true,
      );
    }
    const isProbe = state?.probeInFlight === true;

    try {
      const response = await this.inner.request(request);
      if (isFailedResponse(response.status)) {
        this.recordFailure(state, isProbe);
      } else {
        this.recordSuccess(state);
      }
      return response;
    } catch (error) {
      // So falha de TRANSPORTE conta. Resposta grande demais ou payload
      // invalido sao problema nosso ou do contrato, nao do provedor estar
      // fora do ar — abrir o circuito por isso esconderia o bug real.
      if (error instanceof IntegrationAdapterError && error.retryable) {
        this.recordFailure(state, isProbe);
      } else if (isProbe && state) {
        state.probeInFlight = false;
      }
      throw error;
    }
  }

  private stateFor(host: string): BreakerState | null {
    const existing = this.states.get(host);
    if (existing) return existing;
    if (this.states.size >= MAX_TRACKED_HOSTS) return null;
    const created: BreakerState = {
      consecutiveFailures: 0,
      openedAtMs: null,
      probeInFlight: false,
    };
    this.states.set(host, created);
    return created;
  }

  /** Decide o bloqueio e ja promove a meia-abertura quando a janela vence. */
  private shouldBlock(state: BreakerState, nowMs: number): boolean {
    if (state.openedAtMs === null) return false;
    if (state.probeInFlight) return true;
    if (nowMs - state.openedAtMs < OPEN_WINDOW_MS) return true;
    // Meia-abertura: UMA sondagem passa e decide o destino do circuito.
    state.probeInFlight = true;
    return false;
  }

  private recordFailure(state: BreakerState | null, isProbe: boolean) {
    if (!state) return;
    state.probeInFlight = false;
    state.consecutiveFailures += 1;
    // A sondagem que falha reabre o circuito na hora, sem esperar o limiar de
    // novo — o provedor acabou de provar que continua fora.
    if (isProbe || state.consecutiveFailures >= FAILURE_THRESHOLD) {
      state.openedAtMs = Date.now();
    }
  }

  private recordSuccess(state: BreakerState | null) {
    if (!state) return;
    state.probeInFlight = false;
    state.consecutiveFailures = 0;
    state.openedAtMs = null;
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function isFailedResponse(status: number): boolean {
  // 429 entra: excesso de chamada e indisponibilidade para nosso efeito, e
  // insistir e a pior reacao possivel. 4xx comum fica de fora — e contrato
  // errado nosso, e o circuito nao deve mascarar isso.
  return status >= 500 || status === 429;
}
