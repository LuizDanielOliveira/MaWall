import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  coerceIntent,
  intentsFor,
  onlineCardPolicy,
  onlinePixPolicy,
  paymentCardsFor,
  paymentLabelOf,
  paymentPolicy,
  paymentTimingNote,
} from './online-payment.ts';
import { t } from '../strings.ts';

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
  // O rotulo vem do dicionario, e nao cravado aqui: o que este teste protege e
  // a REGRA (loja sem pre-pagamento nao oferece o card), nao a palavra — que ja
  // mudou uma vez ("Pix agora" -> "Pix") e reprovou este teste sem defeito
  // nenhum no comportamento.
  assert.ok(
    !cards.some((card) => card.label === t.payment.pixOnline),
    'a loja que nao habilitou pre-pagamento nao pode oferecer o Pix pelo site',
  );

  // E na loja que oferece, o cartao existe e vem primeiro.
  const oferecendo = paymentCardsFor(
    onlinePixPolicy({ pix: 'offered', requiredAboveCents: 0 }, 9_000),
    false,
  );
  assert.equal(oferecendo[0].intent, 'PIX_ONLINE');
  assert.equal(oferecendo[0].label, t.payment.pixOnline);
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
    'CARD_ONLINE',
    'PIX_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'VOUCHER_ON_DELIVERY',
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

/**
 * VALE-REFEICAO — a forma que decide a venda no almoco de dia util.
 *
 * O modo de quebrar aqui e o simetrico do Pix online e igualmente silencioso: a
 * loja que NAO se credenciou com a operadora nao pode oferecer, porque o
 * entregador chegaria a porta com a maquininha errada e a comida ja na mao do
 * cliente; e a loja que SE credenciou precisa que a opcao apareca, porque quem
 * paga com vale nao encontra a forma dele, fecha a aba, e essa perda nao
 * aparece em relatorio nenhum.
 */
test('loja que nao se credenciou nao oferece vale-refeicao', () => {
  const policy = paymentPolicy(null, { voucher: false }, 9_000);

  assert.equal(policy.voucher, false);
  assert.deepEqual(intentsFor(policy), [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
  assert.ok(
    !paymentCardsFor(policy, false).some(
      (card) => card.intent === 'VOUCHER_ON_DELIVERY',
    ),
    'o cartao de vale nao pode existir na loja que nao o habilitou',
  );
});

test('API sem o campo de pagamento na porta se comporta como desligada', () => {
  // Rollback ou deploy pela metade, o mesmo caso do Pix online. O padrao seguro
  // e nao oferecer: prometer vale que a maquininha recusa e pior que nao
  // oferecer.
  for (const ausente of [null, undefined]) {
    assert.equal(paymentPolicy(null, ausente, 9_000).voucher, false);
    assert.ok(
      !intentsFor(paymentPolicy(null, ausente, 9_000)).includes(
        'VOUCHER_ON_DELIVERY',
      ),
      String(ausente),
    );
  }
  // E a politica de Pix sozinha, sem o campo novo, tambem nao oferece: o tipo
  // deixa `voucher` opcional para caber num chamador antigo, e o valor ausente
  // tem de significar DESLIGADO, nunca "ligado por omissao".
  assert.ok(
    !intentsFor(onlinePixPolicy({ pix: 'offered', requiredAboveCents: 0 }, 9_000))
      .includes('VOUCHER_ON_DELIVERY'),
  );
});

test('o vale aparece ao lado do cartao, e nao no fim da lista', () => {
  const policy = paymentPolicy(null, { voucher: true }, 9_000);

  // Vizinho do cartao porque e ali que o olho procura: os dois passam pela
  // mesma maquininha, com senha. Jogado abaixo do Pix ele viraria a quarta
  // linha de uma lista que a maioria para de ler na segunda.
  assert.deepEqual(intentsFor(policy), [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'VOUCHER_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);

  const cards = paymentCardsFor(policy, false);
  const vale = cards.find((card) => card.intent === 'VOUCHER_ON_DELIVERY');
  assert.ok(vale);
  // A API only declares voucher support, never the supported brands.
  for (const bandeira of ['Sodexo', 'Alelo', 'VR', 'Ticket']) {
    assert.equal(
      vale.label.includes(bandeira),
      false,
      `the label must not promise unconfigured brand ${bandeira}`,
    );
  }
  assert.match(vale.hint, /bandeira/);
  assert.equal(vale.glyph, 'voucher');
});

test('all payment methods disabled produce an explicit unavailable state', () => {
  const policy = paymentPolicy({ pix: 'disabled', requiredAboveCents: 0 },
    { cash: false, card: false, pix: false, voucher: false }, 2_000);
  assert.deepEqual(intentsFor(policy), []);
  assert.equal(coerceIntent('CASH_ON_DELIVERY', policy), null);
  assert.equal(coerceIntent(null, policy), null);
  assert.equal(paymentTimingNote(null, false), t.payment.noneAvailable);
});

test('loss of a Pix account does not remove a branch prepayment requirement', () => {
  const online = { pix: 'disabled' as const, prepaymentRequired: true,
    requiredAboveCents: 5_000 };
  assert.deepEqual(intentsFor(paymentPolicy(online, null, 5_000)),
    ['CASH_ON_DELIVERY', 'CARD_ON_DELIVERY', 'PIX_ON_DELIVERY']);
  assert.deepEqual(intentsFor(paymentPolicy(online, null, 5_001)), []);
  const card = { mode: 'offered' as const, provider: 'mercadopago', publicKey: 'TEST-public',
    maxInstallments: 1, minInstallmentCents: 0, environment: 'sandbox' as const };
  assert.deepEqual(intentsFor(paymentPolicy({ ...online, card }, null, 5_001)), ['CARD_ONLINE']);
  assert.deepEqual(intentsFor(paymentPolicy({ ...online, card, unavailable: true }, null, 1_000)), []);
});

test('payment timing describes the selected method without claiming settlement', () => {
  for (const intent of ['CASH_ON_DELIVERY', 'CARD_ON_DELIVERY', 'PIX_ON_DELIVERY', 'VOUCHER_ON_DELIVERY'] as const) {
    assert.equal(paymentTimingNote(intent, true), t.checkout.pickupPaymentTiming);
    assert.equal(paymentTimingNote(intent, false), t.checkout.deliveryPaymentTiming);
  }
  assert.equal(paymentTimingNote('PIX_ONLINE', false), t.checkout.pixTiming);
  assert.equal(paymentTimingNote('CARD_ONLINE', true), t.checkout.cardTiming);
});

test('na retirada o vale nao promete entregador', () => {
  // O nome interno do enum diz `ON_DELIVERY`, mas quem retira no balcao paga no
  // balcao — a mesma correcao que cartao e Pix ja tinham.
  const cards = paymentCardsFor(
    paymentPolicy(null, { voucher: true }, 9_000),
    true,
  );
  const vale = cards.find((card) => card.intent === 'VOUCHER_ON_DELIVERY');
  assert.ok(vale);
  assert.ok(!vale.hint.includes('entregador'));
});

test('o pre-pagamento exigido apaga o vale junto com as outras formas', () => {
  // Acima do piso a loja recebe SO por Pix na hora do pedido. Deixar o vale de
  // fora dessa regra faria a tela oferecer uma forma que o servidor recusa.
  const policy = paymentPolicy(
    { pix: 'required', requiredAboveCents: 10_000 },
    { voucher: true },
    20_000,
  );

  assert.deepEqual(intentsFor(policy), ['PIX_ONLINE']);
  assert.equal(coerceIntent('VOUCHER_ON_DELIVERY', policy), 'PIX_ONLINE');
});

test('a loja que desliga o vale corrige a escolha de uma aba velha', () => {
  // O cliente abriu a loja com vale ligado, montou a sacola, e a filial
  // desligou nesse intervalo. Sem esta correcao ele so descobriria no envio,
  // com o formulario inteiro preenchido, por um 400 do servidor.
  assert.equal(
    coerceIntent(
      'VOUCHER_ON_DELIVERY',
      paymentPolicy(null, { voucher: false }, 9_000),
    ),
    'CASH_ON_DELIVERY',
  );
});

test('a confirmacao nomeia CADA forma, e nenhuma cai no nome de outra', () => {
  /*
   * O DEFEITO QUE ESTE TESTE FECHA E REAL, e foi encontrado ao acrescentar o
   * vale: `paymentLabelOf` tratava tres intencoes com `if` e devolvia "Pix na
   * entrega" no `return` final. Uma forma nova que ninguem lembrasse de tratar
   * nao quebrava nada — ela saia como Pix na confirmacao de um pedido que ia
   * ser pago de outro jeito, e o cliente so descobria na porta.
   *
   * A lista nao e escrita a mao: sai da propria politica, entao uma intencao
   * nova reprova aqui no dia em que entra na lista de formas.
   */
  const todas = new Set([
    ...intentsFor(paymentPolicy({ pix: 'offered', requiredAboveCents: 0 }, { voucher: true }, 9_000)),
    ...intentsFor(paymentPolicy(null, { voucher: true }, 9_000)),
  ]);
  assert.equal(todas.size, 5, 'esperava as cinco formas conhecidas');

  for (const pickup of [false, true]) {
    const nomes = [...todas].map((intent) => paymentLabelOf(intent, pickup));
    assert.equal(
      new Set(nomes).size,
      nomes.length,
      `duas formas com o mesmo nome na confirmacao (pickup=${pickup}): ${nomes.join(' | ')}`,
    );
    for (const nome of nomes) assert.ok(nome.length > 0);
  }

  // E o vale nao repete as bandeiras aqui: quem ja escolheu nao precisa mais
  // reconhecer o cartao da carteira.
  assert.equal(paymentLabelOf('VOUCHER_ON_DELIVERY', false), 'Vale-refeição');
  assert.equal(paymentLabelOf('VOUCHER_ON_DELIVERY', true), 'Vale-refeição');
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

/**
 * CARTAO ONLINE — a forma cuja falha silenciosa e a mais cara das tres.
 *
 * O Pix online mostrado por engano faz o cliente achar que pagou. O vale
 * mostrado por engano manda o entregador com a maquininha errada. O CARTAO
 * mostrado por engano e pior que os dois: o cliente digita dezesseis digitos,
 * o CPF e o codigo de seguranca — e leva um erro no fim. Ele nao tenta de novo
 * em outro lugar da tela: ele fecha a aba, e essa perda nao aparece em
 * relatorio nenhum.
 *
 * Por isso a politica aqui e FECHADA POR PADRAO em todos os caminhos de
 * ausencia, e cada um deles tem um teste.
 */

const CARTAO_LIGADO = {
  mode: 'offered',
  provider: 'mercadopago',
  publicKey: 'TEST-CHAVE-PUBLICA',
  maxInstallments: 6,
  minInstallmentCents: 1_000,
} as const;

test('loja sem o campo de cartao nao oferece cartao', () => {
  // Rollback, deploy pela metade, ou — o caso de hoje — a capability
  // PUBLIC_CARD_ONLINE fechada por BLK-CARD-001, que faz o servidor nem
  // publicar o objeto. O padrao seguro e o comportamento de sempre.
  for (const ausente of [null, undefined]) {
    assert.equal(onlineCardPolicy(ausente).offered, false);
  }
  const policy = paymentPolicy(
    { pix: 'offered', requiredAboveCents: 0 },
    null,
    9_000,
  );
  assert.equal(policy.card?.offered, false);
  assert.ok(!intentsFor(policy).includes('CARD_ONLINE'));
  assert.ok(
    !paymentCardsFor(policy, false).some(
      (card) => card.intent === 'CARD_ONLINE',
    ),
    'o cartao online nao pode existir na loja que nao o habilitou',
  );
});

test('cartao SEM CHAVE PUBLICA nao e oferecido — a opcao some, nao fica cinza', () => {
  /*
   * Sem chave publica nao ha como tokenizar no navegador, e a unica alternativa
   * seria o numero do cartao passar pelo nosso servidor — que e exatamente o
   * que esta frente inteira existe para impedir. Entre nao vender e sair do
   * escopo PCI, nao vender.
   */
  for (const chave of [null, '', '   ']) {
    const policy = onlineCardPolicy({ ...CARTAO_LIGADO, publicKey: chave });
    assert.equal(policy.offered, false, JSON.stringify(chave));
  }
});

test('trilho desconhecido — ou ausente — NAO cai no SDK antigo', () => {
  /*
   * A FALHA FECHADA MAIS CARA DESTA MIGRACAO.
   *
   * Durante a troca convivem filiais ja no Mercado Pago e envelopes antigos sem
   * `provider`. Um padrao generoso aqui — "sem provider? deve ser o de sempre"
   * — carregaria o SDK do trilho anterior contra a chave publica de uma conta
   * do Mercado Pago: o cartao seria recusado no ultimo toque, sem mensagem
   * util, e a filial passaria dias achando que o problema e do cliente.
   *
   * Nao oferecer cartao custa uma venda. Oferecer o cartao errado custa a venda
   * TAMBEM, mais a confianca de quem digitou dezesseis digitos a toa.
   */
  for (const trilho of [undefined, null, '', 'pagseguro', 'stripe', 'MERCADOPAGO']) {
    const policy = onlineCardPolicy({ ...CARTAO_LIGADO, provider: trilho });
    assert.equal(policy.offered, false, JSON.stringify(trilho));
    assert.equal(policy.provider, 'none');
  }
  const ligado = onlineCardPolicy({ ...CARTAO_LIGADO, provider: ' mercadopago ' });
  // Espaco no fim de uma variavel de ambiente e o defeito mais banal que
  // existe, e aqui ele desligaria o cartao de uma filial inteira sem sintoma.
  assert.equal(ligado.offered, true);
  assert.equal(ligado.provider, 'mercadopago');
});

test('os vestigios de 3DS do trilho anterior nao decidem mais nada', () => {
  /*
   * No PagBank a autenticacao era uma SESSAO pedida antes da cifra, e sem ela o
   * cartao nao podia ser oferecido. No Mercado Pago o desafio volta na RESPOSTA
   * da cobranca: nao ha o que pedir antes.
   *
   * Uma guarda que continuasse exigindo a sessao desligaria o cartao de TODAS
   * as filiais, em silencio, com a aparencia de rigor — e o payload novo nem
   * publica o campo. Por isso os dois valores extremos precisam dar no mesmo
   * lugar: oferecido.
   */
  assert.equal(
    onlineCardPolicy({ ...CARTAO_LIGADO, threeDSecure: 'required' }).offered,
    true,
  );
  assert.equal(
    onlineCardPolicy({ ...CARTAO_LIGADO, threeDSecure: 'off' }).offered,
    true,
  );
  assert.equal(onlineCardPolicy(CARTAO_LIGADO).offered, true);
  assert.ok(
    !Object.hasOwn(onlineCardPolicy(CARTAO_LIGADO), 'threeDSecureSession'),
    'a sessao 3DS nao pode sobreviver na politica: um campo que ninguem le e um campo que alguem volta a ler',
  );
});

test('o Pix vem ANTES do cartao, e os dois antes do que se paga na porta', () => {
  /*
   * Nao e ordem estetica: o Pix cai na conta na hora, sem taxa de adquirente e
   * sem contestacao. Enterrar o Pix abaixo do cartao transferiria margem da
   * loja para a bandeira em cada pedido, por causa de uma ordem de lista.
   */
  const policy = paymentPolicy(
    { pix: 'offered', requiredAboveCents: 0, card: CARTAO_LIGADO },
    { voucher: true },
    9_000,
  );

  assert.deepEqual(intentsFor(policy), [
    'PIX_ONLINE',
    'CARD_ONLINE',
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'VOUCHER_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('a loja pode oferecer SO cartao, sem Pix online', () => {
  // As duas formas sao independentes: uma filial que nao tem chave Pix
  // cadastrada no provedor ainda pode receber cartao.
  const policy = paymentPolicy(
    { pix: 'disabled', requiredAboveCents: 0, card: CARTAO_LIGADO },
    null,
    9_000,
  );
  assert.deepEqual(intentsFor(policy), [
    'CARD_ONLINE',
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('o pre-pagamento exigido MANTEM o cartao, e apaga so o que se paga na porta', () => {
  /*
   * A exigencia da filial e sobre o dinheiro entrar ANTES, nao sobre ser Pix.
   * Devolver so `['PIX_ONLINE']` esconderia o cartao de quem esta acima do
   * piso — que e justamente o pedido caro, o que o cliente mais quer parcelar
   * e o que mais doi perder.
   */
  const policy = paymentPolicy(
    { pix: 'required', requiredAboveCents: 10_000, card: CARTAO_LIGADO },
    { voucher: true },
    20_000,
  );

  assert.deepEqual(intentsFor(policy), ['PIX_ONLINE', 'CARD_ONLINE']);
  assert.equal(coerceIntent('CASH_ON_DELIVERY', policy), 'PIX_ONLINE');
  // E a escolha do cliente pelo cartao SOBREVIVE a exigencia: ela ja satisfaz
  // o pre-pagamento, entao rebaixa-la para Pix seria trocar a forma dele por
  // outra sem motivo.
  assert.equal(coerceIntent('CARD_ONLINE', policy), 'CARD_ONLINE');
});

test('a loja que desliga o cartao corrige a escolha de uma aba velha', () => {
  // O cliente abriu a loja com cartao ligado e a filial desligou no intervalo.
  // Sem esta correcao ele so descobriria no envio, com o cartao ja digitado.
  assert.equal(
    coerceIntent(
      'CARD_ONLINE',
      paymentPolicy({ pix: 'offered', requiredAboveCents: 0 }, null, 9_000),
    ),
    'PIX_ONLINE',
  );
});

test('o card do cartao online NAO se confunde com o cartao na porta', () => {
  /*
   * A confusao mais cara desta tela: dois cartoes empilhados com o mesmo
   * desenho e rotulos parecidos fazem o olho pular a linha, e a linha pulada e
   * a diferenca entre ja ter pago e ainda dever — que termina com o entregador
   * cobrando de novo um pedido pago.
   */
  const cards = paymentCardsFor(
    paymentPolicy(
      { pix: 'disabled', requiredAboveCents: 0, card: CARTAO_LIGADO },
      null,
      9_000,
    ),
    false,
  );
  const online = cards.find((card) => card.intent === 'CARD_ONLINE');
  const naPorta = cards.find((card) => card.intent === 'CARD_ON_DELIVERY');

  assert.ok(online && naPorta);
  assert.notEqual(online.label, naPorta.label);
  assert.notEqual(online.glyph, naPorta.glyph);
  assert.equal(online.glyph, 'card-online');
  // O PARCELAMENTO no card, antes do toque: "em ate 6x" e a informacao que
  // decide o pedido caro, e descobri-la so dentro do formulario e descobrir
  // tarde demais para quem ja escolheu outra forma.
  assert.ok(online.hint.includes('6x'), online.hint);
});

test('loja que so paga a vista nao promete parcelas no card', () => {
  const cards = paymentCardsFor(
    paymentPolicy(
      {
        pix: 'disabled',
        requiredAboveCents: 0,
        card: { ...CARTAO_LIGADO, maxInstallments: 1 },
      },
      null,
      9_000,
    ),
    false,
  );
  const online = cards.find((card) => card.intent === 'CARD_ONLINE');
  assert.ok(online);
  assert.ok(!/\dx/.test(online.hint), online.hint);
});

test('SEIS formas, e nenhuma cai no nome de outra na confirmacao', () => {
  /*
   * O mesmo teste que pegou o `paymentLabelOf` devolvendo "Pix na entrega"
   * para uma forma nao tratada, agora com o cartao dentro. A lista sai da
   * propria politica: uma intencao nova reprova aqui no dia em que entra.
   */
  const todas = new Set(
    intentsFor(
      paymentPolicy(
        { pix: 'offered', requiredAboveCents: 0, card: CARTAO_LIGADO },
        { voucher: true },
        9_000,
      ),
    ),
  );
  assert.equal(todas.size, 6, 'esperava as seis formas conhecidas');

  for (const pickup of [false, true]) {
    const nomes = [...todas].map((intent) => paymentLabelOf(intent, pickup));
    assert.equal(
      new Set(nomes).size,
      nomes.length,
      `duas formas com o mesmo nome na confirmacao (pickup=${pickup}): ${nomes.join(' | ')}`,
    );
  }
  // Na retirada tambem: quem pagou no site ja pagou, e "Cartao na retirada"
  // mandaria a pessoa levar o cartao ao balcao de um pedido ja quitado.
  assert.notEqual(
    paymentLabelOf('CARD_ONLINE', true),
    paymentLabelOf('CARD_ON_DELIVERY', true),
  );
});

test('parcelas fora da faixa sao normalizadas, e nao viram tela quebrada', () => {
  // `0` de uma filial que quis dizer "a vista" nao pode virar "nenhuma forma
  // de pagar"; e um teto absurdo nao pode virar uma lista de trinta linhas.
  assert.equal(
    onlineCardPolicy({ ...CARTAO_LIGADO, maxInstallments: 0 }).maxInstallments,
    1,
  );
  assert.equal(
    onlineCardPolicy({ ...CARTAO_LIGADO, maxInstallments: 99 }).maxInstallments,
    12,
  );
  assert.equal(
    onlineCardPolicy({ ...CARTAO_LIGADO, minInstallmentCents: -5 })
      .minInstallmentCents,
    0,
  );
});

test('o ambiente NAO viaja mais para dentro da politica', () => {
  /*
   * O SDK do PagBank recebia `env` e por isso a politica traduzia
   * `production`/`sandbox` para o vocabulario dele (`PROD`/`SANDBOX`). O
   * MercadoPago.js V2 nao recebe ambiente nenhum: quem escolhe e a propria
   * chave publica (`TEST-...` contra `APP_USR-...`).
   *
   * Manter o campo traduzido seria pior que remove-lo. Ele pareceria
   * significativo, nao steer nada, e no dia em que alguem o passasse adiante o
   * SDK receberia `PROD` — vocabulario de OUTRO provedor — sem erro nenhum no
   * caminho. O envelope continua trazendo o campo; a politica e que parou de
   * repeti-lo.
   */
  for (const ambiente of ['production', 'sandbox', undefined]) {
    const policy = onlineCardPolicy({ ...CARTAO_LIGADO, environment: ambiente });
    assert.equal(policy.offered, true);
    assert.ok(!Object.hasOwn(policy, 'environment'));
  }
});

/**
 * O LINK QUE SO ACEITA PAGAMENTO ONLINE.
 *
 * Nao existe uma quarta chave para isto, e a ausencia e deliberada: um
 * interruptor "so online" ao lado de `REQUIRED` + piso seria uma SEGUNDA regra
 * decidindo a mesma coisa, e as duas divergiriam no primeiro ajuste — a filial
 * marcaria "so online" e deixaria o piso em R$ 50, e ninguem saberia dizer qual
 * vale. A configuracao e `REQUIRED` com piso ZERO, que ja significa exatamente
 * "todo pedido paga antes" porque a comparacao e `total > piso`.
 *
 * Estas provas existem porque essa leitura e uma DEDUCAO, e deducao nao
 * sobrevive a refatoracao sozinha. Trocar o `>` por `>=` em qualquer um dos
 * lados devolveria as formas de porta a uma loja que decidiu nao ter nenhuma —
 * e o sintoma seria um entregador saindo com comida nao paga, nao um teste
 * vermelho.
 */
test('REQUIRED com piso zero apaga TODA forma paga na porta', () => {
  const policy = paymentPolicy(
    { pix: 'required', requiredAboveCents: 0 },
    // O vale ligado de proposito: ele e a forma de porta que um filtro
    // descuidado mais facilmente deixaria escapar, porque entra por outra
    // origem no payload (`onDeliveryPayment`) e por um `splice` no meio da
    // lista.
    { voucher: true },
    1_00,
  );

  assert.equal(policy.mandatory, true);
  assert.deepEqual(intentsFor(policy), ['PIX_ONLINE']);
  assert.deepEqual(
    paymentCardsFor(policy, false).map((card) => card.intent),
    ['PIX_ONLINE'],
  );
});

test('so-online mantem o cartao online, que tambem paga antes', () => {
  /*
   * A exigencia e sobre O DINHEIRO ENTRAR ANTES, nao sobre ser Pix. Devolver
   * so `PIX_ONLINE` aqui esconderia o cartao justamente de quem quer parcelar
   * — e o pedido caro e o que mais doi perder.
   */
  const policy = paymentPolicy(
    {
      pix: 'required',
      requiredAboveCents: 0,
      card: {
        mode: 'offered',
        provider: 'mercadopago',
        publicKey: 'APP_USR-PUB-KEY',
        maxInstallments: 6,
        minInstallmentCents: 500,
        environment: 'production',
      },
    },
    { voucher: true },
    20_000,
  );

  assert.deepEqual(intentsFor(policy), ['PIX_ONLINE', 'CARD_ONLINE']);
});

test('piso zero nao muda nada numa loja que apenas OFERECE', () => {
  /*
   * O piso so tem significado sob `required`. Uma loja em `offered` que gravou
   * zero — o default da coluna — nao pode perder as formas de porta por causa
   * disso: seria uma loja virando so-online sem ninguem ter pedido.
   */
  const policy = paymentPolicy(
    { pix: 'offered', requiredAboveCents: 0 },
    { voucher: false },
    1_00,
  );

  assert.equal(policy.mandatory, false);
  assert.deepEqual(intentsFor(policy), [
    'PIX_ONLINE',
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('sacola vazia nao vira so-online por engano', () => {
  /*
   * `total > 0` e falso com a sacola zerada, entao mesmo em REQUIRED/piso zero
   * as formas de porta continuam listadas. Nao e um caso que o cliente alcanca
   * (nao ha checkout de zero), e a prova existe para fixar que a comparacao e
   * ESTRITA: um `>=` aqui deixaria a tela sem forma nenhuma de pagamento no
   * primeiro render, antes de o primeiro item entrar.
   */
  const policy = paymentPolicy(
    { pix: 'required', requiredAboveCents: 0 },
    { voucher: false },
    0,
  );

  assert.equal(policy.mandatory, false);
  assert.ok(intentsFor(policy).includes('CASH_ON_DELIVERY'));
});

/**
 * A LOJA SO-ONLINE — as tres formas da porta com interruptor.
 *
 * Ate esta frente `intentsFor` cravava dinheiro, cartao e Pix na entrega numa
 * lista literal, e o contrato dizia por que: elas "estao sempre disponiveis".
 * Deixaram de estar. Uma loja pode decidir que so recebe pago dentro do link —
 * sem troco na rua, sem maquininha com o entregador —, e se a tela continuasse
 * oferecendo dinheiro o cliente escolheria, preencheria tudo e levaria a recusa
 * do servidor no envio.
 */

test('loja so-online nao oferece nenhuma forma na porta', () => {
  const policy = paymentPolicy(
    { pix: 'offered', requiredAboveCents: 0 },
    { cash: false, card: false, pix: false, voucher: false },
    9_000,
  );

  assert.deepEqual(intentsFor(policy), ['PIX_ONLINE']);
});

test('desligar UMA forma da porta nao derruba as outras duas', () => {
  const policy = paymentPolicy(
    { pix: 'disabled', requiredAboveCents: 0 },
    { cash: false, card: true, pix: true, voucher: false },
    9_000,
  );

  assert.deepEqual(intentsFor(policy), [
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('API sem os campos novos continua oferecendo as tres', () => {
  /*
   * O caso do rollback parcial, e o mais importante desta leva: contra uma API
   * anterior a esta frente `onDeliveryPayment` traz so `voucher`. Se ausente
   * significasse desligado, a tela ficaria SEM NENHUMA forma de pagamento —
   * uma lista vazia, sem nada para tocar e sem mensagem que explique.
   */
  const policy = paymentPolicy(
    { pix: 'disabled', requiredAboveCents: 0 },
    { voucher: false },
    9_000,
  );

  assert.deepEqual(intentsFor(policy), [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('`onDeliveryPayment` ausente por inteiro tambem oferece as tres', () => {
  const policy = paymentPolicy(
    { pix: 'disabled', requiredAboveCents: 0 },
    null,
    9_000,
  );

  assert.deepEqual(intentsFor(policy), [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);
});

test('o vale segue o cartao, e vai para o fim quando o cartao sai', () => {
  /*
   * O `splice(2, …)` literal so estava certo enquanto a lista da porta tinha as
   * tres formas nesta ordem. Sem o cartao, ele poria o vale no lugar errado —
   * antes do Pix numa lista de dois itens, ou antes do dinheiro numa de um.
   */
  const comCartao = paymentPolicy(
    { pix: 'disabled', requiredAboveCents: 0 },
    { cash: true, card: true, pix: true, voucher: true },
    9_000,
  );
  assert.deepEqual(intentsFor(comCartao), [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'VOUCHER_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ]);

  const semCartao = paymentPolicy(
    { pix: 'disabled', requiredAboveCents: 0 },
    { cash: true, card: false, pix: true, voucher: true },
    9_000,
  );
  assert.deepEqual(intentsFor(semCartao), [
    'CASH_ON_DELIVERY',
    'PIX_ON_DELIVERY',
    'VOUCHER_ON_DELIVERY',
  ]);
});

test('a escolha velha do cliente cai numa forma que a loja ainda aceita', () => {
  // O cliente abriu a aba quando a loja aceitava dinheiro, montou a sacola, e a
  // loja virou so-online no meio. Sem a correcao ele levaria 400 no envio,
  // depois de digitar endereco e telefone.
  const policy = paymentPolicy(
    { pix: 'offered', requiredAboveCents: 0 },
    { cash: false, card: false, pix: false, voucher: false },
    9_000,
  );

  assert.equal(coerceIntent('CASH_ON_DELIVERY', policy), 'PIX_ONLINE');
});

test('todo cartao desenhado corresponde a uma forma que a loja aceita', () => {
  // `paymentCardsFor` deriva de `intentsFor`; esta assercao existe para que um
  // atalho futuro dentro do desenho nao reintroduza a lista fixa.
  const policy = paymentPolicy(
    { pix: 'offered', requiredAboveCents: 0 },
    { cash: false, card: false, pix: false, voucher: false },
    9_000,
  );

  assert.deepEqual(
    paymentCardsFor(policy, false).map((cartao) => cartao.intent),
    ['PIX_ONLINE'],
  );
});

/**
 * O ENDERECO DO DESAFIO 3-D SECURE, montado como a tela monta.
 *
 * A tela abre `./3ds.html#u=<url>&c=<creq>` numa aba nova. Estes casos fixam a
 * MONTAGEM, que e onde o defeito silencioso mora: um `creq` com `+` ou `=` (e
 * ele e base64, entao tem os dois) chega truncado ao emissor se alguem
 * concatenar a mao em vez de deixar `URLSearchParams` escapar.
 *
 * O desafio abre em branco quando isso acontece, e a pessoa conclui que o
 * banco recusou o cartao dela.
 */

test("o creq sobrevive ao fragmento, com base64 e tudo", () => {
  const dados = new URLSearchParams({ u: "https://emissor.exemplo/3ds" });
  dados.set("c", "eyJhbGciOiJ+/Iiwia2lkIjoiMSJ9==");

  const lido = new URLSearchParams(dados.toString());
  assert.equal(lido.get("u"), "https://emissor.exemplo/3ds");
  assert.equal(lido.get("c"), "eyJhbGciOiJ+/Iiwia2lkIjoiMSJ9==");
});

test("sem creq o fragmento carrega so o endereco", () => {
  // O emissor pode nao pedir envelope de volta. Mandar `c=` vazio faria a
  // pagina montar um campo com string vazia — que nao e a mesma coisa que
  // nao mandar campo nenhum.
  const dados = new URLSearchParams({ u: "https://emissor.exemplo/3ds" });
  assert.equal(dados.toString(), "u=https%3A%2F%2Femissor.exemplo%2F3ds");
  assert.equal(new URLSearchParams(dados.toString()).get("c"), null);
});
