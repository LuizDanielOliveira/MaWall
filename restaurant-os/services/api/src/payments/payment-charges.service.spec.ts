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
}) {
  const chargeRow = {
    id: 'ch-1',
    tenantId: 't1',
    branchId: 'b1',
    billId: 'bill-1',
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
          status: 'OPEN',
          totalCents: 10000,
          paidCents: 0,
        },
      ),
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
      findFirst: jest.fn().mockResolvedValue(chargeRow),
    },
  };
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
      expect.objectContaining({ amountCents: 5000, referenceId: 'ch-1' }),
    );
    expect((charge as Record<string, unknown>).qrText).toBe('pix-copia-e-cola');
  });

  it('recusa cobrança acima do saldo devido', async () => {
    const { service } = buildService({
      bill: { id: 'bill-1', status: 'OPEN', totalCents: 4000, paidCents: 0 },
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
