import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const migrationsRoot = join(process.cwd(), 'prisma', 'migrations');

const ONDA3_MIGRATIONS = [
  '20260714115900_onda3_delivery_promise_columns',
  '20260714120000_onda3_commercial_integration_platform',
  '20260714120100_onda3_delivery_promise_index',
  '20260714120200_onda3_partner_resource_quotas',
  '20260714120300_onda3_integration_replay_reconciliation',
  '20260714120400_onda3_table_session_closed_index',
  '20260714120500_onda3_delivery_delivered_index',
  '20260714120600_onda3_order_sent_index',
  '20260714120700_onda3_bill_closed_index',
  '20260714120800_onda3_cash_register_closed_index',
  '20260714120900_onda3_ingredient_stock_index',
  '20260714121000_onda3_operational_deadline_expected_index',
  '20260714121100_onda3_product_reconciliation_trigger',
  '20260714121200_onda3_order_reconciliation_trigger',
  '20260714121300_onda3_order_item_reconciliation_trigger',
  '20260714121400_onda3_external_payment_reconciliation_trigger',
  '20260714121500_onda3_webhook_signing_rotation',
  '20260714121600_onda3_kafka_inbox_attempts',
  '20260714121700_onda3_payment_idempotency_redaction',
  '20260714121800_onda3_financial_idempotency_link',
  '20260714121900_onda3_idempotency_composite_index',
  '20260714122000_onda3_payment_idempotency_link_index',
  '20260714122100_onda3_financial_idempotency_constraints',
  '20260714122200_onda3_delivery_returned_index',
  '20260714122300_onda3_delivery_settled_index',
  '20260714122400_onda3_user_branch_index',
  '20260714122500_onda3_drop_redundant_legacy_fks',
] as const;

const CONCURRENT_INDEX_MIGRATIONS = new Map([
  [
    '20260714120100_onda3_delivery_promise_index',
    'DeliveryOrder_tenantId_branchId_promisedDeadlineAt_idx',
  ],
  [
    '20260714120400_onda3_table_session_closed_index',
    'TableSession_tenantId_branchId_closedAt_idx',
  ],
  [
    '20260714120500_onda3_delivery_delivered_index',
    'DeliveryOrder_tenantId_branchId_deliveredAt_idx',
  ],
  [
    '20260714120600_onda3_order_sent_index',
    'Order_tenantId_branchId_sentAt_idx',
  ],
  [
    '20260714120700_onda3_bill_closed_index',
    'Bill_tenantId_branchId_closedAt_idx',
  ],
  [
    '20260714120800_onda3_cash_register_closed_index',
    'CashRegister_tenantId_branchId_closedAt_idx',
  ],
  [
    '20260714120900_onda3_ingredient_stock_index',
    'Ingredient_tenantId_branchId_isActive_currentStock_idx',
  ],
  [
    '20260714121000_onda3_operational_deadline_expected_index',
    'OperationalDeadline_tenantId_branchId_streamType_expectedAt_idx',
  ],
  [
    '20260714121900_onda3_idempotency_composite_index',
    'IdempotencyKey_tenant_branch_id_key',
  ],
  [
    '20260714122000_onda3_payment_idempotency_link_index',
    'ExternalPaymentRecord_tenant_branch_idempotency_key',
  ],
  [
    '20260714122200_onda3_delivery_returned_index',
    'DeliveryOrder_returnedAt_idx',
  ],
  [
    '20260714122300_onda3_delivery_settled_index',
    'DeliveryOrder_settledAt_idx',
  ],
  ['20260714122400_onda3_user_branch_index', 'User_tenantId_branchId_idx'],
]);

const HOT_TRIGGER_MIGRATIONS = new Map([
  ['20260714121100_onda3_product_reconciliation_trigger', 'Product'],
  ['20260714121200_onda3_order_reconciliation_trigger', 'Order'],
  ['20260714121300_onda3_order_item_reconciliation_trigger', 'OrderItem'],
  [
    '20260714121400_onda3_external_payment_reconciliation_trigger',
    'ExternalPaymentRecord',
  ],
]);

const HOT_TABLES = new Set([
  'TableSession',
  'DeliveryOrder',
  'Order',
  'Bill',
  'CashRegister',
  'Ingredient',
  'OperationalDeadline',
  'IdempotencyKey',
  'ExternalPaymentRecord',
  'User',
]);

describe('Onda 3 online migration contract', () => {
  it('pins the complete ordered migration set for this release', () => {
    const actual = readdirSync(migrationsRoot)
      .filter((name) => name.includes('_onda3_'))
      .sort();

    expect(actual).toEqual([...ONDA3_MIGRATIONS]);
  });

  it('keeps every hot-table index in an isolated one-command concurrent migration', () => {
    for (const [migration, index] of CONCURRENT_INDEX_MIGRATIONS) {
      const source = sql(migration);
      const statements = sqlStatements(source);

      expect(statements).toHaveLength(1);
      expect(statements[0]).toMatch(
        new RegExp(
          `^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+CONCURRENTLY\\s+"${index}"\\s+ON\\s+`,
          'i',
        ),
      );
      const executableSql = statements.join('\n');
      expect(executableSql).not.toMatch(/IF\s+NOT\s+EXISTS/i);
      expect(executableSql).not.toMatch(/\b(BEGIN|COMMIT|SET)\b/i);
    }
  });

  it('contains no non-concurrent index build against a hot table', () => {
    for (const migration of ONDA3_MIGRATIONS) {
      for (const statement of sqlStatements(sql(migration))) {
        const target = statement.match(
          /CREATE\s+(?:UNIQUE\s+)?INDEX(?:\s+CONCURRENTLY)?[\s\S]*?\bON\s+"([^"]+)"/i,
        )?.[1];
        if (!target || !HOT_TABLES.has(target)) continue;

        expect(statement).toMatch(
          /CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY/i,
        );
      }
    }
  });

  it('isolates the hot DeliveryOrder ALTER in a short fail-fast transaction', () => {
    const migration = '20260714115900_onda3_delivery_promise_columns';
    const statements = sqlStatements(sql(migration));
    expect(
      statements.filter((statement) => /^ALTER\s+TABLE/i.test(statement)),
    ).toHaveLength(1);
    expect(statements.join(';')).toContain("SET LOCAL lock_timeout = '5s'");
    expect(statements.join(';')).toContain(
      "SET LOCAL statement_timeout = '30s'",
    );
    expect(statements.join(';')).toContain('ALTER TABLE "DeliveryOrder"');

    for (const other of ONDA3_MIGRATIONS.filter((name) => name !== migration)) {
      expect(sql(other)).not.toMatch(/ALTER\s+TABLE\s+"DeliveryOrder"/i);
    }
  });

  it('isolates each trigger lock on an existing operational table', () => {
    for (const [migration, table] of HOT_TRIGGER_MIGRATIONS) {
      const statements = sqlStatements(sql(migration));
      expect(
        statements.filter((statement) => /^CREATE\s+TRIGGER/i.test(statement)),
      ).toHaveLength(1);
      expect(statements.join(';')).toContain("SET LOCAL lock_timeout = '5s'");
      expect(statements.join(';')).toContain(
        "SET LOCAL statement_timeout = '30s'",
      );
      expect(statements.join(';')).toContain(`ON "${table}"`);
    }

    const longMigration = sql(
      '20260714120300_onda3_integration_replay_reconciliation',
    );
    for (const table of HOT_TRIGGER_MIGRATIONS.values()) {
      expect(longMigration).not.toMatch(
        new RegExp(`CREATE\\s+TRIGGER[\\s\\S]*?ON\\s+"${table}"`, 'i'),
      );
    }
  });

  it('adds a fail-fast all-or-none state for webhook signing rotation', () => {
    const migration = sql('20260714121500_onda3_webhook_signing_rotation');
    const statements = sqlStatements(migration);

    expect(statements.join(';')).toContain("SET LOCAL lock_timeout = '5s'");
    expect(statements.join(';')).toContain(
      "SET LOCAL statement_timeout = '30s'",
    );
    expect(migration).toContain('ADD COLUMN "nextSecretRef" TEXT');
    expect(migration).toContain('ADD COLUMN "nextSigningKeyId" TEXT');
    expect(migration).toContain('ADD COLUMN "nextActivatesAt" TIMESTAMP(3)');
    expect(migration).toContain(
      'CONSTRAINT "WebhookEndpoint_next_signing_key_shape_check"',
    );
    expect(migration).toContain(') NOT VALID');
    expect(migration).toContain(
      'VALIDATE CONSTRAINT "WebhookEndpoint_next_signing_key_shape_check"',
    );
  });

  it('pins one tenant-scoped Kafka row per source position', () => {
    const migration = sql('20260714121600_onda3_kafka_inbox_attempts');
    const sourceIndex =
      migration.match(
        /CREATE UNIQUE INDEX "KafkaInboxAttempt_source_key"[^;]+;/,
      )?.[0] ?? '';

    expect(sourceIndex).toContain(
      'CREATE UNIQUE INDEX "KafkaInboxAttempt_source_key"\n' +
        '  ON "KafkaInboxAttempt"("consumer", "topic", "partition", "offset")',
    );
    expect(sourceIndex).not.toContain('deliveryFingerprint');
    expect(migration).toContain(
      'CONSTRAINT "KafkaInboxAttempt_tenantId_branchId_fkey"',
    );
    expect(migration).toContain(
      'CONSTRAINT "KafkaInboxAttempt_status_shape_check"',
    );
    expect(migration).toContain(
      'VALIDATE CONSTRAINT "KafkaInboxAttempt_status_shape_check"',
    );
  });

  it('redacts historical payment responses without making their keys reusable', () => {
    const migration = sql('20260714121700_onda3_payment_idempotency_redaction');

    expect(migration).toContain(
      'WHERE "scope" LIKE \'bill.register-payment%\'',
    );
    expect(migration).toContain(
      '"status" = \'COMPLETED\'::"IdempotencyKeyStatus"',
    );
    expect(migration).toContain("jsonb_build_object(\n      'billId'");
    expect(migration).toContain(
      '"expiresAt" = TIMESTAMP \'9999-12-31 23:59:59.999\'',
    );
    expect(migration).not.toMatch(/customer|email|phone/i);
  });

  it('adds a resumable transactional link between payment effects and idempotency commands', () => {
    const columns = sql('20260714121800_onda3_financial_idempotency_link');
    const constraints = sql(
      '20260714122100_onda3_financial_idempotency_constraints',
    );

    expect(columns).toContain('ADD COLUMN "leaseExpiresAt" TIMESTAMP(3)');
    expect(columns).toContain('ADD COLUMN "idempotencyKeyId" TEXT');
    expect(columns).toContain("SET LOCAL lock_timeout = '5s'");
    expect(columns).not.toMatch(/\bUPDATE\b|SET\s+NOT\s+NULL/i);
    expect(constraints).toContain(
      'CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_idempotencyKeyId_fkey"',
    );
    expect(constraints).toContain(
      'REFERENCES "IdempotencyKey"("tenantId", "branchId", "id")',
    );
    expect(constraints).toContain(
      'CONSTRAINT "IdempotencyKey_lease_window_check"',
    );
    expect(constraints.match(/NOT VALID/g)).toHaveLength(2);
    expect(constraints.match(/VALIDATE CONSTRAINT/g)).toHaveLength(2);
  });

  it('drops redundant legacy foreign keys only after validated tenant-scoped replacements exist', () => {
    const migration = sql('20260714122500_onda3_drop_redundant_legacy_fks');

    expect(migration).toContain("constraint_state.contype = 'f'");
    expect(migration).toContain('constraint_state.convalidated');
    expect(migration).toContain(
      'Cannot remove legacy foreign keys before tenant-scoped replacements are validated',
    );
    expect(migration.match(/DROP CONSTRAINT IF EXISTS/g)).toHaveLength(23);
    expect(migration).not.toMatch(/DROP\s+(?:TABLE|COLUMN)/i);
  });

  it('isolates each pronto-pelo-tempo table in a retrying short-lock migration without VALIDATE', () => {
    for (const [migration, table] of [
      ['20261115120000_pronto_pelo_tempo_filial', 'BranchSettings'],
      ['20261115120100_pronto_pelo_tempo_comanda', 'KitchenTicket'],
    ] as const) {
      // So o SQL executavel: o comentario explica o desenho e a volta manual.
      const executable = sql(migration).replace(/--[^\n]*/g, '');
      expect(executable).toContain("SET LOCAL lock_timeout = '2s'");
      expect(executable).toContain("SET LOCAL statement_timeout = '90s'");
      expect(executable).toMatch(/FOR\s+tentativa\s+IN\s+1\.\.20\s+LOOP/);
      expect(executable).toContain('EXCEPTION WHEN lock_not_available THEN');
      // A mensagem exata que o runbook promete no log do deploy.
      expect(executable).toContain(
        `RAISE EXCEPTION 'pronto_pelo_tempo: ${table} ocupada em 20 tentativas'`,
      );
      // Sem BEGIN/COMMIT explicitos (ensaio K9): o arquivo vai numa consulta
      // so e roda como uma transacao implicita. Com BEGIN explicito, o RAISE
      // deixava a conexao do Prisma num bloco abortado, e o deploy mostrava
      // "current transaction is aborted" no lugar da mensagem. (O BEGIN do
      // PL/pgSQL nao leva ponto e virgula; o END; dele fica de fora.)
      expect(executable).not.toMatch(
        /^\s*(?:BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK)\s*;/im,
      );
      expect(executable).not.toMatch(/\bVALIDATE\b/i);
      // Uma tabela por arquivo e um ALTER so: uma aquisicao da trava por
      // tentativa, e a trava de uma tabela nunca segura a outra.
      expect(executable.match(/ALTER\s+TABLE\s+"[^"]+"/g)).toEqual([
        `ALTER TABLE "${table}"`,
      ]);
    }
    expect(
      sql('20261115120100_pronto_pelo_tempo_comanda').replace(/--[^\n]*/g, ''),
    ).toMatch(/\)\s*NOT VALID;/);
  });

  it('bounds hot-row reconciliation invalidation by tenant and branch', () => {
    const migration = sql(
      '20260714120300_onda3_integration_replay_reconciliation',
    );
    expect(migration).toContain(
      'WHERE connection."tenantId" = OLD."tenantId"\n' +
        '    AND connection."branchId" = OLD."branchId"\n' +
        '    AND EXISTS (',
    );
    expect(
      sql('20260714120000_onda3_commercial_integration_platform'),
    ).toContain(
      '"IntegrationConnection_tenantId_branchId_provider_status_idx"',
    );
    expect(migration).toContain('"IntegrationMapping_local_revision_key"');
  });
});

function sql(migration: string): string {
  return readFileSync(
    join(migrationsRoot, migration, 'migration.sql'),
    'utf8',
  ).replace(/\r\n?/g, '\n');
}

function sqlStatements(source: string): string[] {
  return source
    .replace(/--[^\r\n]*/g, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}
