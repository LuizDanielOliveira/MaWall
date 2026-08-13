import { Injectable, Logger } from '@nestjs/common';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { ActionRecoveryError, ActionService } from '../actions/action.service';
import {
  OutcomeEvaluationError,
  OutcomeService,
  type OutcomeEvaluationResult,
} from './outcome.service';

export type OutcomeEvaluationCycleResult = OutcomeEvaluationResult & {
  expiredRecommendations: number;
  expiryFailures: number;
  expiryFailed: boolean;
  recoveredExecutions: number;
  recoveryFailures: number;
  recoveryFailed: boolean;
};

export class OutcomeEvaluationCycleError extends Error {
  constructor(readonly result: OutcomeEvaluationCycleResult) {
    super('Outcome evaluation cycle failed');
    this.name = 'OutcomeEvaluationCycleError';
  }
}

/**
 * Queue-facing outcome cycle. Autonomy, episodes and autopilot are
 * intentionally absent from its dependency graph while expansion is paused.
 */
@Injectable()
export class OutcomeEvaluationRunner {
  private readonly logger = new Logger(OutcomeEvaluationRunner.name);

  constructor(
    private readonly outcomes: OutcomeService,
    private readonly actions: ActionService,
  ) {}

  async run(
    scheduledAt: Date = new Date(),
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<OutcomeEvaluationCycleResult> {
    options.execution?.signal.throwIfAborted();
    // Os subciclos sao independentes. Promise.resolve().then(...) tambem
    // protege contra uma implementacao/moc que lance de forma sincrona: todos
    // ficam agendados antes de qualquer falha ser observada.
    const [evaluationAttempt, expiryAttempt, recoveryAttempt] =
      await Promise.allSettled([
        Promise.resolve().then(() =>
          this.outcomes.evaluatePending(
            scheduledAt,
            options.execution
              ? {
                  // O runner agrega falhas e aplica o modo estrito somente depois
                  // de tentar a recuperacao, evitando starvation de execucoes orfas.
                  throwOnFailure: false,
                  execution: options.execution,
                }
              : { throwOnFailure: false },
          ),
        ),
        Promise.resolve().then(() =>
          options.execution
            ? this.actions.expireDueRecommendations(
                scheduledAt,
                options.execution,
              )
            : this.actions.expireDueRecommendations(scheduledAt),
        ),
        Promise.resolve().then(() =>
          options.execution
            ? this.actions.recoverStaleExecutions(
                scheduledAt,
                options.execution,
              )
            : this.actions.recoverStaleExecutions(scheduledAt),
        ),
      ]);
    options.execution?.signal.throwIfAborted();

    const evaluation = this.evaluationResult(evaluationAttempt);
    const expiryResult = this.expiryResult(expiryAttempt);
    const recoveryResult = this.recoveryResult(recoveryAttempt);
    const expiryFailed = expiryResult.failed > 0;
    if (expiryFailed) {
      this.logFailure(
        'expiry',
        expiryAttempt.status === 'rejected'
          ? expiryAttempt.reason
          : new Error('AI recommendation expiry reported failed items'),
      );
    }
    const recoveryFailed = recoveryResult.failed > 0;
    if (recoveryFailed) {
      this.logFailure(
        'recovery',
        recoveryAttempt.status === 'rejected'
          ? recoveryAttempt.reason
          : new Error('AI action recovery reported failed items'),
      );
    }

    const result: OutcomeEvaluationCycleResult = {
      ...evaluation,
      expiredRecommendations: expiryResult.expiredRecommendations,
      expiryFailures: expiryResult.failed,
      expiryFailed,
      recoveredExecutions: recoveryResult.recoveredExecutions,
      recoveryFailures: recoveryResult.failed,
      recoveryFailed,
    };

    if (
      options.throwOnFailure &&
      (result.failed > 0 || result.expiryFailed || result.recoveryFailed)
    ) {
      throw new OutcomeEvaluationCycleError(result);
    }
    return result;
  }

  private expiryResult(attempt: PromiseSettledResult<number>): {
    expiredRecommendations: number;
    failed: number;
  } {
    if (attempt.status === 'fulfilled') {
      return { expiredRecommendations: attempt.value, failed: 0 };
    }
    return { expiredRecommendations: 0, failed: 1 };
  }

  private recoveryResult(attempt: PromiseSettledResult<number>): {
    recoveredExecutions: number;
    failed: number;
  } {
    if (attempt.status === 'fulfilled') {
      return { recoveredExecutions: attempt.value, failed: 0 };
    }
    if (attempt.reason instanceof ActionRecoveryError) {
      return attempt.reason.result;
    }
    return { recoveredExecutions: 0, failed: 1 };
  }

  private evaluationResult(
    attempt: PromiseSettledResult<OutcomeEvaluationResult>,
  ): OutcomeEvaluationResult {
    if (attempt.status === 'fulfilled') return attempt.value;

    this.logFailure('evaluation', attempt.reason);
    if (attempt.reason instanceof OutcomeEvaluationError) {
      return attempt.reason.result;
    }
    return {
      scanned: 0,
      finalized: 0,
      pending: 0,
      deduplicated: 0,
      failed: 1,
    };
  }

  private logFailure(
    stage: 'evaluation' | 'expiry' | 'recovery',
    error: unknown,
  ): void {
    this.logger.error(
      JSON.stringify({
        event: 'sinapse_outcome_cycle_stage_failed',
        stage,
        ...safeErrorDescriptor(error),
      }),
    );
  }
}
