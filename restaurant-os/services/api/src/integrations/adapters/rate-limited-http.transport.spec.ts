import { ScriptedTransport } from '../../../test/provider-harness';
import type { ProviderCommandType } from '@prisma/client';
import {
  commandOutcomeFromError,
  IntegrationAdapterError,
  requestNeverDispatched,
  type HttpRequest,
  type IntegrationSecretResolver,
} from '../contracts/integration-adapter';
import { IfoodAdapter } from './ifood.adapter';
import {
  RateLimitedHttpTransport,
  retryAfterMsOf,
} from './rate-limited-http.transport';

/**
 * Fault matrix do rate limit do kernel (INT-KERNEL-001), sobre o fake UNICO
 * do harness de provider (ScriptedTransport — QA-PROVIDER-001). O relogio e
 * um numero injetado: os cenarios de recarga e de Retry-After avancam o tempo
 * dizendo, nao esperando.
 */

const HOST_A = 'https://parceiro-a.example.test';
const HOST_B = 'https://parceiro-b.example.test';

function get(url: string): HttpRequest {
  return { method: 'GET', url };
}

function post(url: string): HttpRequest {
  return { method: 'POST', url, body: '{}' };
}

function build(options?: {
  capacity?: number;
  refillPerSecond?: number;
  script?: ConstructorParameters<typeof ScriptedTransport>[0];
}) {
  let nowMs = 1_000_000;
  const inner = new ScriptedTransport(
    options?.script ?? { '/': [{ status: 200, body: { ok: true } }] },
  );
  const transport = new RateLimitedHttpTransport(inner, {
    read: {
      capacity: options?.capacity ?? 2,
      refillPerSecond: options?.refillPerSecond ?? 1,
    },
    now: () => nowMs,
  });
  return {
    inner,
    transport,
    advance(ms: number) {
      nowMs += ms;
    },
  };
}

const RATE_LIMITED = {
  name: 'IntegrationAdapterError',
  code: 'INTEGRATION_HTTP_RATE_LIMITED',
  // A espinha do desenho: retryable vira TRANSIENT no adapter (o diario
  // reagenda com backoff) — nunca UNKNOWN, porque a requisicao nao saiu.
  retryable: true,
};

describe('RateLimitedHttpTransport — orcamento local (token bucket)', () => {
  it('leitura alem do balde falha rapida SEM tocar o provedor', async () => {
    const h = build({ capacity: 2 });

    await h.transport.request(get(`${HOST_A}/orders`));
    await h.transport.request(get(`${HOST_A}/orders`));
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);

    // O terceiro GET nunca chegou ao transporte interno: fail-fast de verdade.
    expect(h.inner.calls).toHaveLength(2);
  });

  it('o balde recarrega com o tempo e a leitura volta sozinha', async () => {
    const h = build({ capacity: 1, refillPerSecond: 1 });

    await h.transport.request(get(`${HOST_A}/orders`));
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);

    h.advance(1_000);
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).resolves.toMatchObject({ status: 200 });
  });

  it('ESCRITA nunca e bloqueada pelo orcamento local (assimetria do disjuntor)', async () => {
    const h = build({ capacity: 1 });

    // Tres comandos seguidos com capacidade 1: todos saem. Barrar um
    // ACCEPT_ORDER por freio local reproduziria o aceite que nunca sai.
    await h.transport.request(post(`${HOST_A}/orders/1/confirm`));
    await h.transport.request(post(`${HOST_A}/orders/2/confirm`));
    await h.transport.request(post(`${HOST_A}/orders/3/confirm`));
    expect(h.inner.calls).toHaveLength(3);
  });

  it('hosts diferentes tem baldes independentes', async () => {
    const h = build({
      capacity: 1,
      script: { '/': [{ status: 200, body: {} }] },
    });

    await h.transport.request(get(`${HOST_A}/orders`));
    // O balde de A esgotou; B continua com o dele intacto.
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);
    await expect(
      h.transport.request(get(`${HOST_B}/orders`)),
    ).resolves.toMatchObject({ status: 200 });
  });
});

describe('RateLimitedHttpTransport — embargo do provedor (429/Retry-After)', () => {
  it('429 com Retry-After em segundos embarga a leitura ate o prazo', async () => {
    const h = build({
      capacity: 10,
      script: {
        '/orders': [
          { status: 429, body: null, headers: { 'retry-after': '30' } },
          { status: 200, body: { ok: true } },
        ],
      },
    });

    // O 429 em si atravessa: o adapter conhece a semantica dele (pagina
    // vazia, TRANSIENT...). O que muda e o DEPOIS.
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).resolves.toMatchObject({ status: 429 });

    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);
    // 29s: ainda dentro do prazo pedido pelo provedor.
    h.advance(29_000);
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);
    // Nenhuma das seguradas chegou ao fio.
    expect(h.inner.calls).toHaveLength(1);

    h.advance(1_000);
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).resolves.toMatchObject({ status: 200 });
  });

  it('o embargo vale TAMBEM para escrita — a ordem veio do provedor', async () => {
    const h = build({
      script: {
        '/confirm': [
          { status: 429, body: null, headers: { 'retry-after': '10' } },
          { status: 200, body: {} },
        ],
      },
    });

    await expect(
      h.transport.request(post(`${HOST_A}/orders/1/confirm`)),
    ).resolves.toMatchObject({ status: 429 });
    // Segurada LOCALMENTE com erro retryable: vira TRANSIENT no diario, nunca
    // UNKNOWN — a requisicao comprovadamente nao saiu.
    await expect(
      h.transport.request(post(`${HOST_A}/orders/2/confirm`)),
    ).rejects.toMatchObject(RATE_LIMITED);
    expect(h.inner.calls).toHaveLength(1);

    h.advance(10_000);
    await expect(
      h.transport.request(post(`${HOST_A}/orders/2/confirm`)),
    ).resolves.toMatchObject({ status: 200 });
  });

  it('lanes de leitura e escrita sao independentes: 429 no pull nao segura o aceite', async () => {
    const h = build({
      capacity: 10,
      script: {
        '/confirm': [{ status: 200, body: {} }],
        '/orders': [
          { status: 429, body: null, headers: { 'retry-after': '30' } },
        ],
      },
    });

    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).resolves.toMatchObject({ status: 429 });
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);
    // O comando sai: o provedor embargou a LEITURA, nao a loja inteira.
    await expect(
      h.transport.request(post(`${HOST_A}/orders/1/confirm`)),
    ).resolves.toMatchObject({ status: 200 });
  });

  it('429 sem Retry-After usa a janela padrao de 20s', async () => {
    const h = build({
      capacity: 10,
      script: {
        '/orders': [
          { status: 429, body: null },
          { status: 200, body: {} },
        ],
      },
    });

    await h.transport.request(get(`${HOST_A}/orders`));
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);
    h.advance(20_000);
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).resolves.toMatchObject({ status: 200 });
  });

  it('Retry-After absurdo e limitado ao teto de 5 minutos', async () => {
    const h = build({
      capacity: 10,
      script: {
        '/orders': [
          { status: 429, body: null, headers: { 'retry-after': '86400' } },
          { status: 200, body: {} },
        ],
      },
    });

    await h.transport.request(get(`${HOST_A}/orders`));
    h.advance(5 * 60_000 - 1);
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).rejects.toMatchObject(RATE_LIMITED);
    h.advance(1);
    await expect(
      h.transport.request(get(`${HOST_A}/orders`)),
    ).resolves.toMatchObject({ status: 200 });
  });
});

/**
 * A invariante "erro do limiter -> TRANSIENT no diario, nunca UNKNOWN" so
 * existe se sobreviver ao caminho COMPOSTO: adapter em cima do limiter, com o
 * embargo valendo para a lane de ESCRITA. Sem este teste, o throw pre-flight
 * do 429 era engolido pelo catch generico dos comandos de dinheiro e virava
 * UNKNOWN — reconciliacao humana para um POST que nunca saiu do processo.
 */
describe('adapter iFood SOBRE o limiter — comando de dinheiro com embargo armado', () => {
  const context = {
    tenantId: 't1',
    branchId: 'b1',
    connectionId: 'conn-1',
    secretRef: 'secret-1',
    config: { merchantId: 'merchant-1' },
  };

  function buildComposite() {
    let nowMs = 1_000_000;
    const inner = new ScriptedTransport({
      '/oauth/token': [
        { status: 200, body: { accessToken: 'tok', expiresIn: 3600 } },
      ],
      '/confirm': [
        { status: 429, body: null, headers: { 'retry-after': '30' } },
        { status: 200, body: {} },
      ],
    });
    const limited = new RateLimitedHttpTransport(inner, {
      read: { capacity: 10, refillPerSecond: 10 },
      now: () => nowMs,
    });
    const secrets: IntegrationSecretResolver = {
      resolve: jest
        .fn()
        .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
    };
    const adapter = new IfoodAdapter(secrets, limited);
    return {
      adapter,
      inner,
      advance(ms: number) {
        nowMs += ms;
      },
    };
  }

  const accept = (externalId: string) => ({
    type: 'ACCEPT_ORDER' as ProviderCommandType,
    externalId,
    idempotencyKey: `key-${externalId}`,
  });

  it('comando barrado pelo embargo pre-flight sai TRANSIENT, nunca UNKNOWN', async () => {
    const h = buildComposite();

    // Comando #1: o 429 REAL do provedor arma o embargo da lane de escrita.
    const first = await h.adapter.sendCommand(context, accept('order-1'));
    expect(first.kind).toBe('TRANSIENT');

    // Comando #2 no MESMO drain: o limiter lanca ANTES de a requisicao sair.
    const callsBefore = h.inner.calls.length;
    const second = await h.adapter.sendCommand(context, accept('order-2'));
    expect(second).toMatchObject({ kind: 'TRANSIENT' });
    expect(second.kind === 'TRANSIENT' && second.error).toContain(
      'INTEGRATION_HTTP_RATE_LIMITED',
    );
    // A prova de que "nada saiu": nenhuma chamada nova alcancou o fio.
    expect(h.inner.calls).toHaveLength(callsBefore);

    // Embargo vencido: o mesmo comando volta a sair e conclui.
    h.advance(30_000);
    const retried = await h.adapter.sendCommand(context, accept('order-2'));
    expect(retried.kind).toBe('SUCCESS');
  });
});

describe('commandOutcomeFromError — o mapa unico dos catch genericos', () => {
  it('erro pre-flight (neverDispatched) vira TRANSIENT com o codigo no motivo', () => {
    const outcome = commandOutcomeFromError(
      new IntegrationAdapterError(
        'INTEGRATION_HTTP_RATE_LIMITED',
        'x',
        true,
        true,
      ),
      'fallback',
    );
    expect(outcome).toEqual({
      kind: 'TRANSIENT',
      error: 'INTEGRATION_HTTP_RATE_LIMITED: x',
    });
  });

  it('timeout em voo (retryable SEM neverDispatched) preserva UNKNOWN — o efeito e desconhecido', () => {
    const outcome = commandOutcomeFromError(
      new IntegrationAdapterError(
        'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
        'prazo estourou',
        true,
      ),
      'fallback',
    );
    expect(outcome.kind).toBe('UNKNOWN');
  });

  it('erro cru vira UNKNOWN com a mensagem; nao-Error usa o fallback', () => {
    expect(commandOutcomeFromError(new Error('socket cortado'), 'f')).toEqual({
      kind: 'UNKNOWN',
      error: 'socket cortado',
    });
    expect(commandOutcomeFromError('estranho', 'f')).toEqual({
      kind: 'UNKNOWN',
      error: 'f',
    });
  });

  it('requestNeverDispatched: so a flag explicita conta, nunca o retryable', () => {
    expect(
      requestNeverDispatched(new IntegrationAdapterError('X', 'x', true, true)),
    ).toBe(true);
    expect(
      requestNeverDispatched(new IntegrationAdapterError('X', 'x', true)),
    ).toBe(false);
    expect(requestNeverDispatched(new Error('x'))).toBe(false);
  });
});

describe('retryAfterMsOf — o vocabulario do cabecalho', () => {
  const NOW = Date.parse('2026-08-06T12:00:00.000Z');

  it('segundos inteiros', () => {
    expect(retryAfterMsOf({ 'retry-after': '45' }, NOW)).toBe(45_000);
  });

  it('HTTP-date vira delta a partir de agora', () => {
    expect(
      retryAfterMsOf({ 'retry-after': 'Thu, 06 Aug 2026 12:01:00 GMT' }, NOW),
    ).toBe(60_000);
  });

  it('data no passado tem piso de 1s — embargo nunca e negativo', () => {
    expect(
      retryAfterMsOf({ 'retry-after': 'Thu, 06 Aug 2026 11:00:00 GMT' }, NOW),
    ).toBe(1_000);
  });

  it('ausente ou ilegivel cai na janela padrao', () => {
    expect(retryAfterMsOf(undefined, NOW)).toBe(20_000);
    expect(retryAfterMsOf({}, NOW)).toBe(20_000);
    expect(retryAfterMsOf({ 'retry-after': 'depois' }, NOW)).toBe(20_000);
  });

  it('teto de 5 minutos', () => {
    expect(retryAfterMsOf({ 'retry-after': '100000' }, NOW)).toBe(300_000);
  });
});
