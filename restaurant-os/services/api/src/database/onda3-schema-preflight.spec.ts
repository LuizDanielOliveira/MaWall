import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { onda3SchemaPreflightCli } from './onda3-schema-preflight.cli';
import {
  evaluateOnda3ConstraintCatalog,
  evaluateOnda3IndexCatalog,
  evaluateOnda3TriggerCatalog,
  ONDA3_REQUIRED_CONSTRAINTS,
  ONDA3_REQUIRED_INDEXES,
  ONDA3_REQUIRED_MIGRATIONS,
  ONDA3_REQUIRED_TRIGGERS,
  type Onda3ConstraintCatalogRow,
  type Onda3IndexCatalogRow,
  type Onda3SchemaPreflightResult,
  type Onda3TriggerCatalogRow,
  waitForOnda3Schema,
} from './onda3-schema-preflight';

const NOT_READY: Onda3SchemaPreflightResult = {
  ready: false,
  databaseMode: 'bootstrap',
  findings: [{ edge: 'catalog.table._prisma_migrations', violations: 1 }],
};

const READY: Onda3SchemaPreflightResult = {
  ready: true,
  databaseMode: 'existing-database',
  findings: [],
};

describe('Onda 3 schema preflight', () => {
  it('fails closed without a valid mode or database URL', async () => {
    await expect(onda3SchemaPreflightCli([], {})).resolves.toBe(1);
    await expect(onda3SchemaPreflightCli(['strict'], {})).resolves.toBe(1);
  });

  it('blocks startup while the release schema is absent', async () => {
    const output: string[] = [];
    const inspect = jest.fn().mockResolvedValue(NOT_READY);

    await expect(
      onda3SchemaPreflightCli(
        ['strict'],
        { DATABASE_URL: 'postgresql://unused' },
        (line) => output.push(line),
        (line) => output.push(line),
        inspect,
      ),
    ).resolves.toBe(2);
    expect(JSON.parse(output[0] ?? '{}')).toMatchObject({
      event: 'onda3_schema_preflight',
      ready: false,
      mode: 'bootstrap',
      waited: false,
      attempts: 1,
    });
  });

  it('allows startup only after the authoritative release schema is ready', async () => {
    const output: string[] = [];
    const inspect = jest.fn().mockResolvedValue(READY);

    await expect(
      onda3SchemaPreflightCli(
        ['strict'],
        { DATABASE_URL: 'postgresql://unused' },
        (line) => output.push(line),
        (line) => output.push(line),
        inspect,
      ),
    ).resolves.toBe(0);
    expect(JSON.parse(output[0] ?? '{}')).toMatchObject({
      ready: true,
      mode: 'existing-database',
      waited: false,
    });
  });

  it('waits with a bounded backoff for the migration owner', async () => {
    let clock = 0;
    let inspection = 0;
    const waited = await waitForOnda3Schema('postgresql://unused', {
      timeoutMs: 10_000,
      intervalMs: 2_000,
      now: () => clock,
      sleep: (milliseconds) => {
        clock += milliseconds;
        return Promise.resolve();
      },
      inspect: () => {
        inspection += 1;
        return Promise.resolve(inspection === 3 ? READY : NOT_READY);
      },
    });

    expect(waited).toEqual({ result: READY, attempts: 3, timedOut: false });
    expect(clock).toBe(4_000);
  });

  it('returns the last finding when the bounded wait expires', async () => {
    let clock = 0;
    const waited = await waitForOnda3Schema('postgresql://unused', {
      timeoutMs: 4_000,
      intervalMs: 2_000,
      now: () => clock,
      sleep: (milliseconds) => {
        clock += milliseconds;
        return Promise.resolve();
      },
      inspect: () => Promise.resolve(NOT_READY),
    });

    expect(waited).toEqual({
      result: NOT_READY,
      attempts: 3,
      timedOut: true,
    });
  });

  it('pins the exact migration bytes accepted by the runtime gate', () => {
    for (const migration of ONDA3_REQUIRED_MIGRATIONS) {
      const source = readFileSync(
        resolve(
          __dirname,
          '../../prisma/migrations',
          migration.name,
          'migration.sql',
        ),
      );
      expect(createHash('sha256').update(source).digest('hex')).toBe(
        migration.checksum,
      );
    }
  });

  it('rejects a valid homonymous index on the wrong table or definition', () => {
    const valid = validIndexes();
    expect(evaluateOnda3IndexCatalog(valid)).toEqual([]);

    const drifted = valid.map((row, index) =>
      index === 0
        ? { ...row, tableName: 'WrongTable', columns: ['wrong'] }
        : row,
    );
    expect(evaluateOnda3IndexCatalog(drifted)).toContainEqual({
      edge: `catalog.index.${ONDA3_REQUIRED_INDEXES[0].name}`,
      violations: 1,
    });
  });

  it('rejects a homonymous constraint with a weaker ownership edge', () => {
    const valid = validConstraints();
    expect(evaluateOnda3ConstraintCatalog(valid)).toEqual([]);

    const drifted = valid.map((row, index) =>
      index === 0
        ? {
            ...row,
            type: 'c',
            referencedTable: 'Tenant',
            referencedColumns: ['id'],
          }
        : row,
    );
    expect(evaluateOnda3ConstraintCatalog(drifted)).toContainEqual({
      edge: `catalog.constraint.${ONDA3_REQUIRED_CONSTRAINTS[0].name}`,
      violations: 1,
    });
  });

  it('rejects a webhook rotation check that permits a partial next key', () => {
    const valid = validConstraints();
    const expected = ONDA3_REQUIRED_CONSTRAINTS.find(
      (constraint) => constraint.type === 'c',
    );
    expect(expected).toBeDefined();
    expect(evaluateOnda3ConstraintCatalog(valid)).toEqual([]);

    const drifted = valid.map((row) =>
      row.name === expected?.name
        ? {
            ...row,
            definition:
              'CHECK (nextsecretref IS NOT NULL AND nextsigningkeyid IS NOT NULL)',
          }
        : row,
    );
    expect(evaluateOnda3ConstraintCatalog(drifted)).toContainEqual({
      edge: `catalog.constraint.${expected?.name}`,
      violations: 1,
    });
  });

  it('accepts PostgreSQL spacing around enum casts in check constraints', () => {
    const rows = validConstraints().map((row) =>
      row.name === 'KafkaInboxAttempt_status_shape_check'
        ? {
            ...row,
            definition:
              'CHECK (((status = \'RETRYING\'::"KafkaInboxAttemptStatus") AND ("quarantinedAt" IS NULL)) OR ((status = \'QUARANTINED\'::"KafkaInboxAttemptStatus") AND ("quarantinedAt" IS NOT NULL)))',
          }
        : row,
    );

    expect(evaluateOnda3ConstraintCatalog(rows)).toEqual([]);
  });

  it('accepts the PostgreSQL column order and definition for the lease check', () => {
    const rows = validConstraints().map((row) =>
      row.name === 'IdempotencyKey_lease_window_check'
        ? {
            ...row,
            columns: ['leaseExpiresAt', 'lockedAt'],
            definition:
              'CHECK (("leaseExpiresAt" IS NULL) OR ("leaseExpiresAt" >= "lockedAt"))',
          }
        : row,
    );

    expect(evaluateOnda3ConstraintCatalog(rows)).toEqual([]);
  });

  it('rejects a legacy single-column foreign key after tenant convergence', () => {
    const valid = validConstraints();
    const sample = valid[0];
    if (!sample) throw new Error('Expected a required constraint fixture');

    expect(
      evaluateOnda3ConstraintCatalog([
        ...valid,
        { ...sample, name: 'Bill_orderId_fkey' },
      ]),
    ).toContainEqual({
      edge: 'catalog.constraint.Bill_orderId_fkey.forbidden',
      violations: 1,
    });
  });

  it('rejects a homonymous trigger on another table/function or disabled', () => {
    const valid = validTriggers();
    expect(evaluateOnda3TriggerCatalog(valid)).toEqual([]);

    const drifted = valid.map((row, index) =>
      index === 0
        ? {
            ...row,
            tableName: 'WrongTable',
            functionName: 'unsafe_function',
            enabled: 'D',
          }
        : row,
    );
    expect(evaluateOnda3TriggerCatalog(drifted)).toContainEqual({
      edge: `catalog.trigger.${ONDA3_REQUIRED_TRIGGERS[0].name}`,
      violations: 1,
    });
  });
});

function validIndexes(): Onda3IndexCatalogRow[] {
  return ONDA3_REQUIRED_INDEXES.map((expected) => ({
    name: expected.name,
    tableName: expected.tableName,
    columns: [...expected.columns],
    unique: expected.unique,
    predicate: expected.predicateTokens?.join(' ') ?? null,
    valid: true,
    ready: true,
    live: true,
  }));
}

function validConstraints(): Onda3ConstraintCatalogRow[] {
  return ONDA3_REQUIRED_CONSTRAINTS.map((expected) => {
    if (expected.type === 'c') {
      return {
        name: expected.name,
        tableName: expected.tableName,
        type: 'c',
        columns: [...expected.columns],
        referencedTable: null,
        referencedColumns: [],
        deleteAction: ' ',
        updateAction: ' ',
        validated: true,
        definition: `CHECK (${expected.definitionTokens.join(' AND ')})`,
      };
    }
    return {
      name: expected.name,
      tableName: expected.tableName,
      type: 'f',
      columns: [...expected.columns],
      referencedTable: expected.referencedTable,
      referencedColumns: [...expected.referencedColumns],
      deleteAction: expected.deleteAction,
      updateAction: 'c',
      validated: true,
      definition: null,
    };
  });
}

function validTriggers(): Onda3TriggerCatalogRow[] {
  return ONDA3_REQUIRED_TRIGGERS.map((expected) => ({
    name: expected.name,
    tableName: expected.tableName,
    functionName: expected.functionName,
    enabled: 'O',
  }));
}
