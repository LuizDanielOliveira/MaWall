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

  it('rejects linking a real coupon from tenant B to a ticket from tenant A', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const branchA = randomUUID();
    const branchB = randomUUID();
    const ticketA = randomUUID();
    const couponB = randomUUID();

    await client.query('BEGIN');
    try {
      await insertTenant(tenantA, 'coupon-a');
      await insertTenant(tenantB, 'coupon-b');
      await client.query(
        `INSERT INTO "Branch"
          ("id", "tenantId", "name", "slug", "updatedAt")
         VALUES
          ($1, $2, 'Tenant A branch', $3, NOW()),
          ($4, $5, 'Tenant B branch', $6, NOW())`,
        [
          branchA,
          tenantA,
          `branch-a-${randomUUID()}`,
          branchB,
          tenantB,
          `branch-b-${randomUUID()}`,
        ],
      );
      await client.query(
        `INSERT INTO "Coupon"
          ("id", "tenantId", "branchId", "code", "type", "amountOffCents", "updatedAt")
         VALUES ($1, $2, $3, 'TENANTB', 'FIXED', 100, NOW())`,
        [couponB, tenantB, branchB],
      );
      await client.query(
        `INSERT INTO "PublicOrderTicket"
          ("id", "tenantId", "branchId", "clientRequestId",
           "trackingTokenHash", "channel", "customerName", "customerPhone",
           "paymentIntent", "itemsSnapshot", "subtotalCents", "totalCents",
           "menuEtag", "expiresAt", "sourceIpHash", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, 'TAKEAWAY', 'Cliente A', '5511999999999',
                 'CARD_ON_DELIVERY', '[]'::jsonb, 1000, 1000, 'test-etag',
                 NOW() + INTERVAL '1 hour', $6, NOW())`,
        [
          ticketA,
          tenantA,
          branchA,
          randomUUID(),
          randomUUID().replaceAll('-', '').padEnd(64, 'a').slice(0, 64),
          randomUUID(),
        ],
      );

      await expect(
        client.query(
          `INSERT INTO "CouponRedemption"
            ("id", "tenantId", "branchId", "couponId", "ticketId", "customerPhone")
           VALUES ($1, $2, $3, $4, $5, '5511999999999')`,
          [randomUUID(), tenantA, branchA, couponB, ticketA],
        ),
      ).rejects.toMatchObject({
        code: '23503',
        constraint: 'CouponRedemption_coupon_scope_fkey',
      });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('rejects storing a real coupon from tenant B directly on a tenant A ticket', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const branchA = randomUUID();
    const branchB = randomUUID();
    const couponB = randomUUID();

    await client.query('BEGIN');
    try {
      await insertTenant(tenantA, 'ticket-coupon-a');
      await insertTenant(tenantB, 'ticket-coupon-b');
      await client.query(
        `INSERT INTO "Branch"
          ("id", "tenantId", "name", "slug", "updatedAt")
         VALUES
          ($1, $2, 'Tenant A branch', $3, NOW()),
          ($4, $5, 'Tenant B branch', $6, NOW())`,
        [
          branchA,
          tenantA,
          `ticket-coupon-a-${randomUUID()}`,
          branchB,
          tenantB,
          `ticket-coupon-b-${randomUUID()}`,
        ],
      );
      await client.query(
        `INSERT INTO "Coupon"
          ("id", "tenantId", "branchId", "code", "type", "amountOffCents", "updatedAt")
         VALUES ($1, $2, $3, 'TENANTB', 'FIXED', 100, NOW())`,
        [couponB, tenantB, branchB],
      );

      await expect(
        client.query(
          `INSERT INTO "PublicOrderTicket"
            ("id", "tenantId", "branchId", "clientRequestId",
             "trackingTokenHash", "channel", "customerName", "customerPhone",
             "paymentIntent", "itemsSnapshot", "subtotalCents", "totalCents",
             "couponId", "menuEtag", "expiresAt", "sourceIpHash", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, 'TAKEAWAY', 'Cliente A', '5511999999999',
                   'CARD_ON_DELIVERY', '[]'::jsonb, 1000, 1000, $6, 'test-etag',
                   NOW() + INTERVAL '1 hour', $7, NOW())`,
          [
            randomUUID(),
            tenantA,
            branchA,
            randomUUID(),
            randomUUID().replaceAll('-', '').padEnd(64, 'a').slice(0, 64),
            couponB,
            randomUUID(),
          ],
        ),
      ).rejects.toMatchObject({
        code: '23503',
        constraint: 'PublicOrderTicket_coupon_scope_fkey',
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

  it.each([
    {
      table: 'EventStoreEntry',
      constraint: 'EventStoreEntry_tenantId_fkey',
      insert: `INSERT INTO "EventStoreEntry"
        ("id", "tenantId", "aggregateType", "aggregateId", "aggregateVersion", "eventType", "payload", "causationId")
        VALUES ($1, $2, 'Order', $3, 1, 'order.sent', '{}'::jsonb, $4)`,
    },
    {
      table: 'OutboxEvent',
      constraint: 'OutboxEvent_tenantId_fkey',
      insert: `INSERT INTO "OutboxEvent"
        ("id", "tenantId", "aggregateType", "aggregateId", "eventType", "topic", "partitionKey", "payload", "updatedAt")
        VALUES ($1, $2, 'Order', $3, 'order.sent', 'orders.v1', $4, '{}'::jsonb, NOW())`,
    },
    {
      table: 'IdempotencyKey',
      constraint: 'IdempotencyKey_tenantId_fkey',
      insert: `INSERT INTO "IdempotencyKey"
        ("id", "tenantId", "scope", "key", "requestHash", "expiresAt", "updatedAt")
        VALUES ($1, $2, 'orders:create', $3, $4, NOW() + INTERVAL '1 hour', NOW())`,
    },
    {
      table: 'InboxMessage',
      constraint: 'InboxMessage_tenantId_fkey',
      parameterCount: 3,
      insert: `INSERT INTO "InboxMessage"
        ("id", "tenantId", "consumer", "eventId", "envelopeHash")
        VALUES ($1, $2, 'orders.projection-v1', $3, repeat('a', 64))`,
    },
  ])(
    'rejects an orphan tenant in $table even when branchId is null',
    async ({ constraint, insert, parameterCount }) => {
      const orphanTenant = randomUUID();
      await client.query('BEGIN');
      try {
        await expect(
          client.query(
            insert,
            [
              randomUUID(),
              orphanTenant,
              randomUUID(),
              `partition-${randomUUID()}`,
            ].slice(0, parameterCount ?? 4),
          ),
        ).rejects.toMatchObject({ code: '23503', constraint });
      } finally {
        await client.query('ROLLBACK');
      }
    },
  );

  it.each([
    {
      table: 'EventStoreEntry',
      constraint: 'EventStoreEntry_tenantId_branchId_fkey',
      insert: `INSERT INTO "EventStoreEntry"
        ("id", "tenantId", "branchId", "aggregateType", "aggregateId", "aggregateVersion", "eventType", "payload", "causationId")
        VALUES ($1, $2, $3, 'Order', $4, 1, 'order.sent', '{}'::jsonb, $5)`,
    },
    {
      table: 'OutboxEvent',
      constraint: 'OutboxEvent_tenantId_branchId_fkey',
      insert: `INSERT INTO "OutboxEvent"
        ("id", "tenantId", "branchId", "aggregateType", "aggregateId", "eventType", "topic", "partitionKey", "payload", "updatedAt")
        VALUES ($1, $2, $3, 'Order', $4, 'order.sent', 'orders.v1', $5, '{}'::jsonb, NOW())`,
    },
    {
      table: 'IdempotencyKey',
      constraint: 'IdempotencyKey_tenantId_branchId_fkey',
      insert: `INSERT INTO "IdempotencyKey"
        ("id", "tenantId", "branchId", "scope", "key", "requestHash", "expiresAt", "updatedAt")
        VALUES ($1, $2, $3, 'orders:create', $4, $5, NOW() + INTERVAL '1 hour', NOW())`,
    },
    {
      table: 'InboxMessage',
      constraint: 'InboxMessage_tenantId_branchId_fkey',
      parameterCount: 4,
      insert: `INSERT INTO "InboxMessage"
        ("id", "tenantId", "branchId", "consumer", "eventId", "envelopeHash")
        VALUES ($1, $2, $3, 'orders.projection-v1', $4, repeat('a', 64))`,
    },
  ])(
    'rejects a cross-tenant optional branch in $table',
    async ({ constraint, insert, parameterCount }) => {
      const tenantA = randomUUID();
      const tenantB = randomUUID();
      const branchB = randomUUID();

      await client.query('BEGIN');
      try {
        await insertTenant(tenantA, 'events-a');
        await insertTenant(tenantB, 'events-b');
        await client.query(
          `INSERT INTO "Branch"
            ("id", "tenantId", "name", "slug", "updatedAt")
           VALUES ($1, $2, 'Tenant B branch', $3, NOW())`,
          [branchB, tenantB, `branch-${randomUUID()}`],
        );

        await expect(
          client.query(
            insert,
            [
              randomUUID(),
              tenantA,
              branchB,
              randomUUID(),
              `partition-${randomUUID()}`,
            ].slice(0, parameterCount ?? 5),
          ),
        ).rejects.toMatchObject({ code: '23503', constraint });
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
