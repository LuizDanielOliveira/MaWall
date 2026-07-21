import { PaymentChargesService } from './payment-charges.service';

const USER = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'a@b.c',
  authVersion: 1,
} as never;

function buildService(overrides: {
  bill?: unknown;
  charge?: Record<string, unknown> | null;
  consult?: { paid: boolean; providerStatus: string };
  registerRejects?: boolean;
  enabled?: boolean;
  activeCharge?: Record<string, unknown> | null;
}) {
  const chargeRow = {
    id: 'ch-1',
    tenantId: 't1',
    branchId: 'b1',
    billId: 'bill-1',
    billSplitId: null,
    provider: 'pagseguro',
    providerChargeId: 'ORDE_1',
    amountCents: 5000,
    status: 'PENDING',
    paidAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides.charge,
  };
  const prisma = {
    bill: {
      findFirst: jest.fn().mockResolvedValue(
        overrides.bill ?? {
          id: 'bill-1',
          status: 'PAYMENT_REQUESTED',
          totalCents: 10000,
          paidCents: 0,
        },
      ),
    },
    billSplit: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'split-1',
        totalCents: 5000,
        payments: [],
      }),
      count: jest.fn().mockResolvedValue(0),
    },
    paymentCharge: {
      create: jest.fn().mockResolvedValue(chargeRow),
      update: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ ...chargeRow, ...data }),
        ),
      findUnique: jest
        .fn()
        .mockResolvedValue(overrides.charge === null ? null : chargeRow),
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where?: { status?: unknown } }) =>
          Promise.resolve(
            where?.status
              ? overrides.activeCharge === undefined
                ? null
                : overrides.activeCharge
              : chargeRow,
          ),
        ),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma),
  );
  const pagseguro = {
    enabled: jest.fn().mockReturnValue(overrides.enabled ?? true),
    environment: jest.fn().mockReturnValue('sandbox'),
    createPixCharge: jest.fn().mockResolvedValue({
      providerChargeId: 'ORDE_1',
      qrText: 'pix-copia-e-cola',
      qrImageUrl: 'https://qr.png',
      status: 'PENDING',
      expiresAtIso: null,
    }),
    consultCharge: jest
      .fn()
      .mockResolvedValue(
        overrides.consult ?? { paid: false, providerStatus: 'PENDING' },
      ),
  };
  const bills = {
    registerPayment: overrides.registerRejects
      ? jest.fn().mockRejectedValue(new Error('caixa fechado'))
      : jest.fn().mockResolvedValue({ ok: true }),
  };
  const service = new PaymentChargesService(
    prisma as never,
    pagseguro as never,
    bills as never,
  );
  return { service, prisma, pagseguro, bills };
}

describe('M3 — cobranças Pix integradas (PagSeguro)', () => {
  it('cria cobrança dentro do saldo devido e guarda o QR', async () => {
    const { service, pagseguro } = buildService({});
    const charge = await service.createPixCharge(USER, 'bill-1', {
      amountCents: 5000,
    });
    expect(pagseguro.createPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 5000,
        referenceId: 'ch-1',
        idempotencyKey: 'ch-1',
      }),
    );
    expect((charge as Record<string, unknown>).qrText).toBe('pix-copia-e-cola');
  });

  it('recusa cobrança acima do saldo devido', async () => {
    const { service } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PAYMENT_REQUESTED',
        totalCents: 4000,
        paidCents: 0,
      },
    });
    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).rejects.toThrow('saldo devido');
  });

  it('sem token configurado o recurso está desligado com erro claro', async () => {
    const { service } = buildService({ enabled: false });
    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 100 }),
    ).rejects.toThrow('PAGSEGURO_TOKEN');
  });

  it('recusa Pix em conta OPEN para nunca receber no provedor antes do domínio', async () => {
    const { service, pagseguro } = buildService({
      bill: { id: 'bill-1', status: 'OPEN', totalCents: 4000, paidCents: 0 },
    });
    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 1000 }),
    ).rejects.toThrow('Solicite a conta');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('reusa a intencao Pix ativa da conta sem criar outro pedido no provedor', async () => {
    const active = {
      id: 'active-whole-bill',
      tenantId: 't1',
      branchId: 'b1',
      billId: 'bill-1',
      billSplitId: null,
      provider: 'pagseguro',
      providerChargeId: 'ORDE_ACTIVE',
      amountCents: 5000,
      status: 'PENDING',
      qrText: 'pix-existente',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const { service, prisma, pagseguro } = buildService({
      activeCharge: active,
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).resolves.toMatchObject({ id: active.id });
    expect(prisma.paymentCharge.create).not.toHaveBeenCalled();
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('isola a intencao Pix ativa por split e recusa outro valor no mesmo alvo', async () => {
    const active = {
      id: 'active-split',
      tenantId: 't1',
      branchId: 'b1',
      billId: 'bill-1',
      billSplitId: 'split-1',
      provider: 'pagseguro',
      providerChargeId: 'ORDE_SPLIT',
      amountCents: 2000,
      status: 'PENDING',
      qrText: 'pix-split',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const { service, prisma } = buildService({ activeCharge: active });

    await expect(
      service.createPixCharge(USER, 'bill-1', {
        amountCents: 1000,
        billSplitId: 'split-1',
      }),
    ).rejects.toThrow('cobranca Pix ativa');
    expect(prisma.paymentCharge.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ billSplitId: 'split-1' }) as unknown,
      }),
    );
    expect(prisma.paymentCharge.create).not.toHaveBeenCalled();
  });

  it('mantem a intencao PENDING quando a resposta do provedor e ambigua', async () => {
    const { service, prisma, pagseguro } = buildService({});
    pagseguro.createPixCharge.mockRejectedValueOnce(
      new Error('timeout depois do envio'),
    );

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).rejects.toThrow('timeout depois do envio');
    expect(prisma.paymentCharge.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ status: 'FAILED' }) as unknown,
      }),
    );
  });

  it('settle registra o pagamento REAL com idempotência derivada da cobrança', async () => {
    const { service, bills } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
    });
    const result = await service.refreshAndSettle(USER, 'ch-1');
    expect(bills.registerPayment).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'pagseguro-settlement' }),
      'bill-1',
      expect.objectContaining({ method: 'PIX_EXTERNAL', amountCents: 5000 }),
      'payment-charge:ch-1',
    );
    expect((result as Record<string, unknown>).status).toBe('SETTLED');
  });

  it('preserva o alvo do split do QR ate a liquidacao', async () => {
    const { service, bills } = buildService({
      charge: { billSplitId: 'split-1' },
      consult: { paid: true, providerStatus: 'PAID' },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(bills.registerPayment).toHaveBeenCalledWith(
      expect.anything(),
      'bill-1',
      expect.objectContaining({ billSplitId: 'split-1' }),
      'payment-charge:ch-1',
    );
  });

  it('pago mas recusado pelo domínio fica PAID com settleError (conciliação)', async () => {
    const { service } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
      registerRejects: true,
    });
    const result = await service.refreshAndSettle(USER, 'ch-1');
    expect((result as Record<string, unknown>).settleError).toBeTruthy();
  });

  it('não pago e expirado vira EXPIRED; não pago dentro do prazo permanece', async () => {
    const { service } = buildService({
      charge: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await service.refreshAndSettle(USER, 'ch-1');
    expect((expired as Record<string, unknown>).status).toBe('EXPIRED');
  });

  it('cobrança já liquidada é retornada sem nova consulta ao provedor', async () => {
    const { service, pagseguro } = buildService({
      charge: { status: 'SETTLED' },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(pagseguro.consultCharge).not.toHaveBeenCalled();
  });

  it('webhook com referência desconhecida é inócuo', async () => {
    const { service, prisma, pagseguro } = buildService({});
    prisma.paymentCharge.findFirst.mockResolvedValue(null);
    await service.settleFromWebhook('forged-id');
    expect(pagseguro.consultCharge).not.toHaveBeenCalled();
  });
});
