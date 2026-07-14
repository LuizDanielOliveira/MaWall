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

  it('sets raw AI data to a 30-day minimization window', () => {
    expect(resourcesForClass('AI_RAW')).toEqual([
      expect.objectContaining({
        model: 'AiPromptLog',
        retentionDays: 30,
        disposition: 'DELETE',
      }),
    ]);
  });
});
