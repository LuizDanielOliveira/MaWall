import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  CashMovementType,
  CashRegisterStatus,
  PaymentMethod,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import type { MfaService } from '../auth/mfa.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CashRegistersController } from './cash-registers.controller';
import { CashRegistersService } from './cash-registers.service';
import { CashWalletService } from './cash-wallet.service';

jest.setTimeout(60_000);

const OPENING_CENTS = 20_000;
const ADJUSTMENT_CENTS = 1_500;
const PAYMENT_CENTS = 4_000;

/**
 * O AJUSTE QUE REDUZ O ESPERADO — ESCRITO NO BANCO DE VERDADE.
 *
 * "Reduzir esperado" e a opcao que o dialogo de caixa oferece quando a
 * conferencia da gaveta aponta dinheiro a MENOS do que o sistema calculou.
 * `CashRegistersService.createMovement` atende a ela gravando `amountCents`
 * NEGATIVO, e de 12/08/2026 ate 15/08/2026 essa escrita morreu em erro cru do
 * PostgreSQL: a migracao `20260812044000_money01_money_constraints_expand`
 * pediu `amountCents BETWEEN 1 AND 100000000` para TODO tipo de movimento.
 *
 * O defeito atravessou tres dias de suite verde porque NENHUM teste jamais
 * escreveu um ADJUSTMENT no banco: os specs de ajuste que existiam testavam
 * QUEM pode ajustar (autoridade), nunca o que acontece com a linha. Uma prova
 * que so mede permissao passa igual com a escrita quebrada.
 *
 * Por isso este arquivo escreve. Cada caso aqui atravessa a rota real e depois
 * LE a linha gravada, e o caso do banco exercita a checagem diretamente para
 * afirmar que a correcao ficou mais ESTRITA (zero e proibido no ajuste, e
 * negativo continua proibido em sangria, entrada, saida, abertura e
 * fechamento) em vez de simplesmente afrouxada.
 *
 * ------------------------------------------------------------------------
 * 26/08/2026 — A MESMA FAMILIA DE DEFEITO, A SEGUNDA VEZ.
 *
 * O conserto de 15/08 leu UMA porta de escrita (o ajuste) e derivou a regra do
 * banco dela. As outras duas continuaram divergindo em silencio:
 * `OpenCashRegisterDto.openingAmountCents` e
 * `CloseCashRegisterDto.countedCashCents` declaram `@Min(0)` e gravam o numero
 * direto na coluna, enquanto o banco exigia `>= 1` para os dois tipos. Abrir o
 * caixa sem troco e fechar a gaveta vazia — dia so no cartao, ou sangria de
 * tudo antes de fechar — morriam em erro cru do PostgreSQL desde 12/08/2026.
 *
 * NENHUM TESTE VIU, e o motivo e o mesmo de antes: todo caso deste arquivo
 * abria o caixa com `OPENING_CENTS = 20_000`. A suite escolhia sempre o valor
 * que a regra sabia aceitar. Quem encontrou foi o relatorio de divida MONEY-01
 * rodado contra a PRODUCAO, que achou 9 linhas `OPENING` zeradas — anteriores a
 * restricao, e por isso vivas — que a validacao de 20260826140000 abortaria.
 *
 * A correcao e `20260826135000_money01_caixa_zerado`, e os dois casos no fim
 * deste arquivo sao a prova dela: um atravessa as rotas reais de abertura e
 * fechamento com zero, o outro exercita a checagem no banco para afirmar que o
 * zero abriu SO para abertura e fechamento, e para mais nada.
 */
describe('CashMovement money01: o valor que a gaveta aceita, no banco de verdade', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let controller: CashRegistersController;
  let settings: Record<string, unknown>;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    settings = defaultSettings();
    controller = cashRegistersController(prisma, () => settings);
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Cash adjustment tenant',
        slug: `cash-adjustment-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.cashMethodReconciliation.deleteMany({
        where: { tenantId },
      });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.cashMovement.deleteMany({ where: { tenantId } });
      await prismaControl.cashRegister.deleteMany({ where: { tenantId } });
      await prismaControl.billItem.deleteMany({ where: { tenantId } });
      await prismaControl.bill.deleteMany({ where: { tenantId } });
      await prismaControl.order.deleteMany({ where: { tenantId } });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti('grava o ajuste com sinal e reduz o esperado da gaveta', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    const key = `cash-adjust-out-${randomUUID()}`;
    const ajuste = {
      type: CashMovementType.ADJUSTMENT,
      amountCents: ADJUSTMENT_CENTS,
      adjustmentDirection: 'OUT' as const,
      reason: 'Conferencia da gaveta apontou nota a menos',
    };

    const adjusted = await controller.createMovement(
      user,
      opened.cashRegister.id,
      ajuste,
      key,
    );
    const replay = await controller.createMovement(
      user,
      opened.cashRegister.id,
      ajuste,
      key,
    );

    // O CORPO da requisicao continua positivo: quem carrega o sinal e a
    // direcao, e quem o aplica ao valor gravado e o dominio.
    expect(ajuste.amountCents).toBe(ADJUSTMENT_CENTS);
    expect(adjusted.cash.adjustmentsCents).toBe(-ADJUSTMENT_CENTS);
    expect(adjusted.cash.expectedCashCents).toBe(
      OPENING_CENTS - ADJUSTMENT_CENTS,
    );
    expect(replay.cash.expectedCashCents).toBe(
      OPENING_CENTS - ADJUSTMENT_CENTS,
    );

    const stored = await prismaControl.cashMovement.findMany({
      where: { tenantId, branchId, type: CashMovementType.ADJUSTMENT },
      select: { amountCents: true, reason: true },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0].amountCents).toBe(-ADJUSTMENT_CENTS);
  });

  ti('fecha a gaveta batendo com o esperado ja reduzido', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    await controller.createMovement(
      user,
      opened.cashRegister.id,
      {
        type: CashMovementType.ADJUSTMENT,
        amountCents: ADJUSTMENT_CENTS,
        adjustmentDirection: 'OUT' as const,
        reason: 'Conferencia da gaveta apontou nota a menos',
      },
      `cash-adjust-out-${randomUUID()}`,
    );

    // Contar EXATAMENTE o esperado reduzido tem que dar diferenca zero. Se o
    // ajuste negativo nao entrasse na conta, este fechamento acusaria falta de
    // 15,00 e ainda exigiria nota de justificativa
    // (`requireCloseNoteOnCashDifference`), que e a forma que o defeito teria
    // de reaparecer disfarcado de "operador contou errado".
    const closed = await controller.close(
      user,
      opened.cashRegister.id,
      { countedCashCents: OPENING_CENTS - ADJUSTMENT_CENTS },
      `cash-close-${randomUUID()}`,
    );

    expect(closed.cashRegister.status).toBe(CashRegisterStatus.CLOSED);
    expect(closed.cash.expectedCashCents).toBe(
      OPENING_CENTS - ADJUSTMENT_CENTS,
    );
    expect(closed.cash.differenceCents).toBe(0);
    const persisted = await prismaControl.cashRegister.findUniqueOrThrow({
      where: { id: opened.cashRegister.id },
      select: { expectedCashCents: true, differenceCents: true },
    });
    expect(persisted.expectedCashCents).toBe(OPENING_CENTS - ADJUSTMENT_CENTS);
    expect(persisted.differenceCents).toBe(0);
  });

  ti(
    'vincular pagamento a caixa fechado nao apaga o ajuste do esperado',
    async () => {
      const branchId = await seedBranch(prismaControl, tenantId);
      const user = actor(tenantId, branchId);
      const opened = await controller.open(
        user,
        { openingAmountCents: OPENING_CENTS },
        `cash-open-${randomUUID()}`,
      );
      await controller.createMovement(
        user,
        opened.cashRegister.id,
        {
          type: CashMovementType.ADJUSTMENT,
          amountCents: ADJUSTMENT_CENTS,
          adjustmentDirection: 'OUT' as const,
          reason: 'Conferencia da gaveta apontou nota a menos',
        },
        `cash-adjust-out-${randomUUID()}`,
      );
      await controller.close(
        user,
        opened.cashRegister.id,
        { countedCashCents: OPENING_CENTS - ADJUSTMENT_CENTS },
        `cash-close-${randomUUID()}`,
      );
      const paymentId = await seedOrphanCashPayment(
        prismaControl,
        tenantId,
        branchId,
      );

      const linked = await controller.linkPayments(
        user,
        opened.cashRegister.id,
        { paymentIds: [paymentId] },
      );

      expect(linked.linked).toBe(1);
      // O recalculo do caixa FECHADO soma os movimentos de novo. Ate
      // 15/08/2026 ele somava entrada, saida e sangria e esquecia o ajuste:
      // vincular um pagamento depois do fechamento fazia o esperado subir
      // sozinho 15,00, sem nenhuma acao de operador por tras.
      const recomputed = await prismaControl.cashRegister.findUniqueOrThrow({
        where: { id: opened.cashRegister.id },
        select: { expectedCashCents: true, differenceCents: true },
      });
      expect(recomputed.expectedCashCents).toBe(
        OPENING_CENTS - ADJUSTMENT_CENTS + PAYMENT_CENTS,
      );
      expect(recomputed.differenceCents).toBe(-PAYMENT_CENTS);
    },
  );

  ti('a checagem do banco so abre o sinal para o ajuste', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    const base = {
      tenantId,
      branchId,
      cashRegisterId: opened.cashRegister.id,
      createdBy: 'integration-actor',
    };

    // Sangria negativa continua recusada: um "menos" ali inverteria o sentido
    // da saida e o esperado SUBIRIA a cada sangria.
    await expect(
      prismaControl.cashMovement.create({
        data: {
          ...base,
          type: CashMovementType.WITHDRAWAL,
          amountCents: -1_000,
          reason: 'Sangria com sinal invertido',
        },
      }),
    ).rejects.toThrow();
    // Ajuste ZERO nao e ajuste: a checagem antiga tambem o recusava, e a nova
    // continua recusando.
    await expect(
      prismaControl.cashMovement.create({
        data: {
          ...base,
          type: CashMovementType.ADJUSTMENT,
          amountCents: 0,
          reason: 'Ajuste de nada',
        },
      }),
    ).rejects.toThrow();
    // Fora da faixa segue fora da faixa, dos dois lados.
    await expect(
      prismaControl.cashMovement.create({
        data: {
          ...base,
          type: CashMovementType.ADJUSTMENT,
          amountCents: -100_000_001,
          reason: 'Ajuste absurdo',
        },
      }),
    ).rejects.toThrow();

    const accepted = await prismaControl.cashMovement.create({
      data: {
        ...base,
        type: CashMovementType.ADJUSTMENT,
        amountCents: -ADJUSTMENT_CENTS,
        reason: 'Ajuste negativo legitimo',
      },
      select: { amountCents: true },
    });
    expect(accepted.amountCents).toBe(-ADJUSTMENT_CENTS);
  });

  /*
   * A GAVETA VAZIA ATRAVESSA AS DUAS ROTAS REAIS.
   *
   * Nao e um caso de borda inventado para exercitar a checagem: e o turno de um
   * dia so no cartao, e o de quem faz sangria de tudo antes de fechar. As duas
   * pontas passam pelo controller de verdade, com idempotencia de verdade, e
   * depois a linha gravada e LIDA — porque o erro que isto cobre era o INSERT
   * morrer, e um teste que so olhasse a resposta HTTP nao distinguiria.
   */
  ti('abre e fecha o caixa zerado pelas rotas reais', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);

    const opened = await controller.open(
      user,
      { openingAmountCents: 0 },
      `cash-open-${randomUUID()}`,
    );
    expect(opened.cashRegister.status).toBe(CashRegisterStatus.OPEN);

    const openingMovement = await prismaControl.cashMovement.findFirstOrThrow({
      where: {
        tenantId,
        cashRegisterId: opened.cashRegister.id,
        type: CashMovementType.OPENING,
      },
      select: { amountCents: true },
    });
    expect(openingMovement.amountCents).toBe(0);

    const closed = await controller.close(
      user,
      opened.cashRegister.id,
      { countedCashCents: 0 },
      `cash-close-${randomUUID()}`,
    );
    expect(closed.cashRegister.status).toBe(CashRegisterStatus.CLOSED);
    // Abriu com zero e fechou com zero: nada entrou, nada saiu, e a gaveta
    // bate. Diferenca diferente de zero aqui seria o esperado tendo sido
    // derivado de outra coisa que nao a soma dos movimentos.
    expect(closed.cash.expectedCashCents).toBe(0);
    expect(closed.cash.differenceCents).toBe(0);

    const closingMovement = await prismaControl.cashMovement.findFirstOrThrow({
      where: {
        tenantId,
        cashRegisterId: opened.cashRegister.id,
        type: CashMovementType.CLOSING,
      },
      select: { amountCents: true },
    });
    expect(closingMovement.amountCents).toBe(0);
  });

  /*
   * O ZERO ABRIU SO ONDE DEVIA.
   *
   * Este caso existe para que a correcao nao possa ser lida como "o banco
   * passou a aceitar zero". Movimentar zero real de dinheiro nao e um evento, e
   * um engano, e `CreateCashMovementDto` continua em `@Min(1)` para IN, OUT e
   * WITHDRAWAL. Se alguem um dia trocar o predicado por um `>= 0` geral, e aqui
   * que a troca para.
   */
  ti('o zero vale para abertura e fechamento, e para mais nada', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    const base = {
      tenantId,
      branchId,
      cashRegisterId: opened.cashRegister.id,
      createdBy: 'integration-actor',
    };

    for (const type of [
      CashMovementType.IN,
      CashMovementType.OUT,
      CashMovementType.WITHDRAWAL,
    ]) {
      await expect(
        prismaControl.cashMovement.create({
          data: { ...base, type, amountCents: 0, reason: `Zero em ${type}` },
        }),
      ).rejects.toThrow();
    }

    // Negativo em abertura e fechamento continua recusado: o zero que a
    // correcao liberou e o piso, nao o comeco de uma faixa com sinal.
    for (const type of [
      CashMovementType.OPENING,
      CashMovementType.CLOSING,
    ]) {
      await expect(
        prismaControl.cashMovement.create({
          data: {
            ...base,
            type,
            amountCents: -1,
            reason: `Negativo em ${type}`,
          },
        }),
      ).rejects.toThrow();
    }
  });
});

async function seedBranch(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `cash-adjustment-branch-${randomUUID()}`,
    },
  });
  return branchId;
}

/** Pagamento em dinheiro sem gaveta: e o que `linkPayments` vai reivindicar. */
async function seedOrphanCashPayment(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
) {
  const orderId = randomUUID();
  const billId = randomUUID();
  const paymentId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `ADJ-${randomUUID().slice(0, 8)}`,
      channel: 'COUNTER',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: PAYMENT_CENTS,
      totalCents: PAYMENT_CENTS,
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      orderId,
      channel: 'COUNTER',
      status: 'PAID',
      subtotalCents: PAYMENT_CENTS,
      totalCents: PAYMENT_CENTS,
      paidCents: PAYMENT_CENTS,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Marmita',
      quantity: 1,
      unitPriceCents: PAYMENT_CENTS,
      totalCents: PAYMENT_CENTS,
    },
  });
  await prisma.externalPaymentRecord.create({
    data: {
      id: paymentId,
      tenantId,
      branchId,
      billId,
      method: PaymentMethod.CASH,
      amountCents: PAYMENT_CENTS,
      tenderedCents: PAYMENT_CENTS,
      createdBy: 'integration-actor',
    },
  });
  return paymentId;
}

function defaultSettings(): Record<string, unknown> {
  return {
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
    blockCashCloseWithPendingBills: false,
    requireCloseNoteOnCashDifference: true,
    allowCashRegisterReopen: true,
  };
}

function cashRegistersController(
  prisma: PrismaService,
  currentSettings: () => Record<string, unknown>,
) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    getEffectiveSettings: jest.fn(() => Promise.resolve(currentSettings())),
    getBranchSettings: jest.fn(() => Promise.resolve(currentSettings())),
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
  const alerts = {
    createOrUpdate: jest.fn().mockResolvedValue(undefined),
  } as unknown as OperationalAlertsService;
  const idempotency = new IdempotencyService(prisma);
  const stepUp = new FinancialStepUpPolicy(stepUpConfig(), {
    isEnabled: jest.fn(() => Promise.resolve(true)),
  } as unknown as MfaService);

  const service = new CashRegistersService(
    prisma,
    audit,
    realtime,
    settings,
    alerts,
    NOOP_DOMAIN_EVENTS,
  );
  const wallet = new CashWalletService(prisma, audit, realtime);
  return new CashRegistersController(service, wallet, idempotency, stepUp);
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'caixa@mawall.invalid',
    authVersion: 1,
    amr: ['pwd', 'mfa'],
    mfaVerifiedAt: Math.floor(Date.now() / 1000),
  };
}

function stepUpConfig(): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'MFA_STEP_UP_TTL_SECONDS') return 300;
      if (key === 'FINANCIAL_STEP_UP_DISCOUNT_CENTS') return 5_000;
      return fallback;
    }),
  } as unknown as ConfigService;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
