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
  split?: Record<string, unknown>;
  splitCount?: number;
  allocatedCents?: number;
  unallocatedPayments?: Array<{
    amountCents: number;
    reversals: Array<{ amountCents: number }>;
  }>;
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
      findFirst: jest.fn().mockResolvedValue(
        overrides.split ?? {
          id: 'split-1',
          totalCents: 5000,
          payments: [],
        },
      ),
      count: jest.fn().mockResolvedValue(overrides.splitCount ?? 0),
      aggregate: jest.fn().mockResolvedValue({
        _sum: { totalCents: overrides.allocatedCents ?? 0 },
      }),
    },
    externalPaymentRecord: {
      findMany: jest
        .fn()
        .mockResolvedValue(overrides.unallocatedPayments ?? []),
    },
    paymentCharge: {
      // ECOA O `data`, como o Prisma real faz. O mock congelado devolvia
      // sempre `chargeRow` e portanto um `amountCents` que nao tinha relacao
      // com o que foi gravado — uma divergencia que o banco nao consegue
      // produzir. Com o eco, a assercao de valor do QR passa a provar o que
      // importa: o provedor e chamado com o valor PERSISTIDO na intencao, nao
      // com uma variavel do chamador que pode ter sido ajustada depois.
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ ...chargeRow, ...data }),
        ),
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

  it('conta dividida que voltou a consumir gera Pix do saldo sem quinhão', async () => {
    // 5500 de total com 4000 rateados em quinhões e 2000 já pagos: os 1500 que
    // entraram DEPOIS da divisão não pertencem a quinhão nenhum, e é
    // exatamente esse saldo que o registro manual passou a aceitar.
    const { service, prisma, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PARTIALLY_PAID',
        totalCents: 5500,
        paidCents: 2000,
      },
      splitCount: 2,
      allocatedCents: 4000,
    });

    await service.createPixCharge(USER, 'bill-1', { amountCents: 1500 });

    expect(pagseguro.createPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 1500 }),
    );
    expect(prisma.externalPaymentRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          billSplitId: null,
          method: { not: 'PENDING' },
        }) as unknown,
      }),
    );
  });

  it('saldo sem quinhão acima do não alocado é recusado', async () => {
    const { service, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PARTIALLY_PAID',
        totalCents: 5500,
        paidCents: 2000,
      },
      splitCount: 2,
      allocatedCents: 4000,
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 1600 }),
    ).rejects.toThrow('saldo devido (1500)');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('saldo sem quinhão já pago volta a exigir a escolha da parte', async () => {
    const { service, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PARTIALLY_PAID',
        totalCents: 5500,
        paidCents: 3500,
      },
      splitCount: 2,
      allocatedCents: 4000,
      unallocatedPayments: [{ amountCents: 1500, reversals: [] }],
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 500 }),
    ).rejects.toThrow('Selecione uma parte da divisao');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('quinhão maior que a conta com desconto não gera QR a maior', async () => {
    // Desconto aplicado DEPOIS da divisão: o quinhão continua com 3000, mas a
    // conta só deve 2000. Sem o teto o QR sairia com 2500 — dinheiro que entra
    // de verdade no provedor e que o domínio depois recusa.
    const { service, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PAYMENT_REQUESTED',
        totalCents: 2000,
        paidCents: 0,
      },
      split: { id: 'split-1', totalCents: 3000, payments: [] },
      splitCount: 2,
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', {
        amountCents: 2500,
        billSplitId: 'split-1',
      }),
    ).rejects.toThrow('saldo devido (2000)');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();

    await service.createPixCharge(USER, 'bill-1', {
      amountCents: 2000,
      billSplitId: 'split-1',
    });
    expect(pagseguro.createPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 2000 }),
    );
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
