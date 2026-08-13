import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PaymentMethod, PaymentReversalKind, Prisma } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { OperationalConsistencyService } from '../reports/operational-consistency.service';
import { ReportsService } from '../reports/reports.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CashRegistersService } from './cash-registers.service';
import { CashWalletService } from './cash-wallet.service';

jest.setTimeout(45_000);

const AMOUNT_CENTS = 1_000;

/**
 * A CARTEIRA É DINHEIRO PARADO — e dinheiro parado tem que ter UM dono.
 *
 * Dois defeitos moram no mesmo lugar e produzem o mesmo sintoma final ("o caixa
 * fechou com quebra e ninguém sabe de onde veio"):
 *
 * 1. VARRER não reivindicava: a varredura LIA as entradas `HELD` e depois
 *    escrevia por id, sem re-checar o estado e sem olhar quantas linhas de fato
 *    venceu. Duas telas varrendo para caixas diferentes liam as MESMAS entradas;
 *    a segunda escrita sobrescrevia o destino da entrada, enquanto o vínculo do
 *    pagamento (esse sim guardado por `cashRegisterId: null`) ficava no primeiro
 *    caixa. Resultado: a entrada aponta para o caixa B, o dinheiro está na
 *    gaveta do caixa A, e as DUAS varreduras reportaram o valor inteiro.
 *
 * 2. ESTORNAR não descontava: o saldo da carteira era a soma BRUTA das entradas
 *    `HELD`. Um pagamento devolvido ao cliente continuava contado como dinheiro
 *    à espera de destino — e era varrido para a gaveta com o valor cheio.
 *
 * Os dois só aparecem com DUAS conexões reais: a corrida acontece entre dois
 * snapshots do Postgres, e mock de Prisma nunca reproduz isso.
 */
describe('Cash wallet settlement', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let prismaControl: PrismaService;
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
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Cash wallet tenant',
        slug: `cash-wallet-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // O razão financeiro não é destrutível por efeito colateral: entrada da
      // carteira -> pagamento, estorno -> pagamento e recebimento -> conta são
      // RESTRICT. A limpeza desce a árvore na mão.
      await prismaControl.cashWalletEntry.deleteMany({ where: { tenantId } });
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.cashRegister.deleteMany({ where: { tenantId } });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti(
    'duas varreduras concorrentes no mesmo caixa: a entrada é conquistada UMA vez',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const gate = createGate();
      const sideA = buildWallet(gatedPrisma(prismaA, gate, FIRST_WRITE));
      const sideB = buildWallet(prismaB);

      // A entra na transação e congela um instante antes da primeira consulta.
      const sweepA = swallow(
        sideA.wallet.settle(actor(fixture, 'operador-a'), fixture.registerAId, [
          fixture.entryId,
        ]),
      );
      await gate.hit;

      // B é a segunda tela do mesmo caixa aberto, sobre a mesma entrada.
      const sweepB = swallow(
        sideB.wallet.settle(actor(fixture, 'operador-b'), fixture.registerAId, [
          fixture.entryId,
        ]),
      );
      await settledWithin(sweepB, 1_500);
      gate.release();
      const outcomeA = expectSettlement(await sweepA);
      const outcomeB = expectSettlement(await sweepB);

      // Uma varredura leva a entrada. A outra chega e não acha nada.
      expect(outcomeA.count + outcomeB.count).toBe(1);
      expect(outcomeA.amountCents + outcomeB.amountCents).toBe(AMOUNT_CENTS);
      expect(
        sideA.audit.createWithin.mock.calls.length +
          sideB.audit.createWithin.mock.calls.length,
      ).toBe(1);

      // O destino da ENTRADA e o destino do DINHEIRO são o mesmo caixa. Divergir
      // aqui é a quebra de gaveta que ninguém consegue explicar depois.
      const entry = await prismaControl.cashWalletEntry.findFirstOrThrow({
        where: { id: fixture.entryId },
      });
      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        });
      expect(entry.status).toBe('SETTLED');
      expect(entry.settledCashRegisterId).toBe(payment.cashRegisterId);

      // O ASSERT QUE FALTAVA: o caixa que recebeu tinha de estar ABERTO. Sem ele
      // o teste passa igual quando o dinheiro cai numa gaveta já conferida.
      const winner = await prismaControl.cashRegister.findFirstOrThrow({
        where: { id: entry.settledCashRegisterId ?? '' },
      });
      expect(winner.status).toBe('OPEN');

      const winnerTotal = await prismaControl.externalPaymentRecord.aggregate({
        where: { cashRegisterId: entry.settledCashRegisterId },
        _sum: { amountCents: true },
      });
      expect(winnerTotal._sum.amountCents).toBe(AMOUNT_CENTS);

      const overview = await sideB.wallet.overview(
        actor(fixture, 'operador-b'),
      );
      expect(overview.balanceCents).toBe(0);
    },
  );

  ti(
    'varredura pendurada na virada de turno não deposita no caixa que fechou',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const gate = createGate();
      const side = buildWallet(gatedPrisma(prismaA, gate, FIRST_WRITE));

      // A varredura do caixa do dia entra na transação e congela.
      const sweep = swallow(
        side.wallet.settle(actor(fixture, 'operador-a'), fixture.registerAId, [
          fixture.entryId,
        ]),
      );
      await gate.hit;

      // O turno vira enquanto ela está pendurada: a gaveta do dia é conferida e
      // fechada, a da noite abre. Nada disso é anormal — é o expediente.
      await prismaControl.cashRegister.update({
        where: { id: fixture.registerAId },
        data: {
          status: 'CLOSED',
          closedAt: new Date(),
          closedBy: 'operador-a',
          closingAmountCents: 0,
          expectedCashCents: 0,
          differenceCents: 0,
        },
      });
      await prismaControl.cashRegister.update({
        where: { id: fixture.registerBId },
        data: { status: 'OPEN', openedAt: new Date(), openedBy: 'operador-b' },
      });

      // Ninguém disputa a entrada: a varredura congelada VENCE. É esse ramo que
      // deposita dinheiro numa gaveta cuja conferência já foi assinada.
      gate.release();
      expectFailure(await sweep, /fechado|aberto/i);

      const entry = await prismaControl.cashWalletEntry.findFirstOrThrow({
        where: { id: fixture.entryId },
      });
      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        });
      // O dinheiro continua na carteira, esperando um caixa ABERTO.
      expect(entry.status).toBe('HELD');
      expect(entry.settledCashRegisterId).toBeNull();
      expect(payment.cashRegisterId).toBeNull();
      expect(side.audit.createWithin).not.toHaveBeenCalled();

      const closedDrawer = await prismaControl.externalPaymentRecord.aggregate({
        where: { cashRegisterId: fixture.registerAId },
        _sum: { amountCents: true },
      });
      expect(closedDrawer._sum.amountCents ?? 0).toBe(0);
      await expect(
        side.wallet.overview(actor(fixture, 'operador-a')),
      ).resolves.toMatchObject({ balanceCents: AMOUNT_CENTS });
    },
  );

  ti(
    'falha da auditoria desfaz a baixa e o vínculo na mesma transação',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const side = buildWallet(prismaControl);
      side.audit.createWithin.mockRejectedValueOnce(
        new Error('audit unavailable'),
      );

      await expect(
        side.wallet.settle(actor(fixture, 'operador-a'), fixture.registerAId, [
          fixture.entryId,
        ]),
      ).rejects.toThrow('audit unavailable');

      const [entry, payment] = await Promise.all([
        prismaControl.cashWalletEntry.findFirstOrThrow({
          where: { id: fixture.entryId },
        }),
        prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        }),
      ]);
      expect(entry.status).toBe('HELD');
      expect(entry.settledCashRegisterId).toBeNull();
      expect(payment.cashRegisterId).toBeNull();
      expect(side.realtime.emitToBranch.mock.calls).toHaveLength(0);
    },
  );

  ti(
    'dinheiro conferido fora do caixa não é varrido para a gaveta',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const { wallet } = buildWallet(prismaControl);
      const user = actor(fixture, 'gerente');

      // O operador assinou o pagamento como conferido FORA do caixa. É um destino
      // tão final quanto a gaveta — e não escreve `cashRegisterId`.
      await prismaControl.externalPaymentRecord.update({
        where: { id: fixture.paymentId },
        data: {
          reviewedOutsideCashAt: new Date(),
          reviewedOutsideCashBy: 'gerente',
        },
      });

      await expect(
        wallet.settle(user, fixture.registerAId, [fixture.entryId]),
      ).rejects.toThrow(/destino/i);

      const entry = await prismaControl.cashWalletEntry.findFirstOrThrow({
        where: { id: fixture.entryId },
      });
      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        });
      expect(entry.status).toBe('HELD');
      // Contar na gaveta o que já foi conferido fora dela conta o mesmo dinheiro
      // duas vezes, sem corrida nenhuma: dois cliques bastam.
      expect(payment.cashRegisterId).toBeNull();
      expect(payment.reviewedOutsideCashAt).not.toBeNull();
    },
  );

  ti(
    'dinheiro ignorado com justificativa não é varrido para a gaveta',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const { wallet } = buildWallet(prismaControl);
      const user = actor(fixture, 'gerente');

      await prismaControl.externalPaymentRecord.update({
        where: { id: fixture.paymentId },
        data: {
          ignoredAt: new Date(),
          ignoredBy: 'gerente',
          reviewNote: 'Lancado em duplicidade',
        },
      });

      await expect(
        wallet.settle(user, fixture.registerAId, []),
      ).rejects.toThrow(/destino/i);

      const entry = await prismaControl.cashWalletEntry.findFirstOrThrow({
        where: { id: fixture.entryId },
      });
      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        });
      expect(entry.status).toBe('HELD');
      expect(payment.cashRegisterId).toBeNull();
    },
  );

  ti(
    'dinheiro guardado na carteira não aceita um segundo destino pelo caixa',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const registers = buildRegisters(prismaControl);
      const user = actor(fixture, 'gerente');

      // A entrada HELD é o destino atual do dinheiro. A caixa de diálogo dos
      // órfãos não pode continuar oferecendo os outros três.
      await expect(registers.findUnlinkedPayments(user)).resolves.toMatchObject(
        {
          count: 0,
          amountCents: 0,
        },
      );
      await expect(
        registers.markReviewedOutside(user, [fixture.paymentId]),
      ).resolves.toEqual({ reviewed: 0 });
      await expect(
        registers.ignorePayments(
          user,
          [fixture.paymentId],
          'Conferido no cofre',
        ),
      ).resolves.toEqual({ ignored: 0 });
      await expect(
        registers.linkPayments(user, fixture.registerAId, [fixture.paymentId]),
      ).resolves.toMatchObject({ linked: 0 });

      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        });
      expect(payment.cashRegisterId).toBeNull();
      expect(payment.reviewedOutsideCashAt).toBeNull();
      expect(payment.ignoredAt).toBeNull();
    },
  );

  ti(
    'dinheiro na carteira sai das leituras de pendência e TROCA de coluna ao ser varrido',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const registers = buildRegisters(prismaControl);
      const consistency = new OperationalConsistencyService(prismaControl);
      const reports = new ReportsService(prismaControl);
      const { wallet } = buildWallet(prismaControl);
      const user = actor(fixture, 'gerente');

      // A lista de pendências da tela de Caixa já enxergava a carteira — e ela é
      // a ÚNICA ação que os outros avisos oferecem. Enquanto os outros contavam
      // só as três colunas, acendiam apontando para uma caixa de diálogo vazia:
      // alarme que nenhum gesto do operador apaga, exceto dar ao mesmo dinheiro
      // um SEGUNDO destino — que é o que esta camada passou a impedir.
      await expect(registers.findUnlinkedPayments(user)).resolves.toMatchObject(
        {
          count: 0,
        },
      );

      const laudo = await consistency.check(user);
      const semCaixa = laudo.checks.find(
        (check) => check.key === 'payments_without_cash',
      );
      expect(semCaixa?.count).toBe(0);

      const antes = (await reports.payments(user, {})).reconciliation;
      expect(antes.pendingOutsideCents).toBe(0);
      // Tirar do pendente sem dar linha própria seria o dinheiro SUMIR do
      // relatório em vez de mudar de coluna — mentira pior que a original.
      expect(antes.inWalletCents).toBe(AMOUNT_CENTS);
      expect(antes.receivedCents).toBe(
        antes.inCashRegisterCents + antes.outsideCashCents,
      );

      // E a varredura é uma TROCA de coluna: nem some das duas, nem soma nas
      // duas. É a mesma exclusão mútua, vista pelo relatório.
      await wallet.settle(user, fixture.registerAId, [fixture.entryId]);

      const depois = (await reports.payments(user, {})).reconciliation;
      expect(depois.inWalletCents).toBe(0);
      expect(depois.pendingOutsideCents).toBe(0);
      expect(depois.inCashRegisterCents).toBe(AMOUNT_CENTS);
      expect(depois.receivedCents).toBe(
        depois.inCashRegisterCents + depois.outsideCashCents,
      );
    },
  );

  ti('entrada retirada não pode ser varrida para a gaveta', async () => {
    const fixture = await seedWallet(prismaControl, tenantId);
    const gate = createGate();
    const sideA = buildWallet(gatedPrisma(prismaA, gate, FIRST_WRITE));
    const sideB = buildWallet(prismaB);

    const sweep = swallow(
      sideA.wallet.settle(actor(fixture, 'operador-a'), fixture.registerAId, [
        fixture.entryId,
      ]),
    );
    await gate.hit;

    // O dinheiro saiu pela outra porta declarada enquanto a varredura pensava.
    await sideB.wallet.withdraw(
      actor(fixture, 'operador-b'),
      [fixture.entryId],
      'Levado ao cofre',
    );
    gate.release();
    const outcome = expectSettlement(await sweep);

    expect(outcome).toEqual({ count: 0, amountCents: 0 });
    const entry = await prismaControl.cashWalletEntry.findFirstOrThrow({
      where: { id: fixture.entryId },
    });
    expect(entry.status).toBe('WITHDRAWN');
    expect(entry.settledCashRegisterId).toBeNull();
    // Contar na gaveta um dinheiro que foi para o cofre é criar dinheiro.
    const payment = await prismaControl.externalPaymentRecord.findFirstOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(payment.cashRegisterId).toBeNull();
  });

  ti(
    'estorno total zera o saldo da carteira sem apagar a entrada original',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const { wallet, bills } = buildWallet(prismaControl);
      const user = actor(fixture, 'gerente');

      await expect(wallet.overview(user)).resolves.toMatchObject({
        balanceCents: AMOUNT_CENTS,
      });

      await bills.reversePayment(
        user,
        fixture.billId,
        fixture.paymentId,
        {
          kind: PaymentReversalKind.REFUND,
          amountCents: AMOUNT_CENTS,
          reason: 'Cliente desistiu do pedido',
        },
        `wallet-reversal-${randomUUID()}`,
      );

      const overview = await wallet.overview(user);
      expect(overview.balanceCents).toBe(0);
      expect(
        overview.byMethod.reduce((total, row) => total + row.amountCents, 0),
      ).toBe(0);

      // A entrada original continua no extrato, com o valor que realmente entrou.
      // A compensação é uma linha NOVA, não uma correção da linha antiga.
      const entry = await prismaControl.cashWalletEntry.findFirstOrThrow({
        where: { id: fixture.entryId },
      });
      expect(entry.status).toBe('HELD');
      expect(entry.amountCents).toBe(AMOUNT_CENTS);

      const reversals = await prismaControl.paymentReversal.findMany({
        where: { tenantId: fixture.tenantId, paymentId: fixture.paymentId },
      });
      expect(reversals).toHaveLength(1);
      expect(reversals[0].amountCents).toBe(AMOUNT_CENTS);

      const row = walletRow(overview, fixture.entryId);
      expect(row.reversedCents).toBe(AMOUNT_CENTS);
      expect(row.netAmountCents).toBe(0);
    },
  );

  ti(
    'estorno parcial: a varredura leva só o líquido para a gaveta',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const { wallet, bills } = buildWallet(prismaControl);
      const user = actor(fixture, 'gerente');

      await bills.reversePayment(
        user,
        fixture.billId,
        fixture.paymentId,
        {
          kind: PaymentReversalKind.REFUND,
          amountCents: 400,
          reason: 'Item devolvido',
        },
        `wallet-partial-${randomUUID()}`,
      );

      await expect(wallet.overview(user)).resolves.toMatchObject({
        balanceCents: 600,
      });

      const settled = await wallet.settle(user, fixture.registerAId, []);
      expect(settled).toEqual({ count: 1, amountCents: 600 });

      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        });
      expect(payment.cashRegisterId).toBe(fixture.registerAId);
      await expect(wallet.overview(user)).resolves.toMatchObject({
        balanceCents: 0,
      });
    },
  );

  ti('estorno recusado não deixa compensação pela metade', async () => {
    const fixture = await seedWallet(prismaControl, tenantId);
    const { wallet, bills } = buildWallet(prismaControl);
    const user = actor(fixture, 'gerente');

    await expect(
      bills.reversePayment(
        user,
        fixture.billId,
        fixture.paymentId,
        {
          kind: PaymentReversalKind.REFUND,
          amountCents: AMOUNT_CENTS + 500,
          reason: 'Estorno maior que o pagamento',
        },
        `wallet-overflow-${randomUUID()}`,
      ),
    ).rejects.toThrow(/saldo reversivel/i);

    await expect(
      prismaControl.paymentReversal.count({
        where: { tenantId: fixture.tenantId },
      }),
    ).resolves.toBe(0);
    await expect(wallet.overview(user)).resolves.toMatchObject({
      balanceCents: AMOUNT_CENTS,
    });
  });

  ti(
    'varredura concorrente ao estorno espera a compensação e leva o líquido',
    async () => {
      const fixture = await seedWallet(prismaControl, tenantId);
      const gate = createGate();
      const reversalSide = buildWallet(
        gatedPrisma(prismaA, gate, [{ model: 'bill', method: 'findUnique' }]),
      );
      const sweepSide = buildWallet(prismaB);
      const user = actor(fixture, 'gerente');

      // O estorno entra na transação, lança a compensação e congela antes de
      // recalcular a conta — ou seja, com a compensação ainda NÃO confirmada.
      const reversal = swallow(
        reversalSide.bills.reversePayment(
          user,
          fixture.billId,
          fixture.paymentId,
          {
            kind: PaymentReversalKind.REFUND,
            amountCents: AMOUNT_CENTS,
            reason: 'Cartão recusado na maquininha',
          },
          `wallet-race-${randomUUID()}`,
        ),
      );
      await gate.hit;

      const sweep = swallow(
        sweepSide.wallet.settle(
          actor(fixture, 'operador-b'),
          fixture.registerAId,
          [],
        ),
      );
      let swept = false;
      void sweep.then(() => {
        swept = true;
      });
      await settledWithin(sweep, 800);
      // Varrer AGORA levaria para a gaveta um dinheiro que já voltou ao cliente.
      expect(swept).toBe(false);

      gate.release();
      expectNoFailure(await reversal);
      const settled = expectSettlement(await sweep);

      expect(settled.count).toBe(1);
      expect(settled.amountCents).toBe(0);
      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { id: fixture.paymentId },
        });
      expect(payment.cashRegisterId).toBe(fixture.registerAId);
      await expect(
        sweepSide.wallet.overview(actor(fixture, 'operador-b')),
      ).resolves.toMatchObject({ balanceCents: 0 });
    },
  );
});

// ---------------------------------------------------------------------------

type Fixture = Awaited<ReturnType<typeof seedWallet>>;
type Settlement = { count: number; amountCents: number };
type WalletOverview = Awaited<ReturnType<CashWalletService['overview']>>;

function buildWallet(prisma: PrismaService) {
  const auditMock = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
  const audit = auditMock as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const branchSettings = {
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
  const wallet = new CashWalletService(prisma, audit, realtime);
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue(branchSettings),
      getBranchSettings: jest.fn((user: JwtPayload) =>
        Promise.resolve({
          ...branchSettings,
          tenantId: user.tenantId,
          branchId: user.branchId,
          timeZone: 'America/Sao_Paulo',
          currency: 'BRL',
          locale: 'pt-BR',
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
    } as unknown as SettingsService,
    {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
    } as unknown as StockService,
    wallet,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
  return { wallet, bills, audit: auditMock, realtime };
}

/**
 * O OUTRO LADO DOS DESTINOS. `settle` é uma das quatro portas de um pagamento;
 * as outras três moram aqui. Provar a exclusão mútua exige o serviço real dos
 * dois lados — um mock diria só que o filtro que eu mesmo escrevi foi chamado.
 */
function buildRegisters(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  return new CashRegistersService(
    prisma,
    audit,
    realtime,
    {
      getEffectiveSettings: jest.fn().mockResolvedValue({}),
    } as unknown as SettingsService,
    { createOrUpdate: jest.fn() } as unknown as OperationalAlertsService,
  );
}

function actor(fixture: Fixture, sub: string): JwtPayload {
  return {
    sub,
    tenantId: fixture.tenantId,
    branchId: fixture.branchId,
    email: `${sub}@mawall.invalid`,
    authVersion: 1,
  };
}

function expectSettlement(outcome: Settlement | Error): Settlement {
  if (outcome instanceof Error) throw outcome;
  return outcome;
}

function expectNoFailure(outcome: unknown) {
  if (outcome instanceof Error) throw outcome;
}

/** Recusa é resultado: uma varredura que "não achou nada" não é a mesma coisa. */
function expectFailure(outcome: unknown, pattern: RegExp) {
  if (!(outcome instanceof Error)) {
    throw new Error(
      `Esperava recusa da varredura, veio ${JSON.stringify(outcome)}.`,
    );
  }
  expect(outcome.message).toMatch(pattern);
  return outcome;
}

function walletRow(overview: WalletOverview, entryId: string) {
  const row = overview.entries.find((entry) => entry.id === entryId);
  if (!row) throw new Error(`Entrada ${entryId} sumiu do extrato da carteira.`);
  return row as unknown as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Gate de um lado só: A congela, B roda ou espera pela trava. Uma barreira
// simétrica travaria o teste DEPOIS da correção, porque B nunca passaria.
// ---------------------------------------------------------------------------

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((resolve) => (resolveHit = resolve));
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
  return {
    hit,
    async waitIfArmed() {
      if (!armed) return;
      armed = false;
      resolveHit();
      await released;
    },
    release: () => resolveRelease(),
  };
}

type GateTarget = { model: string; method?: string };

/**
 * A primeira instrução da varredura DENTRO da transação — hoje a trava do caixa
 * aberto, antes dela a reivindicação da entrada. O alvo tem de existir NOS DOIS
 * estados do código (o `updateMany` da versão que só lia e escrevia por id, o
 * `$queryRaw` da versão que trava e reivindica). Um gate que só conhece um dos
 * dois passaria a travar o teste em vez de medir a corrida.
 */
const FIRST_WRITE: GateTarget[] = [
  { model: 'cashWalletEntry', method: 'updateMany' },
  { model: '$queryRaw' },
];

type GatedDelegate = Record<string, (...args: unknown[]) => Promise<unknown>>;

function gatedTx(
  tx: Prisma.TransactionClient,
  gate: Gate,
  targets: GateTarget[],
) {
  return new Proxy(tx, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof property !== 'string') return value;

      if (targets.some((t) => t.model === property && !t.method)) {
        const fn = value as (...args: unknown[]) => Promise<unknown>;
        return async (...args: unknown[]) => {
          await gate.waitIfArmed();
          return fn.apply(target, args);
        };
      }

      const methods = targets
        .filter((t) => t.model === property && t.method)
        .map((t) => t.method);
      if (methods.length === 0) return value;

      const delegate = value as GatedDelegate;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (
            typeof innerProperty !== 'string' ||
            !methods.includes(innerProperty)
          ) {
            return Reflect.get(inner, innerProperty, inner) as unknown;
          }
          return async (...args: unknown[]) => {
            await gate.waitIfArmed();
            return inner[innerProperty](...args);
          };
        },
      });
    },
  });
}

/** Mesmo gate para o serviço que abre a própria transação. */
function gatedPrisma(
  prisma: PrismaService,
  gate: Gate,
  targets: GateTarget[],
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return (
        handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          maxWait?: number;
          timeout?: number;
          isolationLevel?: Prisma.TransactionIsolationLevel;
        },
      ) =>
        target.$transaction(
          (tx) => handler(gatedTx(tx, gate, targets)),
          options,
        );
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// ---------------------------------------------------------------------------

async function seedWallet(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const orderId = randomUUID();
  const billId = randomUUID();
  const paymentId = randomUUID();
  const entryId = randomUUID();
  const registerAId = randomUUID();
  const registerBId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `cash-wallet-branch-${randomUUID()}`,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `BAL-${randomUUID().slice(0, 8)}`,
      channel: 'COUNTER',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: AMOUNT_CENTS,
      totalCents: AMOUNT_CENTS,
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
      subtotalCents: AMOUNT_CENTS,
      totalCents: AMOUNT_CENTS,
      paidCents: AMOUNT_CENTS,
    },
  });
  // Sem item a conta recalcula para total ZERO e o estorno cai no piso
  // financeiro por um motivo que nada tem a ver com a carteira.
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Marmita',
      quantity: 1,
      unitPriceCents: AMOUNT_CENTS,
      totalCents: AMOUNT_CENTS,
    },
  });
  // Só existe UM caixa aberto por filial (índice parcial
  // `CashRegister_one_open_per_branch_key`). O segundo destino nasce fechado e
  // entra em cena na virada de turno, que é justamente quando a varredura
  // pendurada encontra outra gaveta.
  await prisma.cashRegister.create({
    data: {
      id: registerAId,
      tenantId,
      branchId,
      name: 'Caixa do dia',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
  await prisma.cashRegister.create({
    data: {
      id: registerBId,
      tenantId,
      branchId,
      name: 'Caixa da noite',
      status: 'CLOSED',
    },
  });
  await prisma.externalPaymentRecord.create({
    data: {
      id: paymentId,
      tenantId,
      branchId,
      billId,
      method: PaymentMethod.CASH,
      amountCents: AMOUNT_CENTS,
      tenderedCents: AMOUNT_CENTS,
      createdBy: 'integration-actor',
    },
  });
  await prisma.cashWalletEntry.create({
    data: {
      id: entryId,
      tenantId,
      branchId,
      paymentId,
      method: PaymentMethod.CASH,
      amountCents: AMOUNT_CENTS,
      reason: 'Pagamento fora do horario do caixa',
      createdBy: 'integration-actor',
    },
  });

  return {
    tenantId,
    branchId,
    billId,
    paymentId,
    entryId,
    registerAId,
    registerBId,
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
