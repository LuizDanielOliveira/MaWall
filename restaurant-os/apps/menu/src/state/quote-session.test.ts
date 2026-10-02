import assert from 'node:assert/strict';
import test from 'node:test';
import type { Quote, QuoteRequest } from '../api.ts';
import {
  createQuoteMemory,
  isStaleCartSession,
  type QuoteAsk,
} from './quote-session.ts';
import { askedCouponOf, couponSelectionState } from './coupon.ts';

/**
 * O que estes testes protegem: o caminho de volta do cliente quando a loja
 * estoura o teto de cotacoes pagas da hora.
 *
 * O servidor tem o mecanismo inteiro (`DeliveryQuoteService.reuse`), mas ele so
 * funciona se a TELA continuar mandando o token da ultima cotacao boa. O modo
 * de quebrar isso e silencioso: um `catch` que limpa o token junto com a taxa
 * exibida. Nesse mundo o reaproveitamento serve para exatamente uma requisicao
 * — a primeira depois do estouro — e some justo quando o cliente corrige o
 * numero e volta atras.
 *
 * A loja de mentira abaixo copia as tres condicoes do servidor real: token
 * conhecido, com impressao digital, e impressao digital IGUAL a da requisicao.
 * Se ela e o backend discordarem, e a tela que engana o cliente.
 */

class RefusedByQuota extends Error {
  readonly status = 503;
  constructor() {
    super('Sem cotacao agora');
  }
}

test('retirada e entrega nunca reaproveitam token uma da outra', async () => {
  const backend = fakeStorefront(10);
  const memory = createQuoteMemory();
  const call = (request: QuoteRequest) => backend.quote(request);

  await memory.quote(call, { postalCode: '01310100', number: '10' });
  await memory.quote(call, { fulfillment: 'PICKUP', subtotalCents: 5_000 });
  await memory.quote(call, { postalCode: '01310100', number: '10' });

  assert.deepEqual(backend.seen.tokensSent, [undefined, undefined, 'tok-1']);
});

/** Espelho local de `quoteInputsFingerprint`: CEP, numero, pino e GPS. */
function fingerprintOf(request: QuoteRequest) {
  return JSON.stringify([
    request.postalCode,
    request.number,
    request.pin ?? null,
    request.gps ?? null,
  ]);
}

function fakeStorefront(paidBudget: number) {
  const frozen = new Map<string, { fingerprint: string; feeCents: number }>();
  const seen = { paid: 0, reused: 0, refused: 0, tokensSent: [] as unknown[] };
  let issued = 0;
  let paid = 0;

  function issue(fingerprint: string, feeCents: number): Quote {
    issued += 1;
    const quoteToken = `tok-${issued}`;
    frozen.set(quoteToken, { fingerprint, feeCents });
    return {
      address: {
        street: 'Avenida Paulista',
        district: 'Bela Vista',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
      coordinate: { latitude: -23.5614, longitude: -46.6559 },
      precision: { source: 'ROOFTOP', meters: 8, preciseEnough: true },
      delivery: {
        withinRange: true,
        feeCents,
        distanceMeters: 2400,
        etaMinutes: 28,
      },
      quoteToken,
    };
  }

  return {
    seen,
    quote(request: QuoteRequest): Promise<Quote> {
      seen.tokensSent.push(request.previousQuoteToken);
      const fingerprint = fingerprintOf(request);

      if (paid >= paidBudget) {
        const previous = request.previousQuoteToken
          ? frozen.get(request.previousQuoteToken)
          : undefined;
        if (previous && previous.fingerprint === fingerprint) {
          seen.reused += 1;
          // Re-assina: token novo, taxa CONGELADA da cotacao original.
          return Promise.resolve(issue(fingerprint, previous.feeCents));
        }
        seen.refused += 1;
        return Promise.reject(new RefusedByQuota());
      }

      paid += 1;
      seen.paid += 1;
      // Taxa diferente a cada consulta paga: e assim que "a taxa veio do token"
      // se distingue de "a taxa foi calculada de novo e por sorte deu igual".
      return Promise.resolve(issue(fingerprint, 900 + paid));
    },
  };
}

const NUMERO_1578: QuoteAsk = { postalCode: '01310100', number: '1578' };
const NUMERO_1580: QuoteAsk = { postalCode: '01310100', number: '1580' };

test('a memoria conserva regra conhecida quando a cota reaproveita o mesmo desconto', async () => {
  const memory = createQuoteMemory();
  const base = await fakeStorefront(1).quote(NUMERO_1578);
  const rule = { type: 'PERCENT' as const, percentOff: 10, amountOffCents: null, minSubtotalCents: 0 };
  const first: Quote = { ...base,
    coupon: { applied: true, code: 'CASA10', discountCents: 500, rule },
    totals: { subtotalCents: 5_000, feeCents: base.delivery.feeCents, discountCents: 500, totalCents: 4_500 + base.delivery.feeCents },
  };
  const observedTokens: unknown[] = [];
  await memory.quote(async () => first, NUMERO_1578);
  const degraded = await memory.quote(async request => {
    observedTokens.push(request.previousQuoteToken);
    return { ...first, quoteToken: 'reused-2', coupon: { ...first.coupon!, rule: null } };
  }, NUMERO_1578);
  assert.deepEqual(observedTokens, [first.quoteToken]);
  assert.deepEqual(degraded.coupon?.rule, rule);
  const repeated = await memory.quote(async request => {
    observedTokens.push(request.previousQuoteToken);
    return { ...first, quoteToken: 'reused-3', coupon: { ...first.coupon!, rule: null } };
  }, NUMERO_1578);
  assert.deepEqual(observedTokens, [first.quoteToken, 'reused-2']);
  assert.deepEqual(repeated.coupon?.rule, rule);
  const otherMode = await memory.quote(async request => {
    assert.equal(request.previousQuoteToken, undefined);
    return { ...first, quoteToken: 'pickup-1', coupon: { ...first.coupon!, rule: null } };
  }, { fulfillment: 'PICKUP', subtotalCents: 5_000 });
  assert.equal(otherMode.coupon?.rule, null);
});

test('a primeira cotacao da sessao nao leva token nenhum', async () => {
  const store = fakeStorefront(5);
  const memory = createQuoteMemory();

  await memory.quote(store.quote, NUMERO_1578);

  // `undefined`, e nao `null` nem string vazia: o DTO publico trata ausencia
  // como "nao ha cotacao anterior", e o servidor nem tenta verificar.
  assert.deepEqual(store.seen.tokensSent, [undefined]);
  assert.equal(store.seen.paid, 1);
});

test('a recusa nao apaga o token — voltar ao endereco ja cotado reaproveita', async () => {
  // Um unico orcamento pago: a primeira cotacao gasta, todo o resto so pode
  // passar pelo reaproveitamento.
  const store = fakeStorefront(1);
  const memory = createQuoteMemory();

  const original = await memory.quote(store.quote, NUMERO_1578);
  assert.equal(store.seen.paid, 1);

  // O cliente corrige o numero. Endereco diferente, cotacao diferente: o
  // servidor nao tem o que reaproveitar e recusa. A TELA apaga a taxa aqui.
  await assert.rejects(
    () => memory.quote(store.quote, NUMERO_1580),
    (error: unknown) => error instanceof RefusedByQuota,
  );
  assert.equal(store.seen.refused, 1);

  // Ele percebe e volta ao numero de antes — o MESMO endereco cuja cotacao ja
  // foi paga, assinada e continua valida. Este era o passo que morria: sem o
  // token, o servidor respondia 503 de novo e o pedido acabava ali.
  const back = await memory.quote(store.quote, NUMERO_1578);

  assert.equal(store.seen.reused, 1);
  assert.equal(store.seen.refused, 1, 'nao pode haver uma segunda recusa');
  assert.equal(store.seen.paid, 1, 'reaproveitar nao chama provedor pago');
  assert.equal(
    back.delivery.feeCents,
    original.delivery.feeCents,
    'a taxa devolvida e a congelada, nao uma nova',
  );
});

test('o token reaproveitado vira o proximo a viajar', async () => {
  const store = fakeStorefront(1);
  const memory = createQuoteMemory();

  await memory.quote(store.quote, NUMERO_1578);
  const reused = await memory.quote(store.quote, NUMERO_1578);
  assert.equal(store.seen.reused, 1);

  // O servidor re-assina a cada reaproveitamento (complemento e referencia
  // podem ter mudado). Guardar o token ANTIGO faria o proximo reaproveitamento
  // funcionar por acidente hoje e quebrar no dia em que o servidor invalidar o
  // token consumido.
  assert.equal(memory.replayToken(), reused.quoteToken);

  await memory.quote(store.quote, NUMERO_1578);
  assert.deepEqual(store.seen.tokensSent, [undefined, 'tok-1', 'tok-2']);
  assert.equal(store.seen.reused, 2);
});

test('resposta atrasada nao guarda o token do endereco antigo por cima do novo', async () => {
  const memory = createQuoteMemory();
  const gates: Array<(quote: Quote) => void> = [];
  const call = () =>
    new Promise<Quote>((resolve) => {
      gates.push(resolve);
    });

  const velha = memory.quote(call, NUMERO_1578);
  const nova = memory.quote(call, NUMERO_1580);

  // A segunda volta primeiro; a primeira chega depois, atrasada.
  gates[1](quoteWithToken('tok-novo'));
  await nova;
  gates[0](quoteWithToken('tok-velho'));
  await velha;

  assert.equal(memory.replayToken(), 'tok-novo');
});

test('resposta boa descartada pela tela ainda e lembrada', async () => {
  const memory = createQuoteMemory();
  const gates: Array<{
    resolve: (quote: Quote) => void;
    reject: (error: unknown) => void;
  }> = [];
  const call = () =>
    new Promise<Quote>((resolve, reject) => {
      gates.push({ resolve, reject });
    });

  const primeira = memory.quote(call, NUMERO_1578);
  const segunda = memory.quote(call, NUMERO_1580);

  // A cotacao NOVA falha e e ela que o cliente ve na tela. A antiga volta
  // depois, boa, e a tela a descarta (nao e o que esta no formulario). A
  // memoria fica com ela mesmo assim: o servidor confere o endereco antes de
  // reaproveitar, entao lembrar de mais nunca mostra taxa errada — e e
  // exatamente este token que faz o cliente voltar atras sem perder o pedido.
  gates[1].reject(new RefusedByQuota());
  await assert.rejects(() => segunda);
  gates[0].resolve(quoteWithToken('tok-antigo-mas-valido'));
  await primeira;

  assert.equal(memory.replayToken(), 'tok-antigo-mas-valido');
});

test('resposta sem token nao apaga o que ja funcionava', async () => {
  const memory = createQuoteMemory();

  await memory.quote(() => Promise.resolve(quoteWithToken('tok-bom')), {
    postalCode: '01310100',
    number: '1578',
  });
  await memory.quote(() => Promise.resolve(quoteWithToken('')), {
    postalCode: '01310100',
    number: '1578',
  });

  assert.equal(memory.replayToken(), 'tok-bom');
});

/* ── Sessao de carrinho (AF9b) ─────────────────────────────────────────────
 *
 * O que estes testes protegem: o contador do servidor consegue chegar a zero.
 *
 * O servidor TOLERA cotacao sem sessao — uma aba ja aberta nao conhece o campo,
 * e derrubar a compra dela seria quebrar quem esta escolhendo comida agora. So
 * que a tolerancia so acaba quando `restaurant_os_public_quote_without_cart_
 * session_total` zerar, e ele so zera se o cliente MANDAR. Uma tela que nao
 * manda deixa a defesa teorica para sempre, e o teto de cotacao continua
 * contando so por IP, que e de graca trocar.
 *
 * O segundo modo de quebrar e o oposto e mais caro: transformar o 400 de
 * sessao velha em laco de recarga. Seria a defesa da cota virando o ataque que
 * ela existe para impedir.
 */

/** O 400 exato do `public-store.controller.ts`. */
class SessionRecusada extends Error {
  readonly status = 400;
  constructor() {
    super('Recarregue a pagina da loja e tente de novo.');
  }
}

class EnderecoInvalido extends Error {
  readonly status = 400;
  constructor() {
    super('CEP invalido');
  }
}

/** Loja que so aceita a sessao que ela mesma emitiu. */
function lojaComSessao(inicial: string) {
  const seen = { sessoes: [] as Array<string | undefined>, recargas: 0 };
  let valida = inicial;
  return {
    seen,
    girarChave(nova: string) {
      valida = nova;
    },
    refresh: () => {
      seen.recargas += 1;
      return Promise.resolve(valida);
    },
    quote(request: QuoteRequest): Promise<Quote> {
      seen.sessoes.push(request.cartSession);
      // Ausente PASSA — e a assimetria deliberada do servidor.
      if (request.cartSession !== undefined && request.cartSession !== valida) {
        return Promise.reject(new SessionRecusada());
      }
      return Promise.resolve(quoteWithToken(`tok-${seen.sessoes.length}`));
    },
  };
}

test('a sessao adotada viaja em TODA cotacao', () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({ refreshSession: loja.refresh });
  memory.adoptSession('sess-1');

  return Promise.all([
    memory.quote(loja.quote, NUMERO_1578),
    memory.quote(loja.quote, NUMERO_1580),
  ]).then(() => {
    assert.deepEqual(loja.seen.sessoes, ['sess-1', 'sess-1']);
    assert.equal(memory.cartSession(), 'sess-1');
    assert.equal(loja.seen.recargas, 0, 'sessao boa nao recarrega nada');
  });
});

test('sessao recusada recarrega UMA vez, refaz UMA vez, e a tela nem ve', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({ refreshSession: loja.refresh });
  memory.adoptSession('sess-1');
  // O servidor gira a chave por baixo — aba aberta desde ontem.
  loja.girarChave('sess-2');

  const quote = await memory.quote(loja.quote, NUMERO_1578);

  assert.ok(quote.quoteToken, 'o cliente recebe a cotacao, e nao um erro');
  assert.equal(loja.seen.recargas, 1, 'exatamente UMA recarga');
  assert.deepEqual(
    loja.seen.sessoes,
    ['sess-1', 'sess-2'],
    'a retentativa leva a sessao NOVA, nao a que acabou de ser recusada',
  );
  // E a sessao renovada fica: a proxima cotacao ja nasce certa, em vez de
  // pagar outra recarga por pergunta.
  await memory.quote(loja.quote, NUMERO_1580);
  assert.equal(loja.seen.recargas, 1, 'a segunda cotacao nao recarrega de novo');
  assert.deepEqual(loja.seen.sessoes, ['sess-1', 'sess-2', 'sess-2']);
});

test('se a segunda tentativa tambem for recusada, o erro SOBE — sem laco', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({
    // Recarga que devolve uma sessao que continua errada: relogio torto,
    // chave trocada no meio, servidor com duas instancias divergentes.
    refreshSession: () => {
      loja.seen.recargas += 1;
      return Promise.resolve('sess-velha');
    },
  });
  memory.adoptSession('sess-1');
  loja.girarChave('sess-2');

  await assert.rejects(
    () => memory.quote(loja.quote, NUMERO_1578),
    (error: unknown) => error instanceof SessionRecusada,
  );
  assert.equal(loja.seen.recargas, 1, 'uma recarga, e uma so');
  assert.equal(loja.seen.sessoes.length, 2, 'duas tentativas, e so duas');
});

test('recarga que falha cai para SEM sessao, que o servidor tolera', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({
    refreshSession: () => Promise.reject(new Error('rede')),
  });
  memory.adoptSession('sess-1');
  loja.girarChave('sess-2');

  const quote = await memory.quote(loja.quote, NUMERO_1578);

  // Melhor uma cotacao CONTADA que um checkout morto por uma defesa nossa.
  assert.ok(quote.quoteToken);
  assert.deepEqual(loja.seen.sessoes, ['sess-1', undefined]);
  assert.equal(memory.cartSession(), undefined);
});

test('400 que NAO e de sessao passa direto, sem recarregar nada', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({ refreshSession: loja.refresh });
  memory.adoptSession('sess-1');

  await assert.rejects(
    () => memory.quote(() => Promise.reject(new EnderecoInvalido()), NUMERO_1578),
    (error: unknown) => error instanceof EnderecoInvalido,
  );
  assert.equal(loja.seen.recargas, 0, 'CEP errado nao e sessao velha');
});

test('API sem o campo: nada viaja, nada quebra', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({ refreshSession: loja.refresh });
  // Servidor antigo: o cabecalho da loja nao traz `cartSession`.
  memory.adoptSession(undefined);

  const quote = await memory.quote(loja.quote, NUMERO_1578);

  assert.ok(quote.quoteToken);
  assert.equal(memory.cartSession(), undefined);
  // `undefined` some do corpo no `JSON.stringify`, entao o servidor recebe a
  // ausencia — o caminho que ele tolera e conta.
  assert.deepEqual(loja.seen.sessoes, [undefined]);
  assert.equal(loja.seen.recargas, 0);
});

test('adotar nulo e diferente de nunca ter adotado? nao: os dois nao mandam nada', () => {
  const memory = createQuoteMemory();
  assert.equal(memory.cartSession(), undefined);
  memory.adoptSession(null);
  assert.equal(memory.cartSession(), undefined);
  memory.adoptSession('sess-1');
  assert.equal(memory.cartSession(), 'sess-1');
  // E adotar nada DEPOIS de ter sessao apaga: e o servidor que deixou de
  // emitir, e insistir numa sessao antiga seria garantir o 400.
  memory.adoptSession(undefined);
  assert.equal(memory.cartSession(), undefined);
});

test('sem `refreshSession` o comportamento e o de antes: o erro sobe', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory();
  memory.adoptSession('sess-1');
  loja.girarChave('sess-2');

  await assert.rejects(
    () => memory.quote(loja.quote, NUMERO_1578),
    (error: unknown) => error instanceof SessionRecusada,
  );
  assert.equal(loja.seen.sessoes.length, 1, 'uma tentativa, sem retentativa');
});

test('so o 400 com a frase do servidor conta como sessao velha', () => {
  assert.equal(isStaleCartSession(new SessionRecusada()), true);
  // Acento e caixa nao podem decidir: a frase do servidor hoje e sem acento, e
  // o dia em que alguem escrever "página" nao pode desligar a retentativa.
  assert.equal(
    isStaleCartSession({ status: 400, message: 'RECARREGUE a página da loja.' }),
    true,
  );
  for (const outro of [
    new EnderecoInvalido(),
    { status: 429, message: 'Recarregue a pagina da loja e tente de novo.' },
    { status: 400 },
    { status: 400, message: 42 },
    null,
    undefined,
    'recarregue',
  ]) {
    assert.equal(isStaleCartSession(outro), false, JSON.stringify(outro) ?? 'nulo');
  }
});

function quoteWithToken(quoteToken: string): Quote {
  return {
    address: {
      street: 'Avenida Paulista',
      district: 'Bela Vista',
      city: 'Sao Paulo',
      state: 'SP',
      postalCode: '01310100',
    },
    coordinate: null,
    precision: { source: 'CEP_CENTROID', meters: 400, preciseEnough: false },
    delivery: {
      withinRange: true,
      feeCents: 900,
      distanceMeters: 2400,
      etaMinutes: null,
    },
    quoteToken,
  };
}

/* ── A sessao nasce SO quando vai cotar (02/09/2026) ───────────────────────
 *
 * Ate aqui a sessao viajava dentro do cabecalho da loja, que por isso nao
 * podia ser cacheado (PUB-02): token assinado novo a cada chamada e resposta
 * cacheavel sao incompativeis. Agora o cabecalho e cacheavel e a sessao vem
 * de `GET /s/:slug/session`, buscada pela memoria na primeira cotacao (ou
 * antes, por `ensureSession`, quando o cliente entra no endereco). Quem abre o
 * link, olha o preco e fecha a aba — a maioria — nunca a busca.
 */

test('sem sessao adotada, a primeira cotacao busca a sessao e a leva junto', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({ refreshSession: loja.refresh });

  await memory.quote(loja.quote, NUMERO_1578);
  await memory.quote(loja.quote, NUMERO_1580);

  assert.equal(loja.seen.recargas, 1, 'UMA busca para as duas cotacoes');
  assert.deepEqual(loja.seen.sessoes, ['sess-1', 'sess-1']);
  assert.equal(memory.cartSession(), 'sess-1');
});

test('ensureSession busca UMA vez, e cotacoes em paralelo esperam a mesma busca', async () => {
  const loja = lojaComSessao('sess-1');
  const memory = createQuoteMemory({ refreshSession: loja.refresh });

  await Promise.all([
    memory.ensureSession(),
    memory.ensureSession(),
    memory.quote(loja.quote, NUMERO_1578),
  ]);

  assert.equal(loja.seen.recargas, 1);
  assert.deepEqual(loja.seen.sessoes, ['sess-1']);
});

test('busca inicial que falha: a cotacao sai SEM sessao e nao insiste', async () => {
  const loja = lojaComSessao('sess-1');
  let tentativas = 0;
  const memory = createQuoteMemory({
    refreshSession: () => {
      tentativas += 1;
      return Promise.reject(new Error('API antiga: 404'));
    },
  });

  const quote = await memory.quote(loja.quote, NUMERO_1578);
  await memory.quote(loja.quote, NUMERO_1580);

  assert.ok(quote.quoteToken, 'a cotacao acontece — o servidor tolera a ausencia');
  assert.deepEqual(loja.seen.sessoes, [undefined, undefined]);
  assert.equal(tentativas, 1, 'a falha nao vira laco de busca');
});

test('sessao adotada pelo cabecalho (API anterior) dispensa a busca', async () => {
  const loja = lojaComSessao('sess-cabecalho');
  const memory = createQuoteMemory({ refreshSession: loja.refresh });
  memory.adoptSession('sess-cabecalho');

  await memory.ensureSession();
  await memory.quote(loja.quote, NUMERO_1578);

  assert.equal(loja.seen.recargas, 0);
  assert.deepEqual(loja.seen.sessoes, ['sess-cabecalho']);
});

/*
 * CADA RESPOSTA SABE COM QUE CUPOM FOI PEDIDA (02/10/2026). E a memoria — a
 * porta unica de quem cota (sacola, checkout, endereco, a recotacao do login)
 * — que registra o codigo perguntado; e e isso que impede uma cotacao pedida
 * SEM o cupom (a do login, em 01/10) de decidir sobre ele.
 */
test('a memoria registra o cupom perguntado em cada resposta, ate na corrida', async () => {
  const memory = createQuoteMemory();
  const answer = (request: QuoteRequest): Quote => ({
    address: { street: '', district: '', city: '', state: '', postalCode: '' },
    coordinate: null,
    precision: { source: 'CEP_CENTROID', meters: 0, preciseEnough: false },
    delivery: { withinRange: true, feeCents: 0, distanceMeters: 0, etaMinutes: null },
    coupon: request.couponCode ? { applied: true, code: request.couponCode, discountCents: 100, rule: null } : null,
    totals: { subtotalCents: 1_000, feeCents: 0, discountCents: 0, totalCents: 1_000 },
    quoteToken: `t-${request.couponCode ?? 'none'}`,
  } as Quote);
  // Duas cotacoes no ar: a primeira (sem cupom) responde DEPOIS da segunda.
  let releaseFirst: () => void = () => {};
  const first = memory.quote((request) => new Promise<Quote>((done) => { releaseFirst = () => done(answer(request)); }), { fulfillment: 'PICKUP', subtotalCents: 1_000 });
  const second = await memory.quote(async (request) => answer(request), { fulfillment: 'PICKUP', subtotalCents: 1_000, couponCode: 'bemvindo10' });
  releaseFirst();
  const late = await first;
  assert.equal(askedCouponOf(second), 'BEMVINDO10');
  assert.equal(askedCouponOf(late), '', 'a resposta atrasada diz que foi pedida SEM cupom');
  assert.deepEqual(couponSelectionState('BEMVINDO10', late), { kind: 'pending', code: 'BEMVINDO10' });
  assert.deepEqual(couponSelectionState('BEMVINDO10', second), { kind: 'applied', code: 'BEMVINDO10' });
});
