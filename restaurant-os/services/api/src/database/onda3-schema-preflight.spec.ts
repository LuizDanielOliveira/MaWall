import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { onda3SchemaPreflightCli } from './onda3-schema-preflight.cli';
import {
  evaluateOnda3ConstraintCatalog,
  evaluateOnda3EnumCatalog,
  evaluateOnda3FunctionCatalog,
  evaluateOnda3IndexCatalog,
  evaluateOnda3TriggerCatalog,
  inspectOnda3IdempotencyStatusDomain,
  ONDA3_FORBIDDEN_LEGACY_CONSTRAINTS,
  ONDA3_REQUIRED_ENUMS,
  ONDA3_REQUIRED_FUNCTIONS,
  ONDA3_REQUIRED_CONSTRAINTS,
  ONDA3_REQUIRED_COLUMNS,
  ONDA3_REQUIRED_INDEXES,
  ONDA3_REQUIRED_MIGRATIONS,
  ONDA3_REQUIRED_TABLES,
  ONDA3_REQUIRED_TRIGGERS,
  type Onda3ConstraintCatalogRow,
  type Onda3EnumCatalogRow,
  type Onda3FunctionCatalogRow,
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
  it('requires the exact additive pronto-pelo-tempo migrations: branch settings and the frozen ticket clock', () => {
    for (const name of [
      '20261115120000_pronto_pelo_tempo_filial',
      '20261115120100_pronto_pelo_tempo_comanda',
    ]) {
      const migration = ONDA3_REQUIRED_MIGRATIONS.find(
        (row) => row.name === name,
      );
      const sql = readFileSync(
        resolve(__dirname, '../../prisma/migrations', name, 'migration.sql'),
      );
      expect(migration?.checksum).toBe(
        createHash('sha256').update(sql).digest('hex'),
      );
      // LF pelo .gitattributes: o checksum gravado e o dos bytes LF.
      expect(sql.includes(13)).toBe(false);
      // So aditiva: sem DROP nem reescrita de dado fora dos comentarios (a
      // VOLTA MANUAL mora no comentario do arquivo).
      const executable = sql.toString('utf8').replace(/--[^\n]*/g, '');
      expect(executable).not.toMatch(/\bDROP\b/i);
      expect(executable).not.toMatch(/\b(UPDATE|DELETE)\s/i);
    }
    expect(ONDA3_REQUIRED_COLUMNS).toEqual(
      expect.arrayContaining([
        ['BranchSettings', 'readyAuthority'],
        ['BranchSettings', 'readyClockCounter'],
        ['BranchSettings', 'readyOverdueAlert'],
        ['KitchenTicket', 'readyDueAt'],
        ['KitchenTicket', 'readyDeadlineAt'],
        ['KitchenTicket', 'readyHow'],
        ['KitchenTicket', 'readyById'],
        ['KitchenTicket', 'readySnoozedAt'],
        ['KitchenTicket', 'readySnoozedFromAt'],
      ]),
    );
  });

  it('requires the exact additive R1 migration: cover focal point, staff-issued reset and inactivity notice', () => {
    const migration = ONDA3_REQUIRED_MIGRATIONS.find(
      (row) => row.name === '20261002120000_loja_r1_conta_e_capa',
    );
    const sql = readFileSync(
      resolve(
        __dirname,
        '../../prisma/migrations/20261002120000_loja_r1_conta_e_capa/migration.sql',
      ),
    );
    expect(migration?.checksum).toBe(
      createHash('sha256').update(sql).digest('hex'),
    );
    // So aditiva: nada de DROP, nenhuma reescrita de dado.
    const text = sql.toString('utf8');
    expect(text).not.toMatch(/\bDROP\b/i);
    expect(text).not.toMatch(/\b(UPDATE|DELETE)\s/i);
    expect(ONDA3_REQUIRED_COLUMNS).toEqual(
      expect.arrayContaining([
        ['BranchSettings', 'publicStoreCoverFocalX'],
        ['BranchSettings', 'publicStoreCoverFocalY'],
        ['StoreCustomerAuthToken', 'staffIssued'],
        ['StoreCustomerAccount', 'inactivityNoticeSentAt'],
      ]),
    );
    expect(ONDA3_REQUIRED_CONSTRAINTS.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        'BranchSettings_cover_focal_range_check',
        'StoreCustomerAuthToken_staff_issued_kind_check',
      ]),
    );
  });
  it('requires the exact optional branch Club presentation migration, column and validated object constraint', () => {
    const migration = ONDA3_REQUIRED_MIGRATIONS.find(
      (row) => row.name === '20261001010000_loyalty_teaser_presentation',
    );
    expect(migration?.checksum).toBe(
      createHash('sha256')
        .update(
          readFileSync(
            resolve(
              __dirname,
              '../../prisma/migrations/20261001010000_loyalty_teaser_presentation/migration.sql',
            ),
          ),
        )
        .digest('hex'),
    );
    expect(ONDA3_REQUIRED_COLUMNS).toContainEqual([
      'BranchSettings',
      'publicLoyaltyTeaser',
    ]);
    expect(ONDA3_REQUIRED_CONSTRAINTS.map((row) => row.name)).toContain(
      'BranchSettings_loyalty_teaser_object_check',
    );
  });
  it('requires persistent account ownership, hash-only device storage and the exact additive migration', () => {
    const migration = ONDA3_REQUIRED_MIGRATIONS.find(
      (row) => row.name === '20261001005000_customer_persistent_identity',
    );
    expect(migration).toBeDefined();
    expect(migration!.checksum).toBe(
      createHash('sha256')
        .update(
          readFileSync(
            resolve(
              __dirname,
              '../../prisma/migrations/20261001005000_customer_persistent_identity/migration.sql',
            ),
          ),
        )
        .digest('hex'),
    );
    expect(ONDA3_REQUIRED_TABLES).toEqual(
      expect.arrayContaining([
        'StoreCustomerDeviceSession',
        'StoreCustomerBranchContact',
      ]),
    );
    expect(ONDA3_REQUIRED_COLUMNS).toEqual(
      expect.arrayContaining([
        ['StoreCustomerDeviceSession', 'refreshTokenHash'],
        ['StoreCustomerDeviceSession', 'rotationSecretRef'],
        ['StoreCustomerSession', 'deviceSessionId'],
        ['StoreCustomerBranchContact', 'customerId'],
        ['StoreCustomerPaymentProfile', 'providerRecoveryEmailRef'],
        ['BranchSettings', 'publicRequireCustomerAccountBeforePayment'],
      ]),
    );
    expect(ONDA3_REQUIRED_CONSTRAINTS.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        'StoreCustomerDeviceSession_account_scope_fkey',
        'StoreCustomerSession_device_scope_fkey',
        'StoreCustomerBranchContact_account_scope_fkey',
        'StoreCustomerBranchContact_customer_scope_fkey',
        'StoreCustomerDeviceSession_hash_shape_check',
        'StoreCustomerDeviceSession_rotation_shape_check',
      ]),
    );
  });
  it('blocks binaries when TEN/IDEM/MONEY/PUB/PX/DL/AI production-read columns are absent', () => {
    expect(ONDA3_REQUIRED_TABLES).toContain('RefundIntent');
    expect(ONDA3_REQUIRED_TABLES).toEqual(
      expect.arrayContaining([
        'AiChatConversation',
        'AiChatMessage',
        'AiChatConversationShare',
        'AiChatTenantSlot',
        'AiChatUserRateLimit',
      ]),
    );
    expect(ONDA3_REQUIRED_COLUMNS).toEqual(
      expect.arrayContaining([
        ['IdempotencyKey', 'fingerprintVersion'],
        ['IdempotencyKey', 'receiptVersion'],
        ['IdempotencyKey', 'leaseOwner'],
        ['IdempotencyKey', 'attemptCount'],
        ['IdempotencyKey', 'completedAt'],
        ['IdempotencyKey', 'failedAt'],
        ['IdempotencyKey', 'lastFailureCode'],
        ['Branch', 'locale'],
        ['PublicOrderTicket', 'requestFingerprint'],
        ['DeliveryOrder', 'version'],
        ['RefundIntent', 'paymentChargeId'],
        ['RefundIntent', 'commandId'],
        ['RefundIntent', 'status'],
        ['RefundIntent', 'nextAttemptAt'],
        ['RefundIntent', 'providerReceiptDigest'],
        ['AiChatConversation', 'initialRequestId'],
        ['AiChatMessage', 'requestStatus'],
        ['AiChatMessage', 'requestLeaseToken'],
        ['AiChatConversationShare', 'revokedAt'],
        ['AiChatTenantSlot', 'leaseExpiresAt'],
        ['AiChatUserRateLimit', 'count'],
      ]),
    );
  });

  it('pins every new TEN/IDEM/MONEY/PUB/PX/DL catalog edge used at runtime', () => {
    expect(ONDA3_REQUIRED_ENUMS).toEqual([
      {
        name: 'IdempotencyKeyStatus',
        labels: ['IN_PROGRESS', 'COMPLETED', 'FAILED'],
      },
      {
        name: 'RefundIntentStatus',
        labels: [
          'PENDING',
          'PROCESSING',
          'RETRYING',
          'SUCCEEDED',
          'DEAD_LETTER',
        ],
      },
      {
        name: 'RefundIntentOutcome',
        labels: ['REFUNDED', 'NOT_CAPTURED'],
      },
      {
        name: 'AiChatRole',
        labels: ['USER', 'ASSISTANT'],
      },
      {
        name: 'AiChatRequestStatus',
        labels: ['CLAIMED', 'CANCEL_REQUESTED', 'ABORTED', 'COMPLETED'],
      },
    ]);
    expect(ONDA3_REQUIRED_INDEXES.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'Coupon_tenantId_branchId_id_key',
        'IdempotencyKey_tenant_status_lease_idx',
        'DeliveryOrder_tenantId_branchId_id_key',
        'RefundIntent_paymentChargeId_key',
        'RefundIntent_tenantId_branchId_commandId_key',
        'RefundIntent_status_nextAttemptAt_idx',
        'AiChatConversation_initial_request_key',
        'AiChatMessage_user_request_key',
        'AiChatMessage_assistant_reply_key',
        'AiChatConversationShare_recipient_key',
        'AiChatConversationShare_recipient_active_idx',
        'AiChatTenantSlot_lease_expiry_idx',
        'AiChatUserRateLimit_window_idx',
      ]),
    );
    expect(ONDA3_REQUIRED_CONSTRAINTS.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'PublicOrderTicket_coupon_scope_fkey',
        'CouponRedemption_coupon_scope_fkey',
        'CouponRedemption_ticket_scope_fkey',
        'IdempotencyKey_fingerprint_version_check',
        'IdempotencyKey_receipt_version_check',
        'IdempotencyKey_versioned_hash_check',
        'IdempotencyKey_attempt_count_check',
        'IdempotencyKey_lease_owner_check',
        'IdempotencyKey_failure_code_check',
        'IdempotencyKey_versioned_partition_check',
        'IdempotencyKey_versioned_state_check',
        'RefundIntent_payment_scope_fkey',
        'RefundIntent_delivery_scope_fkey',
        'RefundIntent_exactly_one_origin',
        'RefundIntent_receipt_digest_shape',
        'RefundIntent_terminal_shape',
        'AiChatConversation_branch_scope_fkey',
        'AiChatConversation_created_by_scope_fkey',
        'AiChatMessage_conversation_scope_fkey',
        'AiChatMessage_reply_scope_fkey',
        'AiChatMessage_role_shape_check',
        'AiChatMessage_request_lease_shape_check',
        'AiChatConversationShare_distinct_users_check',
        'AiChatTenantSlot_lease_shape_check',
        'AiChatUserRateLimit_count_check',
      ]),
    );
    expect(ONDA3_FORBIDDEN_LEGACY_CONSTRAINTS).toEqual(
      expect.arrayContaining([
        'CouponRedemption_couponId_fkey',
        'PublicOrderTicket_couponId_fkey',
      ]),
    );
    expect(ONDA3_REQUIRED_TRIGGERS.map(({ name }) => name)).toContain(
      'BranchSettings_money01_regionalization_compat',
    );
    expect(ONDA3_REQUIRED_FUNCTIONS.map(({ name }) => name)).toContain(
      'money01_sync_branch_regionalization_from_settings',
    );
  });

  it('fails closed on the draft FAILED_RETRYABLE enum label', () => {
    const authoritative: Onda3EnumCatalogRow[] = ONDA3_REQUIRED_ENUMS.map(
      ({ name, labels }) => ({ name, labels: [...labels] }),
    );
    expect(evaluateOnda3EnumCatalog(authoritative)).toEqual([]);
    expect(
      evaluateOnda3EnumCatalog(
        authoritative.map((row) =>
          row.name === 'IdempotencyKeyStatus'
            ? { ...row, labels: [...row.labels, 'FAILED_RETRYABLE'] }
            : row,
        ),
      ),
    ).toEqual([
      {
        edge: 'catalog.enum.IdempotencyKeyStatus',
        violations: 1,
      },
    ]);
  });

  it('fails closed when any idempotency row is outside the authoritative status domain', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ inspectable: true }] })
      .mockResolvedValueOnce({ rows: [{ violations: '2' }] });

    await expect(
      inspectOnda3IdempotencyStatusDomain({ query } as never),
    ).resolves.toEqual([
      {
        edge: 'data.IdempotencyKey.status.authoritative-domain',
        violations: 2,
      },
    ]);
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('"status"::text = ANY($1::text[])'),
      [['IN_PROGRESS', 'COMPLETED', 'FAILED']],
    );
  });

  it('blocks boot when a MONEY/PUB integrity constraint is missing', () => {
    const valid = validConstraints();
    for (const name of [
      'Branch_locale_supported_check',
      'PublicOrderTicket_requestFingerprint_format_check',
      'IdempotencyKey_public_order_receipt_no_bearer_check',
      'PublicOrderTicket_amounts_money01_check',
      'BranchSettings_public_money_money01_check',
      'RefundIntent_positive_amount',
      'RefundIntent_terminal_shape',
    ]) {
      expect(
        evaluateOnda3ConstraintCatalog(
          valid.filter((constraint) => constraint.name !== name),
        ),
      ).toContainEqual({
        edge: `catalog.constraint.${name}`,
        violations: 1,
      });
    }
  });

  it('accepts NOT VALID MONEY checks but keeps validated PUB checks strict', () => {
    const money = validConstraints().map((row) =>
      row.name.endsWith('_money01_check') ? { ...row, validated: false } : row,
    );
    expect(evaluateOnda3ConstraintCatalog(money)).toEqual([]);

    const publicReceipt = validConstraints().map((row) =>
      row.name === 'IdempotencyKey_public_order_receipt_no_bearer_check'
        ? { ...row, validated: false }
        : row,
    );
    expect(evaluateOnda3ConstraintCatalog(publicReceipt)).toContainEqual({
      edge: 'catalog.constraint.IdempotencyKey_public_order_receipt_no_bearer_check',
      violations: 1,
    });
  });

  it('requires the durable TABLE migration and column even when PUBLIC_TABLE is off', () => {
    expect(ONDA3_REQUIRED_MIGRATIONS.map(({ name }) => name)).toContain(
      '20260930100000_contexto_duravel_do_pedido_na_mesa',
    );
    expect(ONDA3_REQUIRED_COLUMNS).toContainEqual([
      'PublicOrderTicket',
      'tableSessionId',
    ]);
  });

  it('requires Verify provider schema even while customer SMS login is off', () => {
    expect(ONDA3_REQUIRED_MIGRATIONS.map(({ name }) => name)).toContain(
      '20260930230000_customer_verify_provider',
    );
    expect(ONDA3_REQUIRED_TABLES).toContain('StoreCustomerOtp');
    for (const column of [
      'verificationProvider',
      'providerServiceSid',
      'providerVerificationSid',
      'providerApprovedAt',
    ]) {
      expect(ONDA3_REQUIRED_COLUMNS).toContainEqual([
        'StoreCustomerOtp',
        column,
      ]);
    }
  });

  it.each(['absent', 'unvalidated', 'missing-column', 'or-bypass'])(
    'blocks boot with incomplete Verify provider CHECK: %s',
    (failure) => {
      const name = 'StoreCustomerOtp_verify_provider_check';
      const rows = validConstraints().flatMap((row) => {
        if (row.name !== name) return [row];
        if (failure === 'absent') return [];
        if (failure === 'unvalidated') return [{ ...row, validated: false }];
        if (failure === 'missing-column')
          return [
            {
              ...row,
              columns: row.columns.filter(
                (column) => column !== 'providerApprovedAt',
              ),
            },
          ];
        return [
          {
            ...row,
            definition:
              row.definition?.replace(
                'providerservicesid is null and',
                'providerservicesid is null or',
              ) ?? null,
          },
        ];
      });
      expect(evaluateOnda3ConstraintCatalog(rows)).toEqual([
        { edge: `catalog.constraint.${name}`, violations: 1 },
      ]);
    },
  );

  it.each([
    'absent',
    'single-column',
    'other-scope',
    'cascade-delete',
    'unvalidated',
  ])('refuses incomplete TABLE authority: foreign key %s', (failure) => {
    const name = 'PublicOrderTicket_public_table_session_fkey';
    const rows = validConstraints().flatMap((row) => {
      if (row.name !== name) return [row];
      if (failure === 'absent') return [];
      if (failure === 'single-column') {
        return [
          { ...row, columns: ['tableSessionId'], referencedColumns: ['id'] },
        ];
      }
      if (failure === 'other-scope') {
        return [{ ...row, referencedColumns: ['branchId', 'tenantId', 'id'] }];
      }
      if (failure === 'cascade-delete') return [{ ...row, deleteAction: 'c' }];
      return [{ ...row, validated: false }];
    });
    expect(evaluateOnda3ConstraintCatalog(rows)).toEqual([
      { edge: `catalog.constraint.${name}`, violations: 1 },
    ]);
  });

  it('accepts the real TABLE check shape but refuses an OR bypass or unvalidated check', () => {
    const name = 'PublicOrderTicket_table_session_requires_table_check';
    const authoritative = validConstraints().map((row) =>
      row.name === name
        ? {
            ...row,
            definition:
              'CHECK ((("tableSessionId" IS NULL) OR (("tableId" IS NOT NULL) AND (channel = \'DINE_IN\'::"OrderChannel"))))',
          }
        : row,
    );
    expect(evaluateOnda3ConstraintCatalog(authoritative)).toEqual([]);
    for (const mutate of [
      (row: Onda3ConstraintCatalogRow) => ({ ...row, validated: false }),
      (row: Onda3ConstraintCatalogRow) => ({
        ...row,
        definition: row.definition?.replace('AND', 'OR') ?? null,
      }),
    ]) {
      expect(
        evaluateOnda3ConstraintCatalog(
          authoritative.map((row) => (row.name === name ? mutate(row) : row)),
        ),
      ).toEqual([{ edge: `catalog.constraint.${name}`, violations: 1 }]);
    }
  });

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
      if (
        /^202608(?:120(?:10000|20000|43000|44000|45000)|130(?:10000|20000))_/u.test(
          migration.name,
        )
      ) {
        expect(source.includes(13)).toBe(false);
      }
    }
  });

  it('installs PUB bearer checks before scrub and validates only afterward', () => {
    const source = readFileSync(
      resolve(
        __dirname,
        '../../prisma/migrations/20260812045000_pub01_public_order_idempotency/migration.sql',
      ),
      'utf8',
    );
    const guard = source.indexOf(
      'ADD CONSTRAINT "IdempotencyKey_public_order_receipt_no_bearer_check"',
    );
    const scrub = source.indexOf('UPDATE "IdempotencyKey"');
    const validation = source.indexOf(
      'VALIDATE CONSTRAINT "IdempotencyKey_public_order_receipt_no_bearer_check"',
    );
    const scrubStatement = source.slice(scrub, source.indexOf(';', scrub) + 1);

    expect(guard).toBeGreaterThanOrEqual(0);
    expect(scrub).toBeGreaterThan(guard);
    expect(validation).toBeGreaterThan(scrub);
    expect(scrubStatement).toContain('"fingerprintVersion" = NULL');
    expect(scrubStatement).toContain('"updatedAt" = CURRENT_TIMESTAMP');
    expect(source.trimEnd()).toMatch(
      /VALIDATE CONSTRAINT "IdempotencyKey_public_order_receipt_no_bearer_check";$/u,
    );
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

  it('accepts PostgreSQL canonical rewrites of bounded text checks', () => {
    const rows = validConstraints().map((row) => {
      if (row.name === 'IdempotencyKey_lease_owner_check') {
        return {
          ...row,
          definition:
            'CHECK ("leaseOwner" IS NULL OR char_length("leaseOwner") >= 8 AND char_length("leaseOwner") <= 200)',
        };
      }
      if (row.name === 'IdempotencyKey_failure_code_check') {
        return {
          ...row,
          definition:
            'CHECK ("lastFailureCode" IS NULL OR char_length("lastFailureCode") >= 2 AND char_length("lastFailureCode") <= 64)',
        };
      }
      return row;
    });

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

  it('rejects a MONEY compatibility function with the right name but weaker body', () => {
    const valid = validFunctions();
    expect(evaluateOnda3FunctionCatalog(valid)).toEqual([]);

    const drifted = valid.map((row, index) =>
      index === 0
        ? {
            ...row,
            definition:
              'CREATE FUNCTION money01_sync_branch_regionalization_from_settings() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$',
          }
        : row,
    );
    expect(evaluateOnda3FunctionCatalog(drifted)).toContainEqual({
      edge: 'catalog.function.money01_sync_branch_regionalization_from_settings',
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

function validFunctions(): Onda3FunctionCatalogRow[] {
  return ONDA3_REQUIRED_FUNCTIONS.map((expected) => ({
    name: expected.name,
    argumentCount: expected.argumentCount,
    returnType: expected.returnType,
    definition: `CREATE OR REPLACE FUNCTION public.${expected.name}()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE "Branch"
  SET "timezone" = NEW."timezone",
      "currency" = NEW."currency",
      "locale" = NEW."locale"
  WHERE "id" = NEW."branchId"
    AND "tenantId" = NEW."tenantId";
  RETURN NEW;
END;
$function$`,
  }));
}
