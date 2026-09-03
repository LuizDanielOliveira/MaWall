import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  IdempotencyKeyStatus,
  PaymentMethod,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { RETENTION_CLI_SYSTEM_SCOPE } from '../data-retention/retention.cli';
import { RETENTION_RESOURCES } from '../data-retention/retention-policy';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BillsController } from './bills.controller';
import { BillsService } from './bills.service';

jest.setTimeout(30_000);

const BILL_TOTAL_CENTS = 4_000;

/**
 * O CAMINHO QUE O GARCOM REALMENTE PERCORRE.
 *
 * Todas as provas de dinheiro do repositorio chamavam `bills.registerPayment` —
 * o metodo LEGADO, que nenhuma requisicao HTTP usa. O controller migrou para o
 * kernel transacional (`runCriticalBranchCommand` -> `registerPaymentWithinCommand`)
 * e ninguem exercitava essa fronteira. Em 15/08/2026 a copia literal do escopo
 * dentro do dominio (`bill.register-payment`) deixou de coincidir com o escopo
 * particionado que o kernel grava (`branch:<filial>:bill.payment.register`) e
 * TODO pagamento passou a morrer em 409 `IDEMPOTENCY_COMMAND_NOT_EXECUTABLE`,
 * em producao, em todos os tenants — com a suite inteira verde.
 *
 * Por isso este spec fala com o CONTROLLER, e nao com o servico.
 */
describe('waiter payment through the real HTTP command boundary', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let controller: BillsController;
  let branchSettings: Record<string, unknown>;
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
    branchSettings = defaultBranchSettings();
    controller = billsController(prisma, () => branchSettings);
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Waiter payment tenant',
        slug: `waiter-payment-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      // A cobranca online do caso da trava anti-dupla-cobranca: sem apagar
      // aqui, a FK de tenant segura o `tenant.deleteMany` e o caso SEGUINTE
      // herda o tenant sujo — a falha aparece longe de quem a causou.
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti('registra o pagamento do garcom pela rota real', async () => {
    const fixture = await seedRequestedBill(prismaControl, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);

    const paid = await controller.registerPayment(
      user,
      fixture.billId,
      { method: PaymentMethod.CASH, amountCents: BILL_TOTAL_CENTS },
      `waiter-${randomUUID()}`,
    );

    expect(paid.paidCents).toBe(BILL_TOTAL_CENTS);
    expect(paid.status).toBe(BillStatus.PAID);
    await expect(
      prismaControl.externalPaymentRecord.count({
        where: { tenantId, billId: fixture.billId },
      }),
    ).resolves.toBe(1);
  });

  /**
   * A TRAVA ANTI-DUPLA-COBRANCA TEM DE ENXERGAR A COBRANCA DO TRILHO VIVO.
   *
   * O QUE ACONTECIA. A guarda filtrava `provider: 'pagseguro'`. Era inofensivo
   * enquanto existia um trilho so; no dia em que a emissao passou a gravar
   * `provider: emissor.provider` — hoje sempre `mercadopago` — ela deixou de
   * enxergar QUALQUER cobranca viva, e continuou verde em todo teste, porque
   * cada teste montava a cobranca que ela sabia procurar. Nao havia UM caso
   * sobre esta regra no repositorio inteiro.
   *
   * O ESTRAGO. Garcom gera o QR no tablet; o cliente demora. O gerente abre a
   * mesma mesa noutra tela e registra o valor em dinheiro — a tela dele nem le
   * a cobranca ativa. Sem a trava, o pagamento entra e a conta fecha. O cliente
   * entao paga o QR: a liquidacao bate em "conta ja fechada", a linha fica PAID
   * com `settleError`, e o dinheiro esta na conta da filial SEM lancamento no
   * razao. O cliente pagou duas vezes e so a fila de conciliacao sabe.
   *
   * O caso usa `mercadopago` de proposito: e o unico provedor que o registry
   * amarra hoje, entao e a unica cobranca que producao consegue produzir.
   */
  ti(
    'cobranca online viva do trilho ATUAL bloqueia o pagamento manual',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await prismaControl.paymentCharge.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          provider: 'mercadopago',
          environment: 'production',
          amountCents: BILL_TOTAL_CENTS,
          status: 'PENDING',
          createdBy: user.sub,
          expiresAt: new Date(Date.now() + 15 * 60_000),
        },
      });

      await expect(
        controller.registerPayment(
          user,
          fixture.billId,
          { method: PaymentMethod.CASH, amountCents: BILL_TOTAL_CENTS },
          `waiter-${randomUUID()}`,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PIX_CHARGE_ACTIVE' },
      });

      // E a recusa acontece ANTES de tocar o razao: nenhum lancamento nasce.
      await expect(
        prismaControl.externalPaymentRecord.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).resolves.toBe(0);
    },
  );

  /**
   * A MESMA TRAVA, COM O VOCABULARIO INTEIRO (02/09/2026).
   *
   * As duas guardas irmas (`registerPaymentInternal` e `applyDiscount`)
   * nasceram lendo `['PENDING','PAID']`, quando esses eram todos os estados
   * vivos de uma cobranca. O cluster do chargeback acrescentou DISPUTED — que
   * vem de PAID: o cliente contestou, o dinheiro entrou e o razao NAO mudou
   * (reverter na mediacao seria devolver duas vezes se a casa ganhar), entao a
   * conta segue com `paidCents: 0`. E exatamente o caso que a guarda existe
   * para pegar, e era o unico que ela deixava passar: o gerente registrava um
   * SEGUNDO pagamento do mesmo saldo enquanto o primeiro estava em disputa, e
   * se a casa ganhasse a conta teria recebido duas vezes.
   *
   * CHARGED_BACK fica de fora de proposito: ali o dinheiro ja saiu e o razao ja
   * recebeu o estorno forcado — o saldo devido voltou a existir de verdade, e
   * receber de novo e o comportamento certo.
   */
  ti(
    'cobranca em DISPUTA (DISPUTED) tambem bloqueia o pagamento manual do mesmo saldo',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      await seedDisputedCharge(prismaControl, fixture);

      await expect(
        controller.registerPayment(
          user,
          fixture.billId,
          { method: PaymentMethod.CASH, amountCents: BILL_TOTAL_CENTS },
          `waiter-${randomUUID()}`,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PIX_CHARGE_ACTIVE' },
      });

      await expect(
        prismaControl.externalPaymentRecord.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'cobranca em DISPUTA (DISPUTED) tambem bloqueia o desconto que derruba o total',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      await seedDisputedCharge(prismaControl, fixture);

      // Reduzir o total de uma conta cujo dinheiro esta contestado e decidir o
      // desfecho da disputa por um botao: se a casa ganhar, o valor cobrado no
      // provedor deixa de existir deste lado.
      await expect(
        controller.applyDiscount(user, fixture.billId, {
          discountCents: 500,
        }),
      ).rejects.toMatchObject({
        response: {
          message: expect.stringContaining('cobranca online ativa') as unknown,
        },
      });

      const bill = await prismaControl.bill.findUniqueOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.totalCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.discountCents).toBe(0);
    },
  );

  ti(
    'uma tentativa que falhou SEM efeito nao envenena a chave: o operador tenta de novo e recebe',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      // O intent do cliente (conta+forma+valor+nota) nao mudou entre as duas
      // tentativas, entao a chave e EXATAMENTE a mesma — como no navegador.
      const key = `waiter-retry-${randomUUID()}`;
      const payment = {
        method: PaymentMethod.CASH,
        amountCents: BILL_TOTAL_CENTS,
      };

      // 1. Sem caixa aberto e com a filial exigindo caixa: recusa sem efeito.
      branchSettings.requireOpenCashRegisterForPayments = true;
      await expect(
        controller.registerPayment(user, fixture.billId, payment, key),
      ).rejects.toMatchObject({
        response: { code: 'CASH_REGISTER_REQUIRED' },
      });
      await expect(
        prismaControl.externalPaymentRecord.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).resolves.toBe(0);

      // 2. O caixa abre (ou a exigencia sai) e o garcom tenta de novo. Nao pode
      //    haver 409: a tentativa anterior nao cobrou nada de ninguem.
      branchSettings.requireOpenCashRegisterForPayments = false;
      const paid = await controller.registerPayment(
        user,
        fixture.billId,
        payment,
        key,
      );

      expect(paid.paidCents).toBe(BILL_TOTAL_CENTS);
      await expect(
        prismaControl.externalPaymentRecord.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'uma tentativa COM efeito nunca e reexecutada: o replay devolve o mesmo estado sem cobrar de novo',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      const key = `waiter-replay-${randomUUID()}`;
      const payment = {
        method: PaymentMethod.CASH,
        amountCents: BILL_TOTAL_CENTS / 2,
      };

      const first = await controller.registerPayment(
        user,
        fixture.billId,
        payment,
        key,
      );
      const replay = await controller.registerPayment(
        user,
        fixture.billId,
        payment,
        key,
      );

      expect(first.paidCents).toBe(BILL_TOTAL_CENTS / 2);
      expect(replay.paidCents).toBe(BILL_TOTAL_CENTS / 2);
      await expect(
        prismaControl.externalPaymentRecord.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).resolves.toBe(1);

      // O journal e quem sustenta a promessa: uma linha, COMPLETED, ligada ao
      // pagamento que existe.
      const journal = await prismaControl.idempotencyKey.findMany({
        where: { tenantId, key },
        select: { id: true, scope: true, status: true },
      });
      expect(journal).toHaveLength(1);
      expect(journal[0].status).toBe(IdempotencyKeyStatus.COMPLETED);
      // O escopo gravado e o PARTICIONADO. Quando o dominio releu a propria
      // linha com um nome diferente deste, o pagamento parou de existir.
      expect(journal[0].scope).toBe(
        `branch:${fixture.branchId}:bill.payment.register`,
      );
      await expect(
        prismaControl.externalPaymentRecord.count({
          where: { tenantId, idempotencyKeyId: journal[0].id },
        }),
      ).resolves.toBe(1);
    },
  );

  /**
   * A politica de retencao carrega uma guarda de DINHEIRO: um journal de
   * pagamento nunca pode ser elegivel para purge. Ela estava escrita a mao com
   * o nome DEFASADO (`bill.register-payment%`) — o mesmo que causou o 409 — e
   * por isso nao casava com nada que a rota real grava. Aqui a linha e a que o
   * controller escreveu, e o predicado e o do catalogo, sem copia.
   */
  ti(
    'a retencao nunca elege o journal de dinheiro escrito pela rota real',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      const key = `waiter-retencao-${randomUUID()}`;

      await controller.registerPayment(
        user,
        fixture.billId,
        { method: PaymentMethod.CASH, amountCents: BILL_TOTAL_CENTS },
        key,
      );

      const [journal] = await prismaControl.idempotencyKey.findMany({
        where: { tenantId, key },
        select: { id: true, scope: true },
      });
      expect(journal.scope).toBe(
        `branch:${fixture.branchId}:bill.payment.register`,
      );

      // Um comando NAO financeiro serve de controle. Sem ele, um predicado que
      // simplesmente nao elege nada passaria neste teste.
      const controlId = randomUUID();
      await prismaControl.idempotencyKey.create({
        data: {
          id: controlId,
          tenantId,
          branchId: fixture.branchId,
          scope: `branch:${fixture.branchId}:order.create`,
          key: `controle-${randomUUID()}`,
          status: IdempotencyKeyStatus.COMPLETED,
          expiresAt: LONG_EXPIRED_AT,
        },
      });

      // Em producao o journal de dinheiro nasce com expiracao em 9999, e so por
      // isso o nome defasado nunca apagou receipt: o corte por data protegia a
      // linha ANTES do filtro por escopo. Vencer a data aqui e o que torna a
      // guarda de NOME observavel — e a torna o que ela deve ser: a defesa que
      // sobrevive a alguem dar TTL real aos comandos.
      await prismaControl.idempotencyKey.update({
        where: { id: journal.id },
        data: { expiresAt: LONG_EXPIRED_AT },
      });

      const eligible = await eligibleForPurge(
        harness,
        prismaControl,
        tenantId,
        fixture.branchId,
        currentRetentionPredicate(),
      );
      expect(eligible).toContain(controlId);
      expect(eligible).not.toContain(journal.id);

      // Evidencia do defeito, nao decoracao: o predicado antigo elegia para
      // apagamento ESTA MESMA linha de pagamento.
      const staleEligible = await eligibleForPurge(
        harness,
        prismaControl,
        tenantId,
        fixture.branchId,
        STALE_RETENTION_PREDICATE,
      );
      expect(staleEligible).toContain(journal.id);
    },
  );
});

/** Bem antes de qualquer corte de retencao plausivel. */
const LONG_EXPIRED_AT = new Date('2020-01-01T00:00:00.000Z');
const RETENTION_CUTOFF = new Date('2026-08-15T00:00:00.000Z');

/**
 * O predicado que vigorou ate 15/08/2026, preservado APENAS como evidencia de
 * que o nome defasado abria a porta. Nao copie isto para producao.
 */
const STALE_RETENTION_PREDICATE =
  '"status" = \'COMPLETED\' AND "scope" NOT LIKE \'bill.register-payment%\'' +
  ' AND ("response"->>\'_idempotencyOutcome\' IS NULL' +
  " OR \"response\"->>'_idempotencyOutcome' <> 'RECONCILED_NO_REEXECUTE')";

function currentRetentionPredicate(): string {
  const policy = RETENTION_RESOURCES.find(
    ({ key }) => key === 'idempotency-expired',
  );
  if (!policy?.extraPredicate) {
    throw new Error(
      'politica idempotency-expired sumiu do catalogo de retencao',
    );
  }
  return policy.extraPredicate;
}

/**
 * Mesma forma que `RetentionService` monta a consulta de candidatos: alias `t`,
 * escopo de tenant/filial, corte por `expiresAt` e o `extraPredicate` colado.
 *
 * Roda em SystemScope pelo mesmo motivo que a retencao real: o predicado tem
 * `OR`, e o classificador de SQL cru do tenant guard e fail-closed com `OR`.
 * A retencao e administrativa e entra por `RETENTION_CLI_SYSTEM_SCOPE`.
 */
async function eligibleForPurge(
  harness: TenantIntegrationHarness,
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  extraPredicate: string,
): Promise<string[]> {
  const rows = await harness.tenantContext.runWithSystemScope(
    // O MESMO escopo allowlisted que o CLI de retencao usa em producao.
    RETENTION_CLI_SYSTEM_SCOPE,
    () =>
      prisma.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT t."id"::text AS "id"
       FROM "IdempotencyKey" t
      WHERE t."tenantId" = $1
        AND t."branchId" = $2
        AND t."expiresAt" < $3
        AND (${extraPredicate})`,
        tenantId,
        branchId,
        RETENTION_CUTOFF,
      ),
  );
  return rows.map((row) => row.id);
}

/** Cobranca que o cliente PAGOU e depois contestou: o razao nao mudou. */
async function seedDisputedCharge(
  prisma: PrismaService,
  fixture: { tenantId: string; branchId: string; billId: string },
) {
  await prisma.paymentCharge.create({
    data: {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      billId: fixture.billId,
      provider: 'mercadopago',
      providerChargeId: `MP-${randomUUID()}`,
      environment: 'production',
      amountCents: BILL_TOTAL_CENTS,
      status: 'DISPUTED',
      paidAt: new Date(),
      disputedAt: new Date(),
      disputeDetail: 'in_mediation/pending_review_manual',
      createdBy: 'integration-actor',
      expiresAt: new Date(Date.now() - 15 * 60_000),
    },
  });
}

async function seedRequestedBill(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `waiter-payment-branch-${randomUUID()}`,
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
      status: BillStatus.PAYMENT_REQUESTED,
      subtotalCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Rodada unica',
      quantity: 1,
      unitPriceCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
    },
  });

  return { tenantId, branchId, tableId, tableSessionId, billId };
}

function defaultBranchSettings(): Record<string, unknown> {
  return {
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
  };
}

function billsController(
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
    ensureBranchSettings: jest.fn(() => Promise.resolve(currentSettings())),
    getBranchSettings: jest.fn((user: JwtPayload) =>
      Promise.resolve({
        ...currentSettings(),
        tenantId: user.tenantId,
        branchId: user.branchId,
        timeZone: 'America/Sao_Paulo',
      }),
    ),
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
  } as unknown as CashWalletService;
  const idempotency = new IdempotencyService(prisma);

  const service = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    wallet,
    NOOP_DOMAIN_EVENTS,
    idempotency,
  );
  return new BillsController(service, idempotency);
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
