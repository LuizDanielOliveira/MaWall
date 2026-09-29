import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';

jest.setTimeout(60_000);

/**
 * A TABELA DA DECLARACAO DA PORTA CONTRA O POSTGRES DE VERDADE (Entregas V3
 * 4.1).
 *
 * A tabela e so de acrescimo por contrato de codigo e nao tem gatilho; o que
 * a protege de uma linha ruim — que nunca mais sairia — sao as CHECKs e as
 * chaves. Aqui se prova, no banco:
 *
 *   - os formatos que o codigo grava sao ACEITOS (recebido em uma e em duas
 *     formas, parte, nao recebido, forma desconhecida, correcao);
 *   - cada formato invalido e recusado pela CHECK (ou chave) que o NOMEIA;
 *   - NENHUMA CHECK da NULL: com cada coluna anulada, uma de cada vez, sobre
 *     um formato valido, a expressao instalada da TRUE ou FALSE — nunca NULL,
 *     que o PostgreSQL deixaria passar (a revisao da migracao do recibo pegou
 *     exatamente isso).
 */
describe('a tabela da declaracao da porta (integracao, Entregas V3 4.1)', () => {
  let prisma: PrismaService;
  let db: Client;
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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    await db.query('SET search_path TO public');
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Declaracao da porta',
        slug: `declaracao-porta-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await db.query(
      `DELETE FROM "DeliveryDoorDeclaration" WHERE "tenantId" = $1`,
      [tenantId],
    );
    await tenantFixture.runInTenant(async () => {
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await db.end();
    await prisma.onModuleDestroy();
  });

  ti('os formatos que o codigo grava sao aceitos', async () => {
    const f = await seed(prisma, tenantId);
    const aceitos: Array<[string, Partial<Row>]> = [
      ['recebido em dinheiro com nota', {}],
      [
        'recebido em duas formas',
        {
          parts: [
            { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
            {
              method: 'DEBIT_MACHINE',
              amountCents: 4_000,
              tenderedCents: null,
            },
          ],
          cashAmountCents: 3_000,
          cashTenderedCents: 5_000,
          changeCents: 2_000,
        },
      ],
      [
        'recebido sem nota',
        {
          parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: null }],
          cashTenderedCents: null,
          changeCents: 0,
        },
      ],
      [
        'parte',
        {
          outcome: 'PARTIAL',
          reasonCode: 'NO_CHANGE',
          parts: [
            { method: 'PIX_EXTERNAL', amountCents: 3_000, tenderedCents: null },
          ],
          receivedCents: 3_000,
          cashAmountCents: 0,
          cashTenderedCents: null,
          changeCents: 0,
        },
      ],
      [
        'nao recebido',
        {
          outcome: 'NOT_RECEIVED',
          reasonCode: 'CUSTOMER_REFUSED',
          parts: [],
          receivedCents: 0,
          cashAmountCents: 0,
          cashTenderedCents: null,
          changeCents: 0,
        },
      ],
      [
        'forma desconhecida',
        {
          outcome: 'METHOD_UNKNOWN',
          parts: [],
          cashAmountCents: 0,
          cashTenderedCents: null,
          changeCents: 0,
        },
      ],
    ];
    // Uma tentativa por formato: cada um e a revisao 1 da sua tentativa.
    for (const [index, [nome, extra]] of aceitos.entries()) {
      const id = await insert(db, f, { attemptNo: 10 + index, ...extra });
      expect({ nome, id: typeof id }).toEqual({ nome, id: 'string' });
    }
    // A correcao aponta para a revisao anterior.
    const primeira = await insert(db, f, { attemptNo: 2 });
    await insert(db, f, { attemptNo: 2, revision: 2, supersedesId: primeira });
    const contagem = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "DeliveryDoorDeclaration" WHERE "tenantId" = $1`,
      [tenantId],
    );
    expect(contagem.rows[0].n).toBe(String(aceitos.length + 2));
  });

  ti(
    'cada formato invalido e recusado pela restricao que o nomeia',
    async () => {
      const f = await seed(prisma, tenantId);
      const recusas: Array<[string, Partial<Row>, string]> = [
        ['desfecho fora da lista', { outcome: 'PAID' }, 'outcome_check'],
        [
          'nao recebido com dinheiro',
          {
            outcome: 'NOT_RECEIVED',
            parts: [],
            receivedCents: 500,
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          },
          'outcome_check',
        ],
        [
          'recebido zero',
          {
            parts: [
              { method: 'PIX_EXTERNAL', amountCents: 1, tenderedCents: null },
            ],
            receivedCents: 0,
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          },
          'outcome_check',
        ],
        ['origem fora da lista', { source: 'SYSTEM' }, 'source_check'],
        ['intencao curta', { intentId: 'abc' }, 'source_check'],
        ['autor vazio', { actor: '   ' }, 'source_check'],
        [
          'motivo num recebido',
          { reasonCode: 'CUSTOMER_REFUSED' },
          'reason_check',
        ],
        [
          'motivo fora da lista',
          {
            outcome: 'NOT_RECEIVED',
            reasonCode: 'SEM_VONTADE',
            parts: [],
            receivedCents: 0,
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          },
          'reason_check',
        ],
        ['partes num objeto', { parts: { CASH: 7_000 } }, 'parts_check'],
        [
          'cinco partes',
          {
            parts: Array.from({ length: 5 }, () => ({
              method: 'PIX_EXTERNAL',
              amountCents: 1_400,
              tenderedCents: null,
            })),
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          },
          'parts_check',
        ],
        [
          'nao recebido com parte',
          {
            outcome: 'NOT_RECEIVED',
            parts: [
              { method: 'PIX_EXTERNAL', amountCents: 1, tenderedCents: null },
            ],
            receivedCents: 0,
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          },
          'parts_check',
        ],
        [
          'recebido sem parte',
          {
            parts: [],
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          },
          'parts_check',
        ],
        [
          'nota menor que o dinheiro',
          { cashTenderedCents: 6_000, changeCents: 0 },
          'cash_check',
        ],
        ['troco que nao fecha', { changeCents: 2_500 }, 'cash_check'],
        [
          'troco sem nota',
          { cashTenderedCents: null, changeCents: 100 },
          'cash_check',
        ],
        [
          'dinheiro acima do recebido',
          {
            cashAmountCents: 8_000,
            cashTenderedCents: 10_000,
            changeCents: 2_000,
          },
          'cash_check',
        ],
        ['revisao zero', { revision: 0 }, 'revision_check'],
        ['correcao sem anterior', { revision: 2 }, 'revision_check'],
        [
          'primeira com anterior',
          { supersedesId: randomUUID() },
          'revision_check',
        ],
        ['tentativa negativa', { attemptNo: -1 }, 'revision_check'],
        [
          'estado da base fora da lista',
          { basisState: 'PREPAID' },
          'basis_check',
        ],
        ['saldo visto negativo', { basisDueCents: -1 }, 'basis_check'],
        ['saldo sob trava negativo', { dueAtAcceptCents: -1 }, 'basis_check'],
      ];
      for (const [nome, extra, restricao] of recusas) {
        const erro = await refused(insert(db, f, extra));
        expect({ nome, restricao: erro.constraint }).toEqual({
          nome,
          restricao: `DeliveryDoorDeclaration_${restricao}`,
        });
        expect(erro.code).toBe('23514');
      }

      // As chaves: a mesma revisao da mesma tentativa, a mesma intencao, e a
      // entrega de outra filial.
      const intentId = `gesto-${randomUUID()}`;
      await insert(db, f, { intentId });
      const revisaoRepetida = await refused(insert(db, f, {}));
      expect(revisaoRepetida).toMatchObject({
        code: '23505',
        constraint: 'DeliveryDoorDeclaration_revision_key',
      });
      const intencaoRepetida = await refused(
        insert(db, f, { intentId, attemptNo: 5 }),
      );
      expect(intencaoRepetida).toMatchObject({
        code: '23505',
        constraint: 'DeliveryDoorDeclaration_intent_key',
      });
      const outraFilial = await refused(
        insert(db, { ...f, branchId: f.otherBranchId }, { attemptNo: 7 }),
      );
      expect(outraFilial).toMatchObject({
        code: '23503',
        constraint: 'DeliveryDoorDeclaration_tenantId_branchId_deliveryId_fkey',
      });
      // E a entrega nao some com a declaracao dentro (RESTRICT).
      const apagar = await refused(
        db.query(`DELETE FROM "DeliveryOrder" WHERE "id" = $1`, [f.deliveryId]),
      );
      expect(apagar).toMatchObject({
        code: '23503',
        constraint: 'DeliveryDoorDeclaration_tenantId_branchId_deliveryId_fkey',
      });
    },
  );

  ti(
    'nenhuma CHECK da NULL: cada coluna anulada sobre um formato valido da TRUE ou FALSE',
    async () => {
      const checks = await db.query<{ name: string; def: string }>(
        `SELECT conname AS name, pg_get_constraintdef(oid) AS def
           FROM pg_constraint
          WHERE conrelid = '"DeliveryDoorDeclaration"'::regclass
            AND contype = 'c'
          ORDER BY conname`,
      );
      expect(checks.rows.map((row) => row.name)).toEqual([
        'DeliveryDoorDeclaration_basis_check',
        'DeliveryDoorDeclaration_cash_check',
        'DeliveryDoorDeclaration_outcome_check',
        'DeliveryDoorDeclaration_parts_check',
        'DeliveryDoorDeclaration_reason_check',
        'DeliveryDoorDeclaration_revision_check',
        'DeliveryDoorDeclaration_source_check',
      ]);
      const columns = await db.query<{ name: string; type: string }>(
        `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type
           FROM pg_attribute a
          WHERE a.attrelid = '"DeliveryDoorDeclaration"'::regclass
            AND a.attnum > 0 AND NOT a.attisdropped
          ORDER BY a.attnum`,
      );
      // Um formato valido de cada desfecho: a anulacao parte de cada um.
      const bases: Array<Record<string, unknown>> = [
        valid({}),
        valid({
          outcome: 'NOT_RECEIVED',
          reasonCode: 'PAY_LATER',
          parts: [],
          receivedCents: 0,
          cashAmountCents: 0,
          cashTenderedCents: null,
          changeCents: 0,
        }),
        valid({ revision: 2, supersedesId: randomUUID() }),
      ];
      const nulos: string[] = [];
      for (const base of bases) {
        for (const column of columns.rows) {
          const row = { ...base, [column.name]: null };
          const select = columns.rows
            .map((col, index) => `$${index + 1}::${col.type} AS "${col.name}"`)
            .join(', ');
          const values = columns.rows.map((col) => {
            const value = row[col.name];
            return col.name === 'parts' && value !== null
              ? JSON.stringify(value)
              : value;
          });
          for (const check of checks.rows) {
            const expression = check.def
              .replace(/^CHECK\s*/u, '')
              .replace(/\s+NOT VALID$/u, '');
            const result = await db.query<{ ok: boolean | null }>(
              `SELECT (${expression}) AS ok FROM (SELECT ${select}) AS t`,
              values,
            );
            if (result.rows[0].ok === null) {
              nulos.push(`${check.name} com ${column.name} nulo`);
            }
          }
        }
      }
      expect(nulos).toEqual([]);
    },
  );
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

type Fixture = {
  tenantId: string;
  branchId: string;
  otherBranchId: string;
  deliveryId: string;
};

type Row = {
  id: string;
  attemptNo: number;
  revision: number;
  supersedesId: string | null;
  source: string;
  actor: string;
  intentId: string;
  outcome: string;
  reasonCode: string | null;
  parts: unknown;
  receivedCents: number;
  cashAmountCents: number;
  cashTenderedCents: number | null;
  changeCents: number;
  basisDueCents: number | null;
  basisState: string;
  basisRevision: number | null;
  dueAtAcceptCents: number | null;
};

/** Um recebido em dinheiro de R$ 70 com nota de R$ 100: o formato mais comum. */
function valid(extra: Partial<Row>): Record<string, unknown> {
  return {
    id: randomUUID(),
    tenantId: 't',
    branchId: 'b',
    deliveryId: 'd',
    runId: null,
    attemptNo: 1,
    courierId: null,
    revision: 1,
    supersedesId: null,
    source: 'COURIER',
    actor: 'courier:c1',
    intentId: `gesto-${randomUUID()}`,
    outcome: 'RECEIVED',
    reasonCode: null,
    parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
    receivedCents: 7_000,
    cashAmountCents: 7_000,
    cashTenderedCents: 10_000,
    changeCents: 3_000,
    basisDueCents: 7_000,
    basisState: 'DUE',
    basisRevision: null,
    dueAtAcceptCents: 7_000,
    incidentId: null,
    createdAt: new Date(),
    ...extra,
  };
}

async function insert(
  db: Client,
  f: Pick<Fixture, 'tenantId' | 'branchId' | 'deliveryId'>,
  extra: Partial<Row>,
): Promise<string> {
  const row = {
    ...valid(extra),
    tenantId: f.tenantId,
    branchId: f.branchId,
    deliveryId: f.deliveryId,
  };
  const names = Object.keys(row);
  await db.query(
    `INSERT INTO "DeliveryDoorDeclaration" (${names
      .map((name) => `"${name}"`)
      .join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    names.map((name) =>
      name === 'parts'
        ? JSON.stringify((row as Record<string, unknown>)[name])
        : (row as Record<string, unknown>)[name],
    ),
  );
  return row.id as string;
}

async function refused(
  promise: Promise<unknown>,
): Promise<{ code: string; constraint: string }> {
  try {
    await promise;
  } catch (error) {
    const pg = error as { code?: string; constraint?: string };
    return { code: pg.code ?? '', constraint: pg.constraint ?? '' };
  }
  throw new Error('a escrita deveria ter sido recusada');
}

async function seed(prisma: PrismaService, tenantId: string): Promise<Fixture> {
  const branchId = randomUUID();
  const otherBranchId = randomUUID();
  for (const id of [branchId, otherBranchId]) {
    await prisma.branch.create({
      data: {
        id,
        tenantId,
        name: 'Porta declarada',
        slug: `porta-declarada-${randomUUID()}`,
      },
    });
  }
  const deliveryId = randomUUID();
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      code: `#D-${randomUUID().slice(0, 4)}`,
      customerName: 'Cliente',
      addressLine: 'Rua Um, 100',
      latitude: -23.52,
      longitude: -46.63,
      totalCents: 7_000,
      status: 'DELIVERED',
    },
  });
  return { tenantId, branchId, otherBranchId, deliveryId };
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
