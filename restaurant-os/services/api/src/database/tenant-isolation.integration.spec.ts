import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';

type IsolationContract = {
  requiredValidatedConstraints: string[];
};

describe('tenant isolation database boundary', () => {
  let client: Client;
  let contract: IsolationContract;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const schema = process.env.TEST_DATABASE_SCHEMA;
    if (
      !connectionString ||
      !schema ||
      !/^mawall_test_[a-z0-9_]+$/i.test(schema)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const url = new URL(connectionString);
    url.searchParams.delete('schema');
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    await client.query(`SET search_path TO "${schema}"`);

    contract = JSON.parse(
      await readFile(
        join(process.cwd(), 'prisma', 'tenant-isolation.contract.json'),
        'utf8',
      ),
    ) as IsolationContract;
  });

  afterAll(async () => {
    await client.end();
  });

  it('has every contracted database constraint present and validated', async () => {
    const result = await client.query<{ conname: string }>(
      `SELECT conname
       FROM pg_constraint
       WHERE connamespace = current_schema()::regnamespace
         AND convalidated = true
         AND conname = ANY($1::text[])`,
      [contract.requiredValidatedConstraints],
    );
    const actual = new Set(result.rows.map((row) => row.conname));
    expect(
      contract.requiredValidatedConstraints.filter((name) => !actual.has(name)),
    ).toEqual([]);
  });

  it('rejects assigning a role from another tenant at the database boundary', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const userA = randomUUID();
    const roleB = randomUUID();

    await client.query('BEGIN');
    try {
      await insertTenant(tenantA, 'rbac-a');
      await insertTenant(tenantB, 'rbac-b');
      await client.query(
        `INSERT INTO "User"
          ("id", "tenantId", "name", "email", "passwordHash", "updatedAt")
         VALUES ($1, $2, 'Tenant A user', $3, 'not-a-real-hash', NOW())`,
        [userA, tenantA, `${randomUUID()}@example.test`],
      );
      await client.query(
        `INSERT INTO "Role"
          ("id", "tenantId", "name", "key", "updatedAt")
         VALUES ($1, $2, 'Tenant B role', $3, NOW())`,
        [roleB, tenantB, `role-${randomUUID()}`],
      );

      await expect(
        client.query(
          `INSERT INTO "UserRole"
            ("id", "tenantId", "userId", "roleId")
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), tenantA, userA, roleB],
        ),
      ).rejects.toMatchObject({
        code: '23503',
        constraint: 'UserRole_tenantId_roleId_fkey',
      });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('rejects a direct order whose branch belongs to another tenant', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const branchB = randomUUID();

    await client.query('BEGIN');
    try {
      await insertTenant(tenantA, 'order-a');
      await insertTenant(tenantB, 'order-b');
      await client.query(
        `INSERT INTO "Branch"
          ("id", "tenantId", "name", "slug", "updatedAt")
         VALUES ($1, $2, 'Tenant B branch', $3, NOW())`,
        [branchB, tenantB, `branch-${randomUUID()}`],
      );

      await expect(
        client.query(
          `INSERT INTO "Order"
            ("id", "tenantId", "branchId", "createdBy", "updatedAt")
           VALUES ($1, $2, $3, 'isolation-test', NOW())`,
          [randomUUID(), tenantA, branchB],
        ),
      ).rejects.toMatchObject({
        code: '23503',
        constraint: 'Order_tenantId_branchId_fkey',
      });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it.each([
    {
      table: 'DataRetentionHold',
      constraint: 'DataRetentionHold_tenantId_branchId_fkey',
      insert: `INSERT INTO "DataRetentionHold"
        ("id", "tenantId", "branchId", "reason", "createdBy", "updatedAt")
        VALUES ($1, $2, $3, 'Preservacao para incidente de seguranca', 'isolation-test', NOW())`,
    },
    {
      table: 'DataRetentionRun',
      constraint: 'DataRetentionRun_tenantId_branchId_fkey',
      insert: `INSERT INTO "DataRetentionRun"
        ("id", "tenantId", "branchId", "policyVersion", "mode", "status", "requestedBy", "updatedAt")
        VALUES ($1, $2, $3, 'test-v1', 'DRY_RUN', 'RUNNING', 'isolation-test', NOW())`,
    },
  ])(
    'rejects cross-tenant branch scope in $table',
    async ({ constraint, insert }) => {
      const tenantA = randomUUID();
      const tenantB = randomUUID();
      const branchB = randomUUID();

      await client.query('BEGIN');
      try {
        await insertTenant(tenantA, 'retention-a');
        await insertTenant(tenantB, 'retention-b');
        await client.query(
          `INSERT INTO "Branch"
            ("id", "tenantId", "name", "slug", "updatedAt")
           VALUES ($1, $2, 'Tenant B branch', $3, NOW())`,
          [branchB, tenantB, `branch-${randomUUID()}`],
        );

        await expect(
          client.query(insert, [randomUUID(), tenantA, branchB]),
        ).rejects.toMatchObject({
          code: '23503',
          constraint,
        });
      } finally {
        await client.query('ROLLBACK');
      }
    },
  );

  async function insertTenant(id: string, suffix: string) {
    await client.query(
      `INSERT INTO "Tenant" ("id", "name", "slug", "updatedAt")
       VALUES ($1, $2, $3, NOW())`,
      [id, `Isolation ${suffix}`, `${suffix}-${randomUUID()}`],
    );
  }
});
