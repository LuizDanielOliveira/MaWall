import { PaymentChargesService } from './payment-charges.service';

/**
 * O CICLO DA COBRANCA DE CARTAO — as duas fases, e o que cada uma pode fazer.
 *
 * O que este arquivo protege, em uma frase por bloco:
 *
 *  - a fase 2 NAO pode acontecer dentro de uma transacao (senao a conexao do
 *    Postgres fica presa pelo tempo do timeout do PSP, e o defeito so aparece
 *    sob carga);
 *  - recusa do emissor e FATO gravado, e nao excecao (senao o razao perde qual
 *    cartao foi recusado);
 *  - desfecho desconhecido nao vira "recusado" nem "pago";
 *  - a liquidacao escolhe o `PaymentMethod` pelo TRILHO, e nao por uma
 *    constante — o defeito que gravaria toda venda de cartao como Pix.
 */

const USER = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'a@b.c',
  authVersion: 1,
} as never;

function buildService(
  overrides: {
    charge?: Record<string, unknown>;
    cardResult?: Record<string, unknown>;
    cardThrows?: boolean;
    ambientTransaction?: boolean;
    consult?: Record<string, unknown>;
    /** Quem acende a fila do link quando o cartao liquida. Ausente = sem loja. */
    release?: { releaseAfterPayment: jest.Mock };
    /** Quem toca a campainha do dinheiro preso. Ausente = sem alertas. */
    alerts?: { createOrUpdate: jest.Mock };
  } = {},
) {
  const chargeRow = {
    id: 'ch-card',
    tenantId: 't1',
    branchId: 'b1',
    billId: null,
    billSplitId: null,
    publicOrderTicketId: 'ticket-1',
    provider: 'pagseguro',
    providerChargeId: null,
    // Coluna `String @default("sandbox")` — nunca nula no banco real. Ver a
    // nota longa em payment-charges.service.spec.ts.
    environment: 'sandbox',
    /*
     * `accountRef` E NULAVEL NO BANCO, e ainda assim pertence a este duble.
     *
     * A coluna e `String?` porque linhas antigas nasceram antes de o registry
     * por filial existir. Mas a fase 1 do cartao SEMPRE a grava — ela e o que
     * amarra a cobranca a conta que vai receber. Um duble sem o campo descreve
     * uma linha que este trilho nao produz, e foi assim que a conferencia de
     * conta na fase 2 passou meses sem existir sem ninguem notar: a guarda
     * `if (charge.accountRef && ...)` nunca era exercitada.
     */
    accountRef: CONTA_DA_FILIAL,
    rail: 'CARD',
    amountCents: 4500,
    installments: 3,
    status: 'PENDING',
    paidAt: null,
    settleError: null,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides.charge,
  };
  const rows = new Map<string, Record<string, unknown>>([
    [String(chargeRow.id), chargeRow],
  ]);
  type Write = {
    where?: { tenantId_branchId_id?: { id?: string } };
    data: Record<string, unknown>;
  };
  const prisma = {
    hasAmbientTransaction: jest
      .fn()
      .mockReturnValue(overrides.ambientTransaction ?? false),
    paymentCharge: {
      findFirst: jest.fn().mockResolvedValue(chargeRow),
      findUnique: jest.fn().mockResolvedValue(chargeRow),
      update: jest.fn().mockImplementation((args: Write) => {
        const id = args.where?.tenantId_branchId_id?.id ?? String(chargeRow.id);
        const merged = { ...(rows.get(id) ?? chargeRow), ...args.data };
        rows.set(id, merged);
        return Promise.resolve(merged);
      }),
      create: jest.fn(),
    },
    publicOrderTicket: { findFirst: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma),
  );
  /*
   * O EMISSOR DE CARTAO — um duble da PORTA, e nao mais do cliente do PagBank.
   *
   * A troca nao e cosmetica. O duble antigo era `pagseguro.createCardCharge`, e
   * ele so podia existir porque o servico chamava aquele cliente DIRETO — a
   * mesma linha que tornava impossivel cobrar na conta da filial. Um duble de
   * registry obriga o teste a passar por `for(escopo)`, que e exatamente onde
   * "de quem e esta conta?" e respondido.
   */
  const emissorDeCartao = {
    provider: 'mercadopago',
    environment: 'sandbox' as const,
    accountRef: CONTA_DA_FILIAL,
    publicKey: 'TEST-chave-publica',
    createCardCharge: overrides.cardThrows
      ? jest.fn().mockRejectedValue(new Error('socket hang up'))
      : jest.fn().mockResolvedValue({
          providerChargeId: 'MP_9',
          outcome: 'AUTHORIZED',
          providerStatus: 'approved/accredited',
          providerStatusDetail: 'accredited',
          declineReason: null,
          customerMessage: null,
          challenge: null,
          card: {
            brand: 'master',
            last4: '4321',
            threeDSStatus: null,
            authorizationCode: 'A1B2',
          },
          paidCents: 4500,
          feeCents: 200,
          settlementDateIso: null,
          accountRef: CONTA_DA_FILIAL,
          ...overrides.cardResult,
        }),
  };
  const cardRegistry = {
    for: jest.fn().mockResolvedValue(emissorDeCartao),
    publicKeyFor: jest.fn().mockResolvedValue('TEST-chave-publica'),
  };
  const pagseguro = {
    enabled: jest.fn().mockReturnValue(true),
    environment: jest.fn().mockReturnValue('sandbox'),
    consultCharge: jest.fn().mockResolvedValue({
      // O cliente REAL sempre devolve `paidCents` (numero, ou null quando o
      // corpo veio ilegivel). O duble o omitia, e a liquidacao caia no caminho
      // de "valor ausente" sem ninguem notar — o mesmo buraco encontrado no
      // duble do Pix em 24/08. PAID sem valor nao existe no provedor real.
      paidCents: chargeRow.amountCents,
      paid: true,
      providerStatus: 'PAID',
      ...overrides.consult,
    }),
  };
  const bills = { registerPayment: jest.fn().mockResolvedValue({ ok: true }) };
  const service = new PaymentChargesService(
    prisma as never,
    pagseguro as never,
    bills as never,
    // tenantContext, refunds e pixProviders ficam nos defaults: este arquivo
    // testa o trilho de cartao, e arrastar os tres so tornaria mais dificil ver
    // qual dependencia cada caso exerce de verdade.
    undefined,
    undefined,
    undefined,
    cardRegistry,
    // pointTerminals fica no default; o hub de liberacao e o alerta entram SO
    // nos casos que perguntam "o pedido foi solto?" e "alguem foi avisado?".
    undefined,
    overrides.release as never,
    overrides.alerts as never,
  );
  return {
    service,
    prisma,
    pagseguro,
    bills,
    rows,
    cardRegistry,
    emissorDeCartao,
  };
}

/** A conta que RECEBE. `collector_id` do lojista; nao e segredo. */
const CONTA_DA_FILIAL = '516844801';

const CARTAO = {
  tenantId: 't1',
  branchId: 'b1',
  chargeId: 'ch-card',
  /*
   * O QUE ATRAVESSA A FRONTEIRA, e repare no tamanho da lista.
   *
   * O fixture anterior tinha `holderName` e `encryptedCard`. O primeiro era um
   * dado de portador viajando pelo nosso processo para nada; o segundo, um blob
   * produzido a partir de digitos que os inputs da loja seguravam. Nenhum dos
   * dois existe mais: com Secure Fields o cartao nao passa nem pelo JavaScript
   * da loja, e o que chega aqui e um ponteiro de uso unico.
   */
  cardToken: `tok_${'a'.repeat(28)}`,
  paymentMethodId: 'master',
  issuerId: '24',
  payerEmail: 'cliente@exemplo.com',
};

/**
 * A FASE 1 DO CARTAO E A COBRANCA CONTESTADA (02/09/2026).
 *
 * "Uma cobranca viva por ticket" nasceu lendo PENDING/PAID. O chargeback
 * trouxe DISPUTED: o cliente contestou e o dinheiro CONTINUA retido no
 * provedor ate a disputa terminar. Reaproveitar a linha contestada (devolver o
 * id dela) e pior do que recusar: a loja voltaria a pedir cartao sobre um
 * pagamento sub judice. CHARGED_BACK fica fora de proposito — la o dinheiro ja
 * voltou ao cliente e o pedido precisa poder ser pago de novo.
 */
describe('cobranca de cartao — a fase 1 diante de uma cobranca contestada', () => {
  it('recusa reservar outra cobranca para o ticket, e nao cria linha nenhuma', async () => {
    const { service, prisma } = buildService({
      charge: {
        status: 'DISPUTED',
        paidAt: new Date(Date.now() - 3_600_000),
        providerChargeId: 'MP_9',
      },
    });
    prisma.publicOrderTicket.findFirst.mockResolvedValue({
      id: 'ticket-1',
      status: 'PENDING_REVIEW',
      totalCents: 4500,
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(
      service.reserveTicketCardCharge({
        tenantId: 't1',
        branchId: 'b1',
        ticketId: 'ticket-1',
        amountCents: 4500,
        installments: 1,
      }),
    ).rejects.toThrow(/contesta/i);
    expect(prisma.paymentCharge.create).not.toHaveBeenCalled();
  });
});

describe('cobranca de cartao — a fase 2 fora da transacao', () => {
  it('wallet recheck failure after reservation cannot pretend that a prior attempt was declined', async () => {
    const { service, emissorDeCartao } = buildService({});
    const resolveSavedCustomer = jest
      .fn()
      .mockRejectedValue(new Error('wallet unavailable'));
    await expect(
      service.chargeReservedCard({ ...CARTAO, resolveSavedCustomer }),
    ).resolves.toEqual({ outcome: 'unknown', chargeId: 'ch-card' });
    expect(emissorDeCartao.createCardCharge).not.toHaveBeenCalled();
  });
  it('saved wallet proof must match the frozen issuer and is never resolved again after payment', async () => {
    const { service, emissorDeCartao } = buildService({});
    const resolveSavedCustomer = jest.fn().mockResolvedValue({
      customerId: 'psp-customer',
      accountRef: 'another-merchant',
      environment: 'sandbox',
      payerEmail: 'own@example.test',
      paymentMethodId: 'visa',
      issuerId: null,
    });
    await expect(
      service.chargeReservedCard({ ...CARTAO, resolveSavedCustomer }),
    ).rejects.toThrow();
    expect(emissorDeCartao.createCardCharge).not.toHaveBeenCalled();
    const paid = buildService({ charge: { status: 'PAID' } });
    resolveSavedCustomer.mockClear();
    await expect(
      paid.service.chargeReservedCard({ ...CARTAO, resolveSavedCustomer }),
    ).resolves.toEqual({ outcome: 'paid', chargeId: 'ch-card' });
    expect(resolveSavedCustomer).not.toHaveBeenCalled();
  });
  it('sends trusted wallet metadata through the existing charge key, never the browser payer override', async () => {
    const { service, emissorDeCartao } = buildService({});
    const resolveSavedCustomer = jest.fn().mockResolvedValue({
      customerId: 'psp-customer',
      accountRef: CONTA_DA_FILIAL,
      environment: 'sandbox',
      payerEmail: 'verified@example.test',
      paymentMethodId: 'visa',
      issuerId: '1',
    });
    await service.chargeReservedCard({
      ...CARTAO,
      resolveSavedCustomer,
      payerEmail: 'untrusted@example.test',
    });
    expect(emissorDeCartao.createCardCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        payerCustomerId: 'psp-customer',
        payerEmail: 'verified@example.test',
        idempotencyKey: 'ch-card',
      }),
    );
  });
  it('recusa partir de dentro de uma unidade de trabalho aberta', async () => {
    const { service, emissorDeCartao, cardRegistry } = buildService({
      ambientTransaction: true,
    });
    await expect(service.chargeReservedCard(CARTAO)).rejects.toThrow(
      'PAYMENT_CARD_CHARGE_INSIDE_TRANSACTION',
    );
    // E o mais importante: nem chegou a falar com o provedor.
    expect(emissorDeCartao.createCardCharge).not.toHaveBeenCalled();
    /*
     * E O REGISTRY TAMBEM NAO FOI CONSULTADO.
     *
     * A convergencia sem rede acontece ANTES de resolver o emissor, e a ordem
     * importa: resolver primeiro abriria a credencial (e, com renovador
     * presente, gastaria uma troca de token no Mercado Pago) para uma cobranca
     * cujo desfecho ja estava decidido. Um poll insistente da tela viraria
     * renovacao de token em rajada.
     */
    expect(cardRegistry.for).not.toHaveBeenCalled();
  });

  it('captura com a chave de idempotencia derivada da propria cobranca', async () => {
    const { service, emissorDeCartao, cardRegistry } = buildService({});
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado).toEqual({ outcome: 'paid', chargeId: 'ch-card' });

    /*
     * O EMISSOR FOI PEDIDO PELO ESCOPO DA LINHA, e nao pelo do chamador.
     *
     * Esta asserção e a que impede a regressao mais cara possivel: cobrar a
     * venda de uma filial na conta de outra. O escopo tem de sair de
     * `charge.tenantId`/`charge.branchId` — o que a linha diz —, e nunca de um
     * argumento que quem chama passou junto.
     */
    expect(cardRegistry.for).toHaveBeenCalledWith({
      tenantId: 't1',
      branchId: 'b1',
    });

    expect(emissorDeCartao.createCardCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: 'ch-card',
        idempotencyKey: 'ch-card',
        amountCents: 4500,
        installments: 3,
        cardToken: CARTAO.cardToken,
        paymentMethodId: 'master',
        issuerId: '24',
        payerEmail: 'cliente@exemplo.com',
      }),
    );
  });

  /**
   * A CONTA QUE A LINHA DECLARA TEM DE SER A CONTA QUE VAI RECEBER.
   *
   * O comentario da fase 2 dizia que "o registry devolve o cliente amarrado a
   * MESMA conta". Ele devolve a conta da filial AGORA, que nao e a mesma coisa:
   * entre a reserva e a cobranca o lojista pode refazer o vinculo apontando
   * para outra conta — autorizou logado na conta errada e corrigiu, por
   * exemplo.
   *
   * Sem esta conferencia o cartao e cobrado na conta NOVA enquanto a linha (e o
   * razao, e o relatorio, e a conciliacao) continuam dizendo a antiga. O
   * dinheiro nao some: ele entra na conta errada e o sistema afirma, com
   * confianca, que entrou na certa. A unica coisa que denuncia isso e um
   * extrato que ninguem cruza.
   *
   * O PIX JA RECUSAVA ASSIM desde que o registry chegou. Cartao e maquininha
   * nao — e a assimetria e a historia deste arquivo inteiro.
   */
  it('recusa quando a conta de recebimento da filial mudou depois da reserva', async () => {
    const { service, emissorDeCartao, cardRegistry } = buildService({});
    // O vinculo foi refeito: o registry agora entrega OUTRA conta.
    cardRegistry.for.mockResolvedValue({
      ...emissorDeCartao,
      accountRef: '999999999',
    });

    await expect(service.chargeReservedCard(CARTAO)).rejects.toMatchObject({
      response: { code: 'CARD_ACCOUNT_CHANGED' },
    });

    // E a recusa vem ANTES de qualquer byte sair: nao existe cobranca meio
    // feita na conta errada para alguem estornar depois.
    expect(emissorDeCartao.createCardCharge).not.toHaveBeenCalled();
  });

  it('sem e-mail informado NAO inventa endereco por pedido', async () => {
    /*
     * O provedor exige `payer.email`. As duas saidas erradas seriam inventar um
     * endereco por pedido — criando caixas que nao existem, cujas devolucoes
     * queimam a reputacao do dominio — ou travestir o telefone de e-mail, que e
     * mentir para o antifraude com um dado que ele trata como identidade.
     *
     * A constante nao afirma NADA sobre o cliente. E o sinal mais pobre que o
     * antifraude pode receber, e isso custa aprovacao: e um preco escolhido,
     * porque obrigar quem quer um lanche a entregar e-mail custa mais pedidos.
     */
    const { service, emissorDeCartao } = buildService({});
    await service.chargeReservedCard({ ...CARTAO, payerEmail: null });

    const enviado = emissorDeCartao.createCardCharge.mock.calls[0][0];
    expect(enviado.payerEmail).toBe('pagador@mawall.com.br');
    // E o telefone do pedido nao virou e-mail por nenhum caminho.
    expect(JSON.stringify(enviado)).not.toContain('11988887777');
  });

  it('grava o retrato do cartao e o liquido SO com a taxa que o provedor mandou', async () => {
    const { service, prisma } = buildService({});
    await service.chargeReservedCard(CARTAO);
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PAID',
          cardBrand: 'master',
          cardLast4: '4321',
          authorizationCode: 'A1B2',
          feeCents: 200,
          netCents: 4300,
        }) as unknown,
      }),
    );
  });

  it('recusa do emissor e FATO gravado, com o retrato preservado', async () => {
    const { service, prisma } = buildService({
      cardResult: {
        outcome: 'DECLINED',
        providerStatus: 'rejected/cc_rejected_insufficient_amount',
        providerStatusDetail: 'cc_rejected_insufficient_amount',
        declineReason: 'INSUFFICIENT_FUNDS',
        customerMessage: 'O cartao nao tem limite disponivel para este valor.',
        paidCents: null,
        feeCents: null,
      },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    // O motivo que vai no 402 (R4) e o do EMISSOR, sem abrir o balde: a loja
    // nao fica sabendo se foi limite, antifraude ou dado — so que o emissor
    // recusou. O balde fino continua no marcador abaixo, para quem opera.
    expect(resultado).toEqual({
      outcome: 'declined',
      chargeId: expect.any(String) as unknown,
      customerMessage: 'O cartao nao tem limite disponivel para este valor.',
      cardRefusalReason: 'ISSUER_DECLINED',
    });
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          /*
           * O MOTIVO CRU DO PROVEDOR ENTROU AQUI, e o balde sozinho nao volta.
           *
           * `INSUFFICIENT_FUNDS` e o balde que escolhe a FRASE do cliente;
           * `cc_rejected_insufficient_amount` e o que o provedor de fato disse.
           * Guardar so o balde obrigava o dono da loja a abrir o painel do
           * provedor para descobrir uma informacao que ja tinha passado por
           * este processo e sido descartada.
           */
          settleError:
            'CARD_DECLINED:INSUFFICIENT_FUNDS:cc_rejected_insufficient_amount',
          cardLast4: '4321',
        }) as unknown,
      }),
    );
  });

  it('provedor fora do ar deixa a linha PENDING — nao afirma recusa', async () => {
    const { service, prisma } = buildService({ cardThrows: true });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado).toEqual({ outcome: 'unknown', chargeId: 'ch-card' });
    expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
  });

  it('autorizado sem captura tambem e desconhecido, mas guarda o id para conciliar', async () => {
    const { service, prisma } = buildService({
      cardResult: {
        outcome: 'IN_PROCESS',
        providerStatus: 'in_process/pending_review_manual',
        providerStatusDetail: 'pending_review_manual',
        paidCents: null,
      },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado.outcome).toBe('unknown');
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerChargeId: 'MP_9',
        }) as unknown,
      }),
    );
  });

  it('DESAFIO 3DS e um desfecho proprio: nem pago, nem recusado, nem "sei la"', async () => {
    /*
     * O quarto desfecho, e o defeito que a ausencia dele produzia.
     *
     * No desenho do Mercado Pago o desafio nao e pedido antes: ele volta NA
     * RESPOSTA do pagamento, com um endereco para o navegador abrir. Sem um
     * desfecho proprio, essa resposta cairia em `IN_PROCESS` e a cobranca
     * ficaria PENDING para sempre — o cliente esperando um desafio que ninguem
     * desenhou, ate o pedido expirar. Venda perdida em silencio: sem erro para
     * investigar e sem dinheiro.
     *
     * A linha fica PENDING de proposito, e SEM `settleError`: aquela coluna quer
     * dizer "a liquidacao falhou", e nao houve liquidacao para falhar. O que
     * aconteceu fica no retrato, que e onde alguem procura numa disputa de
     * chargeback.
     */
    const { service, prisma } = buildService({
      cardResult: {
        outcome: 'CHALLENGE',
        providerStatus: 'pending/pending_challenge',
        providerStatusDetail: 'pending_challenge',
        challenge: {
          externalResourceUrl: 'https://emissor.exemplo/3ds',
          creq: 'creq-opaco',
        },
        card: {
          brand: 'master',
          last4: '4321',
          threeDSStatus: 'CHALLENGE_REQUIRED',
          authorizationCode: null,
        },
        paidCents: null,
      },
    });

    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado).toMatchObject({
      outcome: 'challenge',
      chargeId: 'ch-card',
      challenge: { externalResourceUrl: 'https://emissor.exemplo/3ds' },
    });

    const escrita = prisma.paymentCharge.update.mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(escrita.data.providerChargeId).toBe('MP_9');
    expect(escrita.data.threeDSStatus).toBe('CHALLENGE_REQUIRED');
    // Nao afirma desfecho nenhum: a linha continua aberta para a conciliacao.
    expect(escrita.data.status).toBeUndefined();
    expect(escrita.data.settleError).toBeUndefined();
  });

  it('desafio SEM endereco nao vira desafio — cai em desconhecido', async () => {
    // Um bloco de desafio pela metade produziria uma tela de autenticacao
    // vazia. `null` ali e a verdade: o provedor nao decidiu e nos nao temos
    // como ajudar a decidir.
    const { service } = buildService({
      cardResult: {
        outcome: 'IN_PROCESS',
        providerStatusDetail: 'pending_challenge',
        challenge: null,
        paidCents: null,
      },
    });
    expect((await service.chargeReservedCard(CARTAO)).outcome).toBe('unknown');
  });

  it('cobranca ja paga nao volta ao provedor', async () => {
    const { service, emissorDeCartao, cardRegistry } = buildService({
      charge: { status: 'PAID', paidAt: new Date() },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado).toEqual({ outcome: 'paid', chargeId: 'ch-card' });
    expect(emissorDeCartao.createCardCharge).not.toHaveBeenCalled();
    /*
     * E O REGISTRY TAMBEM NAO FOI CONSULTADO.
     *
     * A convergencia sem rede acontece ANTES de resolver o emissor, e a ordem
     * importa: resolver primeiro abriria a credencial (e, com renovador
     * presente, gastaria uma troca de token no Mercado Pago) para uma cobranca
     * cujo desfecho ja estava decidido. Um poll insistente da tela viraria
     * renovacao de token em rajada.
     */
    expect(cardRegistry.for).not.toHaveBeenCalled();
  });

  it('cobranca ja recusada devolve a mesma recusa, sem nova tentativa', async () => {
    const { service, emissorDeCartao, cardRegistry } = buildService({
      charge: { status: 'FAILED', settleError: 'CARD_DECLINED:GENERIC' },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado.outcome).toBe('declined');
    expect(emissorDeCartao.createCardCharge).not.toHaveBeenCalled();
    /*
     * E O REGISTRY TAMBEM NAO FOI CONSULTADO.
     *
     * A convergencia sem rede acontece ANTES de resolver o emissor, e a ordem
     * importa: resolver primeiro abriria a credencial (e, com renovador
     * presente, gastaria uma troca de token no Mercado Pago) para uma cobranca
     * cujo desfecho ja estava decidido. Um poll insistente da tela viraria
     * renovacao de token em rajada.
     */
    expect(cardRegistry.for).not.toHaveBeenCalled();
  });

  it('cobranca de Pix nao pode ser cobrada como cartao', async () => {
    const { service } = buildService({ charge: { rail: 'PIX' } });
    await expect(service.chargeReservedCard(CARTAO)).rejects.toThrow(
      'nao e de cartao',
    );
  });
});

/**
 * O VALOR CAPTURADO TEM DE SER O VALOR COBRADO — a guarda que o Pix tinha e o
 * cartao nao.
 *
 * Ate 02/09/2026 `chargeReservedCard` lia so o verbo: `AUTHORIZED` virava PAID
 * com `charge.amountCents`, e `releaseAfterPayment` soltava o pedido retido
 * para producao. `result.paidCents` — preenchido pelo adapter a partir da
 * resposta real do provedor — nunca era lido. Um cartao capturado em 10
 * centavos liberava um pedido de 45 reais (achado CACE-MONEY-03).
 *
 * Os tres casos abaixo sao a mesma pergunta feita ao Pix em
 * `pix-online-webhook.integration.spec.ts`: divergente nao libera, ilegivel
 * nao libera, igual libera. Os tres rodam contra o MESMO `buildService`, entao
 * a unica variavel e o valor que o provedor afirmou.
 */
describe('cobranca de cartao — o valor capturado tem de ser o valor cobrado', () => {
  function comLojaEAlerta(
    cardResult: Record<string, unknown>,
    charge?: Record<string, unknown>,
  ) {
    const release = {
      releaseAfterPayment: jest.fn().mockResolvedValue(undefined),
    };
    const alerts = {
      createOrUpdate: jest.fn().mockResolvedValue({ id: 'a-1' }),
    };
    return {
      ...buildService({ cardResult, charge, release, alerts }),
      release,
      alerts,
    };
  }

  it('valor DIVERGENTE nao vira PAID, nao libera o pedido e avisa a conciliacao', async () => {
    const { service, prisma, rows, release, alerts } = comLojaEAlerta({
      paidCents: 10,
    });

    const resultado = await service.chargeReservedCard(CARTAO);

    // Nem pago (liberaria comida por 10 centavos) nem recusado (faria o
    // cliente pagar de novo com dinheiro ja capturado): a linha fica aberta.
    expect(resultado).toEqual({ outcome: 'unknown', chargeId: 'ch-card' });
    const linha = rows.get('ch-card') as Record<string, unknown>;
    expect(linha.status).toBe('PENDING');
    expect(linha.paidAt).toBeNull();
    // O marcador e o MESMO que o Pix grava: o reconciliador e `attentionOf`
    // ja o leem como AMOUNT_UNVERIFIED sem precisar aprender um formato novo.
    expect(linha.settleError).toBe('PAGSEGURO_AMOUNT_MISMATCH:10!=4500');
    // O id do provedor e o retrato ficam: a varredura reconsulta por eles e a
    // disputa tem onde olhar.
    expect(linha.providerChargeId).toBe('MP_9');
    expect(linha.cardLast4).toBe('4321');
    expect(prisma.paymentCharge.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PAID' }) as unknown,
      }),
    );
    // O PEDIDO NAO FOI SOLTO — e o ponto inteiro deste arquivo.
    expect(release.releaseAfterPayment).not.toHaveBeenCalled();
    // E um humano foi chamado, com a classe certa.
    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    expect(alerts.createOrUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: 'PaymentCharge',
        entityId: 'ch-card',
        metadata: expect.objectContaining({
          attention: 'AMOUNT_UNVERIFIED',
          failureType: 'PAGSEGURO_AMOUNT_MISMATCH:10!=4500',
        }) as unknown,
      }),
    );
  });

  it('valor ILEGIVEL (provedor autorizou sem dizer quanto) tambem nao libera', async () => {
    const { service, rows, release, alerts } = comLojaEAlerta({
      paidCents: null,
    });

    const resultado = await service.chargeReservedCard(CARTAO);

    expect(resultado).toEqual({ outcome: 'unknown', chargeId: 'ch-card' });
    const linha = rows.get('ch-card') as Record<string, unknown>;
    expect(linha.status).toBe('PENDING');
    expect(linha.settleError).toBe('PAGSEGURO_AMOUNT_UNREADABLE:4500');
    expect(release.releaseAfterPayment).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['divergente', 'PAGSEGURO_AMOUNT_MISMATCH:10!=4500'],
    ['ilegivel', 'PAGSEGURO_AMOUNT_UNREADABLE:4500'],
  ])(
    'linha PENDING com marcador %s converge sem rede: nem volta ao provedor, nem regrava, nem avisa de novo',
    async (_rotulo, marcador) => {
      /*
       * A linha ja carrega o marcador da primeira recusa e o id do provedor:
       * o dinheiro JA foi capturado la. O cliente tenta de novo (a reserva
       * publica reaproveita a mesma linha). Voltar ao provedor so repetiria o
       * retrato pela mesma `idempotencyKey` — e um reenvio com token diferente
       * poderia virar conflito de idempotencia lido como `unknown` de rede,
       * escondendo "capturado" atras de "provedor fora". Quem reconsulta e a
       * varredura, pelo trilho do cartao.
       */
      const {
        service,
        prisma,
        release,
        alerts,
        emissorDeCartao,
        cardRegistry,
      } = comLojaEAlerta(
        { paidCents: 10 },
        { settleError: marcador, providerChargeId: 'MP_9' },
      );

      const resultado = await service.chargeReservedCard(CARTAO);

      expect(resultado).toEqual({ outcome: 'unknown', chargeId: 'ch-card' });
      expect(emissorDeCartao.createCardCharge).not.toHaveBeenCalled();
      expect(cardRegistry.for).not.toHaveBeenCalled();
      expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
      expect(release.releaseAfterPayment).not.toHaveBeenCalled();
      expect(alerts.createOrUpdate).not.toHaveBeenCalled();
    },
  );

  it('valor IGUAL vira PAID e solta o pedido retido para producao', async () => {
    const { service, rows, release, alerts } = comLojaEAlerta({
      paidCents: 4500,
    });

    const resultado = await service.chargeReservedCard(CARTAO);

    expect(resultado).toEqual({ outcome: 'paid', chargeId: 'ch-card' });
    const linha = rows.get('ch-card') as Record<string, unknown>;
    expect(linha.status).toBe('PAID');
    expect(linha.settleError).toBeNull();
    expect(release.releaseAfterPayment).toHaveBeenCalledWith({
      tenantId: 't1',
      branchId: 'b1',
      ticketId: 'ticket-1',
    });
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });
});

/**
 * O MARCADOR DE VALOR SAI QUANDO O VALOR CONFERE.
 *
 * A linha marcada (divergente/ilegivel) e reconsultada pela varredura
 * (`reconcilePublicOrderCharge` -> `settleIfPaid`). Quando o provedor volta a
 * afirmar o valor cobrado, ela vira PAID — e ate 02/09/2026 ficava PAID COM o
 * marcador: o reconciliador contava `PAID && settleError` como `requiresManual`
 * para sempre e `attentionOf` a listava como AMOUNT_UNVERIFIED. Cobranca de
 * ticket para em PAID por construcao (nao ha Bill para o SETTLED limpar), entao
 * o marcador so sairia se a liquidacao o tirasse. `refreshAndSettle` e a mesma
 * porta `settleIfPaid` da varredura, com o usuario no lugar do relogio.
 */
describe('cobranca de cartao — liquidar com o valor conferido limpa o marcador de valor', () => {
  const ticketMarcado = (settleError: string) => ({
    status: 'PENDING',
    providerChargeId: 'MP_9',
    settleError,
    billId: null,
    publicOrderTicketId: 'ticket-1',
  });

  it.each([
    ['divergente', 'PAGSEGURO_AMOUNT_MISMATCH:10!=4500'],
    ['ilegivel', 'PAGSEGURO_AMOUNT_UNREADABLE:4500'],
  ])(
    'linha marcada como %s vira PAID SEM o marcador quando a reconsulta traz o valor cobrado',
    async (_rotulo, marcador) => {
      const { service, rows } = buildService({
        charge: ticketMarcado(marcador),
        consult: { paid: true, providerStatus: 'PAID', paidCents: 4500 },
      });

      await service.refreshAndSettle(USER, 'ch-card');

      const linha = rows.get('ch-card') as Record<string, unknown>;
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBeNull();
    },
  );

  it('valor ainda divergente na reconsulta mantem a linha PENDING e o marcador', async () => {
    const { service, rows } = buildService({
      charge: ticketMarcado('PAGSEGURO_AMOUNT_MISMATCH:10!=4500'),
      consult: { paid: true, providerStatus: 'PAID', paidCents: 10 },
    });

    await service.refreshAndSettle(USER, 'ch-card');

    expect(rows.get('ch-card')).toMatchObject({
      status: 'PENDING',
      settleError: 'PAGSEGURO_AMOUNT_MISMATCH:10!=4500',
    });
  });

  it('outro `settleError` que nao seja de valor NAO e tocado pela liquidacao', async () => {
    // Um marcador que esta conferencia nao resolveu nao e dela para apagar.
    const { service, prisma } = buildService({
      charge: ticketMarcado('IntegrationAdapterError'),
      consult: { paid: true, providerStatus: 'PAID', paidCents: 4500 },
    });

    await service.refreshAndSettle(USER, 'ch-card');

    const escritas = prisma.paymentCharge.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    const escritaPaid = escritas
      .map(([args]) => args.data)
      .find((data) => data.status === 'PAID');
    expect(escritaPaid).toBeDefined();
    expect(escritaPaid?.settleError).toBeUndefined();
  });
});

describe('cobranca de cartao — a liquidacao escolhe o metodo pelo TRILHO', () => {
  it('cartao liquida como CARD_ONLINE, e nunca como PIX_ONLINE', async () => {
    const { service, bills } = buildService({
      charge: {
        status: 'PENDING',
        billId: 'bill-1',
        publicOrderTicketId: null,
        providerChargeId: 'CHAR_9',
      },
      consult: { paid: true, providerStatus: 'PAID' },
    });
    await service.refreshAndSettle(USER, 'ch-card');
    expect(bills.registerPayment).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'pagseguro-settlement' }),
      'bill-1',
      expect.objectContaining({ method: 'CARD_ONLINE', amountCents: 4500 }),
      'payment-charge:ch-card',
    );
  });

  it('a nota do razao diz cartao, para o extrato do provedor bater', async () => {
    const { service, bills } = buildService({
      charge: {
        status: 'PENDING',
        billId: 'bill-1',
        publicOrderTicketId: null,
        providerChargeId: 'CHAR_9',
      },
      consult: { paid: true, providerStatus: 'PAID' },
    });
    await service.refreshAndSettle(USER, 'ch-card');
    expect(bills.registerPayment).toHaveBeenCalledWith(
      expect.anything(),
      'bill-1',
      expect.objectContaining({
        note: expect.stringContaining('Cartao online') as unknown,
      }),
      expect.any(String),
    );
  });
});
