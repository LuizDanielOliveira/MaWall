import { Logger } from '@nestjs/common';
import { ActionRecoveryError } from '../actions/action.service';
import { OutcomeEvaluationRunner } from './outcome-evaluation.runner';
import {
  OutcomeEvaluationError,
  type OutcomeEvaluationResult,
} from './outcome.service';

const scheduledAt = new Date('2026-07-14T15:00:00.000Z');
const successfulEvaluation: OutcomeEvaluationResult = {
  scanned: 3,
  finalized: 2,
  pending: 1,
  deduplicated: 0,
  failed: 0,
};

function build() {
  const outcomes = {
    evaluatePending: jest.fn().mockResolvedValue(successfulEvaluation),
  };
  const actions = {
    expireDueRecommendations: jest.fn().mockResolvedValue(4),
    recoverStaleExecutions: jest.fn().mockResolvedValue(2),
  };
  return {
    outcomes,
    actions,
    runner: new OutcomeEvaluationRunner(outcomes as never, actions as never),
  };
}

describe('OutcomeEvaluationRunner resilience', () => {
  afterEach(() => jest.restoreAllMocks());

  it('executa os tres subciclos e agrega o resultado de sucesso', async () => {
    const { outcomes, actions, runner } = build();

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).resolves.toEqual({
      ...successfulEvaluation,
      expiredRecommendations: 4,
      expiryFailures: 0,
      expiryFailed: false,
      recoveredExecutions: 2,
      recoveryFailures: 0,
      recoveryFailed: false,
    });
    expect(outcomes.evaluatePending).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: false,
    });
    expect(actions.recoverStaleExecutions).toHaveBeenCalledWith(scheduledAt);
    expect(actions.expireDueRecommendations).toHaveBeenCalledWith(scheduledAt);
  });

  it('propaga o mesmo fence para outcomes e recuperacao de acoes', async () => {
    const { outcomes, actions, runner } = build();
    const execution = {
      leaseName: 'sinapse.outcome.evaluate',
      fence: 4n,
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn(),
    };

    await runner.run(scheduledAt, { execution });

    expect(outcomes.evaluatePending).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: false,
      execution,
    });
    expect(actions.recoverStaleExecutions).toHaveBeenCalledWith(
      scheduledAt,
      execution,
    );
    expect(actions.expireDueRecommendations).toHaveBeenCalledWith(
      scheduledAt,
      execution,
    );
  });

  it('ainda recupera execucoes quando a avaliacao reporta falha estrita', async () => {
    const { outcomes, actions, runner } = build();
    const failedEvaluation: OutcomeEvaluationResult = {
      scanned: 4,
      finalized: 2,
      pending: 1,
      deduplicated: 0,
      failed: 1,
    };
    outcomes.evaluatePending.mockResolvedValue(failedEvaluation);
    actions.recoverStaleExecutions.mockResolvedValue(3);

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      name: 'OutcomeEvaluationCycleError',
      result: {
        ...failedEvaluation,
        expiredRecommendations: 4,
        expiryFailures: 0,
        expiryFailed: false,
        recoveredExecutions: 3,
        recoveryFailures: 0,
        recoveryFailed: false,
      },
    });
    expect(actions.recoverStaleExecutions).toHaveBeenCalledWith(scheduledAt);
  });

  it('preserva contadores quando a avaliacao rejeita antes de retornar', async () => {
    const { outcomes, actions, runner } = build();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const partial: OutcomeEvaluationResult = {
      scanned: 5,
      finalized: 1,
      pending: 2,
      deduplicated: 1,
      failed: 1,
    };
    outcomes.evaluatePending.mockRejectedValue(
      new OutcomeEvaluationError(partial),
    );

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      name: 'OutcomeEvaluationCycleError',
      result: {
        ...partial,
        expiredRecommendations: 4,
        expiryFailures: 0,
        expiryFailed: false,
        recoveredExecutions: 2,
        recoveryFailures: 0,
        recoveryFailed: false,
      },
    });
    expect(actions.recoverStaleExecutions).toHaveBeenCalledTimes(1);
  });

  it('torna falha da recuperacao observavel sem vazar o erro', async () => {
    const { actions, runner } = build();
    const secret = 'password=never-log action-execution-raw-id';
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    actions.recoverStaleExecutions.mockRejectedValue(new Error(secret));

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      name: 'OutcomeEvaluationCycleError',
      message: 'Outcome evaluation cycle failed',
      result: {
        ...successfulEvaluation,
        expiredRecommendations: 4,
        expiryFailures: 0,
        expiryFailed: false,
        recoveredExecutions: 0,
        recoveryFailures: 1,
        recoveryFailed: true,
      },
    });

    const logged = errorSpy.mock.calls
      .map((call) => String(call[0] as unknown))
      .join('\n');
    expect(logged).toContain('sinapse_outcome_cycle_stage_failed');
    expect(logged).toContain('recovery');
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain('never-log');
  });

  it('torna falha do job de expiracao estrita sem impedir os outros ciclos', async () => {
    const { outcomes, actions, runner } = build();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    actions.expireDueRecommendations.mockRejectedValue(
      new Error('expiry failed'),
    );

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      name: 'OutcomeEvaluationCycleError',
      result: {
        ...successfulEvaluation,
        expiredRecommendations: 0,
        expiryFailures: 1,
        expiryFailed: true,
        recoveredExecutions: 2,
        recoveryFailures: 0,
        recoveryFailed: false,
      },
    });
    expect(outcomes.evaluatePending).toHaveBeenCalledTimes(1);
    expect(actions.recoverStaleExecutions).toHaveBeenCalledTimes(1);
  });

  it('preserva recuperacoes parciais e torna falhas por item estritas', async () => {
    const { actions, runner } = build();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    actions.recoverStaleExecutions.mockRejectedValue(
      new ActionRecoveryError({ recoveredExecutions: 2, failed: 1 }),
    );

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      name: 'OutcomeEvaluationCycleError',
      result: {
        ...successfulEvaluation,
        expiredRecommendations: 4,
        expiryFailures: 0,
        expiryFailed: false,
        recoveredExecutions: 2,
        recoveryFailures: 1,
        recoveryFailed: true,
      },
    });
  });
});

/*
 * O QUARTO SUBCICLO (Entregas V3 8.8): o resultado das sugestoes de saida da
 * Sinapse roda sob o mesmo job e a mesma lease, independente dos outros tres.
 */
describe('OutcomeEvaluationRunner — resultado da Sinapse Chegada (8.8)', () => {
  afterEach(() => jest.restoreAllMocks());

  const arrivalResult = {
    scanned: 5,
    written: 2,
    finalized: 1,
    unchanged: 2,
    skipped: 1,
    failed: 0,
  };

  function withArrival(evaluatePending: jest.Mock) {
    const base = build();
    const arrival = { evaluatePending };
    return {
      ...base,
      arrival,
      runner: new OutcomeEvaluationRunner(
        base.outcomes as never,
        base.actions as never,
        arrival as never,
      ),
    };
  }

  it('roda com o mesmo fence e entra no resultado, sem mudar os outros tres', async () => {
    const { arrival, runner } = withArrival(
      jest.fn().mockResolvedValue(arrivalResult),
    );
    const execution = {
      leaseName: 'sinapse.outcome.evaluate',
      fence: 7n,
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn(),
    };

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true, execution }),
    ).resolves.toEqual({
      ...successfulEvaluation,
      expiredRecommendations: 4,
      expiryFailures: 0,
      expiryFailed: false,
      recoveredExecutions: 2,
      recoveryFailures: 0,
      recoveryFailed: false,
      arrivalOutcomes: { ...arrivalResult, failedStage: false },
    });
    expect(arrival.evaluatePending).toHaveBeenCalledWith(scheduledAt, {
      execution,
    });
  });

  it('falha do quarto subciclo nao impede os outros e, no modo estrito, derruba o ciclo', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { outcomes, actions, runner } = withArrival(
      jest.fn().mockRejectedValue(new Error('banco fora')),
    );

    const lenient = await runner.run(scheduledAt);
    expect(lenient.arrivalOutcomes).toMatchObject({
      failed: 1,
      failedStage: true,
    });
    expect(outcomes.evaluatePending).toHaveBeenCalled();
    expect(actions.expireDueRecommendations).toHaveBeenCalled();
    expect(actions.recoverStaleExecutions).toHaveBeenCalled();

    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      name: 'OutcomeEvaluationCycleError',
      result: { arrivalOutcomes: { failedStage: true } },
    });
  });

  it('item com falha no resultado da Sinapse tambem conta como falha do subciclo', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { runner } = withArrival(
      jest.fn().mockResolvedValue({ ...arrivalResult, failed: 1 }),
    );
    await expect(
      runner.run(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      result: { arrivalOutcomes: { failed: 1, failedStage: true } },
    });
  });
});
