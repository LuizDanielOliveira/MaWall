import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpStatus } from '@nestjs/common';
import { PublicOrderPaymentIntent } from '@prisma/client';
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
        customerMessage:
          'Nao foi possivel concluir o pagamento com este cartao.',
      }),
    };
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(charges, inbox);

    await expect(
      service.cobrarCartaoSeNecessario(STORE, receipt, cardDto()),
    ).rejects.toMatchObject({ status: HttpStatus.PAYMENT_REQUIRED });

    // Sem esta recusa a loja veria DOIS pedidos identicos: o recusado, que ela
    // nao consegue aceitar, e o que o cliente reenviou com outro cartao.
    expect(inbox.recusarPorCartaoNaoAutorizado).toHaveBeenCalledWith(
      't1',
      'b1',
      TICKET_ID,
    );
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('DESAFIO DO EMISSOR nao vira "recusado" nem "pago" — e tem codigo proprio', async () => {
    /*
     * O quarto desfecho, e a razao de ele existir separado.
     *
     * Sem ele, a resposta de desafio cairia em `unknown`: o cliente ficaria
     * olhando uma tela parada, a cobranca PENDING, e o pedido morreria na
     * expiracao — venda perdida em silencio, sem erro para investigar e sem
     * dinheiro. E amontoa-lo em `declined` seria pior ainda: mandaria o cliente
     * trocar de cartao quando o cartao dele estava bom.
     */
    const charges = {
      chargeReservedCard: jest.fn().mockResolvedValue({
        outcome: 'challenge',
        chargeId: CHARGE_ID,
        challenge: {
          externalResourceUrl: 'https://emissor.exemplo/3ds',
          creq: 'creq-opaco',
        },
      }),
    };
    const inbox = inboxFake();
    const { service, receipt } = await receiptViaReplay(charges, inbox);

    await expect(
      service.cobrarCartaoSeNecessario(STORE, receipt, cardDto()),
    ).rejects.toMatchObject({
      status: HttpStatus.PAYMENT_REQUIRED,
      response: { code: 'PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED' },
    });

    // Codigo DIFERENTE do da recusa: a loja precisa dizer outra frase.
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  /*
   * O DEFEITO DESTE RAMO, escrito como teste.
   *
   * O comentario do bloco jurava que o ticket nao era recusado no desafio; as
   * linhas abaixo dele recusavam. Como `createCardCharge` manda `capture:
   * true`, um desafio concluido depois pelo portador vira dinheiro capturado —
   * e ele chegava a um pedido ja recusado, com a cobranca viva no provedor e
   * NENHUMA intencao de estorno gravada. Ninguem no sistema mandava devolver.
   *
   * A ordem e metade da prova: a devolucao tem de nascer ANTES da recusa. Na
   * ordem inversa, uma falha entre as duas escritas reproduz o defeito inteiro.
   */
  it('DESAFIO abre a devolucao ANTES de recusar o ticket', async () => {
    const charges = {
      chargeReservedCard: jest.fn().mockResolvedValue({
        outcome: 'challenge',
        chargeId: CHARGE_ID,
        challenge: {
          externalResourceUrl: 'https://emissor.exemplo/3ds',
          creq: 'creq-opaco',
        },
      }),
    };
    const inbox = inboxFake();
    const refunds = {
      createForPublicOrderTicket: jest.fn().mockResolvedValue([
        { id: 'refund-1', paymentChargeId: CHARGE_ID, amountCents: 4500 },
      ]),
    };
    const { service, receipt } = await receiptViaReplay(charges, inbox, refunds);

    await expect(
      service.cobrarCartaoSeNecessario(STORE, receipt, cardDto()),
    ).rejects.toMatchObject({
      status: HttpStatus.PAYMENT_REQUIRED,
      response: { code: 'PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED' },
    });

    // A intencao nasce para o TICKET deste pedido — e a cobranca certa e o
    // valor certo vem de dentro do servico de estorno, que le a linha travada.
    expect(refunds.createForPublicOrderTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        branchId: 'b1',
        publicOrderTicketId: TICKET_ID,
      }),
    );
    expect(inbox.recusarPorCartaoNaoAutorizado).toHaveBeenCalledWith(
      't1',
      'b1',
      TICKET_ID,
    );
    // PRIMEIRO o caminho de volta, DEPOIS a morte do pedido.
    expect(
      refunds.createForPublicOrderTicket.mock.invocationCallOrder[0],
    ).toBeLessThan(
      inbox.recusarPorCartaoNaoAutorizado.mock.invocationCallOrder[0],
    );
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  /*
   * SEM CAMINHO DE VOLTA, NAO SE RECUSA.
   *
   * Se a intencao nao pode ser gravada, recusar o ticket devolveria exatamente
   * o estado do defeito: pedido morto e cobranca viva. O ticket sobrevive de
   * proposito — o aceite ja recusa sem cobranca paga, e a varredura de
   * expiracao abre a mesma intencao mais tarde.
   */
  it('DESAFIO nao recusa o ticket quando a devolucao nao pode ser aberta', async () => {
    const charges = {
      chargeReservedCard: jest.fn().mockResolvedValue({
        outcome: 'challenge',
        chargeId: CHARGE_ID,
        challenge: {
          externalResourceUrl: 'https://emissor.exemplo/3ds',
          creq: 'creq-opaco',
        },
      }),
    };
    const inbox = inboxFake();
    const refunds = {
      createForPublicOrderTicket: jest
        .fn()
        .mockRejectedValue(new Error('banco indisponivel')),
    };
    const { service, receipt } = await receiptViaReplay(charges, inbox, refunds);

    await expect(
      service.cobrarCartaoSeNecessario(STORE, receipt, cardDto()),
    ).rejects.toMatchObject({
      status: HttpStatus.PAYMENT_REQUIRED,
      response: { code: 'PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED' },
    });

    expect(refunds.createForPublicOrderTicket).toHaveBeenCalled();
    expect(inbox.recusarPorCartaoNaoAutorizado).not.toHaveBeenCalled();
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
    const charges = { chargeReservedCard: jest.fn() };
    const { service, receipt } = await receiptViaReplay(charges, inboxFake());
    await service.cobrarCartaoSeNecessario(STORE, receipt, {
      ...cardDto(),
      card: undefined,
    });
    expect(charges.chargeReservedCard).not.toHaveBeenCalled();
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
