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
// Criacao, confirmacao e leitura usam o mesmo relogio: Date.now() na criacao
// faria createdAt ultrapassar expiresAt da confirmacao fixa apos sete dias.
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
  const frozen = await createOrderTransaction(comando(null), {
    id: ID,
    now: AGORA,
  });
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
    now: AGORA,
  });
  assert.match(frozen.snapshot, /"scheduledFor":"2026-08-29T20:00:00-03:00"/);
  // O corpo com agendamento e OUTRO comando: chave igual com corpo diferente
  // e o que a impressao digital do servidor existe para pegar.
  const semAgendamento = await createOrderTransaction(comando(null), {
    id: ID,
    now: AGORA,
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
  /*
   * A ORDEM E A DA TELA — e ela INVERTEU na loja fechada em 29/08/2026.
   *
   * O que estava provado aqui: fechada + horario invalido respondia "a loja
   * esta fechada". Era a resposta certa enquanto a loja fechada era TERMINAL —
   * o servidor recusava o agendado tambem, e falar do horario mandaria a pessoa
   * consertar um campo que nao ia salvar o pedido.
   *
   * Com a inversao do servidor a loja fechada deixou de ser terminal: ela e
   * exatamente a situacao em que o horario RESOLVE. Manter a frase antiga
   * diria "esta fechada" para quem ja sabe disso — foi por isso que abriu o
   * agendamento — e esconderia a unica coisa acionavel da tela.
   *
   * A prova NAO saiu daqui: ela mudou de valor esperado junto com a regra, e
   * continua fixando qual das duas frases o cliente le.
   */
  assert.deepEqual(
    submitBlock({
      ...pronto,
      availability: 'closed',
      scheduleError: t.schedule.invalid,
    }),
    { title: t.schedule.invalid },
  );
  // Sem horario escolhido nenhum, a frase continua sendo a da loja: ali nao ha
  // campo para consertar, e o pedido imediato segue recusado.
  assert.deepEqual(
    submitBlock({ ...pronto, availability: 'closed' }),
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
  const frozen = await createOrderTransaction(comando(null), {
    id: ID,
    now: AGORA,
  });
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
  // E ele volta inteiro da leitura: e daqui que a FAIXA tira a frase. Ela lista
  // varios pedidos e nao consulta nenhum, entao continua vivendo da memoria
  // local mesmo depois de 29/08 — quando o acompanhamento passou a devolver
  // `scheduledFor` para a tela que abre UM pedido.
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

test('CONTRATO: as TRES paredes da loja fechada cederam ao agendado', () => {
  /*
   * A CORRECAO INTEIRA MORA EM QUATRO ARQUIVOS, E TRES DELES SAO TELA.
   *
   * O servidor passou a aceitar o pedido agendado com a loja fechada (29/08).
   * Do lado do cliente havia TRES bloqueios independentes, e qualquer um deles
   * de pe mantinha a inversao como codigo que ninguem alcanca:
   *
   *   1. `canSchedule` escondia o campo de horario;
   *   2. o `disabled` do botao de envio media `!open`;
   *   3. `submitBlock` recusava tudo que nao fosse `availability === 'open'`.
   *
   * O item 3 tem teste de comportamento proprio (`checkout-rules.test.ts`); os
   * itens 1 e 2 moram dentro do render de um componente que nenhum teste desta
   * pasta monta. Sem esta leitura de fonte, alguem que "simplificasse" o
   * `disabled` de volta para `!open` deixaria a loja verde e a venda da
   * madrugada morta de novo — que e exatamente como ela estava.
   */
  const checkout = readFileSync(
    fileURLToPath(new URL('./screens/CheckoutScreen.tsx', import.meta.url)),
    'utf8',
  );
  // 1. O campo deixou de depender de a loja estar aberta.
  assert.match(checkout, /const canSchedule = store !== null && store\.schedule\?\.enabled !== false;/);
  assert.doesNotMatch(checkout, /const canSchedule = open && store !== null;/);
  // 2. O botao mede a parede nova, que ja considera o agendamento.
  assert.match(
    checkout,
    /disabled=\{\s*sending \|\| locked \|\| submitBlockedByClosed \|\| cart\.count === 0\s*\}/,
  );
  assert.match(
    checkout,
    /const submitBlockedByClosed =\s*!allowsOrderAtAvailability\(\s*availability,/,
  );
  // 3. E a regra pura recebe a chave, medida no relogio do TOQUE.
  assert.match(checkout, /scheduledForValidWindow:/);
  // Com a loja fechada, "para agora" continua impossivel: e a metade da regra
  // que nao pode ceder, ou a inversao viraria "loja fechada aceita tudo".
  assert.match(
    checkout,
    /disabled=\{scheduleForced && option\.value === (['"])now\1\}/,
  );

  // E o servidor precisa continuar concordando: a inversao de la e datada e
  // condicionada a haver faixa cadastrada. Sem esta segunda metade, filial sem
  // horario aceitaria pedido as tres da manha.
  const servico = readFileSync(
    fileURLToPath(
      new URL(
        '../../../services/api/src/public-store/public-order.service.ts',
        import.meta.url,
      ),
    ),
    'utf8',
  );
  assert.match(
    servico,
    /const agendadoParaJanelaFutura =\s*\n?\s*scheduledFor !== null && horario\.windows\.length > 0;/,
  );
  assert.match(servico, /if \(!abertura\.open && !agendadoParaJanelaFutura\)/);
});

test('CONTRATO: o acompanhamento sobrescreve a hora, e distingue ausente de nulo', () => {
  /*
   * O PEDIDO REABERTO NOUTRO APARELHO (29/08).
   *
   * A prop de sessao so existe na aba que enviou; o link circula. Desde que o
   * acompanhamento devolve `scheduledFor`, a tela precisa preferir o servidor —
   * e a leitura mora dentro de um `.then` de componente, que nenhum teste desta
   * pasta executa. Sem esta leitura de fonte, apagar a linha deixaria a loja
   * verde e o pedido de amanha sem hora para quem abrisse o link.
   *
   * O CONTRAPESO E O `!== undefined`. Um `?? null` no lugar dele compila,
   * passa em todo teste de comportamento e apaga o agendamento de quem acabou
   * de pedir assim que uma API antiga responder o primeiro poll — quinze
   * segundos depois de a pessoa escolher a hora. Por isso a forma EXATA da
   * comparacao e afirmada aqui, e nao so a presenca do campo.
   */
  const done = readFileSync(
    fileURLToPath(new URL('./screens/DoneScreen.tsx', import.meta.url)),
    'utf8',
  );
  assert.match(done, /if \(result\.scheduledFor !== undefined\) \{/);
  assert.match(done, /setScheduledAt\(result\.scheduledFor\);/);
  // A prop e SEMENTE do estado, e o render le o estado — nao a prop.
  assert.match(
    done,
    /useState<string \| null>\(scheduledFor\)/,
  );
  // O ESTADO viaja para quem desenha (o render antigo, que lia `scheduled`
  // daqui, saiu na correcao da R1+R2, C1): o acompanhamento recebe
  // `scheduledAt` na visao e o poe no ETA (`orderEta`).
  assert.match(done, /displayCode, placedAt: [^\n]*, scheduledAt,/);
  assert.match(
    readFileSync(fileURLToPath(new URL('./screens/TrackingScreen.tsx', import.meta.url)), 'utf8'),
    /orderEta\(step, view\.fulfillment, tracked, view\.scheduledAt,/,
  );
  // E o campo precisa estar na allow-list do parser, ou a resposta inteira
  // seria recusada antes de chegar aqui.
  const schemas = readFileSync(
    fileURLToPath(
      new URL('./public-response-schemas.ts', import.meta.url),
    ),
    'utf8',
  );
  // A lista CRESCE — o que esta amarrado aqui e a presenca de `scheduledFor`
  // entre os opcionais, e nao o tamanho dela. Exigir o conjunto exato faria
  // todo campo novo do servidor reprovar num teste sobre agendamento, que nao
  // e o assunto dele.
  assert.match(schemas, /"scheduledFor",?\s*"?paymentAction"?/);
  // `\s*` entre as chaves, e nao um espaco literal: a lista passou de uma
  // linha para varias quando o quinto opcional entrou (19/09), e um teste que
  // exige a FORMATACAO da lista reprova por causa do prettier — que e
  // exatamente o tipo de falso vermelho que ensina a gente a apagar assercao.
  // O que precisa continuar verdade e a ORDEM dos tres, e ela continua aqui.
  assert.match(
    schemas,
    /"awaitingPayment",\s*"displayCode",\s*"scheduledFor"/,
  );
});
