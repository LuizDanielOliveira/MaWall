import {
  IntegrationAdapterError,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../../../integrations/contracts/integration-adapter';

/**
 * DUBLE DA FOCUS NFe: cliente real, fio falso (nota fiscal, F3).
 *
 * Fora de spec de proposito: o spec do adaptador e os specs de integracao do
 * disparo (FS-4b) usam o MESMO duble, com o mesmo vocabulario. Mora numa
 * pasta `testing` propria, separada do codigo de producao, no molde de
 * `src/payments/testing`. Nenhum codigo de producao o importa; enquanto o
 * `tsconfig.build.json` so exclui `src/testing/**`, o build o compila como
 * codigo morto, como os dubles dos pagamentos.
 *
 * Regras do roteiro (as mesmas do duble das Orders do Mercado Pago):
 * - cada rota tem uma fila, que anda ate sobrar UMA entrada, e a ultima
 *   repete;
 * - rota sem roteiro responde a RECUSA DO DUBLE: HTTP 418 com o codigo
 *   `duble_sem_roteiro`, que o cliente le como `INVALID_REQUEST` (nao
 *   repetivel, com `providerCode` proprio). Um erro de rede comum viraria
 *   `UNKNOWN_OUTCOME`, que e repetivel, e um teste de "tentar de novo"
 *   passaria por acidente de roteiro. A chamada tambem fica em `unscripted`,
 *   e `assertEveryCallScripted()` derruba o teste que a engoliu;
 * - toda chamada fica em `calls`, inclusive as que falharam.
 */

/** O `codigo` da recusa do duble para rota sem roteiro. */
export const FAKE_FOCUS_UNSCRIPTED_CODE = 'duble_sem_roteiro';

/** Status que a Focus nao usa: a recusa do duble nunca se confunde. */
const UNSCRIPTED_STATUS = 418;

export type FocusRoute =
  | 'issueNfce'
  | 'getNfce'
  | 'cancelNfce'
  | 'createCompany'
  | 'updateCompany'
  | 'getCompany'
  /** O XML da nota pelo `caminho_xml_*` do retrato (FS-4b). */
  | 'downloadXml';

export type FocusScriptEntry =
  /**
   * Resposta HTTP (status + corpo ja decodificado). `delayMs` segura a
   * resposta (a Focus ou a SEFAZ lentas), para o teste que confere a hora de
   * cada envio numa passada.
   */
  | {
      status: number;
      body?: unknown;
      headers?: Record<string, string>;
      delayMs?: number;
    }
  /** O prazo estourou depois de o pedido sair: efeito desconhecido. */
  | { kind: 'timeout' }
  /** Recusado antes do fio (disjuntor aberto, prazo ja vencido). */
  | { kind: 'never-dispatched' };

export type FocusScript = Partial<Record<FocusRoute, FocusScriptEntry[]>>;

/** A rota de uma requisicao, pelo metodo e pelo caminho. */
export function focusRoute(request: HttpRequest): FocusRoute | null {
  let path: string;
  try {
    path = new URL(request.url).pathname;
  } catch {
    return null;
  }
  const { method } = request;
  if (method === 'POST' && path === '/v2/nfce') return 'issueNfce';
  if (method === 'GET' && /^\/v2\/nfce\/[^/]+$/u.test(path)) return 'getNfce';
  if (method === 'DELETE' && /^\/v2\/nfce\/[^/]+$/u.test(path)) {
    return 'cancelNfce';
  }
  if (method === 'POST' && path === '/v2/empresas') return 'createCompany';
  if (method === 'PUT' && /^\/v2\/empresas\/[^/]+$/u.test(path)) {
    return 'updateCompany';
  }
  if (method === 'GET' && /^\/v2\/empresas\/[^/]+$/u.test(path)) {
    return 'getCompany';
  }
  if (method === 'GET' && /\.xml$/u.test(path)) return 'downloadXml';
  return null;
}

export class FakeFocusNfeTransport implements IntegrationHttpTransport {
  readonly calls: HttpRequest[] = [];
  /** Metodo e rota (ou caminho) de cada chamada que nao tinha roteiro. */
  readonly unscripted: string[] = [];

  constructor(private readonly script: FocusScript = {}) {}

  /** Acrescenta respostas a uma rota (para o meio de um teste). */
  push(route: FocusRoute, ...entries: FocusScriptEntry[]) {
    const queue = this.script[route] ?? [];
    queue.push(...entries);
    this.script[route] = queue;
  }

  callsTo(route: FocusRoute): HttpRequest[] {
    return this.calls.filter((call) => focusRoute(call) === route);
  }

  /** Falha se alguma chamada caiu sem roteiro (para o fim do teste). */
  assertEveryCallScripted() {
    if (this.unscripted.length > 0) {
      throw new Error(
        `Focus falsa chamada sem roteiro: ${this.unscripted.join(', ')}`,
      );
    }
  }

  request(request: HttpRequest): Promise<HttpResponse> {
    this.calls.push(request);
    const route = focusRoute(request);
    const queue = route ? this.script[route] : undefined;
    if (!route || !queue || queue.length === 0) {
      this.unscripted.push(`${request.method} ${route ?? 'rota desconhecida'}`);
      return Promise.resolve({
        status: UNSCRIPTED_STATUS,
        body: {
          codigo: FAKE_FOCUS_UNSCRIPTED_CODE,
          mensagem: 'Focus falsa sem roteiro para esta rota.',
        },
        headers: {},
      });
    }
    const entry =
      queue.length > 1 ? (queue.shift() as FocusScriptEntry) : queue[0];
    if ('kind' in entry) {
      return Promise.reject(
        entry.kind === 'timeout'
          ? new IntegrationAdapterError(
              'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
              'Prazo estourado.',
              true,
            )
          : new IntegrationAdapterError(
              'INTEGRATION_HTTP_CIRCUIT_OPEN',
              'Disjuntor aberto.',
              true,
              true,
            ),
      );
    }
    const response: HttpResponse = {
      status: entry.status,
      body: entry.body ?? null,
      headers: entry.headers ?? {},
    };
    if (!entry.delayMs) return Promise.resolve(response);
    return new Promise((resolve) => {
      setTimeout(() => resolve(response), entry.delayMs);
    });
  }
}
