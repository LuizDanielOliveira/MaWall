import {
  MONEY_COMMAND_SCOPES,
  MONEY_COMMAND_SCOPE_NAMES,
} from '../domain-events/money-command-scopes';
import {
  REBUILDABLE_PROJECTION_MODELS,
  RETENTION_RESOURCES,
  resourcesForClass,
  validateRetentionPolicy,
} from './retention-policy';

describe('retention policy', () => {
  it('is internally valid and has unique resource keys', () => {
    expect(() => validateRetentionPolicy()).not.toThrow();
    expect(new Set(RETENTION_RESOURCES.map((item) => item.key)).size).toBe(
      RETENTION_RESOURCES.length,
    );
  });

  it('only permits purge for disposable or reconstructable resources', () => {
    const deletable = RETENTION_RESOURCES.filter(
      (resource) => resource.disposition === 'DELETE',
    ).map((resource) => resource.model);

    expect(deletable).toEqual([
      'AiPromptLog',
      'OperationalMetricSnapshot',
      'OutboxEvent',
      'IdempotencyKey',
      'KafkaInboxAttempt',
    ]);
    expect(deletable).not.toContain('AuditLog');
    expect(deletable).not.toContain('EventStoreEntry');
    expect(deletable).not.toContain('InboxMessage');
    expect(deletable).not.toContain('AiActionExecution');
    expect(deletable).not.toContain('AiDecisionLog');
  });

  it('keeps projections outside retention deletion', () => {
    const managedModels = new Set(
      RETENTION_RESOURCES.map((resource) => resource.model),
    );
    for (const projection of REBUILDABLE_PROJECTION_MODELS) {
      expect(managedModels.has(projection)).toBe(false);
    }
  });

  it('minimizes prompt logs and archives private chat atomically', () => {
    expect(resourcesForClass('AI_RAW')).toEqual([
      expect.objectContaining({
        model: 'AiPromptLog',
        retentionDays: 30,
        disposition: 'DELETE',
      }),
      expect.objectContaining({
        model: 'AiChatConversation',
        retentionDays: 180,
        disposition: 'ARCHIVE_ONLY',
      }),
      expect.objectContaining({
        model: 'AiChatMessage',
        retentionDays: 180,
        disposition: 'ARCHIVE_ONLY',
      }),
    ]);
  });

  it('never purges ambiguous, financial or explicitly reconciled commands', () => {
    const policy = RETENTION_RESOURCES.find(
      ({ key }) => key === 'idempotency-expired',
    );
    expect(policy).toMatchObject({ model: 'IdempotencyKey' });
    expect(policy?.extraPredicate).toContain('"status" = \'COMPLETED\'');
    expect(policy?.extraPredicate).toContain('RECONCILED_NO_REEXECUTE');

    // A guarda de dinheiro sai de MONEY_COMMAND_SCOPES, e nao de uma string
    // escrita aqui: era exatamente uma copia a mao (`bill.register-payment%`)
    // que envelheceu e deixou de casar com o escopo REAL da rota HTTP.
    for (const name of MONEY_COMMAND_SCOPE_NAMES) {
      expect(policy?.extraPredicate).toContain(`"scope" NOT LIKE '%${name}%'`);
    }
    expect(MONEY_COMMAND_SCOPE_NAMES).toContain('bill.payment.register');
  });

  it('protege o escopo PARTICIONADO que o kernel realmente grava', () => {
    const policy = RETENTION_RESOURCES.find(
      ({ key }) => key === 'idempotency-expired',
    );
    // O kernel prefixa `branch:<filial>:` antes de persistir. O padrao antigo
    // (`'bill.register-payment%'`) ancorava no INICIO da string, entao protegia
    // ZERO linha do caminho vivo; o novo (`'%...%'`) tolera a particao.
    // Semantica do LIKE em texto puro, sem inventar um motor: `'x%'` e
    // startsWith, `'%x%'` e includes. A prova contra o Postgres de verdade esta
    // em bills/waiter-payment-command.integration.spec.ts.
    const written =
      'branch:11111111-2222-3333-4444-555555555555:bill.payment.register';
    expect(written.startsWith('bill.register-payment')).toBe(false);
    expect(written.includes(MONEY_COMMAND_SCOPES.registerPayment)).toBe(true);
    expect(policy?.extraPredicate).toContain(
      '"scope" NOT LIKE \'%bill.payment.register%\'',
    );
  });

  it('purges somente tentativas Kafka ja confirmadas em quarentena', () => {
    expect(
      RETENTION_RESOURCES.find(({ key }) => key === 'kafka-inbox-quarantined'),
    ).toMatchObject({
      model: 'KafkaInboxAttempt',
      timestampColumn: 'quarantinedAt',
      retentionDays: 30,
      disposition: 'DELETE',
      extraPredicate:
        '"status" = \'QUARANTINED\' AND "quarantinedAt" IS NOT NULL',
    });
  });

  it('catalogs Onda 3 integration and commercial evidence explicitly', () => {
    const managed = new Set(RETENTION_RESOURCES.map(({ model }) => model));
    for (const model of [
      'IntegrationExternalRecord',
      'IntegrationSyncRun',
      'IntegrationWebhookReceipt',
      'IntegrationReconciliationAssessment',
      'IntegrationReconciliationIssue',
      'IntegrationMapping',
      'TenantSubscription',
      'BillingInvoice',
      'BillingPayment',
      'BillingEventReceipt',
      'UsageEvent',
      'UsageReservation',
    ]) {
      expect(managed.has(model)).toBe(true);
    }
  });

  it('catalogs private AI conversations without enabling isolated purge', () => {
    const chat = RETENTION_RESOURCES.filter((resource) =>
      resource.model.startsWith('AiChat'),
    );
    expect(chat.map(({ model }) => model)).toEqual([
      'AiChatConversation',
      'AiChatMessage',
      'AiChatConversationShare',
    ]);
    expect(
      chat.every(({ disposition }) => disposition === 'ARCHIVE_ONLY'),
    ).toBe(true);
    expect(
      chat.every(
        ({ containsPotentialPersonalData }) => containsPotentialPersonalData,
      ),
    ).toBe(true);
  });
});
