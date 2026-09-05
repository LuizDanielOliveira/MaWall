import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  PaymentMethod,
  PaymentChargeStatus,
  PaymentReversalKind,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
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
import { BillsService } from './bills.service';
import { PaymentChargesService } from '../payments/payment-charges.service';
import type { PagSeguroClient } from '../payments/pagseguro.client';
import type {
  PixOnlineProvider,
  PixOnlineProviderRegistry,
} from '../payments/pix-online-provider.port';
import { BillSplitInputMode } from './dto/split-bill.dto';

jest.setTimeout(30_000);

const FIRST_ROUND_CENTS = 4_000;
const SECOND_ROUND_CENTS = 1_500;

/**
 * A divisao da conta e a particao de um SNAPSHOT do total. Quem divide, paga
 * uma parte e VOLTA A CONSUMIR fica com uma conta cuja soma das partes nao
 * cobre mais o total — e `split()` ja se trancou no primeiro pagamento. Sem a
 * nocao de "saldo fora das partes" nao existe caminho para receber o consumo
 * novo, a conta nunca chega a PAID e a mesa nunca sai de WAITING_PAYMENT.
 *
 * O espelho do mesmo defeito e a SOBRE-COLETA: se o total encolhe depois da
 * divisao (desconto), a soma das partes passa a exceder a conta e cada quinhao
 * cobra o valor antigo — dinheiro a maior, sem troco e sem erro.
 */
describe('BillsService divided bill vs. bill total', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let service: BillsService;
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
    service = billsService(prisma);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Bill split resume tenant',
        slug: `bill-split-resume-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // ExternalPaymentRecord restringe IdempotencyKey e BillSplit, e
      // IdempotencyKey restringe Tenant: a ordem de limpeza e obrigatoria.
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.cashWalletEntry.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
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

  ti(
    'serializes split behind an uncommitted whole-bill reservation and refuses it after commit',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(tenantId, fixture.branchId);
      await service.requestPayment(user, fixture.billId, {});
      const { charges } = chargeService(prisma, service);
      let reserved!: () => void;
      let release!: () => void;
      const reservedBarrier = new Promise<void>((resolve) => {
        reserved = resolve;
      });
      const commitBarrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reservation = prisma.$transaction(async (tx) => {
        const charge = await charges.reservePixChargeWithin(
          tx,
          user,
          fixture.billId,
          { amountCents: FIRST_ROUND_CENTS },
        );
        reserved();
        await commitBarrier;
        return charge;
      });
      await reservedBarrier;
      // A second real Prisma pool starts with the old preflight view, then waits
      // on the Bill lock. Observe that database wait before committing the charge.
      const splitAttempt = billsService(prismaControl)
        .split(user, fixture.billId, {
          mode: BillSplitInputMode.EQUAL,
          count: 2,
        })
        .then(
          (value) => ({ value, error: null }),
          (error: unknown) => ({ value: null, error }),
        );
      const observer = new Client({
        connectionString: process.env.DATABASE_URL,
      });
      let observedLockWait = false;
      try {
        await observer.connect();
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline && !observedLockWait) {
          const waiting = await observer.query<{ waiting: boolean }>(`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database()
              AND wait_event_type = 'Lock'
              AND cardinality(pg_blocking_pids(pid)) > 0
          ) AS waiting
        `);
          observedLockWait = waiting.rows[0].waiting;
          if (!observedLockWait)
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
      } finally {
        release();
        await observer.end();
      }
      await reservation;
      const result = await splitAttempt;
      expect(observedLockWait).toBe(true);
      expect(result.error).toMatchObject({
        response: { code: 'BILL_SPLIT_ACTIVE_CHARGE' },
        status: 409,
      });
      expect(
        await prismaControl.billSplit.count({
          where: { billId: fixture.billId },
        }),
      ).toBe(0);
      expect(
        await prismaControl.paymentCharge.count({
          where: { billId: fixture.billId },
        }),
      ).toBe(1);
    },
  );

  for (const status of [
    PaymentChargeStatus.PENDING,
    PaymentChargeStatus.PAID,
    PaymentChargeStatus.DISPUTED,
  ]) {
    ti(
      `blocks first split while a whole-bill charge is ${status}`,
      async () => {
        const fixture = await seedOccupiedTable(prismaControl, tenantId);
        const user = actor(tenantId, fixture.branchId);
        await service.requestPayment(user, fixture.billId, {});
        const { charges } = chargeService(prisma, service);
        const charge = await charges.createPixCharge(user, fixture.billId, {
          amountCents: FIRST_ROUND_CENTS,
        });
        await prismaControl.paymentCharge.update({
          where: { id: charge.id },
          data: { status },
        });
        await expect(
          service.split(user, fixture.billId, {
            mode: BillSplitInputMode.EQUAL,
            count: 2,
          }),
        ).rejects.toMatchObject({
          response: { code: 'BILL_SPLIT_ACTIVE_CHARGE' },
          status: 409,
        });
        expect(
          await prismaControl.billSplit.count({
            where: { billId: fixture.billId },
          }),
        ).toBe(0);
        expect(
          await prismaControl.paymentCharge.count({
            where: { billId: fixture.billId },
          }),
        ).toBe(1);
      },
    );
  }

  for (const status of [
    PaymentChargeStatus.EXPIRED,
    PaymentChargeStatus.CANCELLED,
    PaymentChargeStatus.FAILED,
  ]) {
    ti(
      `allows first split after a whole-bill charge is ${status}`,
      async () => {
        const fixture = await seedOccupiedTable(prismaControl, tenantId);
        const user = actor(tenantId, fixture.branchId);
        await service.requestPayment(user, fixture.billId, {});
        const { charges } = chargeService(prisma, service);
        const charge = await charges.createPixCharge(user, fixture.billId, {
          amountCents: FIRST_ROUND_CENTS,
        });
        await prismaControl.paymentCharge.update({
          where: { id: charge.id },
          data: { status },
        });
        expect(
          (
            await service.split(user, fixture.billId, {
              mode: BillSplitInputMode.EQUAL,
              count: 2,
            })
          ).splits,
        ).toHaveLength(2);
      },
    );
  }

  ti(
    'keeps the original whole-bill Pix payable exactly once after a rejected split',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(tenantId, fixture.branchId);
      await service.requestPayment(user, fixture.billId, {});
      const { charges, markPaid, createPixCharge } = chargeService(
        prisma,
        service,
      );
      const charge = await charges.createPixCharge(user, fixture.billId, {
        amountCents: FIRST_ROUND_CENTS,
      });
      await expect(
        service.split(user, fixture.billId, {
          mode: BillSplitInputMode.EQUAL,
          count: 2,
        }),
      ).rejects.toThrow();
      markPaid(charge.providerChargeId!);
      await charges.refreshAndSettle(user, charge.id);
      await charges.refreshAndSettle(user, charge.id);
      const paid = await service.findOne(user, fixture.billId);
      expect(paid.paidCents).toBe(FIRST_ROUND_CENTS);
      expect(
        paid.payments.filter(
          (payment) => payment.method === PaymentMethod.PIX_ONLINE,
        ),
      ).toHaveLength(1);
      expect(createPixCharge).toHaveBeenCalledTimes(1);
      expect((await charges.getCharge(user, charge.id)).status).toBe(
        PaymentChargeStatus.SETTLED,
      );
    },
  );

  ti(
    'refuses split Pix and manual money against a legacy overlapping whole-bill charge',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(tenantId, fixture.branchId);
      await service.requestPayment(user, fixture.billId, {});
      const divided = await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      // Represents historical inconsistent data; new allocation writes cannot create it.
      await prismaControl.paymentCharge.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          amountCents: FIRST_ROUND_CENTS,
          status: PaymentChargeStatus.PENDING,
          createdBy: user.sub,
        },
      });
      const { charges, createPixCharge } = chargeService(prisma, service);
      await expect(
        charges.createPixCharge(user, fixture.billId, {
          amountCents: divided.splits[0].totalCents,
          billSplitId: divided.splits[0].id,
        }),
      ).rejects.toMatchObject({
        response: { code: 'PAYMENT_TARGET_OVERLAP' },
        status: 409,
      });
      await expect(
        service.registerPayment(
          user,
          fixture.billId,
          {
            method: PaymentMethod.CASH,
            amountCents: divided.splits[0].totalCents,
            billSplitId: divided.splits[0].id,
          },
          `overlap-${randomUUID()}`,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PAYMENT_TARGET_OVERLAP' },
        status: 409,
      });
      expect(createPixCharge).not.toHaveBeenCalled();
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { billId: fixture.billId },
        }),
      ).toBe(0);
      expect(
        await prismaControl.paymentCharge.count({
          where: { billId: fixture.billId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'allows independent split Pix reservations and keeps pending promises unpaid through settlement',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(tenantId, fixture.branchId);
      await service.requestPayment(user, fixture.billId, {});
      const divided = await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      for (const [index, split] of divided.splits.entries()) {
        await service.registerPayment(
          user,
          fixture.billId,
          {
            method: PaymentMethod.PENDING,
            amountCents: index === 0 ? split.totalCents : split.totalCents / 2,
            billSplitId: split.id,
            walletReason: 'Aguardando recebimento real',
          },
          `pending-${randomUUID()}`,
        );
      }
      const pending = await service.findOne(user, fixture.billId);
      expect(pending.paidCents).toBe(0);
      expect(pending.splits.every((split) => !split.isPaid)).toBe(true);
      expect(
        pending.splits.every(
          (split) => split.payments[0].method === PaymentMethod.PENDING,
        ),
      ).toBe(true);
      expect(
        await prismaControl.cashWalletEntry.count({ where: { tenantId } }),
      ).toBe(0);
      const { charges, markPaid } = chargeService(prisma, service);
      const reserved = [];
      for (const split of divided.splits) {
        reserved.push(
          await charges.createPixCharge(user, fixture.billId, {
            amountCents: split.totalCents,
            billSplitId: split.id,
          }),
        );
      }
      expect(reserved).toHaveLength(2);
      for (const charge of reserved) {
        markPaid(charge.providerChargeId!);
        await charges.refreshAndSettle(user, charge.id);
        await charges.refreshAndSettle(user, charge.id);
      }
      const paid = await service.findOne(user, fixture.billId);
      expect(paid.paidCents).toBe(FIRST_ROUND_CENTS);
      expect(paid.splits.every((split) => split.isPaid)).toBe(true);
      expect(
        paid.payments.filter(
          (payment) => payment.method === PaymentMethod.PIX_ONLINE,
        ),
      ).toHaveLength(2);
    },
  );

  for (const method of [PaymentMethod.CASH, PaymentMethod.PIX_ONLINE]) {
    ti(
      `receives the other split by ${method} after a settled split enters mediation`,
      async () => {
        const fixture = await seedOccupiedTable(prismaControl, tenantId);
        const user = actor(tenantId, fixture.branchId);
        await service.requestPayment(user, fixture.billId, {});
        const divided = await service.split(user, fixture.billId, {
          mode: BillSplitInputMode.EQUAL,
          count: 2,
        });
        const [first, second] = divided.splits;
        const { charges, markPaid, markDisputed } = chargeService(
          prisma,
          service,
        );
        const charge = await charges.createPixCharge(user, fixture.billId, {
          amountCents: first.totalCents,
          billSplitId: first.id,
        });
        markPaid(charge.providerChargeId!);
        await charges.refreshAndSettle(user, charge.id);
        markDisputed(charge.providerChargeId!);
        await expect(
          charges.settleFromWebhook(charge.providerChargeId!, 'mercadopago'),
        ).resolves.toBe('OK');
        const disputed = await charges.getCharge(user, charge.id);
        expect(disputed.status).toBe(PaymentChargeStatus.DISPUTED);
        expect(disputed.settledAt).not.toBeNull();
        expect((await service.findOne(user, fixture.billId)).paidCents).toBe(
          first.totalCents,
        );

        if (method === PaymentMethod.PIX_ONLINE) {
          const next = await charges.createPixCharge(user, fixture.billId, {
            amountCents: second.totalCents,
            billSplitId: second.id,
          });
          markPaid(next.providerChargeId!);
          await charges.refreshAndSettle(user, next.id);
        } else {
          await service.registerPayment(
            user,
            fixture.billId,
            {
              method,
              amountCents: second.totalCents,
              billSplitId: second.id,
            },
            `other-split-${randomUUID()}`,
          );
        }
        const paid = await service.findOne(user, fixture.billId);
        expect(paid.paidCents).toBe(FIRST_ROUND_CENTS);
        expect(paid.payments).toHaveLength(2);
        expect(paid.splits.every((split) => split.isPaid)).toBe(true);
        expect((await charges.getCharge(user, charge.id)).status).toBe(
          PaymentChargeStatus.DISPUTED,
        );
      },
    );
  }

  ti(
    'repairs legacy part flags on refresh and recalc and excludes pending wallet history from custody',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(tenantId, fixture.branchId);
      await service.requestPayment(user, fixture.billId, {});
      const divided = await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      const split = divided.splits[0];
      await service.registerPayment(
        user,
        fixture.billId,
        {
          method: PaymentMethod.PENDING,
          amountCents: split.totalCents,
          billSplitId: split.id,
          walletReason: 'Ainda aguardando',
        },
        `pending-${randomUUID()}`,
      );
      const promise =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { billId: fixture.billId, method: PaymentMethod.PENDING },
        });
      await expect(
        realWallet(prisma).hold(user, [promise.id], 'Ainda nao recebido'),
      ).rejects.toThrow();
      expect(
        await prismaControl.cashWalletEntry.count({
          where: { paymentId: promise.id },
        }),
      ).toBe(0);
      await prismaControl.billSplit.update({
        where: { id: split.id },
        data: { isPaid: true },
      });
      const legacyEntry = await prismaControl.cashWalletEntry.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          paymentId: promise.id,
          method: PaymentMethod.PENDING,
          amountCents: split.totalCents,
          reason: 'Historico incorreto preservado',
          createdBy: user.sub,
        },
      });
      expect(
        (await service.findOne(user, fixture.billId)).splits.find(
          (part) => part.id === split.id,
        )?.isPaid,
      ).toBe(false);
      await service.recalculateBySession(user, fixture.tableSessionId);
      expect(
        (
          await prismaControl.billSplit.findUniqueOrThrow({
            where: { id: split.id },
          })
        ).isPaid,
      ).toBe(false);
      const wallet = realWallet(prisma);
      const overview = await wallet.overview(user);
      expect(overview.balanceCents).toBe(0);
      expect(overview.heldCount).toBe(0);
      expect(overview.byMethod).toEqual([]);
      expect(
        overview.entries.find((entry) => entry.id === legacyEntry.id)
          ?.netAmountCents,
      ).toBe(0);
      await expect(
        wallet.withdraw(user, [legacyEntry.id], 'Deposito de dinheiro'),
      ).rejects.toThrow();
      expect(
        (
          await prismaControl.cashWalletEntry.findUniqueOrThrow({
            where: { id: legacyEntry.id },
          })
        ).status,
      ).toBe('HELD');
      const register = await prismaControl.cashRegister.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          name: 'Caixa de teste',
          status: 'OPEN',
        },
      });
      expect(await wallet.settle(user, register.id, [legacyEntry.id])).toEqual({
        count: 0,
        amountCents: 0,
      });
      expect(
        (
          await prismaControl.externalPaymentRecord.findUniqueOrThrow({
            where: { id: promise.id },
          })
        ).cashRegisterId,
      ).toBeNull();
      await prismaControl.cashRegister.update({
        where: { id: register.id },
        data: { status: 'CLOSED' },
      });
      await service.registerPayment(
        user,
        fixture.billId,
        {
          method: PaymentMethod.CASH,
          amountCents: split.totalCents,
          billSplitId: split.id,
          walletReason: 'Dinheiro recebido apos horario',
        },
        `cash-${randomUUID()}`,
      );
      expect((await wallet.overview(user)).balanceCents).toBe(split.totalCents);
      const payment =
        await prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { billId: fixture.billId, method: PaymentMethod.CASH },
        });
      await service.reversePayment(
        user,
        fixture.billId,
        payment.id,
        {
          kind: PaymentReversalKind.REFUND,
          amountCents: 500,
          reason: 'Devolucao parcial de dinheiro',
        },
        `reverse-${randomUUID()}`,
      );
      const reversed = await service.findOne(user, fixture.billId);
      expect(reversed.paidCents).toBe(split.totalCents - 500);
      expect(reversed.splits.find((part) => part.id === split.id)?.isPaid).toBe(
        false,
      );
      expect((await wallet.overview(user)).balanceCents).toBe(
        split.totalCents - 500,
      );
      const { charges } = chargeService(prisma, service);
      expect(
        await charges.createPixCharge(user, fixture.billId, {
          amountCents: 500,
          billSplitId: split.id,
        }),
      ).toBeDefined();
    },
  );

  ti(
    'mantem a conta quitavel depois de dividir, pagar uma parte e retomar o consumo',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      // 1. Cliente pede a conta da primeira rodada.
      const requested = await service.requestPayment(user, fixture.billId, {});
      expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
      expect(requested.totalCents).toBe(FIRST_ROUND_CENTS);

      // 2. A mesa divide em duas partes iguais.
      const divided = await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      expect(divided.splits).toHaveLength(2);

      // 3. Uma das partes paga a sua.
      const firstPart = divided.splits[0];
      await service.registerPayment(
        user,
        fixture.billId,
        {
          method: PaymentMethod.CASH,
          amountCents: firstPart.totalCents,
          billSplitId: firstPart.id,
        },
        `pay-part-${randomUUID()}`,
      );

      // 4. A mesa desiste de ir embora e volta a consumir.
      const resumed = await service.resume(user, fixture.billId);
      expect(resumed.status).toBe(BillStatus.OPEN);

      // 5. Chega a segunda rodada (o que a comanda faz ao confirmar um pedido).
      await addRound(prismaControl, fixture, SECOND_ROUND_CENTS);

      // 6. A conta e pedida de novo, agora com o consumo novo dentro dela.
      const requestedAgain = await service.requestPayment(
        user,
        fixture.billId,
        {},
      );
      expect(requestedAgain.totalCents).toBe(
        FIRST_ROUND_CENTS + SECOND_ROUND_CENTS,
      );
      expect(requestedAgain.paidCents).toBe(firstPart.totalCents);

      // 7. O operador quita tudo o que a conta ainda deve — e a mesa libera.
      await settleOutstanding(service, user, fixture.billId);

      const settled = await service.findOne(user, fixture.billId);
      expect(settled.paidCents).toBe(FIRST_ROUND_CENTS + SECOND_ROUND_CENTS);
      expect(settled.status).toBe(BillStatus.PAID);

      const closed = await service.close(user, fixture.billId, {});
      expect(closed.status).toBe(BillStatus.CLOSED);
      expect(closed.closedAt).not.toBeNull();
    },
  );

  ti('nao deixa cobrar o consumo retomado duas vezes', async () => {
    const fixture = await seedOccupiedTable(prismaControl, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);

    await service.requestPayment(user, fixture.billId, {});
    const divided = await service.split(user, fixture.billId, {
      mode: BillSplitInputMode.EQUAL,
      count: 2,
    });
    const [firstPart, secondPart] = divided.splits;
    await service.registerPayment(
      user,
      fixture.billId,
      {
        method: PaymentMethod.CASH,
        amountCents: firstPart.totalCents,
        billSplitId: firstPart.id,
      },
      `pay-part-${randomUUID()}`,
    );
    await service.resume(user, fixture.billId);
    await addRound(prismaControl, fixture, SECOND_ROUND_CENTS);
    await service.requestPayment(user, fixture.billId, {});

    // O saldo fora das partes e pagavel UMA vez.
    await service.registerPayment(
      user,
      fixture.billId,
      { method: PaymentMethod.CASH, amountCents: SECOND_ROUND_CENTS },
      `pay-rest-${randomUUID()}`,
    );

    // A segunda tentativa (tela desatualizada, dois operadores) nao pode entrar
    // como dinheiro novo: o saldo nao alocado ja foi coberto.
    await expect(
      service.registerPayment(
        user,
        fixture.billId,
        { method: PaymentMethod.CASH, amountCents: SECOND_ROUND_CENTS },
        `pay-rest-again-${randomUUID()}`,
      ),
    ).rejects.toThrow(
      'Selecione uma parte da divisao para registrar o pagamento.',
    );

    const midway = await service.findOne(user, fixture.billId);
    expect(midway.paidCents).toBe(firstPart.totalCents + SECOND_ROUND_CENTS);

    // A parte que ainda deve continua cobravel, e a conta fecha no valor exato.
    await service.registerPayment(
      user,
      fixture.billId,
      {
        method: PaymentMethod.CASH,
        amountCents: secondPart.totalCents,
        billSplitId: secondPart.id,
      },
      `pay-second-part-${randomUUID()}`,
    );

    const settled = await service.findOne(user, fixture.billId);
    expect(settled.paidCents).toBe(settled.totalCents);
    expect(settled.paidCents).toBe(FIRST_ROUND_CENTS + SECOND_ROUND_CENTS);
    expect(settled.status).toBe(BillStatus.PAID);
  });

  ti(
    'conta dividida que nao foi retomada continua exigindo o quinhao',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await service.requestPayment(user, fixture.billId, {});
      await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });

      await expect(
        service.registerPayment(
          user,
          fixture.billId,
          { method: PaymentMethod.CASH, amountCents: FIRST_ROUND_CENTS },
          `pay-whole-${randomUUID()}`,
        ),
      ).rejects.toThrow(
        'Selecione uma parte da divisao para registrar o pagamento.',
      );

      const untouched = await service.findOne(user, fixture.billId);
      expect(untouched.paidCents).toBe(0);
    },
  );

  ti(
    'reparte o desconto entre as partes em vez de cobrar o valor antigo',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await service.requestPayment(user, fixture.billId, {});
      const divided = await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      const staleFirstPart = divided.splits[0];
      expect(staleFirstPart.totalCents).toBe(FIRST_ROUND_CENTS / 2);

      // O gerente da desconto DEPOIS de dividir. O total encolhe — e cada quinhao
      // tem de encolher junto, senao o desconto cai inteiro sobre quem pagar por
      // ultimo (ou vira cobranca a maior).
      const discounted = await service.applyDiscount(user, fixture.billId, {
        discountCents: 1_000,
        note: 'Cortesia do gerente',
      });
      expect(discounted.totalCents).toBe(FIRST_ROUND_CENTS - 1_000);
      expect(sumSplits(discounted)).toBe(discounted.totalCents);
      expect(discounted.splits.map((split) => split.totalCents)).toEqual([
        1_500, 1_500,
      ]);

      // A tela que ainda mostra o valor velho nao consegue cobrar a maior.
      await expect(
        service.registerPayment(
          user,
          fixture.billId,
          {
            method: PaymentMethod.CASH,
            amountCents: staleFirstPart.totalCents,
            billSplitId: staleFirstPart.id,
          },
          `overcollect-${randomUUID()}`,
        ),
      ).rejects.toThrow('Pagamento maior que o valor restante');

      for (const split of discounted.splits) {
        await service.registerPayment(
          user,
          fixture.billId,
          {
            method: PaymentMethod.CASH,
            amountCents: split.totalCents,
            billSplitId: split.id,
          },
          `pay-part-${randomUUID()}`,
        );
      }

      const settled = await service.findOne(user, fixture.billId);
      expect(settled.totalCents).toBe(FIRST_ROUND_CENTS - 1_000);
      expect(settled.paidCents).toBe(settled.totalCents);
      expect(settled.status).toBe(BillStatus.PAID);
    },
  );

  ti(
    'joga o desconto sobre quem ainda deve, sem mexer na parte ja paga',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await service.requestPayment(user, fixture.billId, {});
      const divided = await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      const [firstPart, secondPart] = divided.splits;

      await service.registerPayment(
        user,
        fixture.billId,
        {
          method: PaymentMethod.CASH,
          amountCents: firstPart.totalCents,
          billSplitId: firstPart.id,
        },
        `pay-part-${randomUUID()}`,
      );

      const discounted = await service.applyDiscount(user, fixture.billId, {
        discountCents: 1_000,
        note: 'Cortesia do gerente',
      });

      // Dinheiro recebido e piso: a parte paga nao encolhe (isso seria prometer
      // um troco que ninguem devolveu). O desconto inteiro vai para a que deve.
      expect(sumSplits(discounted)).toBe(discounted.totalCents);
      expect(splitById(discounted, firstPart.id).totalCents).toBe(
        firstPart.totalCents,
      );
      expect(splitById(discounted, secondPart.id).totalCents).toBe(
        secondPart.totalCents - 1_000,
      );

      await service.registerPayment(
        user,
        fixture.billId,
        {
          method: PaymentMethod.CASH,
          amountCents: splitById(discounted, secondPart.id).totalCents,
          billSplitId: secondPart.id,
        },
        `pay-second-part-${randomUUID()}`,
      );

      const settled = await service.findOne(user, fixture.billId);
      expect(settled.paidCents).toBe(settled.totalCents);
      expect(settled.status).toBe(BillStatus.PAID);
    },
  );

  ti(
    'recusa o desconto que exigiria devolver dinheiro ja recebido',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await service.requestPayment(user, fixture.billId, {});
      const divided = await service.split(user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      const [firstPart] = divided.splits;

      await service.registerPayment(
        user,
        fixture.billId,
        {
          method: PaymentMethod.CASH,
          amountCents: firstPart.totalCents,
          billSplitId: firstPart.id,
        },
        `pay-part-${randomUUID()}`,
      );

      // 2500 de desconto deixaria a conta em 1500 — abaixo dos 2000 que ja
      // entraram no caixa. Isso e um estorno disfarcado, e tem de ser pedido
      // como estorno.
      await expect(
        service.applyDiscount(user, fixture.billId, {
          discountCents: 2_500,
          note: 'Desconto grande demais',
        }),
      ).rejects.toThrow('abaixo do que ja foi recebido');

      // E a recusa nao deixa rastro: o desconto nao entrou pela metade.
      const untouched = await service.findOne(user, fixture.billId);
      expect(untouched.discountCents).toBe(0);
      expect(untouched.totalCents).toBe(FIRST_ROUND_CENTS);
      expect(sumSplits(untouched)).toBe(FIRST_ROUND_CENTS);
    },
  );

  /**
   * O caminho INDIVISO, que e o do dia a dia. A regra "o que ja foi recebido e
   * piso" nasceu dentro de `reproportionSplits`, que retorna cedo quando nao ha
   * partes — entao a conta comum ficava de fora e o desconto podia deixar o
   * total ABAIXO do que ja entrou no caixa, sem troco e sem estorno.
   */
  ti(
    'recusa o desconto que deixaria a conta comum abaixo do que ja foi recebido',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await service.requestPayment(user, fixture.billId, {});
      await service.registerPayment(
        user,
        fixture.billId,
        { method: PaymentMethod.CASH, amountCents: 3_900 },
        `pay-most-${randomUUID()}`,
      );

      await expect(
        service.applyDiscount(user, fixture.billId, {
          discountCents: 800,
          note: 'Desconto depois de quase tudo pago',
        }),
      ).rejects.toThrow('abaixo do que ja foi recebido');

      const untouched = await service.findOne(user, fixture.billId);
      expect(untouched.discountCents).toBe(0);
      expect(untouched.totalCents).toBe(FIRST_ROUND_CENTS);
      expect(untouched.paidCents).toBe(3_900);
    },
  );
});

function sumSplits(bill: { splits: Array<{ totalCents: number }> }) {
  return bill.splits.reduce((total, split) => total + split.totalCents, 0);
}

function splitById(
  bill: { splits: Array<{ id: string; totalCents: number }> },
  splitId: string,
) {
  const split = bill.splits.find((candidate) => candidate.id === splitId);
  if (!split) throw new Error(`Parte ${splitId} sumiu da conta`);
  return split;
}

/**
 * Quita a conta como um operador faria no terminal: primeiro cada parte da
 * divisao que ainda deve, depois o que sobrar fora das partes. A ordem importa
 * — o saldo nao alocado so existe DEPOIS que as partes foram cobertas.
 */
async function settleOutstanding(
  service: BillsService,
  user: JwtPayload,
  billId: string,
) {
  const bill = await service.findOne(user, billId);

  for (const split of bill.splits) {
    const splitPaidCents = split.payments.reduce(
      (total, payment) =>
        total +
        payment.amountCents -
        payment.reversals.reduce(
          (reversed, reversal) => reversed + reversal.amountCents,
          0,
        ),
      0,
    );
    const splitRemainingCents = split.totalCents - splitPaidCents;
    if (splitRemainingCents <= 0) continue;
    await service.registerPayment(
      user,
      billId,
      {
        method: PaymentMethod.CASH,
        amountCents: splitRemainingCents,
        billSplitId: split.id,
      },
      `settle-part-${randomUUID()}`,
    );
  }

  const afterParts = await service.findOne(user, billId);
  const remainingCents = afterParts.totalCents - afterParts.paidCents;
  if (remainingCents <= 0) return;

  await service.registerPayment(
    user,
    billId,
    { method: PaymentMethod.CASH, amountCents: remainingCents },
    `settle-rest-${randomUUID()}`,
  );
}

async function addRound(
  prisma: PrismaService,
  fixture: { tenantId: string; branchId: string; billId: string },
  totalCents: number,
) {
  await prisma.billItem.create({
    data: {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      billId: fixture.billId,
      nameSnapshot: 'Rodada 2',
      quantity: 1,
      unitPriceCents: totalCents,
      totalCents,
    },
  });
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
      slug: `bill-split-resume-branch-${randomUUID()}`,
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
      subtotalCents: FIRST_ROUND_CENTS,
      totalCents: FIRST_ROUND_CENTS,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Rodada 1',
      quantity: 1,
      unitPriceCents: FIRST_ROUND_CENTS,
      totalCents: FIRST_ROUND_CENTS,
    },
  });

  return { tenantId, branchId, tableId, tableSessionId, billId };
}

function billsService(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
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
  const settings = {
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
  } as unknown as SettingsService;
  const stock = {
    consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
  } as unknown as StockService;
  const wallet = realWallet(prisma);

  return new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    wallet,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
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

function realWallet(prisma: PrismaService) {
  return new CashWalletService(
    prisma,
    {
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    {
      emitToBranch: jest.fn(),
    } as unknown as RealtimeService,
  );
}

/** Fake only the external PSP boundary; reservation, tenant scoping and settlement use real services/DB. */
function chargeService(prisma: PrismaService, bills: BillsService) {
  const paid = new Set<string>();
  const disputed = new Set<string>();
  const amounts = new Map<string, number>();
  const createPixCharge = jest.fn(
    (input: Parameters<PixOnlineProvider['createPixCharge']>[0]) => {
      const id = `test-${input.referenceId}`;
      amounts.set(id, input.amountCents);
      return Promise.resolve({
        providerChargeId: id,
        qrText: `test-qr-${id}`,
        qrImageUrl: null,
        status: 'pending',
        expiresAtIso: input.expiresAtIso,
        accountRef: 'isolated-test-account',
      });
    },
  );
  const provider: PixOnlineProvider = {
    provider: 'mercadopago',
    environment: 'sandbox',
    accountRef: 'isolated-test-account',
    createPixCharge,
    consultCharge: jest.fn((id: string) =>
      Promise.resolve({
        providerChargeId: id,
        paid: paid.has(id) && !disputed.has(id),
        providerStatus: disputed.has(id)
          ? 'in_mediation'
          : paid.has(id)
            ? 'approved'
            : 'pending',
        dispute: disputed.has(id) ? ('MEDIATION' as const) : null,
        refundableChargeId: id,
        refundedChargeId: null,
        refundedCents: 0,
        authorizedChargeId: null,
        paidCents: paid.has(id) ? amounts.get(id)! : 0,
        feeCents: null,
        settlementDateIso: null,
      }),
    ),
    refundPixCharge: jest.fn(() =>
      Promise.reject(new Error('Unexpected external refund')),
    ),
  };
  const registry: PixOnlineProviderRegistry = {
    for: jest.fn(() => Promise.resolve(provider)),
  };
  const charges = new PaymentChargesService(
    prisma,
    {
      enabled: () => false,
    } as unknown as PagSeguroClient,
    bills,
    undefined,
    undefined,
    registry,
  );
  return {
    charges,
    createPixCharge,
    markPaid: (id: string) => paid.add(id),
    markDisputed: (id: string) => disputed.add(id),
  };
}
