import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  coerceIntent,
  intentsFor,
  onlinePixPolicy,
  paymentCardsFor,
} from './online-payment.ts';

/**
 * O que estes testes protegem: a loja que NAO combinou pre-pagamento nunca
 * mostra um Pix online, e a que exige acima de um valor nao deixa o cliente
 * escolher uma forma que o servidor vai recusar.
 *
 * O primeiro e o modo de quebrar mais caro, e ele e silencioso dos dois lados:
 * o cliente acha que pagou e a loja recebe um pedido sem dinheiro. Por isso o
 * caso `disabled` e assertivo sobre a AUSENCIA — nao basta o cartao estar
 * desabilitado, ele nao pode existir na lista.
 */

test('loja com pagamento online DESLIGADO nao oferece a opcao', () => {
  const policy = onlinePixPolicy({ pix: 'disabled', requiredAboveCents: 0 }, 9_000);

  assert.equal(policy.offered, false);
  assert.equal(policy.mandatory, false);
  assert.ok(
    !intentsFor(policy).includes('PIX_ONLINE'),
    'Pix online nao pode aparecer numa loja que nao o habilitou',
  );
  assert.deepEqual(intentsFor(policy), [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('o cartao de Pix online nao existe na tela da loja desligada', () => {
  // Um degrau acima do teste anterior: aqui a asserção é sobre o que o cliente
  // LERIA. `paymentCardsFor` é a lista inteira que o seletor desenha, e o
  // componente não descreve cartão nenhum por conta própria.
  const cards = paymentCardsFor(
    onlinePixPolicy({ pix: 'disabled', requiredAboveCents: 0 }, 9_000),
    false,
  );

  assert.deepEqual(
    cards.map((card) => card.intent),
    ['CASH_ON_DELIVERY', 'CARD_ON_DELIVERY', 'PIX_ON_DELIVERY'],
  );
  assert.ok(
    !cards.some((card) => card.label === 'Pix agora'),
    'a loja que nao habilitou pre-pagamento nao pode oferecer "Pix agora"',
  );

  // E na loja que oferece, o cartao existe e vem primeiro.
  const oferecendo = paymentCardsFor(
    onlinePixPolicy({ pix: 'offered', requiredAboveCents: 0 }, 9_000),
    false,
  );
  assert.equal(oferecendo[0].intent, 'PIX_ONLINE');
  assert.equal(oferecendo[0].label, 'Pix agora');
});

test('o seletor nao consegue desenhar um cartao por fora da politica', () => {
  /*
   * CONTRATO DE FONTE, e ele existe por uma falta real: `apps/menu` nao tem
   * renderizador de DOM nos testes, e o gate de navegador do repositorio sobe
   * `apps/web/dist` — nenhum comando desta casa abre o seletor de pagamento.
   *
   * Sem esta verificacao, o teste acima continuaria verde com alguem
   * acrescentando o cartao de Pix direto no JSX: a lista pura diria "tres
   * formas" e a tela mostraria quatro. O que se afirma aqui e barato e
   * suficiente — o componente nao menciona forma de pagamento nenhuma.
   */
  const fonte = readFileSync(
    fileURLToPath(new URL('../components/PaymentSelector.tsx', import.meta.url)),
    'utf8',
  );

  for (const intent of [
    'PIX_ONLINE',
    'PIX_ON_DELIVERY',
    'CARD_ON_DELIVERY',
  ]) {
    assert.ok(
      !fonte.includes(`'${intent}'`),
      `${intent} aparece dentro do seletor: a lista de formas tem de vir de paymentCardsFor`,
    );
  }
  assert.ok(fonte.includes('paymentCardsFor'));
});

test('API sem o campo se comporta como desligada', () => {
  // Rollback ou deploy pela metade. O padrao seguro e o comportamento de
  // sempre: paga na entrega.
  for (const ausente of [null, undefined]) {
    const policy = onlinePixPolicy(ausente, 50_000);
    assert.equal(policy.offered, false, String(ausente));
    assert.ok(!intentsFor(policy).includes('PIX_ONLINE'));
  }
});

test('OFERECIDO poe o online na frente sem tirar as outras formas', () => {
  const policy = onlinePixPolicy({ pix: 'offered', requiredAboveCents: 0 }, 9_000);

  assert.equal(policy.offered, true);
  assert.equal(policy.mandatory, false);
  assert.deepEqual(intentsFor(policy), [
    'PIX_ONLINE',
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('EXIGIDO vale ACIMA do piso, com a mesma comparacao do servidor', () => {
  const loja = { pix: 'required', requiredAboveCents: 10_000 } as const;

  // Exatamente no piso ainda NAO exige: o servidor compara `total > piso`, e um
  // `>=` aqui esconderia formas de pagamento que ele aceita.
  assert.equal(onlinePixPolicy(loja, 10_000).mandatory, false);
  assert.equal(onlinePixPolicy(loja, 10_001).mandatory, true);

  // Abaixo do piso a loja continua OFERECENDO — exigir e a excecao, oferecer e
  // a regra dela.
  assert.deepEqual(intentsFor(onlinePixPolicy(loja, 5_000)), [
    'PIX_ONLINE',
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
  assert.deepEqual(intentsFor(onlinePixPolicy(loja, 20_000)), ['PIX_ONLINE']);
});

test('a forma escolhida se corrige quando a sacola cresce e passa do piso', () => {
  const loja = { pix: 'required', requiredAboveCents: 10_000 } as const;

  // Escolheu dinheiro com R$ 80 e acrescentou uma sobremesa. Sem a correcao ele
  // so descobriria no envio, com o formulario inteiro preenchido.
  assert.equal(
    coerceIntent('CASH_ON_DELIVERY', onlinePixPolicy(loja, 20_000)),
    'PIX_ONLINE',
  );
  // E o contrario: voltou para baixo do piso, a escolha dele continua valendo.
  assert.equal(
    coerceIntent('CASH_ON_DELIVERY', onlinePixPolicy(loja, 5_000)),
    'CASH_ON_DELIVERY',
  );
  // Loja desligada com Pix online selecionado (aba velha, politica mudou):
  // volta para a primeira forma que a loja aceita.
  assert.equal(
    coerceIntent(
      'PIX_ONLINE',
      onlinePixPolicy({ pix: 'disabled', requiredAboveCents: 0 }, 9_000),
    ),
    'CASH_ON_DELIVERY',
  );
});
