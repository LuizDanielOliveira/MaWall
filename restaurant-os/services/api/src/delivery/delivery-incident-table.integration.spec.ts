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
 * AS TABELAS DA OCORRENCIA CONTRA O POSTGRES DE VERDADE (Entregas V3 4.4).
 *
 * O escritor unico (`delivery-incident-write.ts`) e quem decide as transicoes;
 * o que protege a tabela de uma linha que ele nunca escreveria sao as CHECKs e
 * as chaves. Aqui se prova, no banco:
 *
 *   - os formatos que o codigo grava sao ACEITOS (relato do motoboy, a de
 *     nivel corrida, o conflito do sistema encaminhado, ciencia + instrucao +
 *     leitura + "Entendi", a resolvida com a mercadoria na moto, e o fio);
 *   - cada formato invalido e recusado pela CHECK (ou chave) que o NOMEIA —
 *     inclusive a SEGUNDA ativa do mesmo tipo na mesma tentativa (INC05) e a
 *     mesma intencao abrindo duas;
 *   - NENHUMA CHECK da NULL: com cada coluna anulada, uma de cada vez, sobre
 *     um formato valido, a expressao instalada da TRUE ou FALSE — nunca NULL,
 *     que o PostgreSQL deixaria passar.
 */
describe('as tabelas da ocorrencia da entrega (integracao, Entregas V3 4.4)', () => {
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
        name: 'Ocorrencia da entrega',
        slug: `ocorrencia-entrega-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await db.query(
      `DELETE FROM "DeliveryIncidentEntry" WHERE "tenantId" = $1`,
      [tenantId],
    );
    await db.query(`DELETE FROM "DeliveryIncident" WHERE "tenantId" = $1`, [
      tenantId,
    ]);
    await tenantFixture.runInTenant(async () => {
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await db.end();
    await prisma.onModuleDestroy();
  });

  ti('os formatos que o codigo grava sao aceitos', async () => {
    const f = await seed(prisma, tenantId);
    const agora = new Date();
    const aceitos: Array<[string, Partial<IncidentRow>]> = [
      ['relato do motoboy com nota', {}],
      [
        'a de nivel corrida',
        { deliveryId: null, kind: 'COURIER_UNABLE', note: null },
      ],
      [
        'conflito do sistema encaminhado ao caixa',
        {
          kind: 'PAYMENT_CONFLICT',
          source: 'SYSTEM',
          reportedBy: 'system:door-conflict-sweep',
          intentId: null,
          note: null,
          courierId: null,
          status: 'ROUTED',
          routedTo: 'BILLS',
          severity: 'CRITICAL',
          resolutionRef: { chargeId: randomUUID() },
        },
      ],
      [
        'vista, instruida, lida e entendida',
        {
          kind: 'WRONG_ADDRESS',
          status: 'IN_REVIEW',
          notifiedAt: agora,
          seenAt: agora,
          seenBy: 'user:operador',
          instruction: 'Volte para a loja com o pedido',
          instructionSeq: 2,
          instructionAt: agora,
          instructionBy: 'user:operador',
          instructionFetchedAt: agora,
          instructionAckAt: agora,
        },
      ],
      [
        'resolvida com a mercadoria na moto',
        {
          kind: 'STORE_CANCELLED_IN_ROUTE',
          source: 'OPERATOR',
          reportedBy: 'user:operador',
          intentId: null,
          note: null,
          status: 'RESOLVED',
          resolution: 'CANCELLED',
          resolvedAt: agora,
          resolvedBy: 'user:operador',
          goodsCustody: 'WITH_COURIER',
        },
      ],
      [
        'nao recebido com motivo e pedido de acao',
        {
          kind: 'PAYMENT_NOT_RECEIVED',
          reasonCode: 'CUSTOMER_REFUSED',
          requestedAction: 'REDELIVER',
        },
      ],
      [
        'anulada',
        { kind: 'ORDER_PROBLEM', reasonCode: 'ITEM_MISSING', status: 'VOID' },
      ],
    ];
    // Uma tentativa por formato: nenhuma colide com a ativa da outra.
    for (const [index, [nome, extra]] of aceitos.entries()) {
      const id = await insertIncident(db, f, {
        attemptNo: 10 + index,
        ...extra,
      });
      expect({ nome, id: typeof id }).toEqual({ nome, id: 'string' });
    }
    // O fio: relato com dados, instrucao com texto, sem dados nem texto.
    const alvo = await insertIncident(db, f, { attemptNo: 30 });
    const entradas: Array<Partial<EntryRow>> = [
      { seq: 1, type: 'REPORTED', data: { intentId: 'gesto-12345678' } },
      { seq: 2, type: 'INSTRUCTION', body: 'Suba ate o terceiro andar' },
      { seq: 3, type: 'SEEN', actor: 'user:operador' },
    ];
    for (const entrada of entradas) {
      await insertEntry(db, f, alvo, entrada);
    }
    const contagem = await db.query<{ incidents: string; entries: string }>(
      `SELECT
         (SELECT count(*) FROM "DeliveryIncident" WHERE "tenantId" = $1)::text
           AS incidents,
         (SELECT count(*) FROM "DeliveryIncidentEntry" WHERE "tenantId" = $1)::text
           AS entries`,
      [tenantId],
    );
    expect(contagem.rows[0]).toEqual({
      incidents: String(aceitos.length + 1),
      entries: String(entradas.length),
    });
  });

  ti(
    'cada formato invalido e recusado pela restricao que o nomeia',
    async () => {
      const f = await seed(prisma, tenantId);
      const agora = new Date();
      const recusas: Array<[string, Partial<IncidentRow>, string]> = [
        ['tipo fora da lista', { kind: 'CLIENTE_BRAVO' }, 'vocabulary_check'],
        ['origem fora da lista', { source: 'CLIENTE' }, 'vocabulary_check'],
        ['estado fora da lista', { status: 'CLOSED' }, 'vocabulary_check'],
        ['severidade fora da lista', { severity: 'HIGH' }, 'vocabulary_check'],
        [
          'motivo fora da lista',
          { reasonCode: 'SEM_VONTADE' },
          'vocabulary_check',
        ],
        [
          'acao fora da lista',
          { requestedAction: 'IGNORE' },
          'vocabulary_check',
        ],
        [
          'custodia fora da lista',
          { goodsCustody: 'LOST' },
          'vocabulary_check',
        ],
        ['destino fora da lista', { routedTo: 'KITCHEN' }, 'vocabulary_check'],
        [
          'nivel corrida com entrega',
          { kind: 'COURIER_UNABLE' },
          'target_check',
        ],
        ['parada sem entrega', { deliveryId: null }, 'target_check'],
        [
          'nivel corrida sem corrida',
          { deliveryId: null, kind: 'COURIER_UNABLE', runId: null },
          'target_check',
        ],
        ['tentativa negativa', { attemptNo: -1 }, 'target_check'],
        ['autor vazio', { reportedBy: '   ' }, 'report_check'],
        ['motoboy sem intencao', { intentId: null }, 'report_check'],
        ['intencao curta', { intentId: 'abc' }, 'report_check'],
        ['nota acima de 140', { note: 'x'.repeat(141) }, 'report_check'],
        ['nota vazia', { note: '' }, 'report_check'],
        ['vista sem autor', { seenAt: agora }, 'seen_check'],
        ['autor da ciencia sem hora', { seenBy: 'user:x' }, 'seen_check'],
        [
          'instrucao curta',
          {
            instruction: 'ok',
            instructionSeq: 1,
            instructionAt: agora,
            instructionBy: 'user:x',
          },
          'instruction_check',
        ],
        [
          'instrucao sem numero',
          {
            instruction: 'Volte para a loja',
            instructionSeq: 0,
            instructionAt: agora,
            instructionBy: 'user:x',
          },
          'instruction_check',
        ],
        [
          'leitura sem instrucao',
          { instructionFetchedAt: agora },
          'instruction_check',
        ],
        [
          '"Entendi" sem instrucao',
          { instructionAckAt: agora },
          'instruction_check',
        ],
        ['numero sem instrucao', { instructionSeq: 1 }, 'instruction_check'],
        [
          'resolvida sem resolucao',
          { status: 'RESOLVED', resolvedAt: agora, resolvedBy: 'user:x' },
          'resolution_check',
        ],
        [
          'resolucao fora da lista',
          {
            status: 'RESOLVED',
            resolution: 'FORGET',
            resolvedAt: agora,
            resolvedBy: 'user:x',
          },
          'resolution_check',
        ],
        [
          'aberta com resolucao',
          { resolution: 'NO_ACTION' },
          'resolution_check',
        ],
        ['encaminhada sem destino', { status: 'ROUTED' }, 'resolution_check'],
        ['referencia em lista', { resolutionRef: ['c1'] }, 'resolution_check'],
        ['versao negativa', { version: -1 }, 'resolution_check'],
      ];
      for (const [index, [nome, extra, restricao]] of recusas.entries()) {
        const erro = await refused(
          insertIncident(db, f, { attemptNo: 100 + index, ...extra }),
        );
        expect({ nome, restricao: erro.constraint }).toEqual({
          nome,
          restricao: `DeliveryIncident_${restricao}`,
        });
        expect(erro.code).toBe('23514');
      }

      // O fio.
      const alvo = await insertIncident(db, f, { attemptNo: 1 });
      const recusasDoFio: Array<[string, Partial<EntryRow>]> = [
        ['numero zero', { seq: 0 }],
        ['tipo fora da lista', { type: 'CHAT' }],
        ['autor vazio', { actor: ' ' }],
        ['texto acima de 280', { body: 'x'.repeat(281) }],
        ['dados em lista', { data: ['x'] }],
      ];
      for (const [nome, extra] of recusasDoFio) {
        const erro = await refused(
          insertEntry(db, f, alvo, { seq: 1, ...extra }),
        );
        expect({ nome, restricao: erro.constraint, code: erro.code }).toEqual({
          nome,
          restricao: 'DeliveryIncidentEntry_entry_check',
          code: '23514',
        });
      }

      // AS CHAVES. A segunda ATIVA do mesmo tipo na mesma tentativa (INC05) —
      // e ela passa depois que a primeira resolve.
      const segunda = await refused(insertIncident(db, f, { attemptNo: 1 }));
      expect(segunda).toMatchObject({
        code: '23505',
        constraint: 'DeliveryIncident_active_stop_key',
      });
      await insertIncident(db, f, { attemptNo: 1, kind: 'WRONG_ADDRESS' });
      await db.query(
        `UPDATE "DeliveryIncident"
            SET "status" = 'RESOLVED', "resolution" = 'RETRY_NOW',
                "resolvedAt" = CURRENT_TIMESTAMP, "resolvedBy" = 'user:x'
          WHERE "id" = $1`,
        [alvo],
      );
      await insertIncident(db, f, { attemptNo: 1 });
      // A de nivel corrida: uma ativa por (corrida, tipo).
      await insertIncident(db, f, {
        deliveryId: null,
        kind: 'COURIER_UNABLE',
        attemptNo: 0,
      });
      const outraDaCorrida = await refused(
        insertIncident(db, f, {
          deliveryId: null,
          kind: 'COURIER_UNABLE',
          attemptNo: 0,
        }),
      );
      expect(outraDaCorrida).toMatchObject({
        code: '23505',
        constraint: 'DeliveryIncident_active_run_key',
      });
      // A mesma intencao nunca abre duas.
      const intentId = `gesto-${randomUUID()}`;
      await insertIncident(db, f, { attemptNo: 2, intentId });
      const intencaoRepetida = await refused(
        insertIncident(db, f, { attemptNo: 3, intentId }),
      );
      expect(intencaoRepetida).toMatchObject({
        code: '23505',
        constraint: 'DeliveryIncident_intent_key',
      });
      // O fio: o mesmo numero duas vezes.
      await insertEntry(db, f, alvo, { seq: 1 });
      const numeroRepetido = await refused(
        insertEntry(db, f, alvo, { seq: 1 }),
      );
      expect(numeroRepetido).toMatchObject({
        code: '23505',
        constraint: 'DeliveryIncidentEntry_seq_key',
      });
      // A entrega e a ocorrencia de outra filial.
      const outraFilial = await refused(
        insertIncident(
          db,
          { ...f, branchId: f.otherBranchId },
          { attemptNo: 7 },
        ),
      );
      expect(outraFilial).toMatchObject({
        code: '23503',
        constraint: 'DeliveryIncident_tenantId_branchId_deliveryId_fkey',
      });
      const fioDeOutraFilial = await refused(
        insertEntry(db, { ...f, branchId: f.otherBranchId }, alvo, { seq: 9 }),
      );
      expect(fioDeOutraFilial).toMatchObject({
        code: '23503',
        constraint: 'DeliveryIncidentEntry_tenantId_branchId_incidentId_fkey',
      });
      // E nada some com a evidencia dentro (RESTRICT).
      const apagarEntrega = await refused(
        db.query(`DELETE FROM "DeliveryOrder" WHERE "id" = $1`, [f.deliveryId]),
      );
      expect(apagarEntrega).toMatchObject({
        code: '23503',
        constraint: 'DeliveryIncident_tenantId_branchId_deliveryId_fkey',
      });
      const apagarOcorrencia = await refused(
        db.query(`DELETE FROM "DeliveryIncident" WHERE "id" = $1`, [alvo]),
      );
      expect(apagarOcorrencia).toMatchObject({
        code: '23503',
        constraint: 'DeliveryIncidentEntry_tenantId_branchId_incidentId_fkey',
      });
    },
  );

  ti(
    'nenhuma CHECK da NULL: cada coluna anulada sobre um formato valido da TRUE ou FALSE',
    async () => {
      const agora = new Date();
      const casos: Array<{
        table: string;
        names: string[];
        bases: Array<Record<string, unknown>>;
      }> = [
        {
          table: 'DeliveryIncident',
          names: [
            'DeliveryIncident_instruction_check',
            'DeliveryIncident_report_check',
            'DeliveryIncident_resolution_check',
            'DeliveryIncident_seen_check',
            'DeliveryIncident_target_check',
            'DeliveryIncident_vocabulary_check',
          ],
          // Um formato valido de cada familia: a anulacao parte de cada um.
          bases: [
            incidentRow({}),
            incidentRow({ deliveryId: null, kind: 'COURIER_UNABLE' }),
            incidentRow({
              seenAt: agora,
              seenBy: 'user:x',
              instruction: 'Volte para a loja',
              instructionSeq: 1,
              instructionAt: agora,
              instructionBy: 'user:x',
              instructionFetchedAt: agora,
              instructionAckAt: agora,
            }),
            incidentRow({
              status: 'RESOLVED',
              resolution: 'RETURN_TO_STORE',
              resolvedAt: agora,
              resolvedBy: 'user:x',
              goodsCustody: 'WITH_COURIER',
              resolutionRef: { chargeId: 'c1' },
            }),
            incidentRow({
              source: 'SYSTEM',
              intentId: null,
              kind: 'PAYMENT_CONFLICT',
              status: 'ROUTED',
              routedTo: 'BILLS',
              severity: 'CRITICAL',
            }),
          ],
        },
        {
          table: 'DeliveryIncidentEntry',
          names: ['DeliveryIncidentEntry_entry_check'],
          bases: [
            entryRow({ body: 'Volte', data: { intentId: 'gesto-12345678' } }),
          ],
        },
      ];
      const nulos: string[] = [];
      for (const caso of casos) {
        const checks = await db.query<{ name: string; def: string }>(
          `SELECT conname AS name, pg_get_constraintdef(oid) AS def
             FROM pg_constraint
            WHERE conrelid = $1::regclass AND contype = 'c'
            ORDER BY conname`,
          [`"${caso.table}"`],
        );
        expect(checks.rows.map((row) => row.name)).toEqual(caso.names);
        const columns = await db.query<{ name: string; type: string }>(
          `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type
             FROM pg_attribute a
            WHERE a.attrelid = $1::regclass
              AND a.attnum > 0 AND NOT a.attisdropped
            ORDER BY a.attnum`,
          [`"${caso.table}"`],
        );
        const select = columns.rows
          .map((col, index) => `$${index + 1}::${col.type} AS "${col.name}"`)
          .join(', ');
        for (const base of caso.bases) {
          for (const column of columns.rows) {
            const row = { ...base, [column.name]: null };
            const values = columns.rows.map((col) => sqlValue(row[col.name]));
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
  runId: string;
};

type IncidentRow = Record<string, unknown>;
type EntryRow = Record<string, unknown>;

function incidentRow(extra: Partial<IncidentRow>): IncidentRow {
  return {
    id: randomUUID(),
    tenantId: 't',
    branchId: 'b',
    deliveryId: 'd',
    runId: 'r',
    attemptNo: 1,
    courierId: 'c1',
    kind: 'CUSTOMER_ABSENT',
    reasonCode: null,
    note: 'Ninguem atende o interfone',
    requestedAction: null,
    source: 'COURIER',
    reportedBy: 'courier:c1',
    intentId: `gesto-${randomUUID()}`,
    status: 'OPEN',
    severity: 'WARNING',
    goodsCustody: null,
    notifiedAt: null,
    seenAt: null,
    seenBy: null,
    instruction: null,
    instructionSeq: 0,
    instructionAt: null,
    instructionBy: null,
    instructionFetchedAt: null,
    instructionAckAt: null,
    resolution: null,
    resolutionRef: null,
    routedTo: null,
    resolvedAt: null,
    resolvedBy: null,
    version: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  };
}

function entryRow(extra: Partial<EntryRow>): EntryRow {
  return {
    id: randomUUID(),
    tenantId: 't',
    branchId: 'b',
    incidentId: 'i',
    seq: 1,
    type: 'REPORTED',
    actor: 'courier:c1',
    body: null,
    data: null,
    createdAt: new Date(),
    ...extra,
  };
}

/** JSONB vai como texto; o resto como o `pg` ja serializa. */
function sqlValue(value: unknown): unknown {
  return value !== null && typeof value === 'object' && !(value instanceof Date)
    ? JSON.stringify(value)
    : value;
}

async function insertRow(
  db: Client,
  table: string,
  row: Record<string, unknown>,
): Promise<string> {
  const names = Object.keys(row);
  await db.query(
    `INSERT INTO "${table}" (${names
      .map((name) => `"${name}"`)
      .join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    names.map((name) => sqlValue(row[name])),
  );
  return row.id as string;
}

function insertIncident(
  db: Client,
  f: Pick<Fixture, 'tenantId' | 'branchId' | 'deliveryId' | 'runId'>,
  extra: Partial<IncidentRow>,
): Promise<string> {
  return insertRow(db, 'DeliveryIncident', {
    ...incidentRow({ deliveryId: f.deliveryId, runId: f.runId }),
    ...extra,
    tenantId: f.tenantId,
    branchId: f.branchId,
  });
}

function insertEntry(
  db: Client,
  f: Pick<Fixture, 'tenantId' | 'branchId'>,
  incidentId: string,
  extra: Partial<EntryRow>,
): Promise<string> {
  return insertRow(db, 'DeliveryIncidentEntry', {
    ...entryRow({ incidentId }),
    ...extra,
    tenantId: f.tenantId,
    branchId: f.branchId,
  });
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
        name: 'Ocorrencia',
        slug: `ocorrencia-${randomUUID()}`,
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
      status: 'DISPATCHED',
    },
  });
  // A corrida nao tem chave estrangeira na ocorrencia (so o id congelado).
  return {
    tenantId,
    branchId,
    otherBranchId,
    deliveryId,
    runId: randomUUID(),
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
