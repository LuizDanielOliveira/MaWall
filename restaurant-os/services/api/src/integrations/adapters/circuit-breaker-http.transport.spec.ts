import { IntegrationAdapterError } from '../contracts/integration-adapter';
import type {
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from '../contracts/integration-adapter';
import { CircuitBreakerHttpTransport } from './circuit-breaker-http.transport';

const READ: HttpRequest = {
  method: 'GET',
  url: 'https://merchant-api.ifood.com.br/events:polling',
};
const WRITE: HttpRequest = {
  method: 'POST',
  url: 'https://merchant-api.ifood.com.br/orders/abc/confirm',
};

function transportFailed() {
  return new IntegrationAdapterError(
    'INTEGRATION_HTTP_TRANSPORT_FAILED',
    'a requisicao externa falhou',
    true,
  );
}

class ScriptedTransport implements IntegrationHttpTransport {
  readonly seen: HttpRequest[] = [];
  constructor(private readonly next: () => Promise<HttpResponse>) {}
  async request(request: HttpRequest): Promise<HttpResponse> {
    this.seen.push(request);
    return this.next();
  }
}

async function openTheCircuit(breaker: CircuitBreakerHttpTransport) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await expect(breaker.request(READ)).rejects.toBeInstanceOf(
      IntegrationAdapterError,
    );
  }
}

describe('CircuitBreakerHttpTransport', () => {
  afterEach(() => jest.useRealTimers());

  it('interrompe a LEITURA depois de falhas em sequencia', async () => {
    const inner = new ScriptedTransport(() =>
      Promise.reject(transportFailed()),
    );
    const breaker = new CircuitBreakerHttpTransport(inner);

    await openTheCircuit(breaker);
    const blocked = breaker.request(READ);

    await expect(blocked).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_CIRCUIT_OPEN',
      // Sem `retryable`, o desfecho vira UNKNOWN no diario e abre caso de
      // reconciliacao humana para uma chamada que nunca saiu daqui.
      retryable: true,
    });
    expect(inner.seen).toHaveLength(5);
  });

  /**
   * O ponto do disjuntor inteiro. Bloquear a escrita seria reproduzir o R10:
   * o aceite que nunca sai, o pedido cancelado por decurso e a cozinha
   * produzindo para ninguem.
   */
  it('NUNCA interrompe a escrita, mesmo com o circuito aberto', async () => {
    let failing = true;
    const inner = new ScriptedTransport(() =>
      failing
        ? Promise.reject(transportFailed())
        : Promise.resolve({ status: 202, body: null }),
    );
    const breaker = new CircuitBreakerHttpTransport(inner);

    await openTheCircuit(breaker);
    await expect(breaker.request(READ)).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_CIRCUIT_OPEN',
    });

    failing = false;
    await expect(breaker.request(WRITE)).resolves.toEqual({
      status: 202,
      body: null,
    });
    expect(inner.seen.at(-1)).toBe(WRITE);
  });

  it('deixa UMA sondagem passar quando a janela vence e fecha no sucesso', async () => {
    jest.useFakeTimers({ now: new Date('2026-08-02T12:00:00.000Z') });
    let failing = true;
    const inner = new ScriptedTransport(() =>
      failing
        ? Promise.reject(transportFailed())
        : Promise.resolve({ status: 200, body: null }),
    );
    const breaker = new CircuitBreakerHttpTransport(inner);

    await openTheCircuit(breaker);
    await expect(breaker.request(READ)).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_CIRCUIT_OPEN',
    });

    // A janela e curta de proposito: o parceiro exige polling em ate 30s para
    // manter a loja online, entao o ciclo seguinte sempre encontra o circuito
    // ja em meia-abertura.
    jest.setSystemTime(new Date('2026-08-02T12:00:21.000Z'));
    failing = false;
    await expect(breaker.request(READ)).resolves.toEqual({
      status: 200,
      body: null,
    });
    await expect(breaker.request(READ)).resolves.toEqual({
      status: 200,
      body: null,
    });
    expect(inner.seen).toHaveLength(7);
  });

  it('nao abre por erro que e nosso, so por indisponibilidade do provedor', async () => {
    const inner = new ScriptedTransport(() =>
      Promise.resolve({ status: 422, body: null }),
    );
    const breaker = new CircuitBreakerHttpTransport(inner);

    for (let attempt = 0; attempt < 8; attempt += 1) {
      await expect(breaker.request(READ)).resolves.toMatchObject({
        status: 422,
      });
    }
    expect(inner.seen).toHaveLength(8);
  });

  it('conta 5xx e 429 como indisponibilidade', async () => {
    const inner = new ScriptedTransport(() =>
      Promise.resolve({ status: 503, body: null }),
    );
    const breaker = new CircuitBreakerHttpTransport(inner);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(breaker.request(READ)).resolves.toMatchObject({
        status: 503,
      });
    }
    await expect(breaker.request(READ)).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_CIRCUIT_OPEN',
    });
    expect(inner.seen).toHaveLength(5);
  });

  it('o circuito e por host: o provedor fora do ar nao cega o outro', async () => {
    const inner = new ScriptedTransport(() =>
      Promise.reject(transportFailed()),
    );
    const breaker = new CircuitBreakerHttpTransport(inner);
    const outroProvedor: HttpRequest = {
      method: 'GET',
      url: 'https://api.nuvemfiscal.com.br/nfce',
    };

    await openTheCircuit(breaker);
    await expect(breaker.request(outroProvedor)).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_TRANSPORT_FAILED',
    });
    expect(inner.seen).toHaveLength(6);
  });
});
