import {
  IntegrationAdapterError,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../../integrations/contracts/integration-adapter';

/**
 * DUBLE COMPARTILHADO DO MERCADO PAGO PARA A API DE ORDERS — clientes reais,
 * fio falso.
 *
 * Nasce fora de spec de proposito: o duble do trilho legado mora DENTRO de
 * `terminal-charge-lifecycle.integration.spec.ts` e por isso cada spec novo
 * teria de copia-lo. Este e importado pelo spec do adapter, pelos de
 * integracao do nucleo (PK-07) e pelos de aviso (PK-09), com o mesmo
 * vocabulario.
 *
 * As conversas sao NOMES e nao fragmentos de URL porque o roteamento depende do
 * METODO e do CAMINHO inteiro: criar, cancelar, estornar e simular uma order
 * batem todos em `/v1/orders...` e so se distinguem pelo fim do caminho.
 *
 * Regras do roteiro (as mesmas do `ScriptedTransport` do harness, que nao pode
 * ser importado daqui porque `test/` fica fora do `rootDir`):
 * - a fila de cada rota anda ate sobrar UMA entrada, e a ultima repete;
 * - rota sem roteiro REJEITA: um teste nunca passa por acidente de rota errada;
 * - toda chamada fica em `calls`, inclusive as que terminaram em falha.
 *
 * E o que o `ScriptedTransport` nao tem: a IDEMPOTENCIA do provedor na criacao.
 * Uma `criarOrder` que deu certo (ou que deu certo e perdeu a resposta, o modo
 * `create-and-drop` do S26) fica guardada pela `X-Idempotency-Key`; a mesma
 * chave com o MESMO corpo devolve a mesma order sem consumir o roteiro, e com
 * corpo DIFERENTE devolve `409 idempotency_key_already_used`, como a
 * referencia descreve. E isso que deixa um teste provar que a repeticao do POST
 * acha a order perdida em vez de criar outra.
 *
 * Fica em `src/` (o spec importa por caminho relativo) e nao usa nada do jest.
 * Nao e importado por nenhum codigo de producao, mas HOJE o build o compila:
 * `tsconfig.build.json` so exclui `src/testing` e `src/journey`. Excluir toda
 * pasta `testing` debaixo de `src` e com o dono daquele arquivo, e ate la este
 * duble vai para `dist` como codigo morto (o mesmo caso de
 * `src/background-jobs/testing`).
 */

export type RotaDeOrders =
  | 'criarOrder'
  | 'consultarOrder'
  | 'cancelarOrder'
  | 'estornarOrder'
  | 'simular'
  | 'listarTerminais'
  | 'setup'
  | 'criarLoja'
  | 'criarCaixa'
  | 'buscarPagamentos'
  | 'consultarPagamento';

export type EntradaDeOrders =
  /** Resposta HTTP normal (status + corpo ja decodificado). */
  | { status: number; body?: unknown; headers?: Record<string, string> }
  /** O prazo estourou antes de qualquer resposta (o erro do transporte real). */
  | { kind: 'timeout' }
  /** A conexao caiu DEPOIS de o pedido sair: o efeito do outro lado e incerto. */
  | { kind: 'connection-drop' }
  /** Rejeicao com o erro dado. */
  | { kind: 'reject'; error: unknown }
  /**
   * So em `criarOrder`: o provedor CRIA a order (guardada pela chave) e a
   * resposta se perde no caminho. A proxima chamada com a mesma chave e o
   * mesmo corpo recebe `201` com esta order.
   */
  | { kind: 'create-and-drop'; body: unknown };

export type RoteiroDeOrders = Partial<Record<RotaDeOrders, EntradaDeOrders[]>>;

/** A rota de uma requisicao, pelo metodo e pelo caminho. */
export function rotaDeOrders(request: HttpRequest): RotaDeOrders | null {
  let caminho: string;
  try {
    caminho = new URL(request.url).pathname;
  } catch {
    return null;
  }
  const { method } = request;
  if (method === 'POST' && caminho === '/v1/orders') return 'criarOrder';
  if (method === 'POST' && /^\/v1\/orders\/[^/]+\/cancel$/.test(caminho)) {
    return 'cancelarOrder';
  }
  if (method === 'POST' && /^\/v1\/orders\/[^/]+\/refund$/.test(caminho)) {
    return 'estornarOrder';
  }
  if (method === 'POST' && /^\/v1\/orders\/[^/]+\/events$/.test(caminho)) {
    return 'simular';
  }
  if (method === 'GET' && /^\/v1\/orders\/[^/]+$/.test(caminho)) {
    return 'consultarOrder';
  }
  if (method === 'GET' && caminho === '/terminals/v1/list') {
    return 'listarTerminais';
  }
  if (method === 'PATCH' && caminho === '/terminals/v1/setup') return 'setup';
  if (method === 'POST' && /^\/users\/[^/]+\/stores$/.test(caminho)) {
    return 'criarLoja';
  }
  if (method === 'POST' && caminho === '/v2/pos') return 'criarCaixa';
  if (method === 'GET' && caminho === '/v1/payments/search') {
    return 'buscarPagamentos';
  }
  if (method === 'GET' && /^\/v1\/payments\/[^/]+$/.test(caminho)) {
    return 'consultarPagamento';
  }
  return null;
}

function cabecalho(request: HttpRequest, nome: string): string | undefined {
  const alvo = nome.toLowerCase();
  for (const [chave, valor] of Object.entries(request.headers ?? {})) {
    if (chave.toLowerCase() === alvo) return valor;
  }
  return undefined;
}

type CriadaPelaChave = { corpo: string; status: number; body: unknown };

export class FakeMercadoPagoOrdersTransport implements IntegrationHttpTransport {
  /** Toda requisicao vista, na ordem, inclusive as que terminaram em falha. */
  readonly calls: HttpRequest[] = [];

  private readonly filas: Map<RotaDeOrders, EntradaDeOrders[]>;
  private readonly criadas = new Map<string, CriadaPelaChave>();

  constructor(roteiro: RoteiroDeOrders) {
    this.filas = new Map(
      Object.entries(roteiro).map(([rota, entradas]) => [
        rota as RotaDeOrders,
        [...(entradas ?? [])],
      ]),
    );
  }

  request(input: HttpRequest): Promise<HttpResponse> {
    this.calls.push(input);
    const rota = rotaDeOrders(input);

    if (rota === 'criarOrder') {
      const chave = cabecalho(input, 'X-Idempotency-Key');
      const anterior = chave ? this.criadas.get(chave) : undefined;
      if (anterior) {
        if (anterior.corpo === (input.body ?? '')) {
          return Promise.resolve({
            status: anterior.status,
            body: anterior.body,
          });
        }
        return Promise.resolve({
          status: 409,
          body: { errors: [{ code: 'idempotency_key_already_used' }] },
        });
      }
    }

    const fila = rota ? this.filas.get(rota) : undefined;
    if (!rota || !fila || fila.length === 0) {
      return Promise.reject(
        new Error(
          `FakeMercadoPagoOrdersTransport: sem roteiro para ${input.method} ${input.url}`,
        ),
      );
    }
    const proxima = fila.length > 1 ? fila.shift()! : fila[0];
    return this.responder(rota, input, proxima);
  }

  private responder(
    rota: RotaDeOrders,
    input: HttpRequest,
    entrada: EntradaDeOrders,
  ): Promise<HttpResponse> {
    if (!('kind' in entrada)) {
      if (
        rota === 'criarOrder' &&
        entrada.status >= 200 &&
        entrada.status < 300
      ) {
        this.lembrar(input, entrada.status, entrada.body);
      }
      return Promise.resolve({
        status: entrada.status,
        body: entrada.body,
        ...(entrada.headers ? { headers: entrada.headers } : {}),
      });
    }
    switch (entrada.kind) {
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
            'FakeMercadoPagoOrdersTransport: conexao cortada apos o envio',
          ),
        );
      case 'reject':
        return Promise.reject(
          entrada.error instanceof Error
            ? entrada.error
            : new Error(String(entrada.error)),
        );
      case 'create-and-drop':
        if (rota !== 'criarOrder') {
          return Promise.reject(
            new Error(
              'FakeMercadoPagoOrdersTransport: create-and-drop so vale em criarOrder',
            ),
          );
        }
        this.lembrar(input, 201, entrada.body);
        return Promise.reject(
          new Error(
            'FakeMercadoPagoOrdersTransport: order criada e resposta perdida',
          ),
        );
    }
  }

  private lembrar(input: HttpRequest, status: number, body: unknown): void {
    const chave = cabecalho(input, 'X-Idempotency-Key');
    if (!chave) return;
    this.criadas.set(chave, { corpo: input.body ?? '', status, body });
  }

  /** As requisicoes de uma rota, para asserts de contagem e de corpo. */
  callsTo(rota: RotaDeOrders): HttpRequest[] {
    return this.calls.filter((call) => rotaDeOrders(call) === rota);
  }
}
