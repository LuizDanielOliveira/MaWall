import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import type { PlaceOrderPayload } from './api.ts';
import { submitBlock } from './state/checkout-rules.ts';
import {
  canonicalJson,
  createOrderTransaction,
  markConfirmed,
  readConfirmedOrders,
  writeOrderTransaction,
  type TransactionStorage,
} from './state/public-order-transaction.ts';
import { resolveSchedule } from './state/schedule.ts';
import { t } from './strings.ts';

/**
 * O PEDIDO AGENDADO — o comando que sobe e o rastro que ele deixa.
 *
 * O servidor aceita `scheduledFor` ha meses e a loja nunca enviou. O que estes
 * testes protegem e o caminho inteiro do campo, que atravessa tres modulos e
 * um `localStorage`:
 *
 *   1. o corpo CONGELADO — com o agendamento, e sem ele. "Sem" importa tanto
 *      quanto "com": o pedido para agora tem de continuar congelando os mesmos
 *      bytes de sempre, ou a impressao digital de idempotencia muda para todo
 *      mundo por causa de um campo que ninguem escolheu;
 *   2. a trava do envio, que recusa o horario impossivel antes da rede;
 *   3. o tombstone, que e de onde a faixa do cardapio tira o "para quando" —
 *      o acompanhamento publico nao devolve esse campo.
 *
 * O leitor de codigo-fonte no fim existe porque a costura do payload mora
 * dentro de um callback do `App`, que so roda com DOM: sem ele, apagar a linha
 * que repassa o campo passaria por todos os testes desta pasta.
 */

const SP = 'America/Sao_Paulo';
const AGORA = Date.parse('2026-08-28T18:00:00.000Z');
const ID = '11111111-1111-4111-8111-111111111111';

/** O MESMO corpo que o checkout congela — ver `App.submit`. */
function comando(scheduledFor: string | null) {
  return (clientRequestId: string) =>
    ({
      clientRequestId,
      customerName: 'Ana',
      customerPhone: '11987654321',
      fulfillment: 'PICKUP',
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: null,
      scheduledFor: scheduledFor ?? undefined,
      elapsedMs: 9_000,
      items: [{ productId: 'p1', quantity: 1 }],
    }) satisfies PlaceOrderPayload as unknown as Record<string, unknown>;
}

test('sem agendamento o corpo continua sendo o de sempre, byte a byte', async () => {
  const frozen = await createOrderTransaction(comando(null), { id: ID });
  // `undefined` some do JSON canonico: a chave nem existe. Um `null` no lugar
  // seria um campo NOVO em todo pedido para agora — e a impressao digital de
  // idempotencia do servidor, que inclui `scheduledFor`, mudaria para todos.
  assert.equal(frozen.snapshot.includes('scheduledFor'), false);
  assert.equal(
    frozen.snapshot,
    canonicalJson({
      cashTenderedCents: null,
      clientRequestId: ID,
      customerName: 'Ana',
      customerPhone: '11987654321',
      elapsedMs: 9_000,
      fulfillment: 'PICKUP',
      items: [{ productId: 'p1', quantity: 1 }],
      paymentIntent: 'CASH_ON_DELIVERY',
    }),
  );
});

test('com agendamento o corpo leva ISO COM FUSO, e nao uma hora solta', async () => {
  const escolha = resolveSchedule('2026-08-29T20:00', SP);
  const frozen = await createOrderTransaction(comando(escolha!.iso), {
    id: ID,
  });
  assert.match(frozen.snapshot, /"scheduledFor":"2026-08-29T20:00:00-03:00"/);
  // O corpo com agendamento e OUTRO comando: chave igual com corpo diferente
  // e o que a impressao digital do servidor existe para pegar.
  const semAgendamento = await createOrderTransaction(comando(null), {
    id: ID,
  });
  assert.notEqual(frozen.payloadHash, semAgendamento.payloadHash);
});

test('horario impossivel nao atravessa o envio por Enter', () => {
  const pronto = {
    availability: 'open' as const,
    hasStore: true,
    itemCount: 1,
    minimumReached: true,
    maximumBlocked: false,
    fulfillment: 'PICKUP' as const,
    storeFulfillment: { pickup: true, delivery: true },
    addressReady: true,
    phoneValid: true,
    nameValid: true,
    changeError: null,
  };
  // Sem agendamento nada muda: o campo e opcional e ausente nunca bloqueia.
  assert.equal(submitBlock(pronto), null);
  assert.equal(submitBlock({ ...pronto, scheduleError: null }), null);
  assert.deepEqual(
    submitBlock({
      ...pronto,
      scheduleError: t.schedule.tooSoon(30),
    }),
    { title: t.schedule.tooSoon(30) },
  );
  // A ordem e a da tela: a loja fechada responde antes do horario, e o
  // horario antes do telefone — ninguem conserta o campo errado primeiro.
  assert.deepEqual(
    submitBlock({
      ...pronto,
      availability: 'closed',
      scheduleError: t.schedule.invalid,
    }),
    { title: t.errors.storeUnavailable },
  );
  assert.deepEqual(
    submitBlock({
      ...pronto,
      phoneValid: false,
      scheduleError: t.schedule.invalid,
    }),
    { title: t.schedule.invalid },
  );
});

class MemoryStorage implements TransactionStorage {
  readonly values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

test('o tombstone guarda o para-quando — e so ele, sem o QR', async () => {
  const storage = new MemoryStorage();
  const frozen = await createOrderTransaction(comando(null), { id: ID });
  const confirmado = markConfirmed(
    frozen,
    {
      trackingToken: 't'.repeat(43),
      status: 'PENDING_REVIEW',
      totalCents: 4_200,
      scheduledFor: '2026-08-29T23:00:00.000Z',
      // Propriedade extra do POST: continua fora do aparelho.
      payment: { chargeId: 'charge-secret', qrCodeText: 'pix-secret' },
    } as never,
    AGORA,
  );
  assert.deepEqual(confirmado.outcome.result, {
    trackingToken: 't'.repeat(43),
    status: 'PENDING_REVIEW',
    totalCents: 4_200,
    scheduledFor: '2026-08-29T23:00:00.000Z',
  });
  assert.equal(writeOrderTransaction('cantina', confirmado, storage), true);
  const cru = [...storage.values.values()].join('');
  assert.equal(cru.includes('pix-secret'), false);
  // E ele volta inteiro da leitura: e daqui que a faixa tira a frase, porque
  // o acompanhamento publico nao devolve `scheduledFor`.
  assert.equal(
    readConfirmedOrders('cantina', storage, AGORA + 1_000)[0]?.outcome.result
      .scheduledFor,
    '2026-08-29T23:00:00.000Z',
  );
});

test('o tombstone gravado ANTES desta frente continua valendo', () => {
  // Quem tem pedido em andamento no aparelho e recebe a loja nova nao pode
  // perder a faixa: exigir a quarta chave apagaria todos eles de uma vez.
  const storage = new MemoryStorage();
  storage.setItem(
    'shop:public-order:v3:cantina',
    JSON.stringify({
      version: 3,
      confirmed: [
        {
          version: 2,
          id: ID,
          createdAt: AGORA,
          expiresAt: AGORA + 60_000,
          outcome: {
            state: 'confirmed',
            at: AGORA,
            result: {
              trackingToken: 't'.repeat(43),
              status: 'PENDING_REVIEW',
              totalCents: 4_200,
            },
          },
        },
      ],
    }),
  );
  const lidos = readConfirmedOrders('cantina', storage, AGORA + 1_000);
  assert.equal(lidos.length, 1);
  assert.equal(lidos[0]?.outcome.result.scheduledFor, undefined);
});

test('agendamento corrompido no aparelho nao vira frase — o tombstone e podado', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    'shop:public-order:v3:cantina',
    JSON.stringify({
      version: 3,
      confirmed: [
        {
          version: 2,
          id: ID,
          createdAt: AGORA,
          expiresAt: AGORA + 60_000,
          outcome: {
            state: 'confirmed',
            at: AGORA,
            result: {
              trackingToken: 't'.repeat(43),
              status: 'PENDING_REVIEW',
              totalCents: 4_200,
              scheduledFor: 'depois do almoco',
            },
          },
        },
      ],
    }),
  );
  assert.deepEqual(readConfirmedOrders('cantina', storage, AGORA + 1_000), []);
});

test('CONTRATO: o campo atravessa a costura que so roda com DOM', () => {
  /*
   * As duas pontas do caminho moram dentro de callbacks de componente — o
   * congelamento do comando e a passagem para a confirmacao — e nenhum teste
   * desta pasta as executa. Sem esta leitura, apagar qualquer uma das linhas
   * abaixo deixaria a loja verde e sem agendamento nenhum.
   */
  const ler = (caminho: string) =>
    readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8');
  const app = ler('./App.tsx');
  const checkout = ler('./screens/CheckoutScreen.tsx');
  // O checkout resolve a hora escolhida e a entrega ja em ISO.
  assert.match(checkout, /scheduledFor:\s*scheduling\s*\?/);
  // O App poe o que recebeu no corpo congelado, e `undefined` quando e para
  // agora — nunca `null`, que criaria uma chave nova em todo pedido.
  assert.match(app, /scheduledFor:\s*form\.scheduledFor\s*\?\?\s*undefined/);
  // E o que o SERVIDOR devolveu chega a tela de confirmacao.
  assert.match(app, /scheduledFor:\s*result\.scheduledFor\s*\?\?\s*null/);
  assert.match(app, /scheduledFor=\{placed\?\.scheduledFor/);
});
