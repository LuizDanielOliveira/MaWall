import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderChannel,
  OrderStatus,
  PaymentMethod,
} from '@prisma/client';
import { Client } from 'pg';
import type { JwtPayload } from '../auth/auth.types';
import { ReportsService } from '../reports/reports.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { PrismaService } from './prisma.service';

/**
 * Prova do backfill 20260807210000_backfill_channel_bill_subtotal.
 *
 * A correcao do DirectOrderService (G2 EXTENSAO) so vale para contas NOVAS:
 * toda Bill de canal com taxa de entrega criada antes do deploy ficou no
 * banco com o subtotal so da comida, e o relatorio de reconciliacao
 * (`bills_integrity`) acusa a conta como divergente em QUALQUER consulta de
 * periodo passado — para sempre, porque nenhum caminho de producao reescreve
 * o subtotal de conta de canal. O reparo e a migracao de dados acima; este
 * spec executa o arquivo SQL VERBATIM contra um mundo semeado na forma
 * historica e prova quatro coisas:
 *
 *   1. o sintoma: a conta pre-correcao reprova `bills_integrity` no periodo
 *      em que fechou (o vermelho que o dono veria);
 *   2. o reparo: depois da migracao o mesmo relatorio fica allOk e o total
 *      cobrado do cliente nao muda um centavo;
 *   3. o escopo: conta divergente por OUTRO motivo continua acusada (a
 *      migracao nao "conserta" as cegas) e conta de mesa fica intocada mesmo
 *      na forma reparavel;
 *   4. a idempotencia: rodar o arquivo de novo nao toca nenhuma linha.
 *
 * SEED CRU DE PROPOSITO: diferente do harness G2 (que seeda pelos servicos
 * reais), aqui o INSERT direto e o unico jeito honesto — o defeito foi
 * corrigido, entao o codigo de producao atual NAO CONSEGUE mais criar a forma
 * antiga que a migracao repara.
 */

const MIGRATION_SQL = readFileSync(
  join(
    __dirname,
    '..',
    '..',
    'prisma',
    'migrations',
    '20260807210000_backfill_channel_bill_subtotal',
    'migration.sql',
  ),
  'utf8',
);

// Dia (passado) em que as contas historicas fecharam. `resolveRange` parseia
// `T00:00:00`/`T23:59:59.999` em horario local, entao meio-dia local cai
// dentro da janela em qualquer fuso.
const PERIOD = { from: '2026-07-15', to: '2026-07-15' };
const CLOSED_AT = new Date('2026-07-15T12:00:00');

// Conta reparavel: comida 4900 + taxa de entrega 500, total cobrado 5400,
// subtotal semeado do jeito antigo (so a comida).
const FOOD_CENTS = 4_900;
const FEE_CENTS = 500;
const TOTAL_CENTS = FOOD_CENTS + FEE_CENTS;

describe('channel bill subtotal backfill migration', () => {
  let prisma: PrismaService;
  let reports: ReportsService;
  let migrationRunner: Client;

  let tenantId: string;
  let branchFixedId: string;
  let branchControlId: string;
  let repairableBillId: string;
  let divergentBillId: string;
  let sessionBillId: string;
  let updatedAtSeeded: Date;
  let updatedAtAfterRepair: Date;
  const tenantHarness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      tenantHarness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  const auditor = (branchId: string): JwtPayload => ({
    sub: 'auditor-backfill',
    tenantId,
    branchId,
    email: 'auditor.backfill@mawall.invalid',
  });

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

    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    reports = new ReportsService(prisma);

    // O runner da migracao e um Client pg cru: o arquivo tem multiplos
    // statements (SETs + UPDATE) e precisa rodar exatamente como o
    // `prisma migrate deploy` o rodaria — verbatim, sem parafrase.
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    migrationRunner = new Client({ connectionString: url.toString() });
    await migrationRunner.connect();
    await migrationRunner.query(`SET search_path TO public`);

    tenantId = randomUUID();
    const suffix = tenantId.slice(0, 8);
    await tenantHarness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Backfill Proof',
        slug: `backfill-proof-${suffix}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await seedHistoricalWorld(suffix);
      updatedAtSeeded = (
        await prisma.bill.findUniqueOrThrow({
          where: { id: repairableBillId },
          select: { updatedAt: true },
        })
      ).updatedAt;
    });
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      // FKs financeiras sao RESTRICT: dinheiro sai primeiro, depois as raizes.
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tableSession.deleteMany({ where: { tenantId } });
      await prisma.restaurantTable.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await migrationRunner.end();
    await prisma.onModuleDestroy();
  });

  ti(
    'shows the historical symptom: a pre-fix delivery bill fails bills_integrity for its past period',
    async () => {
      const before = await reports.reconciliation(
        auditor(branchFixedId),
        PERIOD,
      );

      expect(before.allOk).toBe(false);
      const integrity = getCheck(before, 'bills_integrity');
      expect(integrity.ok).toBe(false);
      // Ambos os invariantes quebrados pela MESMA semente antiga: subtotal nao
      // e a soma das linhas (itens) e a formula do total nao fecha.
      const note = 'note' in integrity ? integrity.note : undefined;
      expect(note).toContain('fórmula: 1');
      expect(note).toContain('itens: 1');
    },
  );

  ti(
    'repairs exactly the seeded defect and turns the past-period reconciliation green',
    async () => {
      await migrationRunner.query(MIGRATION_SQL);

      const repaired = await prisma.bill.findUniqueOrThrow({
        where: { id: repairableBillId },
        select: { subtotalCents: true, totalCents: true, updatedAt: true },
      });
      // Subtotal agora e a soma das linhas da conta; o total cobrado do
      // cliente nao mudou um centavo.
      expect(repaired.subtotalCents).toBe(TOTAL_CENTS);
      expect(repaired.totalCents).toBe(TOTAL_CENTS);
      expect(repaired.updatedAt.getTime()).toBeGreaterThan(
        updatedAtSeeded.getTime(),
      );
      updatedAtAfterRepair = repaired.updatedAt;

      const after = await reports.reconciliation(
        auditor(branchFixedId),
        PERIOD,
      );
      expect(getCheck(after, 'bills_integrity').ok).toBe(true);
      expect(after.allOk).toBe(true);
    },
  );

  ti(
    'leaves a bill that diverges for any other reason flagged instead of "fixing" it blindly',
    async () => {
      const divergent = await prisma.bill.findUniqueOrThrow({
        where: { id: divergentBillId },
        select: { subtotalCents: true, totalCents: true },
      });
      // Somar as linhas nao restauraria a formula do total (1300 != 1200):
      // adotar a soma esconderia uma divergencia real. A migracao nao toca.
      expect(divergent.subtotalCents).toBe(1_000);
      expect(divergent.totalCents).toBe(1_200);

      const report = await reports.reconciliation(
        auditor(branchControlId),
        PERIOD,
      );
      expect(getCheck(report, 'bills_integrity').ok).toBe(false);
    },
  );

  ti(
    'never touches a table-session bill, even in the repairable shape',
    async () => {
      const sessionBill = await prisma.bill.findUniqueOrThrow({
        where: { id: sessionBillId },
        select: { subtotalCents: true },
      });
      // Forma identica a reparavel (soma das linhas fecharia a formula), mas
      // conta de mesa e mantida por recalculateBill — fora do escopo.
      expect(sessionBill.subtotalCents).toBe(1_500);
    },
  );

  ti('is idempotent: a second run touches nothing', async () => {
    await migrationRunner.query(MIGRATION_SQL);

    const again = await prisma.bill.findUniqueOrThrow({
      where: { id: repairableBillId },
      select: { subtotalCents: true, updatedAt: true },
    });
    expect(again.subtotalCents).toBe(TOTAL_CENTS);
    // updatedAt identico prova que o UPDATE nao re-tocou a linha.
    expect(again.updatedAt.getTime()).toBe(updatedAtAfterRepair.getTime());
  });

  // -------------------------------------------------------------------------
  // Mundo historico (forma que o codigo atual nao produz mais)
  // -------------------------------------------------------------------------

  async function seedHistoricalWorld(suffix: string) {
    branchFixedId = randomUUID();
    branchControlId = randomUUID();
    await prisma.branch.createMany({
      data: [
        {
          id: branchFixedId,
          tenantId,
          name: 'Filial reparada',
          slug: `backfill-fixed-${suffix}`,
        },
        {
          id: branchControlId,
          tenantId,
          name: 'Filial controle',
          slug: `backfill-control-${suffix}`,
        },
      ],
    });

    // --- Conta de canal REPARAVEL (a vitima do defeito original) ----------
    repairableBillId = await seedChannelBill({
      branchId: branchFixedId,
      foodCents: FOOD_CENTS,
      feeCents: FEE_CENTS,
      seededSubtotalCents: FOOD_CENTS, // o jeito antigo: so a comida
      totalCents: TOTAL_CENTS,
    });
    // Pagamento integral no periodo, para que o unico vermelho do relatorio
    // seja o proprio defeito de subtotal (e o allOk possa virar no reparo).
    await prisma.externalPaymentRecord.create({
      data: {
        tenantId,
        branchId: branchFixedId,
        billId: repairableBillId,
        method: PaymentMethod.PIX_EXTERNAL,
        amountCents: TOTAL_CENTS,
        tenderedCents: TOTAL_CENTS,
        createdBy: 'legacy-operator',
        createdAt: CLOSED_AT,
      },
    });

    // --- Conta de canal divergente por OUTRO motivo (guard do escopo) -----
    // Linhas somam 1300, mas o total cobrado foi 1200: adotar a soma nao
    // restaura a formula, entao a migracao deve deixar a conta acusada.
    divergentBillId = await seedChannelBill({
      branchId: branchControlId,
      foodCents: 1_000,
      feeCents: 300,
      seededSubtotalCents: 1_000,
      totalCents: 1_200,
    });

    // --- Conta de MESA na forma reparavel (prova do tableSessionId NULL) --
    const tableId = randomUUID();
    await prisma.restaurantTable.create({
      data: {
        id: tableId,
        tenantId,
        branchId: branchControlId,
        code: `M-${suffix}`,
        capacity: 4,
      },
    });
    const sessionId = randomUUID();
    await prisma.tableSession.create({
      data: {
        id: sessionId,
        tenantId,
        branchId: branchControlId,
        tableId,
        openedBy: 'legacy-operator',
      },
    });
    sessionBillId = randomUUID();
    await prisma.bill.create({
      data: {
        id: sessionBillId,
        tenantId,
        branchId: branchControlId,
        tableSessionId: sessionId,
        subtotalCents: 1_500,
        serviceFeeCents: 0,
        totalCents: 2_000,
      },
    });
    await prisma.billItem.create({
      data: {
        tenantId,
        branchId: branchControlId,
        billId: sessionBillId,
        nameSnapshot: 'Prato da mesa',
        quantity: 1,
        unitPriceCents: 2_000,
        totalCents: 2_000,
      },
    });
  }

  async function seedChannelBill(input: {
    branchId: string;
    foodCents: number;
    feeCents: number;
    seededSubtotalCents: number;
    totalCents: number;
  }): Promise<string> {
    const orderId = randomUUID();
    await prisma.order.create({
      data: {
        id: orderId,
        tenantId,
        branchId: input.branchId,
        channel: OrderChannel.DELIVERY,
        status: OrderStatus.DELIVERED,
        createdBy: 'legacy-operator',
        subtotalCents: input.foodCents,
        totalCents: input.totalCents,
      },
    });

    const billId = randomUUID();
    await prisma.bill.create({
      data: {
        id: billId,
        tenantId,
        branchId: input.branchId,
        tableSessionId: null,
        orderId,
        channel: OrderChannel.DELIVERY,
        status: BillStatus.CLOSED,
        subtotalCents: input.seededSubtotalCents,
        serviceFeeCents: 0,
        totalCents: input.totalCents,
        paidCents: input.totalCents,
        closedBy: 'legacy-operator',
        closedAt: CLOSED_AT,
      },
    });
    await prisma.billItem.createMany({
      data: [
        {
          tenantId,
          branchId: input.branchId,
          billId,
          nameSnapshot: 'Combo da casa',
          quantity: 1,
          unitPriceCents: input.foodCents,
          totalCents: input.foodCents,
        },
        {
          tenantId,
          branchId: input.branchId,
          billId,
          nameSnapshot: 'Taxa de entrega',
          quantity: 1,
          unitPriceCents: input.feeCents,
          totalCents: input.feeCents,
        },
      ],
    });
    return billId;
  }
});

type ReconciliationReport = Awaited<
  ReturnType<ReportsService['reconciliation']>
>;

function getCheck(report: ReconciliationReport, key: string) {
  const check = report.checks.find((entry) => entry.key === key);
  if (!check) throw new Error(`Reconciliation check ${key} not found`);
  return check;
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
