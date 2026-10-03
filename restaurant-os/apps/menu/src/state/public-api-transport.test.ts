import assert from 'node:assert/strict';
import test from 'node:test';

import {
  api,
  CARD_CHALLENGE_CODE,
  CARD_DECLINED_CODE,
  ShopError,
} from '../api.ts';

test('GET não força preflight e POST envia snapshot/UUID sem reserializar', async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: string; init: RequestInit }> = [];
  const id = '927d0d79-664d-4af2-b730-21c716f7246e';
  const snapshot = `{"clientRequestId":"${id}","elapsedMs":123,"items":[]}`;

  globalThis.fetch = (async (input, init = {}) => {
    requests.push({ input: String(input), init });
    const status = String(input).endsWith('/status');
    return new Response(
      JSON.stringify(
        status
          ? {
              open: true,
              reason: 'weekly_schedule',
              nextOpenAt: null,
              serverNow: '2026-08-12T12:00:00.000Z',
              staleAfter: '2026-08-12T12:00:25.000Z',
            }
          : {
              trackingToken: 't'.repeat(43),
              status: 'PENDING_REVIEW',
              totalCents: 1_000,
            },
      ),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    await api.status('cantina');
    await api.placeOrderSnapshot('cantina', snapshot, id);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 2);
  const getHeaders = new Headers(requests[0].init.headers);
  assert.equal(requests[0].init.method, undefined);
  assert.equal(getHeaders.get('accept'), 'application/json');
  assert.equal(getHeaders.get('content-type'), null);

  const postHeaders = new Headers(requests[1].init.headers);
  assert.equal(requests[1].init.method, 'POST');
  assert.equal(requests[1].init.body, snapshot);
  assert.equal(postHeaders.get('idempotency-key'), id);
  assert.equal(postHeaders.get('content-type'), 'application/json');
  assert.equal(JSON.parse(String(requests[1].init.body)).clientRequestId, id);
});

test('cancel e um POST token-scoped, com chave idempotente e sem corpo', async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: string; init: RequestInit }> = [];
  const key = '3f1cf9a0-52ce-4f6c-9b6e-51e3a1f0b070';

  globalThis.fetch = (async (input, init = {}) => {
    requests.push({ input: String(input), init });
    return new Response(JSON.stringify({ status: 'CANCELADO' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await api.cancel('cantina', 'Tok3n-Original', key);
    // O schema fechado ja validou o corpo; aqui provamos a projecao.
    assert.deepEqual(result, { status: 'CANCELADO' });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 1);
  // A rota e a do servico (`POST /s/:slug/t/:token/cancel`), com o token na
  // CAIXA original: baixar a caixa o invalidaria no servidor.
  assert.match(requests[0].input, /\/s\/cantina\/t\/Tok3n-Original\/cancel$/);
  const headers = new Headers(requests[0].init.headers);
  assert.equal(requests[0].init.method, 'POST');
  // Sem corpo: a posse do token E o comando. E sem corpo, sem content-type —
  // o preflight nao ganha um motivo novo.
  assert.equal(requests[0].init.body, undefined);
  assert.equal(headers.get('content-type'), null);
  assert.equal(headers.get('idempotency-key'), key);
});

/**
 * OS DOIS 402 DO CARTAO CHEGAM DISTINGUIVEIS ATE A TELA.
 *
 * O transporte carimbava `http_<status>` em toda falha de servidor, e isso
 * bastava enquanto STATUS e DESFECHO eram a mesma coisa. Deixaram de ser: o
 * emissor que RECUSA e o emissor que quer CONFIRMAR o portador respondem os
 * dois 402, e mandam o cliente para lugares opostos — trocar de cartao contra
 * trocar de forma de pagamento.
 *
 * Sem esta prova, a regressao e mudissima: os dois caem no mesmo ramo, a loja
 * diz "cartao recusado" para um cartao que ninguem recusou, e o cliente liga
 * para o banco a toa. Nenhum typecheck, nenhum build e nenhum teste de
 * comportamento reprovaria por isso.
 */
async function erroDoEnvio(corpo: unknown, status = 402): Promise<ShopError> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(corpo), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  try {
    await api.placeOrderSnapshot(
      'cantina',
      '{"clientRequestId":"x","items":[]}',
      'ffffffff-ffff-4fff-8fff-ffffffffffff',
    );
    throw new Error('o envio deveria ter falhado');
  } catch (caught) {
    assert.ok(caught instanceof ShopError);
    return caught;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('o codigo do CORPO distingue os dois 402 do cartao', async () => {
  const desafio = await erroDoEnvio({
    code: CARD_CHALLENGE_CODE,
    message: 'O banco emissor pediu uma confirmação.',
  });
  assert.equal(desafio.status, 402);
  assert.equal(desafio.code, CARD_CHALLENGE_CODE);

  const recusa = await erroDoEnvio({
    code: CARD_DECLINED_CODE,
    message: 'O pagamento não foi aprovado.',
  });
  assert.equal(recusa.status, 402);
  assert.equal(recusa.code, CARD_DECLINED_CODE);
  assert.notEqual(desafio.code, recusa.code);
});

test('corpo sem codigo — ou com codigo torto — cai no http_<status>', async () => {
  /*
   * A rota e PUBLICA e ANONIMA, e este valor acaba gravado no `localStorage`
   * do aparelho (`markRejected`). Um `code` sem teto e sem alfabeto seria um
   * canal para empurrar bytes arbitrarios para dentro do armazenamento do
   * cliente por cima de uma resposta de erro.
   *
   * O `http_<status>` de sempre e a resposta certa aqui: ele nunca mente, so
   * diz menos.
   */
  for (const corpo of [
    { message: 'sem codigo' },
    { code: '', message: 'vazio' },
    { code: 'minusculo', message: 'fora do alfabeto' },
    { code: 42, message: 'nem string e' },
    { code: `X${'A'.repeat(200)}`, message: 'sem teto' },
  ]) {
    const erro = await erroDoEnvio(corpo, 400);
    assert.equal(erro.code, 'http_400', JSON.stringify(corpo));
  }
});

test('sem frase no corpo, o ShopError nao tem userMessage — o transporte fica so no log', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('<html>Bad gateway</html>', {
      status: 502,
      headers: { 'content-type': 'text/html' },
    })) as typeof fetch;
  try {
    await assert.rejects(api.status('cantina'), (error: unknown) => {
      assert.ok(error instanceof ShopError);
      assert.equal(error.status, 502);
      // `message` descreve o transporte para telemetria...
      assert.equal(error.message, 'unavailable');
      // ...e a tela nao tem frase nenhuma para mostrar vinda daqui.
      assert.equal(error.userMessage, null);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Frase do servidor (string) atravessa; `message: string[]` da validacao de
  // DTO nao e frase de tela.
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: 'PUBLIC_STORE_CLOSED', message: 'A loja está fechada no momento.' }), {
      status: 409,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  try {
    await assert.rejects(api.status('cantina'), (error: unknown) => {
      assert.ok(error instanceof ShopError);
      assert.equal(error.code, 'PUBLIC_STORE_CLOSED');
      assert.equal(error.userMessage, 'A loja está fechada no momento.');
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ statusCode: 400, message: ['items must be an array'] }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  try {
    await assert.rejects(api.status('cantina'), (error: unknown) => {
      assert.ok(error instanceof ShopError);
      assert.equal(error.userMessage, null);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/*
 * O 422 DO CUPOM CARREGA O MOTIVO (contrato de 02/10/2026) — e SO ele. O
 * transporte le `couponReason` apenas de `PUBLIC_COUPON_UNAVAILABLE` e apenas
 * os quatro valores conhecidos (os tres da conta e `QUOTE_STALE`); qualquer
 * outra coisa do corpo continua sem chegar a tela.
 */
test('o 422 PUBLIC_COUPON_UNAVAILABLE entrega o motivo conhecido e nada mais', async () => {
  const originalFetch = globalThis.fetch;
  let body: Record<string, unknown> = {};
  globalThis.fetch = (async () => new Response(JSON.stringify(body), {
    status: 422, headers: { 'content-type': 'application/json' },
  })) as typeof fetch;
  const send = async () => {
    try { await api.placeOrderSnapshot('cantina', '{"clientRequestId":"927d0d79-664d-4af2-b730-21c716f7246e","items":[]}', '927d0d79-664d-4af2-b730-21c716f7246e'); }
    catch (error) { return error as ShopError; }
    throw new Error('o envio deveria ter sido recusado');
  };
  try {
    for (const [reason, expected] of [
      ['FIRST_ORDER_ONLY', 'FIRST_ORDER_ONLY'], ['PER_CUSTOMER_LIMIT', 'PER_CUSTOMER_LIMIT'],
      ['MIN_SUBTOTAL', 'MIN_SUBTOTAL'], ['QUOTE_STALE', 'QUOTE_STALE'], ['NOVO_MOTIVO', null], [undefined, null],
    ] as const) {
      body = { code: 'PUBLIC_COUPON_UNAVAILABLE', message: 'Este cupom não está disponível para este pedido.', ...(reason ? { couponReason: reason } : {}) };
      const failure = await send();
      assert.equal(failure.code, 'PUBLIC_COUPON_UNAVAILABLE');
      assert.equal(failure.couponReason, expected);
    }
    // Outro codigo nao ganha motivo de cupom, mesmo que o corpo traga um.
    body = { code: 'PUBLIC_ORDER_ITEM_UNAVAILABLE', message: 'Item indisponível.', couponReason: 'FIRST_ORDER_ONLY' };
    assert.equal((await send()).couponReason, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/*
 * A LISTA DE CUPONS LIDA PELA CONTA (02/10/2026) e a UNICA leitura do catalogo
 * com sessao: viaja com o Bearer e `cache: no-store`, e nunca pelo mesmo cache
 * da lista anonima — um corpo pessoal num cache compartilhado e o vazamento
 * entre clientes (S-21) que esta casa ja pagou uma vez.
 */
test('a lista de cupons da conta leva o Bearer e nunca usa o cache da anonima', async () => {
  const { apiCatalog } = await import('../api-catalog.ts');
  const originalFetch = globalThis.fetch;
  const seen: Array<{ input: string; init: RequestInit }> = [];
  globalThis.fetch = (async (input, init = {}) => {
    seen.push({ input: String(input), init });
    return new Response(JSON.stringify({ coupons: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    await apiCatalog.coupons('cantina');
    await apiCatalog.couponsForAccount('cantina', 'sessao-da-conta-de-teste-0001');
  } finally {
    globalThis.fetch = originalFetch;
  }
  const [anonymous, personal] = seen;
  assert.equal(new Headers(anonymous.init.headers).get('authorization'), null);
  assert.equal(new Headers(personal.init.headers).get('authorization'), 'Bearer sessao-da-conta-de-teste-0001');
  assert.equal(personal.init.cache, 'no-store');
  assert.equal(anonymous.input, personal.input, 'mesma rota; o que muda e quem pergunta');
});

/*
 * O 402 DO CARTAO CARREGA O MOTIVO FECHADO (onda R4, contrato k1) — e SO ele.
 * Mesma regra do cupom: o transporte le `cardRefusalReason` apenas de
 * `PUBLIC_ORDER_CARD_DECLINED` e apenas os oito valores conhecidos; um motivo
 * novo (API a frente desta loja) vira `null`, e a tela faz o que sempre fez.
 */
test('o 402 PUBLIC_ORDER_CARD_DECLINED entrega o motivo conhecido e nada mais', async () => {
  const originalFetch = globalThis.fetch;
  let body: Record<string, unknown> = {};
  globalThis.fetch = (async () => new Response(JSON.stringify(body), {
    status: 402, headers: { 'content-type': 'application/json' },
  })) as typeof fetch;
  const send = async () => {
    try { await api.placeOrderSnapshot('cantina', '{"clientRequestId":"927d0d79-664d-4af2-b730-21c716f7246e","items":[]}', '927d0d79-664d-4af2-b730-21c716f7246e'); }
    catch (error) { return error as ShopError; }
    throw new Error('o envio deveria ter sido recusado');
  };
  try {
    for (const [reason, expected] of [
      ['AMOUNT', 'AMOUNT'], ['PAYER_DOCUMENT', 'PAYER_DOCUMENT'], ['PAYER_EMAIL', 'PAYER_EMAIL'],
      ['CARD_TOKEN', 'CARD_TOKEN'], ['CARD_DATA', 'CARD_DATA'], ['INSTALLMENTS', 'INSTALLMENTS'],
      ['GENERIC', 'GENERIC'], ['ISSUER_DECLINED', 'ISSUER_DECLINED'], ['NOVO_MOTIVO', null], [42, null], [undefined, null],
    ] as const) {
      body = { code: 'PUBLIC_ORDER_CARD_DECLINED', message: 'Nada foi cobrado: valor não aceito no cartão.', ...(reason !== undefined ? { cardRefusalReason: reason } : {}) };
      const failure = await send();
      assert.equal(failure.code, 'PUBLIC_ORDER_CARD_DECLINED');
      assert.equal(failure.userMessage, 'Nada foi cobrado: valor não aceito no cartão.');
      assert.equal(failure.cardRefusalReason, expected);
    }
    // Outro codigo nao ganha motivo de cartao, mesmo que o corpo traga um.
    body = { code: 'PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED', message: 'Confirme no banco.', cardRefusalReason: 'AMOUNT' };
    assert.equal((await send()).cardRefusalReason, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/*
 * O ACOMPANHAMENTO DA TELA PEDE O VOCABULARIO NOVO (R4, contrato k2), e o
 * `track` congelado nao: a confirmacao do envio continua byte a byte igual, e
 * o parser aceita `CARD_REFUSED` so porque a leitura nova o declarou.
 */
test('trackOrder declara paymentView=v2 e aceita CARD_REFUSED; track segue sem o parametro', async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input) => {
    urls.push(String(input));
    return new Response(JSON.stringify({
      journeyStep: 'RECUSADO', fulfillment: 'PICKUP', promisedWindow: null, totalCents: 2590,
      placedAt: '2026-10-03T12:00:00.000Z', serverNow: '2026-10-03T12:01:00.000Z',
      rejectReason: 'Pagamento com cartão recusado. Nada foi cobrado.', paymentStatus: 'CARD_REFUSED',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const tracked = await api.trackOrder('cantina', 'token-do-acompanhamento');
    assert.equal(tracked.paymentStatus, 'CARD_REFUSED');
    await api.track('cantina', 'token-do-acompanhamento');
    assert.match(urls[0], /\/t\/token-do-acompanhamento\?view=v5&paymentView=v2$/);
    assert.match(urls[1], /\/t\/token-do-acompanhamento\?view=v5$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
