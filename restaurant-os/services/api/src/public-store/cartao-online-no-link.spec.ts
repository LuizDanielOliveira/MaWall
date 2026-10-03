import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpException, HttpStatus } from '@nestjs/common';
import { PublicOrderPaymentIntent } from '@prisma/client';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { PaymentChargesService } from '../payments/payment-charges.service';
import { resolveOnlineCardPolicy } from './online-card-policy';
import { PublicOrderInboxService } from './public-order-inbox.service';
import {
  PublicOrderService,
  derivedTrackingToken,
  publicOrderCardChargeOf,
  type PublicOrderAccepted,
} from './public-order.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * A COSTURA DO CARTAO NO LINK — o que este arquivo prova, e por que cada uma
 * das provas existe.
 *
 * Ele nao testa o cliente do PagBank (isso e `pagseguro-card.contract.spec.ts`)
 * nem o vocabulario do schema (isso e a migracao). Ele testa as JUNTAS: a
 * politica que a loja publica, o que sobra do cartao dentro do nosso banco, e
 * as tres saidas da fase 2 — pago, recusado e desconhecido.
 */

const SECRET = 'segredo-de-teste-do-storefront';
const TICKET_ID = '5f0d3d6a-1f4d-4f7a-9d3f-5b2f0a2a9f11';
const CHARGE_ID = 'a2c9f5b1-77aa-4b1c-9a5f-2b6b6d7c8e90';
/**
 * O token de uso unico, no formato que a loja emite. Nao e um segredo e nao
 * abre nada — e um ponteiro para um cartao guardado no provedor.
 */
const TOKEN_DO_CARTAO = `tok_${'a'.repeat(28)}`;
/**
 * O NUMERO QUE NUNCA PODE APARECER. Ele nao entra em lugar nenhum do fluxo:
 * existe so para as asserções poderem procura-lo e nao encontrar.
 */
const PAN_PLANTADO = '4111111111111111';

const STORE: ResolvedStore = {
  tenantId: 't1',
  branchId: 'b1',
  name: 'Loja',
  slug: 'loja',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

function configOf(values: Record<string, unknown> = {}) {
  return {
    get: (key: string) =>
      ({ PUBLIC_STORE_TOKEN_SECRET: SECRET, NODE_ENV: 'test', ...values })[key],
  } as never;
}

/**
 * O recibo REAL, montado pelo caminho do replay — e nao um objeto a mao.
 *
 * O fio entre a fase 1 e a fase 2 e um simbolo nao enumeravel: um recibo
 * fabricado no teste passaria por qualquer implementacao, inclusive uma que
 * tivesse perdido o fio. Aqui ele nasce de `replayPublicReceipt`, que e
 * exatamente o caminho onde perder o fio seria invisivel em producao (o cliente
 * so veria um pedido que nunca cobra).
 */
async function receiptViaReplay(
  charges: unknown,
  inbox: unknown,
  refunds?: unknown,
) {
  const { token, hash } = derivedTrackingToken(TICKET_ID, SECRET);
  const prisma = {
    publicOrderTicket: {
      findFirst: jest.fn().mockResolvedValue({
        trackingTokenHash: hash,
        requestFingerprint: 'f'.repeat(64),
        totalCents: 4500,
        scheduledFor: null,
      }),
    },
    paymentCharge: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: CHARGE_ID, rail: 'CARD', qrText: null }),
    },
  };
  const service = new PublicOrderService(
    prisma as never,
    {} as never,
    {} as never,
    configOf(),
    {} as never,
    inbox as never,
    {} as never,
    charges as never,
    {} as never,
    // `events` e `audit` tem default no construtor; passar `undefined` os
    // mantem. A porta de estorno vem depois deles e e o que o desafio 3DS exige
    // antes de deixar recusar o ticket.
    undefined,
    undefined,
    refunds as never,
  );
  const receipt = await service.replayPublicReceipt(STORE, {
    kind: 'mawall.public-order-receipt.v2',
    ticketId: TICKET_ID,
    trackingTokenHash: hash,
    synthetic: false,
    status: 'PENDING_REVIEW',
    totalCents: 4500,
    paymentChargeId: CHARGE_ID,
  });
  return { service, receipt, token };
}

function cardDto(): CreatePublicOrderDto {
  return {
    clientRequestId: TICKET_ID,
    customerName: 'Cliente do Cartao',
    customerPhone: '11988887777',
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
    items: [{ productId: 'p1', quantity: 1 }],
    card: {
      token: TOKEN_DO_CARTAO,
      installments: 3,
      paymentMethodId: 'master',
      issuerId: '24',
      payerEmail: 'cliente@exemplo.com',
      payerDocument: '39053344705',
    },
  };
}

describe('cartao online no link — a politica publicada', () => {
  const ligado = {
    releaseEnabled: true,
    branch: {
      acceptsOnlineCard: true,
      maxInstallments: 6,
      minInstallmentCents: 500,
    },
    account: { provider: 'mercadopago', publicKey: 'TEST-abc-123' },
  };

  it('capability fechada devolve null, e nao um objeto desligado', () => {
    // `null` significa "esta API nao tem cartao" (BLK-CARD-001 fechado);
    // `{ mode: 'disabled' }` significaria uma instalacao COM cartao cuja filial
    // escolheu nao usar. Confundir os dois esconderia a parede.
    expect(
      resolveOnlineCardPolicy({ ...ligado, releaseEnabled: false }),
    ).toBeNull();
  });

  it('filial desligada nao recebe a chave publica no payload', () => {
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      branch: { ...ligado.branch, acceptsOnlineCard: false },
    });
    expect(policy).toMatchObject({
      mode: 'disabled',
      publicKey: null,
      provider: null,
    });
  });

  it('FILIAL SEM CONTA VINCULADA nao oferece cartao — e nao ha global para usar', () => {
    /*
     * A prova central desta migracao. Antes, a chave saia de
     * `PAGSEGURO_CARD_PUBLIC_KEY` no ambiente: uma chave, uma conta, todas as
     * filiais. Uma filial que nunca vinculou nada oferecia cartao e creditava
     * a conta de outra pessoa, sem nada ficar vermelho no caminho.
     */
    const policy = resolveOnlineCardPolicy({ ...ligado, account: null });
    expect(policy).toMatchObject({ mode: 'disabled', publicKey: null });
  });

  it('conta vinculada SEM chave publica nao oferece cartao', () => {
    // Caso real: filial vinculada antes de a coluna existir. O Pix dela
    // funciona, e por isso o lojista juraria que esta tudo de pe — a tela do
    // painel e que precisa dizer "refaca a autorizacao" (`cardReady`).
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      account: { provider: 'mercadopago', publicKey: null },
    });
    expect(policy?.mode).toBe('disabled');
  });

  it('chave em branco nao vale como chave', () => {
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      account: { provider: 'mercadopago', publicKey: '   ' },
    });
    expect(policy?.mode).toBe('disabled');
  });

  it('PROVEDOR DESCONHECIDO nao carrega SDK nenhum', () => {
    /*
     * Uma linha sobrando de migracao, um dado de teste, uma conta antiga: com
     * `provider: 'pagseguro'` e uma chave qualquer, a loja carregaria o SDK
     * errado contra a chave certa e falharia no ultimo toque. Comparar contra
     * a constante, em vez de aceitar qualquer string, faz o caso virar
     * `disabled` — que e a resposta segura.
     */
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      account: { provider: 'pagseguro', publicKey: 'PUBKEY' },
    });
    expect(policy).toMatchObject({ mode: 'disabled', provider: null });
  });

  it('o ambiente sai do PREFIXO da chave, e nao de configuracao', () => {
    // Uma coluna dizendo `sandbox` com credencial de producao dentro seria uma
    // loja inteira convencida de estar em teste enquanto move dinheiro real.
    expect(resolveOnlineCardPolicy(ligado)?.environment).toBe('sandbox');
    expect(
      resolveOnlineCardPolicy({
        ...ligado,
        account: { provider: 'mercadopago', publicKey: 'APP_USR-abc-123' },
      })?.environment,
    ).toBe('production');
  });

  it('oferece com teto e piso da filial, no vocabulario minusculo da vitrine', () => {
    /*
     * CONJUNTO EXATO, e nao `toMatchObject`. O que este payload carrega e
     * publicado para um navegador anonimo: um campo novo aqui e superficie
     * nova exposta, e ele tem de aparecer numa revisao em vez de passar junto.
     *
     * Repare no que SUMIU em relacao ao contrato anterior: `threeDSecure` e
     * `threeDSecureSession`. Elas descreviam o desenho do PagBank (uma sessao
     * pedida ANTES de o cliente digitar) e nao existem no Mercado Pago, onde o
     * desafio volta na resposta do pagamento. Mante-las publicaria uma promessa
     * que esta loja nao tem como cumprir.
     */
    expect(resolveOnlineCardPolicy(ligado)).toEqual({
      mode: 'offered',
      provider: 'mercadopago',
      publicKey: 'TEST-abc-123',
      maxInstallments: 6,
      minInstallmentCents: 500,
      environment: 'sandbox',
    });
  });
});

describe('cartao online no link — o blob nao entra no nosso banco (escopo PCI)', () => {
  it('a identidade do pedido NAO contem o cartao', () => {
    // O kernel PERSISTE `request` no journal. Com o cartao dentro, o blob do
    // portador ficaria no banco, no backup e na replica.
    const canonical = PublicOrderService.canonicalIdempotencyRequest(cardDto());
    expect(canonical).not.toHaveProperty('card');
    expect(JSON.stringify(canonical)).not.toContain(TOKEN_DO_CARTAO);
    // O CPF do titular tambem viaja dentro de `card`, e ele e dado pessoal:
    // sair da identidade tira junto do journal, do backup e da replica.
    expect(JSON.stringify(canonical)).not.toContain('39053344705');
  });

  it('duas tentativas com cartoes diferentes sao o MESMO pedido', () => {
    // O blob e de uso unico: a retentativa legitima traz outro. Se ele entrasse
    // na identidade, o cliente que so perdeu a conexao levaria 409.
    const primeiro = cardDto();
    const segundo = {
      ...cardDto(),
      card: {
        token: `tok_${'b'.repeat(28)}`,
        installments: 3,
        paymentMethodId: 'visa',
      },
    };
    expect(PublicOrderService.requestFingerprint(primeiro)).toBe(
      PublicOrderService.requestFingerprint(segundo as CreatePublicOrderDto),
    );
  });

  it('nenhuma coluna de PaymentCharge pode conter o numero do cartao', () => {
    const schema = readFileSync(
      join(__dirname, '../../prisma/schema.prisma'),
      'utf8',
    );
    const model = schema.slice(
      schema.indexOf('model PaymentCharge {'),
      schema.indexOf('model RefundIntent'),
    );
    // A lista e curta de proposito: qualquer campo novo com um destes nomes
    // arrasta a empresa para dentro do escopo PCI no mesmo commit.
    for (const proibido of [
      'cardNumber',
      'pan',
      'securityCode',
      'cvv',
      'expMonth',
      'expYear',
      'encryptedCard',
      // Guardar o token seria guardar um ponteiro para o cartao de alguem, com
      // validade, numa tabela que vai para backup e replica. Ele e de uso unico
      // e nao tem nenhuma pergunta que so ele responda depois da cobranca — o
      // que a conciliacao usa e `providerChargeId`.
      'cardToken',
      'payerDocument',
    ]) {
      expect(model).not.toContain(proibido);
    }
  });
});

describe('cartao online no link — as tres saidas da fase 2', () => {
  function inboxFake() {
    return {
      aceitarAutomaticamente: jest.fn().mockResolvedValue(true),
      recusarPorCartaoNaoAutorizado: jest.fn().mockResolvedValue(undefined),
    };
  }

  it('pedido sem cartao nao chama o provedor', async () => {
    const charges = { chargeReservedCard: jest.fn() };
    const service = new PublicOrderService(
      {} as never,
      {} as never,
      {} as never,
      configOf(),
      {} as never,
      inboxFake() as never,
      {} as never,
      charges as never,
      {} as never,
    );
    const receipt = {
      trackingToken: 't',
      status: 'PENDING_REVIEW',
      totalCents: 1000,
    } as PublicOrderAccepted;
    await service.cobrarCartaoSeNecessario(STORE, receipt, {
      ...cardDto(),
      card: undefined,
    });
    expect(charges.chargeReservedCard).not.toHaveBeenCalled();
  });

  it('o replay carrega o fio da cobranca — sem ele o cartao nunca seria cobrado', async () => {
    const charges = {
      chargeReservedCard: jest
        .fn()
        .mockResolvedValue({ outcome: 'paid', chargeId: CHARGE_ID }),
    };
    const { receipt } = await receiptViaReplay(charges, inboxFake());
    expect(publicOrderCardChargeOf(receipt)).toBe(CHARGE_ID);
    // E o replay NAO inventa bloco de pagamento: cartao nao tem QR nem prazo.
    expect(receipt.payment).toBeUndefined();
  });

  it('PAGO cobra com o blob e so entao aciona o aceite automatico', async () => {
    const charges = {
      chargeReservedCard: jest
        .fn()
        .mockResolvedValue({ outcome: 'paid', chargeId: CHARGE_ID }),
    };
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(charges, inbox);

    await service.cobrarCartaoSeNecessario(STORE, receipt, cardDto());

    expect(charges.chargeReservedCard).toHaveBeenCalledWith(
      expect.objectContaining({
        chargeId: CHARGE_ID,
        cardToken: TOKEN_DO_CARTAO,
        paymentMethodId: 'master',
        issuerId: '24',
        payerEmail: 'cliente@exemplo.com',
        payerDocument: '39053344705',
      }),
    );
    /*
     * E O NOME DO PORTADOR NAO ATRAVESSA MAIS.
     *
     * Ate a migracao esta chamada levava `holderName`, e o comentario ao lado
     * explicava que era o nome do PEDIDO e nao o do cartao — um dado de
     * portador viajando pelo nosso processo para nada, porque o provedor ja
     * recebia o nome verdadeiro dentro do blob. Com Secure Fields o titular vai
     * junto do token, e o campo simplesmente deixou de existir aqui.
     */
    const enviado = charges.chargeReservedCard.mock.calls[0][0];
    expect(enviado).not.toHaveProperty('holderName');
    expect(enviado).not.toHaveProperty('encryptedCard');
    // O automatico so pode acontecer DEPOIS de existir dinheiro.
    expect(inbox.aceitarAutomaticamente).toHaveBeenCalledWith(
      't1',
      'b1',
      TICKET_ID,
    );
  });

  it('RECUSADO devolve 402 e recusa o ticket no mesmo gesto', async () => {
    const charges = {
      chargeReservedCard: jest.fn().mockResolvedValue({
        outcome: 'declined',
        chargeId: CHARGE_ID,
        customerMessage: 'Nada foi cobrado: este cartão não passou.',
        cardRefusalReason: 'ISSUER_DECLINED',
      }),
    };
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(charges, inbox);

    const erro = await service
      .cobrarCartaoSeNecessario(STORE, receipt, cardDto())
      .catch((e: HttpException) => e);
    expect(erro).toBeInstanceOf(HttpException);
    expect((erro as HttpException).getStatus()).toBe(
      HttpStatus.PAYMENT_REQUIRED,
    );
    // O corpo INTEIRO, e nada alem: o codigo que a loja ja conhece, a frase
    // nossa e o motivo fechado (R4). Nenhum texto ou codigo do provedor.
    expect((erro as HttpException).getResponse()).toEqual({
      code: 'PUBLIC_ORDER_CARD_DECLINED',
      message: 'Nada foi cobrado: este cartão não passou.',
      cardRefusalReason: 'ISSUER_DECLINED',
    });

    // Sem esta recusa a loja veria DOIS pedidos identicos: o recusado, que ela
    // nao consegue aceitar, e o que o cliente reenviou com outro cartao.
    expect(inbox.recusarPorCartaoNaoAutorizado).toHaveBeenCalledWith(
      't1',
      'b1',
      TICKET_ID,
    );
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  /*
   * O QUARTO DESFECHO — e o que ele deixou de ser em 27/08/2026.
   *
   * ATE ENTAO O DESAFIO ERA VENDA PERDIDA, e os tres casos que moravam aqui
   * fixavam exatamente isso: 402 com codigo proprio, estorno preventivo aberto
   * ANTES da recusa, e a recusa cancelada quando o estorno nao podia nascer.
   * Aquilo era o certo NAQUELE dia, e vale dizer por que: `createCardCharge`
   * manda `capture: true`, entao um desafio concluido depois pelo portador vira
   * dinheiro CAPTURADO — e sem caminho para o cliente concluir, esse dinheiro
   * chegaria a um pedido que ninguem ia preparar.
   *
   * O caminho passou a existir. O adapter ja traduzia `three_ds_info`, a porta
   * ja carregava o bloco, a linha ja guardava `providerChargeId` para a
   * varredura reconsultar, e a expiracao do ticket ja abre estorno. Faltava
   * alguem entregar o desafio ao navegador — e era essa a pendencia declarada.
   *
   * Os casos abaixo fixam o desenho novo: o desafio SOBE para quem pediu, o
   * ticket fica VIVO, e nenhuma decisao nossa e tomada sobre dinheiro que o
   * emissor ainda nao decidiu.
   */
  const desafioDoEmissor = () => ({
    chargeReservedCard: jest.fn().mockResolvedValue({
      outcome: 'challenge',
      chargeId: CHARGE_ID,
      challenge: {
        externalResourceUrl: 'https://emissor.exemplo/3ds',
        creq: 'creq-opaco',
      },
    }),
  });

  it('DESAFIO devolve o pedido COM o desafio, e nao um erro', async () => {
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(
      desafioDoEmissor(),
      inbox,
    );

    const devolvido = await service.cobrarCartaoSeNecessario(
      STORE,
      receipt,
      cardDto(),
    );

    /*
     * O RENOME NA FRONTEIRA E PARTE DO CONTRATO. `externalResourceUrl` e o
     * vocabulario do provedor; a vitrine anonima le `url`. Repassar o objeto
     * da porta faria uma mudanca de nome no adapter atravessar direto para uma
     * tela que pode estar uma versao atras.
     */
    expect(devolvido.cardChallenge).toEqual({
      url: 'https://emissor.exemplo/3ds',
      creq: 'creq-opaco',
    });

    /*
     * O NUMERO DO CARTAO NAO ATRAVESSA — e a assercao que `PAN_PLANTADO`
     * existia para fazer desde que este arquivo nasceu, sem nunca ter sido
     * escrita.
     *
     * Ela vale mais NESTE desfecho do que em qualquer outro: o desafio e o
     * unico caminho em que um payload do provedor sai desta API para o
     * navegador e de la para um dominio de TERCEIRO. Se algum dia o adapter
     * passar a copiar mais do corpo da cobranca para dentro do bloco, o PAN
     * sairia junto para o banco emissor por um caminho que ninguem revisa.
     */
    expect(JSON.stringify(devolvido)).not.toContain(PAN_PLANTADO);
    // O recibo continua sendo o recibo: o desafio nao substitui nada.
    expect(devolvido.trackingToken).toBe(receipt.trackingToken);
  });

  it('DESAFIO nao mata o pedido nem manda dinheiro de volta', async () => {
    /*
     * O oposto exato do que este arquivo fixava ontem, e a inversao e o ponto.
     *
     * Recusar aqui mandaria o cliente refazer o pedido enquanto o emissor ainda
     * pode aprovar; estornar preventivamente devolveria dinheiro que talvez
     * nem tenha sido capturado. Nenhuma das duas afirma o que se sabe.
     *
     * Quem decide sao os dois caminhos que ja existiam: concluiu, a liquidacao
     * libera; nao concluiu, a expiracao fecha e abre a devolucao.
     */
    const inbox = inboxFake();
    const refunds = {
      createForPublicOrderTicket: jest.fn(),
    };
    const { service, receipt } = await receiptViaReplay(
      desafioDoEmissor(),
      inbox,
      refunds,
    );

    await service.cobrarCartaoSeNecessario(STORE, receipt, cardDto());

    expect(inbox.recusarPorCartaoNaoAutorizado).not.toHaveBeenCalled();
    expect(refunds.createForPublicOrderTicket).not.toHaveBeenCalled();
  });

  it('DESAFIO nao produz comida: o aceite automatico nao roda', async () => {
    // A cobranca esta PENDING. Aceitar aqui seria comida contra um pagamento
    // que o emissor ainda nao autorizou — e o aceite ja recusa ticket de cartao
    // sem cobranca paga, entao rodar o automatico so gastaria uma tentativa.
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(
      desafioDoEmissor(),
      inbox,
    );

    await service.cobrarCartaoSeNecessario(STORE, receipt, cardDto());

    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('DESCONHECIDO nao afirma nada: nem recusa o ticket, nem aceita', async () => {
    const charges = {
      chargeReservedCard: jest
        .fn()
        .mockResolvedValue({ outcome: 'unknown', chargeId: CHARGE_ID }),
    };
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(charges, inbox);

    const devolvido = await service.cobrarCartaoSeNecessario(
      STORE,
      receipt,
      cardDto(),
    );

    expect(devolvido).toBe(receipt);
    expect(inbox.recusarPorCartaoNaoAutorizado).not.toHaveBeenCalled();
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('replay sem cartao nao tenta cobrar de novo', async () => {
    // A recuperacao pos-timeout reenvia os bytes congelados, que NAO contem o
    // cartao (dado de portador nao sobrevive ao pedido no aparelho).
    const charges = {
      chargeReservedCard: jest.fn(),
      assertTicketPaymentNotRefused: jest.fn().mockResolvedValue(undefined),
    };
    const { service, receipt } = await receiptViaReplay(charges, inboxFake());
    await service.cobrarCartaoSeNecessario(STORE, receipt, {
      ...cardDto(),
      card: undefined,
    });
    expect(charges.chargeReservedCard).not.toHaveBeenCalled();
  });

  /*
   * A JUNTA DO P0 DE 02/10/2026, ponta a ponta sem rede: o provedor recusa a
   * CRIACAO com 400 + causa 4037 (o teste real do dono, cartao de R$ 0,10) e o
   * pedido segue o MESMO caminho da recusa do emissor — ticket recusado por
   * cartao nao autorizado e 402 com o codigo que a loja ja conhece. O servico
   * de cobranca aqui e o REAL; so o provedor e o banco sao dubles.
   */
  it('RECUSA DE VALIDACAO na criacao (400 + 4037) segue o caminho do recusado: 402 e ticket recusado', async () => {
    const charge: Record<string, unknown> = {
      id: CHARGE_ID,
      tenantId: 't1',
      branchId: 'b1',
      publicOrderTicketId: TICKET_ID,
      rail: 'CARD',
      provider: 'mercadopago',
      accountRef: 'collector-1',
      environment: 'sandbox',
      amountCents: 10,
      installments: 1,
      status: 'PENDING',
      providerChargeId: null,
      paidAt: null,
      settleError: null,
    };
    const prisma = {
      hasAmbientTransaction: jest.fn().mockReturnValue(false),
      paymentCharge: {
        findFirst: jest.fn().mockImplementation(() => ({ ...charge })),
        updateMany: jest
          .fn()
          .mockImplementation(
            (args: {
              where: Record<string, unknown>;
              data: Record<string, unknown>;
            }) => {
              if (
                Object.entries(args.where).some(
                  ([key, value]) => charge[key] !== value,
                )
              )
                return { count: 0 };
              Object.assign(charge, args.data);
              return { count: 1 };
            },
          ),
        update: jest.fn(),
      },
    };
    const recusa = new IntegrationAdapterError(
      'MERCADOPAGO_CARD_CHARGE_FAILED',
      'Provedor recusou com HTTP 400 (bad_request).',
      false,
    );
    recusa.providerCauses = ['4037'];
    // O adaptador anexa o status: so o 400 de validacao prova que nada nasceu
    // (revisao de pagamento da R3, m2).
    recusa.httpStatus = 400;
    const provedor = {
      provider: 'mercadopago',
      accountRef: 'collector-1',
      environment: 'sandbox',
      publicKey: 'TEST-public',
      createCardCharge: jest.fn().mockRejectedValue(recusa),
      findChargeByReference: jest.fn().mockResolvedValue(null),
    };
    const charges = new PaymentChargesService(
      prisma as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      { for: jest.fn().mockResolvedValue(provedor) } as never,
    );
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(charges, inbox);

    const erro = await service
      .cobrarCartaoSeNecessario(STORE, receipt, cardDto())
      .catch((e: HttpException) => e);

    expect(erro).toBeInstanceOf(HttpException);
    expect((erro as HttpException).getStatus()).toBe(
      HttpStatus.PAYMENT_REQUIRED,
    );
    // O corpo inteiro do 402 (R4): a frase curta da familia e o motivo
    // fechado, que a loja usa para nao oferecer "outro cartao" na recusa por
    // valor. Nada alem disso atravessa.
    expect((erro as HttpException).getResponse()).toEqual({
      code: 'PUBLIC_ORDER_CARD_DECLINED',
      message: 'Nada foi cobrado: valor não aceito no cartão.',
      cardRefusalReason: 'AMOUNT',
    });
    expect(
      ((erro as HttpException).getResponse() as { message: string }).message
        .length,
    ).toBeLessThanOrEqual(50);
    expect(inbox.recusarPorCartaoNaoAutorizado).toHaveBeenCalledWith(
      't1',
      'b1',
      TICKET_ID,
    );
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
    expect(charge).toMatchObject({
      status: 'FAILED',
      settleError: 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037',
      providerChargeId: null,
    });
    // Uma tentativa so, com a chave de idempotencia de sempre.
    expect(provedor.createCardCharge).toHaveBeenCalledTimes(1);
    expect(provedor.createCardCharge).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: CHARGE_ID }),
    );
  });
});

/**
 * A TRAVA DO ACEITE — a que impede comida contra cartao nao capturado.
 *
 * Ela e a rede de seguranca da fase 2: no caminho normal o pedido chega aqui
 * pago, e quem cai nesta recusa e a requisicao que morreu entre o commit do
 * ticket e a resposta do provedor. Sem ela, esse pedido seria aceito como
 * qualquer outro e a cozinha comecaria contra dinheiro que ninguem tem.
 */
describe('cartao online no link — o aceite exige dinheiro confirmado', () => {
  function inboxHarness(cobrancasPagas: number) {
    const ticket = {
      id: TICKET_ID,
      status: 'PENDING_REVIEW',
      expiresAt: new Date(Date.now() + 3_600_000),
      scheduledFor: null,
      channel: 'TAKEAWAY',
      customerName: 'Cliente',
      customerPhone: '11999990000',
      customerNote: null,
      itemsSnapshot: [
        {
          productId: 'p1',
          name: 'Prato',
          quantity: 1,
          unitPriceCents: 4500,
          note: null,
        },
      ],
      totalCents: 4500,
      addressLabel: null,
      addressDistrict: null,
      latitude: null,
      longitude: null,
      distanceMeters: null,
      deliveryFeeCents: 0,
      paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
      cashTenderedCents: null,
      cashChangeCents: null,
      orderId: null,
    };
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue(
          cobrancasPagas > 0 ? [{ id: CHARGE_ID, status: 'PAID' }] : [],
        ),
      deferAfterCommitIfActive: () => false,
      publicOrderTicket: {
        findFirst: () => Promise.resolve({ ...ticket }),
        updateMany: () => Promise.resolve({ count: 1 }),
      },
      paymentCharge: {
        count: jest.fn().mockResolvedValue(cobrancasPagas),
        updateMany: () =>
          Promise.resolve({ count: cobrancasPagas > 0 ? 1 : 0 }),
      },
      refundIntent: { count: () => Promise.resolve(0) },
      product: {
        findMany: () =>
          Promise.resolve([
            { id: 'p1', priceCents: 4500, isActive: true, isAvailable: true },
          ]),
      },
      shift: { count: () => Promise.resolve(1) },
      branch: { findFirst: () => Promise.resolve({}) },
      branchSettings: {
        findFirst: () => Promise.resolve({ publicStorePrepMinutesMax: 40 }),
      },
      order: { updateMany: () => Promise.resolve({ count: 1 }) },
    };
    const directOrders = {
      create: jest.fn(
        async (
          _user: unknown,
          _input: unknown,
          extend?: (tx: unknown, created: unknown) => Promise<unknown>,
        ) => {
          await extend?.(prisma, {
            orderId: 'pedido-1',
            code: 'P-001',
            totalCents: 4500,
            billId: 'bill-1',
            lines: [{ name: 'Prato', quantity: 1 }],
          });
          return { order: { id: 'pedido-1' } };
        },
      ),
    };
    const service = new PublicOrderInboxService(
      prisma as never,
      directOrders as never,
      { emitToBranch: jest.fn() } as never,
      {
        create: () => Promise.resolve(undefined),
        createWithin: () => Promise.resolve(undefined),
      } as never,
      {
        settleMigratedCharges: jest.fn().mockResolvedValue(undefined),
      } as never,
      {
        ticketAccepted: jest.fn(),
        ticketRejectedByOperator: jest.fn(),
        ticketCancelledByCustomer: jest.fn(),
      } as never,
      { route: jest.fn() } as never,
      undefined,
      configOf({
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_CARD_ONLINE: 'true',
      }),
    );
    return { service, prisma, directOrders };
  }

  const OPERADOR = {
    sub: 'operador-1',
    tenantId: 't1',
    branchId: 'b1',
  } as never;

  it('recusa aceitar enquanto a cobranca nao estiver paga', async () => {
    const { service, directOrders } = inboxHarness(0);
    await expect(service.accept(OPERADOR, TICKET_ID)).rejects.toThrow(
      'ainda nao foi confirmado',
    );
    // O que importa nao e a frase: e que nada foi materializado.
    expect(directOrders.create).not.toHaveBeenCalled();
  });

  it('aceita quando existe cobranca de cartao PAGA no ticket', async () => {
    const { service, prisma, directOrders } = inboxHarness(1);
    await service.accept(OPERADOR, TICKET_ID);
    expect(directOrders.create).toHaveBeenCalled();
    expect(prisma.paymentCharge.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          rail: 'CARD',
          status: { in: ['PAID', 'SETTLED'] },
        }) as unknown,
      }),
    );
  });
});
