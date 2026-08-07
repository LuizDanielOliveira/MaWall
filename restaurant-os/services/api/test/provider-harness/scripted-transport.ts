import {
  IntegrationAdapterError,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
  type IntegrationSecretResolver,
} from '../../src/integrations/contracts/integration-adapter';

/**
 * Transporte HTTP programavel do harness de provider.
 *
 * Extraido do padrao `buildAdapter`/`StubResponse` do ifood.adapter.spec para
 * que TODO adapter use o mesmo vocabulario de falha em vez de cada spec
 * inventar um fake proprio. O roteiro e uma fila de respostas POR ROTA, e cada
 * entrada pode ser uma resposta normal ou uma falha de transporte tipada.
 *
 * Regras do roteiro (identicas ao spec do iFood, agora documentadas):
 * - A rota e o PRIMEIRO fragmento (na ordem de insercao do objeto) que aparece
 *   em `url.includes(fragmento)`. Rotas mais especificas devem vir antes das
 *   genericas — `/orders/order-1/confirm` antes de `/orders/order-1`.
 * - A fila anda com `shift` ate sobrar UMA entrada; a ultima repete para
 *   sempre. Isso permite "replay" (dois pulls identicos) sem duplicar roteiro.
 * - Rota sem roteiro rejeita com erro explicito: um teste nunca passa por
 *   acidente de rota errada.
 * - TODA chamada e registrada em `calls`, inclusive as que terminam em falha —
 *   e assim que um teste prova que um "timeout pos-efeito" chegou ao provedor.
 */
export type ScriptedReply =
  /**
   * Resposta HTTP normal (status + corpo ja decodificado). `headers` usa
   * chaves em minusculas, como o transporte real — e o que um cenario de 429
   * usa para roteirizar `retry-after`.
   */
  | {
      kind: 'reply';
      status: number;
      body?: unknown;
      headers?: Record<string, string>;
    }
  /**
   * Prazo estourado ANTES de qualquer resposta. Rejeita com o MESMO erro do
   * FetchHttpTransport real (`INTEGRATION_HTTP_DEADLINE_EXCEEDED`,
   * retryable=true) para que o adapter seja exercitado com a falha que vera em
   * producao, nao com uma invencao do teste.
   */
  | { kind: 'timeout' }
  /**
   * Conexao cortada DEPOIS de o pedido alcancar o fio: o provedor pode ter
   * aplicado o efeito sem a resposta chegar. Rejeita com Error cru — e
   * exatamente a ambiguidade que deve virar `UNKNOWN` no diario de comandos.
   * A chamada fica em `calls`, entao o teste pode provar que o efeito
   * aconteceu do outro lado e que a retentativa usa a MESMA chave.
   */
  | { kind: 'connection-drop' }
  /** Rejeicao customizada para cenarios fora do vocabulario padrao. */
  | { kind: 'reject'; error: unknown };

/** Acucar: `{ status, body }` cru e aceito como resposta normal. */
export type ScriptEntry =
  | ScriptedReply
  | { status: number; body?: unknown; headers?: Record<string, string> };

function normalizeEntry(entry: ScriptEntry): ScriptedReply {
  if ('kind' in entry) return entry;
  return {
    kind: 'reply',
    status: entry.status,
    body: entry.body,
    headers: entry.headers,
  };
}

export class ScriptedTransport implements IntegrationHttpTransport {
  /** Todas as requisicoes vistas, na ordem, inclusive as que falharam. */
  readonly calls: HttpRequest[] = [];

  private readonly script: Map<string, ScriptedReply[]>;

  constructor(script: Record<string, ScriptEntry[]>) {
    this.script = new Map(
      Object.entries(script).map(([route, entries]) => [
        route,
        entries.map(normalizeEntry),
      ]),
    );
  }

  request(input: HttpRequest): Promise<HttpResponse> {
    this.calls.push(input);
    const route = [...this.script.keys()].find((fragment) =>
      input.url.includes(fragment),
    );
    const queue = route ? this.script.get(route) : undefined;
    if (!queue || queue.length === 0) {
      return Promise.reject(
        new Error(
          `ScriptedTransport: sem roteiro para ${input.method} ${input.url}`,
        ),
      );
    }
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    switch (next.kind) {
      case 'reply':
        return Promise.resolve({
          status: next.status,
          body: next.body,
          ...(next.headers ? { headers: next.headers } : {}),
        });
      case 'timeout':
        return Promise.reject(
          new IntegrationAdapterError(
            'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
            'A requisicao externa excedeu seu prazo absoluto.',
            true,
          ),
        );
      case 'connection-drop':
        return Promise.reject(
          new Error(
            'ScriptedTransport: conexao cortada apos o envio (efeito no provedor desconhecido)',
          ),
        );
      case 'reject':
        return Promise.reject(
          next.error instanceof Error
            ? next.error
            : new Error(String(next.error)),
        );
    }
  }

  /** Requisicoes cuja URL contem o fragmento — para asserts de contagem. */
  callsTo(routeFragment: string): HttpRequest[] {
    return this.calls.filter((call) => call.url.includes(routeFragment));
  }
}

/**
 * Resolvedor de segredo com valor fixo, registrando cada escopo pedido.
 *
 * `requests` existe para o teste poder afirmar que o adapter pediu o segredo
 * com o tenant/branch CERTOS — vazamento de escopo em integracao e um bug de
 * tenant, nao de transporte.
 */
export class ScriptedSecretResolver implements IntegrationSecretResolver {
  readonly requests: {
    secretRef: string;
    scope: { tenantId: string; branchId: string; provider: string };
  }[] = [];

  constructor(private readonly secret: string) {}

  resolve(
    secretRef: string,
    scope: { tenantId: string; branchId: string; provider: string },
  ): Promise<string> {
    this.requests.push({ secretRef, scope });
    return Promise.resolve(this.secret);
  }
}
