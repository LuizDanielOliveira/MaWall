import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  Prisma,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import { PAYMENT_CHARGE_DISPUTED } from '../operational-alerts/alert.constants';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { PaymentChargesService } from './payment-charges.service';
import type {
  PixOnlineChargeStatus,
  PixOnlineProvider,
  PixOnlineProviderRegistry,
} from './pix-online-provider.port';

jest.setTimeout(90_000);

const VALOR = 5_000;
/** A conta do lojista como o Mercado Pago a nomeia (`user_id` no aviso). */
const CONTA = '516844801';
/** O id do PAGAMENTO no provedor — o unico que a cobranca sabe encontrar. */
const PAGAMENTO = 'MP_1';

/**
 * O TOPICO DE CHARGEBACKS CONTRA POSTGRES REAL — e por que `it`, e nao `ti`.
 *
 * O DEFEITO QUE ESTE ARQUIVO PEGA. `settleFromChargebackNotice` resolvia a
 * conta apontada pelo aviso num escopo de sistema e, dali em diante, consultava
 * o registry (`paymentProviderAccount`) e `paymentCharge.findMany` SEM abrir
 * TenantScope. Os dois modelos sao tenant-scoped, e o guard
 * (`tenant-guard.extension.ts`) recusa a consulta com `TenantScopeRequiredError`
 * em qualquer modo que nao seja `off` — o padrao fora de producao e `enforce`,
 * e producao exige `canary|enforce`. O erro caia no catch generico, virava
 * RETRY, o controller respondia 503 e o Mercado Pago reentregava o topico ate
 * desistir. Nenhuma cobranca convergia por esse caminho.
 *
 * `chargeback-e-disputa.spec.ts` nao pegava porque o prisma dublado dele nao
 * tem guard. Este arquivo usa o `PrismaService` real, com o guard ligado, e
 * chama o servico CRU — sem `runInTenant` —, que e exatamente o que o
 * controller do webhook entrega em producao (a rota e publica; quem autentica
 * e a assinatura HMAC, nao uma sessao). Semeadura e leituras entram sob escopo
 * explicito, porque elas TEM dono.
 */
describe('Topico de chargebacks do Mercado Pago contra Postgres (sem sessao, guard real)', () => {
  let prisma: PrismaService;
  let bills: BillsService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(databaseConfigService(databaseUrl));
    await prisma.onModuleInit();
    const deps = serviceDeps();
    bills = new BillsService(
      prisma,
      deps.audit,
      deps.realtime,
      deps.settings,
      deps.stock,
      deps.wallet,
      NOOP_DOMAIN_EVENTS,
      new IdempotencyService(prisma),
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Tenant do chargeback',
        slug: `chargeback-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await prisma.paymentReversal.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.refundIntent.deleteMany({ where: { tenantId } });
      await prisma.paymentCharge.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.paymentProviderAccount.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  /** Filial com conta ACTIVE no Mercado Pago e uma conta de mesa pedindo pagamento. */
  async function semearFilialComConta() {
    return harness.runInTenant(tenantId, async () => {
      const fixture = await seedOccupiedTable(prisma, tenantId);
      await prisma.paymentProviderAccount.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          provider: 'mercadopago',
          status: 'ACTIVE',
          externalAccountRef: CONTA,
          credentialRef: 'scoped:v1:0000000000000000:credencial-de-fixture',
          environment: 'sandbox',
          authorizedAt: new Date(),
          createdBy: 'seed',
        },
      });
      const user = actor(tenantId, fixture.branchId);
      const requested = await bills.requestPayment(user, fixture.billId, {});
      expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
      return { ...fixture, user };
    });
  }

  function montaServico(
    registry: PixOnlineProviderRegistry,
    alerts: ReturnType<typeof alertasDuble>,
  ) {
    const pagseguro = {
      enabled: () => false,
      environment: () => 'sandbox' as const,
      consultCharge: jest.fn(),
    };
    return new PaymentChargesService(
      prisma,
      pagseguro as never,
      bills,
      harness.tenantContext,
      undefined,
      registry,
      undefined,
      undefined,
      undefined,
      alerts as never,
    );
  }

  function linha(chargeId: string) {
    return harness.runInTenant(tenantId, () =>
      prisma.paymentCharge.findFirstOrThrow({
        where: { tenantId, id: chargeId },
      }),
    );
  }

  function reversoes(chargeId: string) {
    return harness.runInTenant(tenantId, () =>
      prisma.paymentReversal.findMany({
        where: {
          tenantId,
          idempotencyKey: `payment-charge-chargeback:${chargeId}`,
        },
      }),
    );
  }

  function pagamentosDaConta(billId: string) {
    return harness.runInTenant(tenantId, () =>
      prisma.externalPaymentRecord.findMany({ where: { tenantId, billId } }),
    );
  }

  it('conta apontada -> filial -> chargeback -> pagamento: a cobranca liquidada vira CHARGED_BACK com o razao revertido, e a reentrega e um replay', async () => {
    const fixture = await semearFilialComConta();
    const { registry, consultCharge, findChargeback } = provedorMercadoPago([
      APROVADO,
      CHARGEBACK,
    ]);
    const alerts = alertasDuble();
    const charges = montaServico(registry, alerts);

    const cobranca = await harness.runInTenant(tenantId, () =>
      charges.createPixCharge(fixture.user, fixture.billId, {
        amountCents: VALOR,
      }),
    );
    expect(cobranca.providerChargeId).toBe(PAGAMENTO);

    // O topico `payment` liquida — tambem sem sessao, como em producao.
    await expect(
      charges.settleFromWebhook(PAGAMENTO, 'mercadopago'),
    ).resolves.toBe('OK');
    expect(await linha(cobranca.id)).toMatchObject({ status: 'SETTLED' });
    expect(await pagamentosDaConta(fixture.billId)).toHaveLength(1);

    // O topico de chargebacks, CRU. Antes da correcao (02/09/2026): RETRY,
    // com `TenantScopeRequiredError` no log e nada mudando no banco.
    await expect(
      charges.settleFromChargebackNotice('cb-1', 'mercadopago', CONTA),
    ).resolves.toBe('OK');
    expect(findChargeback).toHaveBeenCalledWith('cb-1');
    expect(consultCharge).toHaveBeenLastCalledWith(PAGAMENTO);

    const depois = await linha(cobranca.id);
    expect(depois).toMatchObject({
      status: 'CHARGED_BACK',
      settleError: null,
      disputeDetail: 'charged_back',
    });
    expect(depois.chargedBackAt).not.toBeNull();
    expect(depois.disputedAt).not.toBeNull();

    const reversao = await reversoes(cobranca.id);
    expect(reversao).toHaveLength(1);
    expect(reversao[0]).toMatchObject({
      billId: fixture.billId,
      kind: 'REFUND',
      amountCents: VALOR,
      providerReference: PAGAMENTO,
    });

    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    expect(alerts.createOrUpdate.mock.calls[0][0]).toMatchObject({
      tenantId,
      branchId: fixture.branchId,
      type: PAYMENT_CHARGE_DISPUTED,
      entity: 'PaymentCharge',
      entityId: cobranca.id,
      metadata: { dispute: 'CHARGEBACK', ledgerReversed: true },
    });

    // A reentrega do mesmo aviso nao consulta o pagamento de novo nem move
    // dinheiro duas vezes: CHARGED_BACK e terminal e o marcador esta limpo.
    const consultasAntes = consultCharge.mock.calls.length;
    await expect(
      charges.settleFromChargebackNotice('cb-1', 'mercadopago', CONTA),
    ).resolves.toBe('OK');
    expect(consultCharge).toHaveBeenCalledTimes(consultasAntes);
    expect(await reversoes(cobranca.id)).toHaveLength(1);
    expect(await linha(cobranca.id)).toMatchObject({ status: 'CHARGED_BACK' });
  });

  it('chargeback que aponta um pagamento que nao e desta filial: consulta o chargeback, nao acha cobranca e responde OK (nao RETRY)', async () => {
    await semearFilialComConta();
    const { registry, consultCharge, findChargeback } = provedorMercadoPago(
      [APROVADO],
      { paymentIds: ['MP_DE_OUTRA_FILIAL'] },
    );
    const charges = montaServico(registry, alertasDuble());

    // A busca da cobranca roda no escopo da filial dona da conta. Antes da
    // correcao ela rodava sem escopo, o guard recusava e a resposta era
    // RETRY — 503 para o provedor, para sempre.
    await expect(
      charges.settleFromChargebackNotice('cb-2', 'mercadopago', CONTA),
    ).resolves.toBe('OK');
    expect(findChargeback).toHaveBeenCalledWith('cb-2');
    expect(consultCharge).not.toHaveBeenCalled();
  });

  async function abrirDisputa(roteiro: PixOnlineChargeStatus[]) {
    const fixture = await semearFilialComConta();
    const provider = provedorMercadoPago([APROVADO, MEDIACAO, ...roteiro]);
    const alerts = alertasDuble();
    const charges = montaServico(provider.registry, alerts);
    const charge = await harness.runInTenant(tenantId, () =>
      charges.createPixCharge(fixture.user, fixture.billId, {
        amountCents: VALOR,
      }),
    );
    await charges.settleFromWebhook(PAGAMENTO, 'mercadopago');
    await charges.settleFromWebhook(PAGAMENTO, 'mercadopago');
    expect(await linha(charge.id)).toMatchObject({ status: 'DISPUTED' });
    return { fixture, charge, charges, alerts, ...provider };
  }

  it('recupera disputa ganha sem callback final e nao reconsulta pagamentos liquidados no ciclo seguinte', async () => {
    const { fixture, charge, charges, consultCharge, alerts } =
      await abrirDisputa([APROVADO]);
    const options = {
      scope: { tenantId, branchId: fixture.branchId },
      graceMs: 0,
      now: new Date(Date.now() + 1000),
    };
    const result = await charges.reconcileStuckCharges(options);
    expect(result).toMatchObject({ scanned: 1, settled: 1, failed: 0 });
    expect(await linha(charge.id)).toMatchObject({ status: 'SETTLED' });
    expect(await pagamentosDaConta(fixture.billId)).toHaveLength(1);
    expect(await reversoes(charge.id)).toHaveLength(0);
    expect(alerts.resolveByReference).toHaveBeenCalled();
    expect((await charges.reconcileStuckCharges(options)).scanned).toBe(0);
    expect(consultCharge).toHaveBeenCalledTimes(3);
  });

  it('recupera chargeback sem callback final e o replay nao duplica a reversao', async () => {
    const { fixture, charge, charges, consultCharge } = await abrirDisputa([
      CHARGEBACK,
    ]);
    const options = {
      scope: { tenantId, branchId: fixture.branchId },
      graceMs: 0,
      now: new Date(Date.now() + 1000),
    };
    expect(await charges.reconcileStuckCharges(options)).toMatchObject({
      scanned: 1,
      settled: 1,
      failed: 0,
    });
    expect(await linha(charge.id)).toMatchObject({
      status: 'CHARGED_BACK',
      settleError: null,
    });
    expect(await reversoes(charge.id)).toHaveLength(1);
    await charges.settleFromWebhook(PAGAMENTO, 'mercadopago');
    expect(await reversoes(charge.id)).toHaveLength(1);
    expect((await charges.reconcileStuckCharges(options)).scanned).toBe(0);
    expect(consultCharge).toHaveBeenCalledTimes(3);
  });

  it('mantem disputa aberta quando o provedor nao decidiu, sem afirmar liquidacao ou movimentar dinheiro', async () => {
    const { fixture, charge, charges } = await abrirDisputa([MEDIACAO]);
    expect(
      await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        graceMs: 0,
        now: new Date(Date.now() + 1000),
      }),
    ).toMatchObject({ scanned: 1, requiresManual: 1, settled: 0, failed: 0 });
    expect(await linha(charge.id)).toMatchObject({ status: 'DISPUTED' });
    expect(await pagamentosDaConta(fixture.billId)).toHaveLength(1);
    expect(await reversoes(charge.id)).toHaveLength(0);
  });

  it('falha de transporte preserva a disputa e a proxima execucao consegue recupera-la', async () => {
    const { fixture, charge, charges, consultCharge } = await abrirDisputa([
      APROVADO,
    ]);
    const options = {
      scope: { tenantId, branchId: fixture.branchId },
      graceMs: 0,
      now: new Date(Date.now() + 1000),
    };
    consultCharge.mockRejectedValueOnce(new Error('provider unavailable'));
    expect(await charges.reconcileStuckCharges(options)).toMatchObject({
      scanned: 1,
      settled: 0,
      failed: 1,
    });
    expect(await linha(charge.id)).toMatchObject({ status: 'DISPUTED' });
    expect(await reversoes(charge.id)).toHaveLength(0);
    expect(await charges.reconcileStuckCharges(options)).toMatchObject({
      scanned: 1,
      settled: 1,
      failed: 0,
    });
    expect(await pagamentosDaConta(fixture.billId)).toHaveLength(1);
  });

  it('uma disputa ainda aberta nao monopoliza o lote e bloqueia a consulta da proxima', async () => {
    const { fixture, charge, charges, consultCharge } = await abrirDisputa([
      MEDIACAO,
    ]);
    await harness.runInTenant(tenantId, async () => {
      const original = await linha(charge.id);
      expect(original).toMatchObject({
        rail: 'PIX',
        terminalOrderPayload: null,
      });
      await prisma.paymentCharge.update({
        where: { id: charge.id },
        data: { updatedAt: new Date(Date.now() - 120_000) },
      });
      await prisma.paymentCharge.create({
        data: {
          ...original,
          id: randomUUID(),
          providerChargeId: 'MP_SECOND',
          // Pix has no Orders snapshot. A read null must remain SQL NULL;
          // spreading it unchanged writes JSON null, forbidden by the CHECK.
          terminalOrderPayload: Prisma.DbNull,
          updatedAt: new Date(Date.now() - 90_000),
        },
      });
    });
    const options = {
      scope: { tenantId, branchId: fixture.branchId },
      limit: 1,
    };
    expect(await charges.reconcileStuckCharges(options)).toMatchObject({
      scanned: 1,
      requiresManual: 1,
      failed: 0,
    });
    expect(consultCharge).toHaveBeenLastCalledWith(PAGAMENTO);
    expect(await charges.reconcileStuckCharges(options)).toMatchObject({
      scanned: 1,
      requiresManual: 1,
      failed: 0,
    });
    expect(consultCharge).toHaveBeenLastCalledWith('MP_SECOND');
    expect(await pagamentosDaConta(fixture.billId)).toHaveLength(1);
    expect(await reversoes(charge.id)).toHaveLength(0);
  });

  it('conta que nenhuma filial vinculou: nada e consultado e a resposta e OK', async () => {
    await semearFilialComConta();
    const { registry, consultCharge, findChargeback } = provedorMercadoPago([
      APROVADO,
    ]);
    const charges = montaServico(registry, alertasDuble());

    await expect(
      charges.settleFromChargebackNotice('cb-3', 'mercadopago', '999'),
    ).resolves.toBe('OK');
    expect(findChargeback).not.toHaveBeenCalled();
    expect(consultCharge).not.toHaveBeenCalled();
  });
});

const APROVADO: PixOnlineChargeStatus = {
  providerChargeId: PAGAMENTO,
  paid: true,
  providerStatus: 'approved',
  dispute: null,
  refundableChargeId: PAGAMENTO,
  refundedChargeId: null,
  refundedCents: 0,
  authorizedChargeId: null,
  paidCents: VALOR,
  feeCents: 199,
  settlementDateIso: null,
};

const CHARGEBACK: PixOnlineChargeStatus = {
  ...APROVADO,
  paid: false,
  providerStatus: 'charged_back',
  dispute: 'CHARGEBACK',
  refundedChargeId: PAGAMENTO,
  refundedCents: VALOR,
  paidCents: null,
  feeCents: null,
};

const MEDIACAO: PixOnlineChargeStatus = {
  ...APROVADO,
  paid: false,
  providerStatus: 'in_mediation',
  dispute: 'MEDIATION',
  paidCents: null,
};

/**
 * O provedor do Mercado Pago DUBLADO, ja amarrado a conta da filial: emite o
 * QR com id fixo, responde a consulta pelo roteiro (a ultima resposta se
 * repete) e traduz o chargeback nos pagamentos que o spec mandar.
 */
function provedorMercadoPago(
  roteiro: PixOnlineChargeStatus[],
  chargeback: { paymentIds: string[] } = { paymentIds: [PAGAMENTO] },
) {
  const consultas = [...roteiro];
  const consultCharge = jest.fn(
    (providerChargeId: string): Promise<PixOnlineChargeStatus> => {
      const proxima =
        consultas.length > 1 ? (consultas.shift() as never) : consultas[0];
      return Promise.resolve({ ...proxima, providerChargeId });
    },
  );
  const findChargeback = jest.fn((chargebackId: string) =>
    Promise.resolve({ chargebackId, paymentIds: chargeback.paymentIds }),
  );
  const provedor: PixOnlineProvider = {
    provider: 'mercadopago',
    environment: 'sandbox',
    accountRef: CONTA,
    createPixCharge: (input) =>
      Promise.resolve({
        providerChargeId: PAGAMENTO,
        qrText: '00020126580014br.gov.bcb.pix0136fixture',
        qrImageUrl: null,
        status: 'pending',
        expiresAtIso: input.expiresAtIso,
        accountRef: CONTA,
      }),
    consultCharge,
    refundPixCharge: () =>
      Promise.reject(new Error('este spec nao estorna no provedor')),
    findChargeback,
  };
  const registry: PixOnlineProviderRegistry = {
    for: () => Promise.resolve(provedor),
    availableFor: () => Promise.resolve(true),
  };
  return { provedor, registry, consultCharge, findChargeback };
}

function alertasDuble() {
  return {
    createOrUpdate: jest.fn<
      Promise<{ id: string }>,
      [
        {
          tenantId: string;
          branchId: string;
          type: string;
          entity: string;
          entityId: string;
          metadata: Record<string, unknown>;
        },
      ]
    >(() => Promise.resolve({ id: 'alerta-1' })),
    resolveByReference: jest.fn().mockResolvedValue(0),
  };
}

async function seedOccupiedTable(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `chargeback-branch-${randomUUID()}`,
    },
  });
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId,
      code: `M-${randomUUID().slice(0, 8)}`,
      capacity: 4,
      status: TableStatus.OCCUPIED,
    },
  });
  await prisma.tableSession.create({
    data: {
      id: tableSessionId,
      tenantId,
      branchId,
      tableId,
      status: TableSessionStatus.OPEN,
      openedBy: 'integration-actor',
    },
  });
  await prisma.restaurantTable.update({
    where: { id: tableId },
    data: { currentSessionId: tableSessionId },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      tableSessionId,
      status: BillStatus.OPEN,
      subtotalCents: VALOR,
      totalCents: VALOR,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Rodada unica',
      quantity: 1,
      unitPriceCents: VALOR,
      totalCents: VALOR,
    },
  });

  return { tenantId, branchId, tableId, tableSessionId, billId };
}

function serviceDeps() {
  const settingsState = {
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
    blockBillRequestWithPendingProduction: false,
    allowCourtesy: false,
    requireCourtesyReason: true,
    requireOpenCashRegisterForPayments: false,
    allowPartialPayments: true,
    allowOverpayment: false,
    allowDiscounts: true,
    requireDiscountReason: false,
    defaultDiscountLimitPercent: 100,
    serviceFeePercent: 0,
    requireCancelReason: false,
    allowCancelSentOrderBeforePreparation: true,
  };
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...settingsState })),
    getBranchSettings: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...settingsState })),
    getRegionalization: jest.fn((user: JwtPayload) =>
      Promise.resolve({
        tenantId: user.tenantId,
        branchId: user.branchId,
        timeZone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      }),
    ),
  } as unknown as SettingsService;
  const stock = {
    consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
  } as unknown as StockService;
  const wallet = {
    holdWithin: jest.fn().mockResolvedValue(undefined),
    lockEntryForCompensation: jest.fn().mockResolvedValue(undefined),
  } as unknown as CashWalletService;
  return { audit, realtime, settings, stock, wallet };
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'garcom@mawall.invalid',
    authVersion: 1,
  };
}

function databaseConfigService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 12;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
