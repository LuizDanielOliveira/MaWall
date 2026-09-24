import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import {
  describeFloorDemoPlan,
  resolveFloorDemoPlan,
  seedFloorDemo,
  type FloorDemoPlan,
} from '../../prisma/seed-floor-demo';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { PrismaService } from './prisma.service';

/**
 * MNY-SEED-001 — o razao financeiro nao pode morrer por efeito colateral.
 *
 * Duas metades do mesmo invariante:
 *
 * 1) BANCO. Apagar uma raiz operacional (TableSession, Bill, CashRegister,
 *    Branch) nunca pode destruir um lancamento de dinheiro. Antes desta
 *    correcao a cascata TableSession -> Bill -> ExternalPaymentRecord ->
 *    CashWalletEntry apagava pagamento e saldo de carteira em silencio, e
 *    CashRegister levava junto CashMovement/CashMethodReconciliation.
 *
 * 2) SCRIPT. O seed de demonstracao do salao rodava esse DELETE sem nenhum
 *    gate: banco arbitrario, filial arbitraria ("a primeira que aparecer") e
 *    destruicao por padrao. O gate e uma funcao pura, entao a prova dele nao
 *    precisa de banco e mora aqui junto do invariante que ele protege.
 */

// Toda aresta de FK que chega num modelo financeiro. `r` = RESTRICT (o razao
// segura a raiz), `a` = NO ACTION, `c` = CASCADE. Nenhuma linha de dinheiro
// pode ter apenas arestas `c` ate a raiz.
const FINANCIAL_EDGES = [
  {
    constraint: 'ExternalPaymentRecord_tenantId_branchId_billId_fkey',
    table: 'ExternalPaymentRecord',
    references: 'Bill',
  },
  {
    constraint: 'PaymentCharge_tenantId_branchId_billId_fkey',
    table: 'PaymentCharge',
    references: 'Bill',
  },
  {
    constraint: 'PaymentCharge_tenantId_branchId_fkey',
    table: 'PaymentCharge',
    references: 'Branch',
  },
  {
    constraint: 'CashWalletEntry_tenantId_branchId_paymentId_fkey',
    table: 'CashWalletEntry',
    references: 'ExternalPaymentRecord',
  },
  {
    constraint: 'CashWalletEntry_tenantId_branchId_fkey',
    table: 'CashWalletEntry',
    references: 'Branch',
  },
  {
    constraint: 'CashRegister_tenantId_branchId_fkey',
    table: 'CashRegister',
    references: 'Branch',
  },
  {
    constraint: 'CashMovement_tenantId_branchId_cashRegisterId_fkey',
    table: 'CashMovement',
    references: 'CashRegister',
  },
  {
    constraint:
      'CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey',
    table: 'CashMethodReconciliation',
    references: 'CashRegister',
  },
] as const;

describe('financial ledger cascade boundary', () => {
  let client: Client;
  let restrictViolationCode: string;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const url = new URL(connectionString);
    url.searchParams.delete('schema');
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
    const version = await client.query<{ server_version_num: string }>(
      'SHOW server_version_num',
    );
    expect(version.rows[0].server_version_num).toMatch(/^\d{6}$/);
    // PostgreSQL 18 separates RESTRICT (23001) from NO ACTION (23503).
    // Require the server's exact code, not either integrity error.
    // https://github.com/postgres/postgres/commit/086c84b23
    restrictViolationCode =
      Number(version.rows[0].server_version_num) >= 180000 ? '23001' : '23503';
  });

  afterEach(async () => {
    // Cada caso vive dentro de uma transacao propria; o ROLLBACK abaixo e a
    // limpeza por tenant, sem depender de DELETE em cascata (que e justamente
    // o que este spec proibe).
    await client.query('ROLLBACK');
  });

  afterAll(async () => {
    await client.end();
  });

  it('never lets a cascade delete reach a money row', async () => {
    const rows = await client.query<{
      name: string;
      table: string;
      references: string;
      deleteAction: string;
    }>(
      `SELECT constraint_state.conname AS name,
              child.relname AS "table",
              parent.relname AS "references",
              constraint_state.confdeltype AS "deleteAction"
       FROM pg_constraint AS constraint_state
       JOIN pg_class AS child ON child.oid = constraint_state.conrelid
       JOIN pg_class AS parent ON parent.oid = constraint_state.confrelid
       WHERE child.relnamespace = current_schema()::regnamespace
         AND constraint_state.contype = 'f'
         AND constraint_state.conname = ANY($1::text[])`,
      [FINANCIAL_EDGES.map((edge) => edge.constraint)],
    );

    const byName = new Map(rows.rows.map((row) => [row.name, row]));
    expect(
      FINANCIAL_EDGES.map((edge) => ({
        constraint: edge.constraint,
        table: byName.get(edge.constraint)?.table ?? '<missing>',
        references: byName.get(edge.constraint)?.references ?? '<missing>',
        deleteAction: byName.get(edge.constraint)?.deleteAction ?? '<missing>',
      })),
    ).toEqual(
      FINANCIAL_EDGES.map((edge) => ({
        constraint: edge.constraint,
        table: edge.table,
        references: edge.references,
        deleteAction: 'r',
      })),
    );
  });

  it('refuses to delete a table session whose bill already took money', async () => {
    const fixture = await seedLedger();

    expect(await attemptDelete('TableSession', fixture.sessionId)).toEqual({
      code: restrictViolationCode,
      constraint: 'ExternalPaymentRecord_tenantId_branchId_billId_fkey',
    });

    await expectRowCount('ExternalPaymentRecord', fixture.paymentId, 1);
    await expectRowCount('CashWalletEntry', fixture.walletEntryId, 1);
    await expectRowCount('TableSession', fixture.sessionId, 1);
  });

  it('refuses to delete a bill that still carries a payment or a pix charge', async () => {
    const fixture = await seedLedger();

    expect(await attemptDelete('Bill', fixture.billId)).toMatchObject({
      code: restrictViolationCode,
    });

    await expectRowCount('ExternalPaymentRecord', fixture.paymentId, 1);
    await expectRowCount('PaymentCharge', fixture.chargeId, 1);
  });

  it('refuses to delete a payment that is holding money in the branch wallet', async () => {
    const fixture = await seedLedger();

    expect(
      await attemptDelete('ExternalPaymentRecord', fixture.paymentId),
    ).toEqual({
      code: restrictViolationCode,
      constraint: 'CashWalletEntry_tenantId_branchId_paymentId_fkey',
    });

    await expectRowCount('CashWalletEntry', fixture.walletEntryId, 1);
  });

  it('refuses to delete a cash register that still owns movements and reconciliations', async () => {
    const fixture = await seedLedger();

    expect(
      await attemptDelete('CashRegister', fixture.cashRegisterId),
    ).toMatchObject({ code: restrictViolationCode });

    await expectRowCount('CashMovement', fixture.movementId, 1);
    await expectRowCount(
      'CashMethodReconciliation',
      fixture.reconciliationId,
      1,
    );
  });

  it('refuses to delete a branch that still has a ledger, and keeps the audit trail', async () => {
    const fixture = await seedLedger();

    expect(await attemptDelete('Branch', fixture.branchId)).toMatchObject({
      code: restrictViolationCode,
    });

    await expectRowCount('ExternalPaymentRecord', fixture.paymentId, 1);
    await expectRowCount('PaymentCharge', fixture.chargeId, 1);
    await expectRowCount('CashWalletEntry', fixture.walletEntryId, 1);
    await expectRowCount('CashMovement', fixture.movementId, 1);
    await expectRowCount('AuditLog', fixture.auditLogId, 1);
  });

  /**
   * Roda o DELETE dentro de um savepoint e devolve APENAS o codigo/constraint
   * do erro (ou null quando o banco deixou passar). Sem isso o jest despeja o
   * QueryResult inteiro do pg no relatorio e a falha vira ilegivel.
   */
  async function attemptDelete(
    table: string,
    id: string,
  ): Promise<{ code?: string; constraint?: string } | null> {
    await client.query('SAVEPOINT attempt');
    let failure: { code?: string; constraint?: string } | null = null;
    try {
      await client.query(`DELETE FROM "${table}" WHERE "id" = $1`, [id]);
    } catch (caught) {
      const error = caught as { code?: string; constraint?: string };
      failure = { code: error.code, constraint: error.constraint };
    }
    await client.query('ROLLBACK TO SAVEPOINT attempt');
    if (failure) {
      expect(FINANCIAL_EDGES.map((edge) => edge.constraint)).toContain(
        failure.constraint,
      );
    }
    return failure;
  }

  it('still cascades a session whose bill never took money', async () => {
    const fixture = await seedLedger({ withMoney: false });

    await client.query('DELETE FROM "TableSession" WHERE "id" = $1', [
      fixture.sessionId,
    ]);

    await expectRowCount('Bill', fixture.billId, 0);
    await expectRowCount('BillItem', fixture.billItemId, 0);
  });

  async function expectRowCount(
    table: string,
    id: string,
    expected: number,
  ): Promise<void> {
    const result = await client.query<{ id: string }>(
      `SELECT "id" FROM "${table}" WHERE "id" = $1`,
      [id],
    );
    expect({ table, rows: result.rowCount }).toEqual({ table, rows: expected });
  }

  type Fixture = {
    tenantId: string;
    branchId: string;
    sessionId: string;
    billId: string;
    billItemId: string;
    paymentId: string;
    walletEntryId: string;
    chargeId: string;
    cashRegisterId: string;
    movementId: string;
    reconciliationId: string;
    auditLogId: string;
  };

  async function seedLedger(
    options: { withMoney?: boolean } = {},
  ): Promise<Fixture> {
    const withMoney = options.withMoney ?? true;
    const fixture: Fixture = {
      tenantId: randomUUID(),
      branchId: randomUUID(),
      sessionId: randomUUID(),
      billId: randomUUID(),
      billItemId: randomUUID(),
      paymentId: randomUUID(),
      walletEntryId: randomUUID(),
      chargeId: randomUUID(),
      cashRegisterId: randomUUID(),
      movementId: randomUUID(),
      reconciliationId: randomUUID(),
      auditLogId: randomUUID(),
    };
    const tableId = randomUUID();

    await client.query('BEGIN');
    await client.query(
      `INSERT INTO "Tenant" ("id", "name", "slug", "updatedAt")
       VALUES ($1, 'Ledger cascade tenant', $2, NOW())`,
      [fixture.tenantId, `ledger-${fixture.tenantId}`],
    );
    await client.query(
      `INSERT INTO "Branch" ("id", "tenantId", "name", "slug", "updatedAt")
       VALUES ($1, $2, 'Ledger cascade branch', $3, NOW())`,
      [fixture.branchId, fixture.tenantId, `branch-${fixture.branchId}`],
    );
    await client.query(
      `INSERT INTO "RestaurantTable"
        ("id", "tenantId", "branchId", "code", "capacity", "updatedAt")
       VALUES ($1, $2, $3, '01', 4, NOW())`,
      [tableId, fixture.tenantId, fixture.branchId],
    );
    await client.query(
      `INSERT INTO "TableSession"
        ("id", "tenantId", "branchId", "tableId", "openedBy", "updatedAt")
       VALUES ($1, $2, $3, $4, 'ledger-test', NOW())`,
      [fixture.sessionId, fixture.tenantId, fixture.branchId, tableId],
    );
    await client.query(
      `INSERT INTO "Bill"
        ("id", "tenantId", "branchId", "tableSessionId",
         "subtotalCents", "totalCents", "paidCents", "updatedAt")
       VALUES ($1, $2, $3, $4, 5000, 5000, 5000, NOW())`,
      [fixture.billId, fixture.tenantId, fixture.branchId, fixture.sessionId],
    );
    await client.query(
      `INSERT INTO "BillItem"
        ("id", "tenantId", "branchId", "billId", "nameSnapshot",
         "quantity", "unitPriceCents", "totalCents")
       VALUES ($1, $2, $3, $4, 'Prato do dia', 1, 5000, 5000)`,
      [fixture.billItemId, fixture.tenantId, fixture.branchId, fixture.billId],
    );
    await client.query(
      `INSERT INTO "CashRegister"
        ("id", "tenantId", "branchId", "name", "updatedAt")
       VALUES ($1, $2, $3, 'Caixa 1', NOW())`,
      [fixture.cashRegisterId, fixture.tenantId, fixture.branchId],
    );
    await client.query(
      `INSERT INTO "AuditLog"
        ("id", "tenantId", "branchId", "action", "entity", "entityId")
       VALUES ($1, $2, $3, 'bill.register-payment', 'Bill', $4)`,
      [fixture.auditLogId, fixture.tenantId, fixture.branchId, fixture.billId],
    );

    if (!withMoney) return fixture;

    await client.query(
      `INSERT INTO "ExternalPaymentRecord"
        ("id", "tenantId", "branchId", "billId", "method",
         "amountCents", "tenderedCents", "changeCents", "createdBy")
       VALUES ($1, $2, $3, $4, 'PIX_EXTERNAL', 5000, 5000, 0, 'ledger-test')`,
      [fixture.paymentId, fixture.tenantId, fixture.branchId, fixture.billId],
    );
    await client.query(
      `INSERT INTO "CashWalletEntry"
        ("id", "tenantId", "branchId", "paymentId", "method",
         "amountCents", "reason", "createdBy", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PIX_EXTERNAL', 5000,
               'Sem caixa aberto no momento do pagamento', 'ledger-test', NOW())`,
      [
        fixture.walletEntryId,
        fixture.tenantId,
        fixture.branchId,
        fixture.paymentId,
      ],
    );
    await client.query(
      `INSERT INTO "PaymentCharge"
        ("id", "tenantId", "branchId", "billId", "amountCents",
         "createdBy", "updatedAt")
       VALUES ($1, $2, $3, $4, 5000, 'ledger-test', NOW())`,
      [fixture.chargeId, fixture.tenantId, fixture.branchId, fixture.billId],
    );
    await client.query(
      `INSERT INTO "CashMovement"
        ("id", "tenantId", "branchId", "cashRegisterId", "type",
         "amountCents", "createdBy")
       VALUES ($1, $2, $3, $4, 'OPENING', 10000, 'ledger-test')`,
      [
        fixture.movementId,
        fixture.tenantId,
        fixture.branchId,
        fixture.cashRegisterId,
      ],
    );
    await client.query(
      `INSERT INTO "CashMethodReconciliation"
        ("id", "tenantId", "branchId", "cashRegisterId", "method",
         "systemAmountCents", "confirmedAmountCents", "differenceCents",
         "confirmedBy", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PIX_EXTERNAL', 5000, 5000, 0,
               'ledger-test', NOW())`,
      [
        fixture.reconciliationId,
        fixture.tenantId,
        fixture.branchId,
        fixture.cashRegisterId,
      ],
    );

    return fixture;
  }
});

describe('floor demo seed environment gate', () => {
  const localUrl = 'postgresql://app@127.0.0.1:5432/restaurant_os';
  const remoteUrl =
    'postgresql://app@db.production.example.com:5432/restaurant_os';
  const target = ['--tenant=demo', '--branch=matriz'];

  it('refuses a database url that is missing or malformed', () => {
    expect(() =>
      resolveFloorDemoPlan({ databaseUrl: undefined, argv: target }),
    ).toThrow(/DATABASE_URL/);
    expect(() =>
      resolveFloorDemoPlan({ databaseUrl: 'not-a-url', argv: target }),
    ).toThrow(/DATABASE_URL/);
  });

  it('refuses a remote host with no explicit override', () => {
    expect(() =>
      resolveFloorDemoPlan({ databaseUrl: remoteUrl, argv: target }),
    ).toThrow(/db\.production\.example\.com/);
  });

  it('still refuses a remote host when the override does not confirm the database name', () => {
    expect(() =>
      resolveFloorDemoPlan({
        databaseUrl: remoteUrl,
        argv: target,
        allowRemote: 'SEED_FLOOR_DEMO',
      }),
    ).toThrow(/--confirm-db/);
    expect(() =>
      resolveFloorDemoPlan({
        databaseUrl: remoteUrl,
        argv: [...target, '--confirm-db=restaurant_os_staging'],
        allowRemote: 'SEED_FLOOR_DEMO',
      }),
    ).toThrow(/--confirm-db/);
  });

  it('julga o host EFETIVO: `?host=` nao contrabandeia um alvo remoto', () => {
    // `pg-connection-string` copia os parametros de query para a configuracao e
    // so usa o hostname da URL quando NAO ha `host` equivalente. Uma URL que
    // "parece" local mas carrega `?host=` conecta no destino do parametro — e o
    // gate precisa julgar esse destino, senao ele aprova producao achando que e
    // localhost, e ainda registra localhost no log.
    expect(() =>
      resolveFloorDemoPlan({
        databaseUrl:
          'postgresql://app@localhost:5432/restaurant_os?host=db.production.example.com',
        argv: target,
      }),
    ).toThrow(/db\.production\.example\.com/);

    // E a porta efetiva tambem vem do parametro, para o alvo impresso nao
    // mentir sobre a instancia.
    const plan = resolveFloorDemoPlan({
      databaseUrl: 'postgresql://app@localhost:5432/restaurant_os?port=5433',
      argv: target,
    });
    expect(plan.host).toBe('localhost');
    expect(plan.port).toBe('5433');
    expect(describeFloorDemoPlan(plan)).toContain('@localhost:5433');
  });

  it('accepts every recognised local host', () => {
    for (const host of ['localhost', '127.0.0.1', 'postgres']) {
      expect(
        resolveFloorDemoPlan({
          databaseUrl: `postgresql://app@${host}:5432/restaurant_os`,
          argv: target,
        }).host,
      ).toBe(host);
    }
  });

  it('demands an explicit tenant and branch instead of the first branch it finds', () => {
    expect(() =>
      resolveFloorDemoPlan({
        databaseUrl: localUrl,
        argv: ['--branch=matriz'],
      }),
    ).toThrow(/--tenant/);
    expect(() =>
      resolveFloorDemoPlan({ databaseUrl: localUrl, argv: ['--tenant=demo'] }),
    ).toThrow(/--branch/);
  });

  it('defaults to a dry run and only destroys with an explicit flag', () => {
    expect(
      resolveFloorDemoPlan({ databaseUrl: localUrl, argv: target }).destructive,
    ).toBe(false);
    expect(
      resolveFloorDemoPlan({
        databaseUrl: localUrl,
        argv: [...target, '--reset'],
      }).destructive,
    ).toBe(false);
    expect(
      resolveFloorDemoPlan({
        databaseUrl: localUrl,
        argv: [...target, '--execute'],
      }).destructive,
    ).toBe(true);
  });

  it('prints the resolved target without leaking the credentials', () => {
    const description = describeFloorDemoPlan(
      resolveFloorDemoPlan({ databaseUrl: localUrl, argv: target }),
    );
    expect(description).toContain('tenant=demo');
    expect(description).toContain('filial=matriz');
    expect(description).toContain('restaurant_os@127.0.0.1');
    expect(description).toContain('DRY-RUN');
    expect(description).not.toContain('secret');
    expect(description).not.toContain('app:');
  });
});

/**
 * O gate acima e sintaxe; aqui o seed corre contra um banco de verdade. O que
 * precisa ficar provado e a ORDEM: nenhuma sessao pode desaparecer antes de o
 * script conferir alvo e dinheiro.
 */
describe('floor demo seed against a real database', () => {
  let prisma: PrismaService;
  const tenantHarness = new TenantIntegrationHarness();
  const tenantIds = new Set<string>();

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
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    for (const scopedTenantId of tenantIds) {
      await tenantHarness.runInTenant(scopedTenantId, async () => {
        // Ordem explicita: com as FKs financeiras em RESTRICT, apagar o tenant
        // nao arrasta mais o dinheiro — que e exatamente o ponto deste arquivo.
        await prisma.externalPaymentRecord.deleteMany({
          where: { tenantId: scopedTenantId },
        });
        await prisma.bill.deleteMany({ where: { tenantId: scopedTenantId } });
        await prisma.tableSession.deleteMany({
          where: { tenantId: scopedTenantId },
        });
        await prisma.restaurantTable.deleteMany({
          where: { tenantId: scopedTenantId },
        });
        await prisma.user.deleteMany({ where: { tenantId: scopedTenantId } });
        await prisma.branch.deleteMany({
          where: { tenantId: scopedTenantId },
        });
        await prisma.tenant.deleteMany({ where: { id: scopedTenantId } });
      });
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('refuses to free a table whose session already took money, without deleting anything', async () => {
    const fixture = await seedDemoBranch({ withPayment: true });

    await tenantHarness.runInTenant(fixture.tenantId, async () => {
      await expect(
        seedFloorDemo(
          prisma,
          plan(fixture, { destructive: true, reset: true }),
        ),
      ).rejects.toThrow(/lancamento\(s\) financeiro\(s\)/);

      expect(
        await prisma.tableSession.count({ where: { id: fixture.sessionId } }),
      ).toBe(1);
      expect(
        await prisma.externalPaymentRecord.count({
          where: { id: fixture.paymentId },
        }),
      ).toBe(1);
    });
  });

  it('writes nothing at all in dry-run mode', async () => {
    const fixture = await seedDemoBranch({ withPayment: false });

    await tenantHarness.runInTenant(fixture.tenantId, async () => {
      await seedFloorDemo(prisma, plan(fixture, { destructive: false }));

      expect(
        await prisma.tableSession.count({ where: { id: fixture.sessionId } }),
      ).toBe(1);
    });
  });

  it('frees the target tables only when the destruction flag is explicit', async () => {
    const fixture = await seedDemoBranch({ withPayment: false });

    await tenantHarness.runInTenant(fixture.tenantId, async () => {
      await seedFloorDemo(
        prisma,
        plan(fixture, { destructive: true, reset: true }),
      );

      expect(
        await prisma.tableSession.count({ where: { id: fixture.sessionId } }),
      ).toBe(0);
      expect(
        await prisma.restaurantTable.findUniqueOrThrow({
          where: { id: fixture.tableId },
          select: { status: true, currentSessionId: true },
        }),
      ).toEqual({ status: 'AVAILABLE', currentSessionId: null });
    });
  });

  it('refuses a tenant or branch slug that does not exist here', async () => {
    const fixture = await seedDemoBranch({ withPayment: false });

    await tenantHarness.runInTenant(fixture.tenantId, async () => {
      await expect(
        seedFloorDemo(prisma, {
          ...plan(fixture, { destructive: true, reset: true }),
          branchSlug: 'filial-que-nao-existe',
        }),
      ).rejects.toThrow(/filial-que-nao-existe/);
      await expect(
        seedFloorDemo(prisma, {
          ...plan(fixture, { destructive: true, reset: true }),
          tenantSlug: 'tenant-que-nao-existe',
        }),
      ).rejects.toThrow(/tenant-que-nao-existe/);

      expect(
        await prisma.tableSession.count({ where: { id: fixture.sessionId } }),
      ).toBe(1);
    });
  });

  type DemoFixture = {
    tenantId: string;
    tenantSlug: string;
    branchSlug: string;
    tableId: string;
    sessionId: string;
    billId: string;
    paymentId: string;
  };

  function plan(
    fixture: DemoFixture,
    overrides: Partial<FloorDemoPlan>,
  ): FloorDemoPlan {
    return {
      host: '127.0.0.1',
      database: 'restaurant_os',
      tenantSlug: fixture.tenantSlug,
      branchSlug: fixture.branchSlug,
      destructive: false,
      reset: false,
      ...overrides,
    };
  }

  async function seedDemoBranch(options: {
    withPayment: boolean;
  }): Promise<DemoFixture> {
    const suffix = randomUUID();
    const tenantId = randomUUID();
    const tenant = await tenantHarness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Seed gate tenant',
        slug: `seed-gate-${suffix}`,
      },
    });
    tenantIds.add(tenant.id);
    return tenantHarness.runInTenant(tenant.id, async () => {
      const branch = await prisma.branch.create({
        data: {
          tenantId: tenant.id,
          name: 'Seed gate branch',
          slug: `seed-gate-branch-${suffix}`,
        },
      });
      await prisma.user.create({
        data: {
          tenantId: tenant.id,
          name: 'Seed gate operator',
          email: `${suffix}@seed-gate.test`,
          passwordHash: 'not-a-real-hash',
        },
      });
      // '02' e uma das mesas-alvo do seed.
      const table = await prisma.restaurantTable.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          code: '02',
          capacity: 4,
        },
      });
      const session = await prisma.tableSession.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          tableId: table.id,
          status: 'OPEN',
          openedBy: 'seed-gate-test',
        },
      });
      await prisma.restaurantTable.update({
        where: { id: table.id },
        data: { status: 'OCCUPIED', currentSessionId: session.id },
      });
      const bill = await prisma.bill.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          tableSessionId: session.id,
          subtotalCents: 5_000,
          totalCents: 5_000,
        },
      });

      let paymentId = '';
      if (options.withPayment) {
        const payment = await prisma.externalPaymentRecord.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            billId: bill.id,
            method: 'PIX_EXTERNAL',
            amountCents: 5_000,
            tenderedCents: 5_000,
            createdBy: 'seed-gate-test',
          },
        });
        paymentId = payment.id;
      }

      return {
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        branchSlug: branch.slug,
        tableId: table.id,
        sessionId: session.id,
        billId: bill.id,
        paymentId,
      };
    });
  }
});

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
