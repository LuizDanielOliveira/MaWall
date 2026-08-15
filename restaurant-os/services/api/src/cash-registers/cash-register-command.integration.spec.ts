import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  CashMovementType,
  CashRegisterStatus,
  IdempotencyKeyStatus,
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

/**
 * A GAVETA PELO CAMINHO QUE O CAIXA PERCORRE.
 *
 * Quatro rotas de dinheiro entregam o comando ao kernel transacional dentro do
 * proprio controller (`runCriticalBranchCommand`, execution `domain`): abrir,
 * movimentar (entrada/saida/sangria/ajuste), fechar e reabrir o caixa. Ate
 * 15/08/2026 NENHUMA delas tinha prova pelo controller — as jornadas e os
 * specs de unidade chamam `cashRegisters.open/createMovement/close/reopen`
 * direto no service, que e o mesmo ponto cego que deixou o pagamento do garcom
 * morrer em 409 para todos os tenants com a suite verde.
 *
 * Cada caso aqui afirma o escopo PARTICIONADO gravado no journal
 * (`branch:<filial>:<escopo>`): e o fato que uma copia literal do escopo dentro
 * do dominio quebra em silencio, e o unico jeito de ve-lo e atravessar a rota.
 */
describe('cash register commands through the real HTTP command boundary', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let controller: CashRegistersController;
  let settings: Record<string, unknown>;
  let mfaEnabled: boolean;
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
    mfaEnabled = true;
    controller = cashRegistersController(
      prisma,
      () => settings,
      () => mfaEnabled,
    );
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Cash register command tenant',
        slug: `cash-command-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.cashMethodReconciliation.deleteMany({
        where: { tenantId },
      });
      await prismaControl.cashMovement.deleteMany({ where: { tenantId } });
      await prismaControl.cashRegister.deleteMany({ where: { tenantId } });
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

  ti('abre o caixa pela rota real, uma vez por chave', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const key = `cash-open-${randomUUID()}`;

    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      key,
    );
    const replay = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      key,
    );

    expect(opened.cashRegister.status).toBe(CashRegisterStatus.OPEN);
    expect(opened.cash.openingAmountCents).toBe(OPENING_CENTS);
    // Sem o kernel funcionando, a segunda chamada nao replayaria: cairia no
    // "Ja existe um caixa aberto nesta filial" do dominio.
    expect(replay.cashRegister.id).toBe(opened.cashRegister.id);
    await expect(
      prismaControl.cashRegister.count({ where: { tenantId, branchId } }),
    ).resolves.toBe(1);
    await expect(
      prismaControl.cashMovement.count({
        where: { tenantId, branchId, type: CashMovementType.OPENING },
      }),
    ).resolves.toBe(1);
    await expectJournalScope(
      prismaControl,
      tenantId,
      key,
      `branch:${branchId}:cash-register.open`,
    );
  });

  ti('a sangria sai da gaveta uma vez so pela rota real', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    const key = `cash-movement-${randomUUID()}`;
    const sangria = {
      type: CashMovementType.WITHDRAWAL,
      amountCents: 5_000,
      reason: 'Sangria para o cofre',
    };

    const first = await controller.createMovement(
      user,
      opened.cashRegister.id,
      sangria,
      key,
    );
    const replay = await controller.createMovement(
      user,
      opened.cashRegister.id,
      sangria,
      key,
    );

    expect(first.cash.withdrawalsCents).toBe(5_000);
    expect(first.cash.expectedCashCents).toBe(OPENING_CENTS - 5_000);
    expect(replay.cash.withdrawalsCents).toBe(5_000);
    await expect(
      prismaControl.cashMovement.count({
        where: { tenantId, branchId, type: CashMovementType.WITHDRAWAL },
      }),
    ).resolves.toBe(1);
    await expectJournalScope(
      prismaControl,
      tenantId,
      key,
      `branch:${branchId}:cash-register.movement.create`,
    );
  });

  /**
   * SO A DIRECAO `IN` E EXERCIDA AQUI, E ISSO NAO E DESCUIDO.
   *
   * A direcao `OUT` grava `amountCents` NEGATIVO, e essa escrita morria na
   * checagem `CashMovement_amount_money01_check` (migracao 20260812044000)
   * ate 15/08/2026 — a opcao "Reduzir esperado" do dialogo de caixa estava
   * morta ha tres dias. O conserto e a migracao
   * `20260815170000_money01_cash_adjustment_signed_amount`, e a prova mora em
   * `cash-adjustment-signed-amount.integration.spec.ts`, que escreve o ajuste
   * negativo no banco e confere o esperado. Aqui fica o contrato da ROTA (o
   * escopo particionado no journal e o nao-duplicar), que a direcao `IN` ja
   * exercita por inteiro.
   */
  ti('o ajuste aumenta o esperado pela rota real, sem duplicar', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    const key = `cash-adjust-${randomUUID()}`;
    const ajuste = {
      type: CashMovementType.ADJUSTMENT,
      amountCents: 1_500,
      adjustmentDirection: 'IN' as const,
      reason: 'Conferencia da gaveta apontou nota a mais',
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

    expect(adjusted.cash.adjustmentsCents).toBe(1_500);
    expect(adjusted.cash.expectedCashCents).toBe(OPENING_CENTS + 1_500);
    expect(replay.cash.adjustmentsCents).toBe(1_500);
    await expect(
      prismaControl.cashMovement.count({
        where: { tenantId, branchId, type: CashMovementType.ADJUSTMENT },
      }),
    ).resolves.toBe(1);
    await expectJournalScope(
      prismaControl,
      tenantId,
      key,
      `branch:${branchId}:cash-register.movement.create`,
    );
  });

  ti(
    'o segundo fator recusado na sangria nao tira dinheiro nem envenena a chave',
    async () => {
      const branchId = await seedBranch(prismaControl, tenantId);
      const user = actor(tenantId, branchId);
      const opened = await controller.open(
        user,
        { openingAmountCents: OPENING_CENTS },
        `cash-open-${randomUUID()}`,
      );
      // A MESMA chave nas duas tentativas: a intencao do operador nao mudou
      // entre a recusa do segundo fator e a repeticao depois de confirma-lo.
      const key = `cash-movement-stepup-${randomUUID()}`;
      const sangria = {
        type: CashMovementType.WITHDRAWAL,
        amountCents: 3_000,
        reason: 'Sangria do meio do turno',
      };
      const withoutProof: JwtPayload = {
        ...user,
        amr: undefined,
        mfaVerifiedAt: undefined,
      };

      await expect(
        controller.createMovement(
          withoutProof,
          opened.cashRegister.id,
          sangria,
          key,
        ),
      ).rejects.toMatchObject({ response: { code: 'MFA_STEP_UP_REQUIRED' } });
      await expect(
        prismaControl.cashMovement.count({
          where: { tenantId, branchId, type: CashMovementType.WITHDRAWAL },
        }),
      ).resolves.toBe(0);

      const done = await controller.createMovement(
        user,
        opened.cashRegister.id,
        sangria,
        key,
      );

      expect(done.cash.withdrawalsCents).toBe(3_000);
      await expect(
        prismaControl.cashMovement.count({
          where: { tenantId, branchId, type: CashMovementType.WITHDRAWAL },
        }),
      ).resolves.toBe(1);
    },
  );

  ti('fecha o caixa pela rota real e conta a diferenca uma vez', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    const key = `cash-close-${randomUUID()}`;
    const body = {
      countedCashCents: OPENING_CENTS - 500,
      note: 'Faltou uma nota de cinco reais na conferencia',
    };

    const closed = await controller.close(
      user,
      opened.cashRegister.id,
      body,
      key,
    );
    const replay = await controller.close(
      user,
      opened.cashRegister.id,
      body,
      key,
    );

    expect(closed.cashRegister.status).toBe(CashRegisterStatus.CLOSED);
    expect(closed.cash.expectedCashCents).toBe(OPENING_CENTS);
    expect(closed.cash.differenceCents).toBe(-500);
    // O replay nao pode cair no "Este caixa ja foi fechado" do dominio: quem
    // responde a repeticao e o journal, nao a regra de estado.
    expect(replay.cashRegister.id).toBe(closed.cashRegister.id);
    await expect(
      prismaControl.cashMovement.count({
        where: { tenantId, branchId, type: CashMovementType.CLOSING },
      }),
    ).resolves.toBe(1);
    await expectJournalScope(
      prismaControl,
      tenantId,
      key,
      `branch:${branchId}:cash-register.close`,
    );
  });

  ti('reabre o caixa fechado pela rota real, uma vez', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const user = actor(tenantId, branchId);
    const opened = await controller.open(
      user,
      { openingAmountCents: OPENING_CENTS },
      `cash-open-${randomUUID()}`,
    );
    await controller.close(
      user,
      opened.cashRegister.id,
      { countedCashCents: OPENING_CENTS },
      `cash-close-${randomUUID()}`,
    );
    const key = `cash-reopen-${randomUUID()}`;

    const reopened = await controller.reopen(user, opened.cashRegister.id, key);
    const replay = await controller.reopen(user, opened.cashRegister.id, key);

    expect(reopened.cashRegister.status).toBe(CashRegisterStatus.OPEN);
    expect(replay.cashRegister.id).toBe(reopened.cashRegister.id);
    const stored = await prismaControl.cashRegister.findUniqueOrThrow({
      where: { id: opened.cashRegister.id },
      select: { status: true, reopenCount: true },
    });
    expect(stored.status).toBe(CashRegisterStatus.OPEN);
    // Duas execucoes teriam contado duas reaberturas e teriam quebrado a
    // sequencia de conciliacao (`closureSequence`) do proximo fechamento.
    expect(stored.reopenCount).toBe(1);
    await expectJournalScope(
      prismaControl,
      tenantId,
      key,
      `branch:${branchId}:cash-register.reopen`,
    );
  });
});

async function expectJournalScope(
  prisma: PrismaService,
  tenantId: string,
  key: string,
  expectedScope: string,
) {
  const journal = await prisma.idempotencyKey.findMany({
    where: { tenantId, key },
    select: { scope: true, status: true },
  });
  expect(journal).toHaveLength(1);
  expect(journal[0].scope).toBe(expectedScope);
  expect(journal[0].status).toBe(IdempotencyKeyStatus.COMPLETED);
}

async function seedBranch(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `cash-command-branch-${randomUUID()}`,
    },
  });
  return branchId;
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
  mfaEnabled: () => boolean,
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
    isEnabled: jest.fn(() => Promise.resolve(mfaEnabled())),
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
