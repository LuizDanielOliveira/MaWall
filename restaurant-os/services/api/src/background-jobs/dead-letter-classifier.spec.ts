import {
  classifyDeadLetterEnvelope,
  DeadLetterClassification,
  DeadLetterClassifierRule,
  DEFAULT_MAX_REPLAY_AGE_MS,
  DEFAULT_MAX_SLOT_AGE_MS,
  mostSevereVerdict,
} from './dead-letter-classifier';
import { DeadLetterDiscardCategory } from './background-jobs.types';

const NOW = new Date('2026-08-06T12:00:00.000Z');

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 2,
    sourceQueue: 'background-outbound-v1',
    sourceJobName: 'outbox.relay',
    sourceJobRef: 'a'.repeat(24),
    scheduledAt: '2026-08-06T11:59:00.000Z',
    attempts: 5,
    failedAt: '2026-08-06T11:59:30.000Z',
    errorType: 'ReconciledFailure',
    errorFingerprint: 'f'.repeat(64),
    ...overrides,
  };
}

describe('classifyDeadLetterEnvelope', () => {
  it('classifica envelope v2 fresco de job do contrato como replay-seguro', () => {
    const verdict = classifyDeadLetterEnvelope(envelope(), { now: NOW });

    expect(verdict.classification).toBe(DeadLetterClassification.ReplaySafe);
    expect(verdict.rule).toBe(DeadLetterClassifierRule.ReplaySafeDefault);
    expect(verdict.recommendedAction).toBe('redrive');
    expect(verdict.suggestedDiscardCategory).toBeNull();
  });

  it('marca envelope sem forma de DLQ como poison em quarentena', () => {
    for (const malformed of [
      null,
      'texto',
      {},
      envelope({ sourceQueue: 'fila-inventada' }),
      envelope({ failedAt: 'nao-e-data' }),
      envelope({ attempts: -1 }),
      envelope({ scheduledAt: undefined }),
    ]) {
      const verdict = classifyDeadLetterEnvelope(malformed, { now: NOW });
      expect(verdict.classification).toBe(DeadLetterClassification.Poison);
      expect(verdict.rule).toBe(DeadLetterClassifierRule.MalformedEnvelope);
      expect(verdict.recommendedAction).toBe('quarantine');
    }
  });

  it('marca job fora do contrato como poison, nunca redrive', () => {
    const verdict = classifyDeadLetterEnvelope(
      envelope({ sourceJobName: 'unknown' }),
      { now: NOW },
    );

    expect(verdict.classification).toBe(DeadLetterClassification.Poison);
    expect(verdict.rule).toBe(DeadLetterClassifierRule.UnknownJob);
    expect(verdict.recommendedAction).toBe('quarantine');
    expect(verdict.suggestedDiscardCategory).toBe(
      DeadLetterDiscardCategory.ObsoleteJob,
    );
  });

  it('marca envelope legado v1 como poison com categoria de legado', () => {
    const verdict = classifyDeadLetterEnvelope(
      envelope({ schemaVersion: 1, scheduledAt: null }),
      { now: NOW },
    );

    expect(verdict.classification).toBe(DeadLetterClassification.Poison);
    expect(verdict.rule).toBe(DeadLetterClassifierRule.LegacyEnvelope);
    expect(verdict.suggestedDiscardCategory).toBe(
      DeadLetterDiscardCategory.InvalidLegacyEnvelope,
    );
  });

  it('marca job slot-based sem instante logico como poison', () => {
    const verdict = classifyDeadLetterEnvelope(
      envelope({
        sourceJobName: 'operational-load.capture',
        sourceQueue: 'background-analytics-v1',
        scheduledAt: null,
      }),
      { now: NOW },
    );

    expect(verdict.classification).toBe(DeadLetterClassification.Poison);
    expect(verdict.rule).toBe(DeadLetterClassifierRule.SlotWithoutSchedule);
  });

  it('expira slot mais velho que o horizonte de slot', () => {
    const staleSlot = new Date(
      NOW.getTime() - DEFAULT_MAX_SLOT_AGE_MS - 60_000,
    ).toISOString();
    const verdict = classifyDeadLetterEnvelope(
      envelope({
        sourceJobName: 'operational-load.capture',
        sourceQueue: 'background-analytics-v1',
        scheduledAt: staleSlot,
        failedAt: staleSlot,
      }),
      { now: NOW },
    );

    expect(verdict.classification).toBe(DeadLetterClassification.Expired);
    expect(verdict.rule).toBe(DeadLetterClassifierRule.SlotExpired);
    expect(verdict.recommendedAction).toBe('discard');
    expect(verdict.suggestedDiscardCategory).toBe(
      DeadLetterDiscardCategory.ObsoleteJob,
    );
  });

  it('mantem slot dentro do horizonte como replay-seguro', () => {
    const freshSlot = new Date(NOW.getTime() - 60_000).toISOString();
    const verdict = classifyDeadLetterEnvelope(
      envelope({
        sourceJobName: 'operational-load.capture',
        sourceQueue: 'background-analytics-v1',
        scheduledAt: freshSlot,
        failedAt: freshSlot,
      }),
      { now: NOW },
    );

    expect(verdict.classification).toBe(DeadLetterClassification.ReplaySafe);
  });

  it('expira tick generico superado pelo horizonte de replay', () => {
    const staleFailure = new Date(
      NOW.getTime() - DEFAULT_MAX_REPLAY_AGE_MS - 60_000,
    ).toISOString();
    const verdict = classifyDeadLetterEnvelope(
      envelope({ failedAt: staleFailure }),
      { now: NOW },
    );

    expect(verdict.classification).toBe(DeadLetterClassification.Expired);
    expect(verdict.rule).toBe(DeadLetterClassifierRule.TickSuperseded);
  });

  it('respeita horizontes customizados', () => {
    const verdict = classifyDeadLetterEnvelope(
      envelope({ failedAt: new Date(NOW.getTime() - 120_000).toISOString() }),
      { now: NOW, maxReplayAgeMs: 60_000 },
    );

    expect(verdict.rule).toBe(DeadLetterClassifierRule.TickSuperseded);
  });
});

describe('mostSevereVerdict', () => {
  it('faz o veredito do grupo ser o mais severo entre os envelopes', () => {
    const replaySafe = classifyDeadLetterEnvelope(envelope(), { now: NOW });
    const poison = classifyDeadLetterEnvelope(
      envelope({ schemaVersion: 1, scheduledAt: null }),
      { now: NOW },
    );

    expect(mostSevereVerdict([replaySafe, poison]).classification).toBe(
      DeadLetterClassification.Poison,
    );
    expect(mostSevereVerdict([replaySafe]).classification).toBe(
      DeadLetterClassification.ReplaySafe,
    );
  });

  it('recusa lista vazia', () => {
    expect(() => mostSevereVerdict([])).toThrow(
      'mostSevereVerdict exige ao menos um veredito',
    );
  });
});
