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
async function receiptViaReplay(charges: unknown, inbox: unknown) {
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
    card: { encrypted: 'x'.repeat(64), installments: 3 },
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
    environment: {
      apiTokenConfigured: true,
      publicKey: 'PUBKEY',
      providerEnvironment: 'sandbox',
      threeDSecure: 'off',
    },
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
    expect(policy).toMatchObject({ mode: 'disabled', publicKey: null });
  });

  it('sem chave publica o cartao nao e oferecido — nao ha como cifrar', () => {
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      environment: { ...ligado.environment, publicKey: '   ' },
    });
    expect(policy?.mode).toBe('disabled');
  });

  it('3DS exigido sem sessao falha FECHADO', () => {
    // Exigir autenticacao e nao ter com que autenticar e uma promessa que
    // quebra no ultimo passo, com os dezesseis digitos ja digitados.
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      environment: { ...ligado.environment, threeDSecure: 'required' },
    });
    expect(policy).toMatchObject({
      mode: 'disabled',
      threeDSecure: 'required',
    });
  });

  it('ausencia de PAGSEGURO_CARD_3DS vale como required, e nao como off', () => {
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      environment: { apiTokenConfigured: true, publicKey: 'PUBKEY' },
    });
    expect(policy?.threeDSecure).toBe('required');
  });

  it('sem credencial da conta o cartao nao e oferecido', () => {
    // A alternativa seria o cliente digitar os dezesseis digitos e receber 503
    // no ultimo toque — a chave publica e o token sao duas variaveis
    // independentes, e uma instalacao pode ter so a primeira.
    const policy = resolveOnlineCardPolicy({
      ...ligado,
      environment: { ...ligado.environment, apiTokenConfigured: false },
    });
    expect(policy).toMatchObject({ mode: 'disabled', publicKey: null });
  });

  it('oferece com teto e piso da filial, no vocabulario minusculo da vitrine', () => {
    expect(resolveOnlineCardPolicy(ligado)).toEqual({
      mode: 'offered',
      publicKey: 'PUBKEY',
      maxInstallments: 6,
      minInstallmentCents: 500,
      threeDSecure: 'off',
      threeDSecureSession: null,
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
    expect(JSON.stringify(canonical)).not.toContain('x'.repeat(64));
  });

  it('duas tentativas com cartoes diferentes sao o MESMO pedido', () => {
    // O blob e de uso unico: a retentativa legitima traz outro. Se ele entrasse
    // na identidade, o cliente que so perdeu a conexao levaria 409.
    const primeiro = cardDto();
    const segundo = {
      ...cardDto(),
      card: { encrypted: 'y'.repeat(64), installments: 3 },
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
        encryptedCard: 'x'.repeat(64),
        holderName: 'Cliente do Cartao',
      }),
    );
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
