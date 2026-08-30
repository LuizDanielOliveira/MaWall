import { planDeadLetterSweep } from './dead-letter-sweep';
import { BackgroundJobName } from './background-jobs.types';
import { deadLetterJobId } from './dead-letter';

const NOW = new Date('2026-08-30T00:00:00.000Z');

function envelope(overrides: Record<string, unknown> = {}) {
  const data = {
    schemaVersion: 2,
    sourceQueue: 'background-analytics-v1',
    sourceJobName: BackgroundJobName.OperationalLoadCapture,
    sourceJobRef: 'a'.repeat(24),
    scheduledAt: '2026-07-18T12:00:00.000Z',
    attempts: 5,
    failedAt: '2026-07-18T12:00:05.000Z',
    errorType: 'LoadMonitorTickError',
    errorFingerprint: 'b'.repeat(64),
    ...overrides,
  };
  return {
    id: deadLetterJobId({
      sourceQueue: data.sourceQueue as never,
      sourceJobName: data.sourceJobName,
      sourceJobRef: data.sourceJobRef,
      attempts: data.attempts,
    }),
    data,
  };
}

describe('planDeadLetterSweep — o que a maquina pode limpar sozinha', () => {
  it('adota o grupo EXPIRADO de tarefa auto-superavel', () => {
    const plan = planDeadLetterSweep([envelope()], { now: NOW });

    expect(plan.groups).toBe(1);
    expect(plan.automaticGroups).toBe(1);
    expect(plan.awaitingHumanGroups).toBe(0);
    expect(plan.batches).toEqual([
      {
        sourceJobName: BackgroundJobName.OperationalLoadCapture,
        deadLetterJobIds: [envelope().id],
      },
    ]);
    expect(plan.byRule.SLOT_EXPIRED).toBe(1);
  });

  it('deixa DINHEIRO para o humano mesmo expirado, e diz por que', () => {
    const plan = planDeadLetterSweep(
      [
        envelope({
          sourceQueue: 'background-critical-v1',
          sourceJobName: BackgroundJobName.PaymentReconcile,
          sourceJobRef: 'c'.repeat(24),
          scheduledAt: null,
        }),
      ],
      { now: NOW },
    );

    expect(plan.automaticGroups).toBe(0);
    expect(plan.awaitingHumanGroups).toBe(1);
    expect(plan.batches).toEqual([]);
    expect(plan.awaitingHumanReasons.MONEY).toBe(1);
  });

  it('deixa REPLAY_SAFE (dentro do horizonte) para o humano', () => {
    const plan = planDeadLetterSweep(
      [
        envelope({
          sourceJobRef: 'd'.repeat(24),
          scheduledAt: '2026-08-29T23:30:00.000Z',
          failedAt: '2026-08-29T23:30:05.000Z',
        }),
      ],
      { now: NOW },
    );

    expect(plan.automaticGroups).toBe(0);
    expect(plan.awaitingHumanReasons.REPLAY_SAFE).toBe(1);
  });

  it('deixa POISON para o humano, inclusive envelope malformado', () => {
    const plan = planDeadLetterSweep(
      [
        {
          id: 'dlq-outbox-relay-eeeeeeeeeeeeeeeeeeeeeeee-5',
          data: { schemaVersion: 2, sourceJobName: 'unknown' },
        },
        envelope({
          sourceJobRef: 'f'.repeat(24),
          schemaVersion: 1,
        }),
      ],
      { now: NOW },
    );

    expect(plan.automaticGroups).toBe(0);
    expect(plan.awaitingHumanGroups).toBe(2);
    expect(plan.awaitingHumanReasons.POISON).toBe(2);
  });

  it('o par legado v1/v2 do MESMO grupo puxa o grupo inteiro para o humano', () => {
    const shared = {
      sourceQueue: 'background-analytics-v1',
      sourceJobRef: '9'.repeat(24),
      attempts: 5,
    };
    const plan = planDeadLetterSweep(
      [
        envelope(shared),
        {
          id: deadLetterJobId({
            sourceQueue: shared.sourceQueue as never,
            sourceJobName: 'unknown',
            sourceJobRef: shared.sourceJobRef,
            attempts: shared.attempts,
          }),
          data: {
            ...envelope(shared).data,
            schemaVersion: 1,
            sourceJobName: 'unknown',
          },
        },
      ],
      { now: NOW },
    );

    expect(plan.groups).toBe(1);
    expect(plan.automaticGroups).toBe(0);
    expect(plan.awaitingHumanGroups).toBe(1);
  });

  it('agrupa o lote por tarefa e respeita o teto de grupos por passada', () => {
    const envelopes = [
      envelope({ sourceJobRef: '1'.repeat(24) }),
      envelope({ sourceJobRef: '2'.repeat(24) }),
      envelope({
        sourceQueue: 'background-outbound-v1',
        sourceJobName: BackgroundJobName.OutboxRelay,
        sourceJobRef: '3'.repeat(24),
        scheduledAt: null,
      }),
    ];
    const plan = planDeadLetterSweep(envelopes, { now: NOW, maxGroups: 2 });

    expect(plan.groups).toBe(3);
    expect(plan.automaticGroups).toBe(3);
    expect(
      plan.batches.reduce(
        (total, batch) => total + batch.deadLetterJobIds.length,
        0,
      ),
    ).toBe(2);
    expect(plan.truncatedByLimit).toBe(true);
  });

  it('conta o que varreu, para a tela poder dizer se o numero e exato', () => {
    const plan = planDeadLetterSweep([envelope(), envelope()], { now: NOW });
    expect(plan.scannedEnvelopes).toBe(2);
    // Dois envelopes com a MESMA identidade sao UM grupo.
    expect(plan.groups).toBe(1);
  });
});
