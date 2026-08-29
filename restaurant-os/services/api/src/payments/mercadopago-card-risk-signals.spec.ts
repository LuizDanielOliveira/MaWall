import type { HttpRequest } from '../integrations/contracts/integration-adapter';
import type { IntegrationHttpTransport } from '../integrations/contracts/integration-adapter';
import { MercadoPagoCardClient } from './mercadopago-card.client';

/**
 * OS TRES SINAIS QUE FALTAVAM NA ANALISE DE RISCO.
 *
 * O DEFEITO FOI MEDIDO AO VIVO, com dinheiro de verdade: a primeira cobranca
 * real desta loja voltou `cc_rejected_high_risk` — o antifraude do PROVEDOR
 * recusando, e nao o banco emissor. O cartao era bom, a integracao estava
 * certa, e a cobranca chegou la sem perfil de dispositivo, sem nome de
 * comprador e sem uma linha sequer dizendo o que estava sendo comprado.
 *
 * Do ponto de vista de um motor de risco, isso e indistinguivel de um teste de
 * cartao roubado. Esta suite prova que os tres passaram a viajar — e, mais
 * importante, prova COMO cada um viaja, porque cada um tem uma armadilha
 * propria:
 *
 *   `deviceId` vai em CABECALHO (`X-meli-session-id`), nao no corpo. No corpo
 *   ele e ignorado em silencio, e o sintoma seria nao ter sintoma nenhum.
 *
 *   `buyerName` e o nome de quem fez o PEDIDO, nunca o do titular do cartao —
 *   este ultimo foi retirado do caminho do servidor de proposito, por escopo
 *   PCI, e o provedor ja o recebe na tokenizacao.
 *
 *   `items` sao os mesmos que o ticket ja congelou. Nada novo atravessa nada.
 */

const CREDENCIAL = {
  accessToken: 'APP_USR-token-de-teste',
  accountRef: '111111111',
  publicKey: 'APP_USR-chave-publica',
  environment: 'production' as const,
  notificationUrl: 'https://webhook.exemplo.invalid/mp',
};

const BASE = {
  amountCents: 5_60,
  cardToken: 'CARD-TOKEN-TESTE',
  installments: 1,
  paymentMethodId: 'visa',
  payerEmail: 'cliente@exemplo.invalid',
  idempotencyKey: 'chave-idem-1',
};

const RESPOSTA_APROVADA = {
  id: 'pagamento-1',
  status: 'approved',
  collector_id: 111111111,
  transaction_amount: 5.6,
};

describe('MercadoPagoCardClient risk signals', () => {
  it('sends the device profile as a header, never in the body', async () => {
    const { pedido } = await cobrar({ deviceId: 'DEVICE-SESSION-ABC123' });
    expect(pedido.headers?.['X-meli-session-id']).toBe('DEVICE-SESSION-ABC123');
    // No corpo ele seria ignorado em silencio — o pior desfecho possivel,
    // porque nao produz erro nenhum e a nota de risco continua ruim.
    expect(JSON.stringify(pedido.body)).not.toContain('DEVICE-SESSION-ABC123');
  });

  it('omits the header entirely when there is no device profile', async () => {
    /*
     * Cabecalho vazio afirma uma coleta que nao aconteceu. Ausencia e legitima
     * — bloqueador de conteudo, rede lenta, toque em "Pagar" antes de a coleta
     * terminar — e a cobranca precisa sair assim mesmo.
     */
    const { pedido } = await cobrar({ deviceId: null });
    expect(pedido.headers).not.toHaveProperty('X-meli-session-id');
  });

  it('splits the buyer name keeping every middle name', async () => {
    /*
     * "LUIZ DANIEL DE OLIVEIRA" vira `LUIZ` + `DANIEL DE OLIVEIRA`, e nao
     * `LUIZ` + `OLIVEIRA`. Descartar o meio inventaria um nome que ninguem
     * digitou, e nome que nao bate e sinal RUIM na analise, nao neutro.
     */
    const { corpo } = await cobrar({
      buyerName: '  LUIZ   DANIEL DE OLIVEIRA ',
      items: [{ title: 'Traira', quantity: 1, unitPriceCents: 5_60 }],
    });
    expect(corpo.additional_info.payer).toEqual({
      first_name: 'LUIZ',
      last_name: 'DANIEL DE OLIVEIRA',
    });
  });

  it('never puts the buyer name inside payer — that object is the cardholder', async () => {
    /*
     * `payer` descreve o titular para o provedor; `additional_info.payer`
     * descreve o comprador. Misturar os dois afirmaria que quem pediu e quem e
     * dono do cartao, o que nem sempre e verdade e piora a analise quando nao e.
     */
    const { corpo } = await cobrar({
      buyerName: 'MARIA SOUZA',
      payerDocument: '51067230866',
      items: [{ title: 'Traira', quantity: 1, unitPriceCents: 5_60 }],
    });
    expect(corpo.payer).toEqual({
      email: BASE.payerEmail,
      identification: { type: 'CPF', number: '51067230866' },
    });
  });

  it('sends the items with prices in reais, as the provider expects', async () => {
    // 2x250 + 1x60 = 560 = BASE.amountCents. A cesta TEM de fechar a conta,
    // senao ela e omitida — ver a prova logo abaixo.
    const { corpo } = await cobrar({
      items: [
        { title: 'Traira frita', quantity: 2, unitPriceCents: 2_50 },
        { title: 'Refrigerante', quantity: 1, unitPriceCents: 60 },
      ],
    });
    expect(corpo.additional_info.items).toEqual([
      {
        id: '1',
        title: 'Traira frita',
        quantity: 2,
        unit_price: 2.5,
        category_id: 'others',
      },
      {
        id: '2',
        title: 'Refrigerante',
        quantity: 1,
        unit_price: 0.6,
        category_id: 'others',
      },
    ]);
  });

  it('asks for the 3DS challenge, so a risky card can be authenticated instead of refused', async () => {
    /*
     * O CAMPO QUE FALTAVA PARA A MAQUINARIA INTEIRA FUNCIONAR.
     *
     * Sem `three_d_secure_mode` o provedor assume `not_supported`, e isso nao
     * quer dizer "sem 3DS": quer dizer que o antifraude NAO TEM PARA ONDE
     * ESCALAR. Diante de uma compra de risco a unica saida e recusar — que e o
     * `cc_rejected_high_risk` que esta suite existe para atacar.
     *
     * Do lado de ca ja havia `desfecho()` lendo `pending_challenge`,
     * `desafioDe()` montando o bloco, `challenge` na porta e tela na vitrine.
     * Tudo pronto, nada capaz de disparar. Esta prova e o interruptor.
     */
    const { corpo } = await cobrar({});
    expect(corpo.three_d_secure_mode).toBe('optional');
  });

  it('OPTIONAL e literal: nem credencial velha consegue reintroduzir o membro invalido', async () => {
    /*
     * ESTE CASO JA AFIRMOU `mandatory` POR DEFAULT — decisao do dono na manha
     * de 28/08/2026 — e morreu no MESMO dia, com a causa medida duas vezes:
     * `mandatory` NAO EXISTE no contrato do `/v1/payments` (a doc oficial do
     * Checkout API so admite `not_supported` e `optional`), e o provedor
     * respondia ao membro desconhecido com **500 interno sem `cause[]`** —
     * tres cobrancas reais morreram assim (09:49:12Z, 09:52:59Z, 10:25:33Z),
     * a terceira queimando ainda o token de uso unico no recuo (`3003`).
     *
     * A cura nao foi trocar o default: foi REMOVER a configurabilidade. O
     * valor que liga o 3DS e um literal no client, e este caso prova a parte
     * que protege o futuro: mesmo uma credencial velha (cache, cofre, codigo
     * antigo) carregando `threeDsMode: 'mandatory'` nao muda o que sai no
     * fio.
     */
    const semNada = await cobrar({});
    expect(semNada.corpo.three_d_secure_mode).toBe('optional');

    const contrabando = await cobrar({}, { threeDsMode: 'mandatory' });
    expect(contrabando.corpo.three_d_secure_mode).toBe('optional');
  });

  it('sends the buyer phone split the way the provider expects', async () => {
    /*
     * O telefone ja e EXIGIDO no checkout — sem ele o pedido nem e aceito. O
     * que faltava era ele chegar na analise de risco. `area_code` e `number`
     * separados porque o formato e do provedor; o dominio guarda digitos.
     */
    const { corpo } = await cobrar({ buyerPhone: '11987654321' });
    expect(corpo.additional_info.payer.phone).toEqual({
      area_code: '11',
      number: '987654321',
    });
  });

  it('accepts a phone typed with the country code, and refuses one without a DDD', async () => {
    /*
     * `55` na frente e como muita gente digita, e jogar fora um telefone bom
     * por causa disso seria perder sinal a toa. Ja um numero SEM DDD nao tem
     * como ser separado — e inventar um DDD e pior que omitir o campo: e
     * afirmar uma origem que nao se sabe.
     */
    const comPais = await cobrar({ buyerPhone: '+55 (11) 98765-4321' });
    expect(comPais.corpo.additional_info.payer.phone).toEqual({
      area_code: '11',
      number: '987654321',
    });
    const semDdd = await cobrar({ buyerPhone: '98765432' });
    // Sem telefone aproveitavel e sem nenhum outro sinal, o bloco inteiro some
    // — `additional_info: {}` afirmaria "nao ha informacao sobre esta compra".
    expect(semDdd.corpo.additional_info?.payer ?? {}).not.toHaveProperty(
      'phone',
    );
  });

  it('sends the buyer IP, and refuses to send garbage in its place', async () => {
    /*
     * O IP ATRAVESSA E NAO FICA: o produto guarda so o hash com sal por filial;
     * em claro ele vai apenas para o operador que ja processa o pagamento.
     *
     * A conferencia nao e rigor por rigor. Um cabecalho de proxy mal
     * configurado chega como lista (`"1.2.3.4, 5.6.7.8"`) ou como `unknown`, e
     * mandar isso faria o provedor ler uma origem FALSA — pior para a nota de
     * risco do que nao mandar nada.
     */
    const bom = await cobrar({ buyerIp: '187.1.2.3' });
    expect(bom.corpo.additional_info.ip_address).toBe('187.1.2.3');

    for (const ruim of ['unknown', '', '1.2.3.4, 5.6.7.8', '999.1.1.1']) {
      const { corpo } = await cobrar({ buyerIp: ruim });
      expect(corpo.additional_info ?? {}).not.toHaveProperty('ip_address');
    }
  });

  it('puts the STORE on the card statement, cleaned to what the provider accepts', async () => {
    /*
     * Uma linha que o cliente nao reconhece na fatura e o comeco de um
     * chargeback por "nao fui eu" — e chargeback nao custa so o valor: estraga
     * a reputacao da conta com o mesmo motor que decide as proximas aprovacoes.
     *
     * A limpeza acontece aqui porque o provedor recusa fora do formato, e uma
     * cobranca reprovada por causa do acento no nome da loja seria a pior troca
     * possivel.
     */
    const { corpo } = await cobrar({ statementDescriptor: 'Traíra & Cia' });
    expect(corpo.statement_descriptor).toBe('Traira Cia');

    /*
     * TREZE, e nao 22: treze e o unico numero que o provedor publica ("um texto
     * de ate 13 caracteres que sera exibido na fatura"). O 22 era heranca do
     * trilho anterior, e um descritor acima do limite nao volta como erro — ele
     * e truncado do lado de la, em lugar que ninguem escolheu.
     */
    const longo = await cobrar({
      statementDescriptor: 'Restaurante do Seu Joao da Esquina',
    });
    expect(String(longo.corpo.statement_descriptor).length).toBeLessThanOrEqual(
      13,
    );

    // Nada legivel sobrando: o campo some, em vez de ir vazio.
    const vazio = await cobrar({ statementDescriptor: '!!!' });
    expect(vazio.corpo).not.toHaveProperty('statement_descriptor');
  });

  it('retries WITHOUT the challenge only when the provider names that field', async () => {
    /*
     * O UNICO RECUO DESTE ADAPTER, e ele existe por uma duvida cara: a
     * documentacao recomenda `three_d_secure_mode: 'optional'` e NAO diz se a
     * conta precisa de habilitacao previa. Se uma conta sem 3DS respondesse 400
     * ao campo, TODA venda no cartao daquela loja morreria — muito pior que a
     * recusa ocasional que o campo existe para evitar.
     *
     * Duas tentativas, MESMA chave de idempotencia: se a primeira tiver criado
     * pagamento apesar do erro, a segunda devolve aquele em vez de criar outro.
     */
    const { pedidos } = await cobrarComRespostas([
      {
        status: 400,
        body: { message: 'invalid parameter three_d_secure_mode' },
      },
      { status: 201, body: RESPOSTA_APROVADA },
    ]);
    expect(pedidos).toHaveLength(2);
    // O valor e o literal `optional` (unico membro do contrato que liga o
    // 3DS); o que este caso protege e a MECANICA do recuo, nao o modo pedido.
    expect(JSON.parse(String(pedidos[0].body)).three_d_secure_mode).toBe(
      'optional',
    );
    expect(JSON.parse(String(pedidos[1].body))).not.toHaveProperty(
      'three_d_secure_mode',
    );
    expect(pedidos[0].headers?.['X-Idempotency-Key']).toBe(
      pedidos[1].headers?.['X-Idempotency-Key'],
    );
  });

  it('the silent fallback is over: uma conta sem 3DS deixa marca no resultado', async () => {
    /*
     * O DEFEITO QUE ESTA PROVA FECHA ERA MEU, e ele era do tipo mais caro: o
     * recuo protegia a loja de um 400 e, no mesmo gesto, ESCONDIA que o 3DS
     * estava desligado naquela conta.
     *
     * Sem 3DS o antifraude do provedor nao tem para onde escalar uma compra de
     * risco — a unica saida dele e recusar. Uma loja podia passar semanas
     * levando `cc_rejected_high_risk` com o unico mecanismo de escape
     * desativado, e nao havia UM lugar no sistema inteiro que dissesse isso.
     */
    const semRecuo = await cobrarComRespostas([
      { status: 201, body: RESPOSTA_APROVADA },
    ]);
    expect(semRecuo.resultado.challengeRequested).toBe(true);

    const comRecuo = await cobrarComRespostas([
      {
        status: 400,
        body: { message: 'invalid parameter three_d_secure_mode' },
      },
      { status: 201, body: RESPOSTA_APROVADA },
    ]);
    expect(comRecuo.resultado.challengeRequested).toBe(false);
  });

  it('does NOT retry on a 400 about anything else: uma segunda recusa esconderia a causa', async () => {
    /*
     * Cartao invalido, token vencido, valor fora da faixa — nenhum deles seria
     * consertado por tentar de novo sem 3DS, e a segunda resposta so trocaria
     * a mensagem de erro por outra pior de diagnosticar.
     */
    await expect(
      cobrarComRespostas([
        { status: 400, body: { message: 'invalid card_token_id' } },
      ]),
    ).rejects.toThrow();
  });

  it('a 5xx on the FIRST attempt falls back without the challenge (invertido em 28/08/2026)', async () => {
    /*
     * ESTA PROVA JA AFIRMOU O CONTRARIO — "repetir o que nao se entende
     * arrisca cobrar duas vezes" — e a producao pagou para inverte-la: as
     * duas primeiras cobrancas reais sob `mandatory` (09:49:12Z e 09:52:59Z
     * de 28/08/2026) morreram num 500 identico, sem `cause[]` nenhum,
     * minutos separadas. Sistematico, nao soluco: o provedor engasgando no
     * proprio campo que a primeira tentativa carrega. E o medo de cobrar
     * duas vezes nunca foi real AQUI: as duas tentativas compartilham a
     * MESMA chave de idempotencia, entao um pagamento criado apesar do 500
     * volta na segunda em vez de nascer de novo.
     */
    const { pedidos, resultado } = await cobrarComRespostas([
      { status: 500, body: {} },
      { status: 201, body: RESPOSTA_APROVADA },
    ]);
    expect(pedidos).toHaveLength(2);
    expect(JSON.parse(String(pedidos[1].body))).not.toHaveProperty(
      'three_d_secure_mode',
    );
    expect(pedidos[0].headers?.['X-Idempotency-Key']).toBe(
      pedidos[1].headers?.['X-Idempotency-Key'],
    );
    // O recuo deixa marca: sem desafio pedido, o motivo gravado diz isso.
    expect(resultado.challengeRequested).toBe(false);
  });

  it('provedor inteiro fora do ar: a SEGUNDA tentativa tambem morre e ai sobe — duas, nunca tres', async () => {
    await expect(
      cobrarComRespostas([
        { status: 502, body: {} },
        { status: 502, body: {} },
      ]),
    ).rejects.toThrow();
  });

  it('BLOQUEADOR: um item de R$ 0,00 nao pode derrubar a cobranca', async () => {
    /*
     * O DEFEITO ERA MEU E NAO ERA UMA RECUSA — ERA PIOR.
     *
     * `centavosParaReais` LANCA quando o valor nao e inteiro positivo. Com
     * `items` viajando, um brinde de R$ 0,00 no carrinho estourava a excecao
     * DENTRO da montagem do corpo, antes de sair um byte. Ela caia no `catch`
     * de `chargeReservedCard`, virava desfecho `unknown`, e o resultado era
     * 202 para o cliente com a cobranca PENDING para sempre e o pedido morrendo
     * na expiracao. Um brinde derrubava a venda.
     *
     * A regra: `additional_info` e DECORATIVO para a analise de risco, e um
     * campo decorativo nunca pode ser o que impede uma cobranca de existir.
     */
    const { corpo } = await cobrar({
      amountCents: 5_60,
      items: [
        { title: 'Traira frita', quantity: 1, unitPriceCents: 5_60 },
        { title: 'Brinde do dia', quantity: 1, unitPriceCents: 0 },
      ],
    });
    // A cobranca SAIU (chegar aqui ja prova que nada lancou), o item zerado foi
    // descartado, e o que sobrou continua fechando a conta.
    expect(corpo.additional_info.items).toHaveLength(1);
    expect(corpo.additional_info.items[0].title).toBe('Traira frita');
  });

  it('a cesta que NAO fecha a conta e omitida: calar e melhor que mentir', async () => {
    /*
     * `items` traz so produto e complemento; o valor cobrado e o TOTAL do
     * ticket, que soma taxa de entrega e subtrai cupom. Uma cesta de R$ 5,00
     * junto de uma cobranca de R$ 5,60 diz ao motor de risco que a conta nao
     * bate — e inconsistencia e SINAL, enquanto ausencia e neutra.
     */
    const { corpo } = await cobrar({
      amountCents: 5_60,
      buyerName: 'Maria Souza',
      items: [{ title: 'Traira frita', quantity: 1, unitPriceCents: 5_00 }],
    });
    expect(corpo.additional_info ?? {}).not.toHaveProperty('items');
    // O resto do bloco sobrevive: o comprador continua descrito.
    expect(corpo.additional_info?.payer).toBeDefined();
  });

  it('a categoria e uma que o provedor realmente publica', async () => {
    /*
     * MEDIDO: GET https://api.mercadopago.com/item_categories devolve 23 ids e
     * `food` NAO esta entre eles. O campo nao e validado — o provedor aceitava
     * `food` com 2xx —, e era exatamente por isso que o erro era invisivel:
     * valor fora do vocabulario e ruido com cara de sinal.
     */
    const { corpo } = await cobrar({
      amountCents: 4_000,
      items: [{ title: 'Traira frita', quantity: 1, unitPriceCents: 4_000 }],
    });
    expect(corpo.additional_info.items[0].category_id).toBe('others');
    expect(corpo.additional_info.items[0].category_id).not.toBe('food');
  });

  it('nome de uma palavra so NAO ganha sobrenome inventado', async () => {
    /*
     * Isto devolvia { first_name: 'Maria', last_name: 'Maria' }. Nome repetido
     * nos dois campos e padrao de dado sintetico — a assinatura que o
     * antifraude procura. Melhor mandar so o que existe.
     */
    const { corpo } = await cobrar({ buyerName: 'Maria' });
    expect(corpo.additional_info.payer.first_name).toBe('Maria');
    expect(corpo.additional_info.payer).not.toHaveProperty('last_name');
  });

  it('omits additional_info entirely rather than claiming an empty order', async () => {
    /*
     * `items: []` afirma "esta compra nao tem itens", que e falso e pior que o
     * silencio: um pedido sem item nenhum e mais suspeito que um pedido sem
     * informacao.
     */
    const { corpo } = await cobrar({ items: [] });
    expect(corpo).not.toHaveProperty('additional_info');
  });

  async function cobrarComRespostas(
    respostas: ReadonlyArray<{ status: number; body: unknown }>,
  ) {
    const pedidos: HttpRequest[] = [];
    let chamada = 0;
    const http: IntegrationHttpTransport = {
      request: (pedido) => {
        pedidos.push(pedido);
        const resposta = respostas[Math.min(chamada, respostas.length - 1)];
        chamada += 1;
        return Promise.resolve({
          status: resposta.status,
          headers: {},
          body: resposta.body,
        } as never);
      },
    };
    const client = new MercadoPagoCardClient(CREDENCIAL, http);
    const resultado = await client.createCardCharge({ ...BASE } as never);
    return { pedidos, resultado };
  }

  async function cobrar(
    extra: Record<string, unknown>,
    credencialExtra: Record<string, unknown> = {},
  ) {
    const enviados: HttpRequest[] = [];
    const http: IntegrationHttpTransport = {
      request: (pedido) => {
        enviados.push(pedido);
        // O transporte entrega o corpo JA DESSERIALIZADO — `exigeCorpo` le
        // `response.body` como objeto. Devolver string aqui reprovaria com
        // "resposta fora do contrato", que e o erro de um dublê mal feito e nao
        // do codigo sob teste.
        return Promise.resolve({
          status: 201,
          headers: {},
          body: {
            id: 'pagamento-1',
            status: 'approved',
            collector_id: 111111111,
            transaction_amount: 5.6,
          },
        } as never);
      },
    };
    const client = new MercadoPagoCardClient(
      { ...CREDENCIAL, ...credencialExtra },
      http,
    );
    await client.createCardCharge({ ...BASE, ...extra } as never);
    const pedido = enviados[0];
    return {
      pedido,
      corpo: JSON.parse(String(pedido.body)) as Record<string, never>,
    };
  }
});
