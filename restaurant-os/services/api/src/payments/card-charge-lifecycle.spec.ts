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
  const pagseguro = {
    enabled: jest.fn().mockReturnValue(true),
    environment: jest.fn().mockReturnValue('sandbox'),
    createCardCharge: overrides.cardThrows
      ? jest.fn().mockRejectedValue(new Error('socket hang up'))
      : jest.fn().mockResolvedValue({
          providerOrderId: 'ORDE_9',
          providerChargeId: 'CHAR_9',
          status: 'PAID',
          paid: true,
          authorized: false,
          declined: false,
          declineReason: null,
          customerMessage: null,
          card: {
            brand: 'VISA',
            last4: '4321',
            installments: 3,
            threeDSStatus: 'AUTHENTICATED',
            authorizationCode: 'A1B2',
          },
          capturedCents: 4500,
          feeCents: 200,
          settlementDateIso: null,
          ...overrides.cardResult,
        }),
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
  );
  return { service, prisma, pagseguro, bills, rows };
}

const CARTAO = {
  tenantId: 't1',
  branchId: 'b1',
  chargeId: 'ch-card',
  holderName: 'CLIENTE TESTE',
  encryptedCard: 'blob-cifrado-no-navegador',
};

describe('cobranca de cartao — a fase 2 fora da transacao', () => {
  it('recusa partir de dentro de uma unidade de trabalho aberta', async () => {
    const { service, pagseguro } = buildService({ ambientTransaction: true });
    await expect(service.chargeReservedCard(CARTAO)).rejects.toThrow(
      'PAYMENT_CARD_CHARGE_INSIDE_TRANSACTION',
    );
    // E o mais importante: nem chegou a falar com o provedor.
    expect(pagseguro.createCardCharge).not.toHaveBeenCalled();
  });

  it('captura com a chave de idempotencia derivada da propria cobranca', async () => {
    const { service, pagseguro } = buildService({});
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado).toEqual({ outcome: 'paid', chargeId: 'ch-card' });
    expect(pagseguro.createCardCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: 'ch-card',
        idempotencyKey: 'ch-card',
        amountCents: 4500,
        installments: 3,
        capture: true,
        kind: 'CREDIT',
      }),
    );
  });

  it('grava o retrato do cartao e o liquido SO com a taxa que o provedor mandou', async () => {
    const { service, prisma } = buildService({});
    await service.chargeReservedCard(CARTAO);
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PAID',
          cardBrand: 'VISA',
          cardLast4: '4321',
          threeDSStatus: 'AUTHENTICATED',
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
        status: 'DECLINED',
        paid: false,
        declined: true,
        declineReason: 'INSUFFICIENT_FUNDS',
        customerMessage: 'O cartao nao tem limite disponivel para este valor.',
        capturedCents: null,
        feeCents: null,
      },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado).toMatchObject({ outcome: 'declined' });
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          settleError: 'CARD_DECLINED:INSUFFICIENT_FUNDS',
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
        status: 'AUTHORIZED',
        paid: false,
        authorized: true,
        capturedCents: null,
      },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado.outcome).toBe('unknown');
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerChargeId: 'CHAR_9',
        }) as unknown,
      }),
    );
  });

  it('cobranca ja paga nao volta ao provedor', async () => {
    const { service, pagseguro } = buildService({
      charge: { status: 'PAID', paidAt: new Date() },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado).toEqual({ outcome: 'paid', chargeId: 'ch-card' });
    expect(pagseguro.createCardCharge).not.toHaveBeenCalled();
  });

  it('cobranca ja recusada devolve a mesma recusa, sem nova tentativa', async () => {
    const { service, pagseguro } = buildService({
      charge: { status: 'FAILED', settleError: 'CARD_DECLINED:GENERIC' },
    });
    const resultado = await service.chargeReservedCard(CARTAO);
    expect(resultado.outcome).toBe('declined');
    expect(pagseguro.createCardCharge).not.toHaveBeenCalled();
  });

  it('cobranca de Pix nao pode ser cobrada como cartao', async () => {
    const { service } = buildService({ charge: { rail: 'PIX' } });
    await expect(service.chargeReservedCard(CARTAO)).rejects.toThrow(
      'nao e de cartao',
    );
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
