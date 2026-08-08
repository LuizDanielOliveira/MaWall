import assert from 'node:assert/strict';
import test from 'node:test';
import type { Quote, QuoteRequest } from '../api.ts';
import { createQuoteMemory, type QuoteAsk } from './quote-session.ts';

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
