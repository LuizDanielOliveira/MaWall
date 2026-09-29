import { Injectable, Logger, Optional } from '@nestjs/common';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { ActionRecoveryError, ActionService } from '../actions/action.service';
import {
  ArrivalOutcomeService,
  type ArrivalOutcomeCycleResult,
} from '../arrival/arrival-outcome.service';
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
  /**
   * O resultado das sugestoes de saida da Sinapse (Entregas V3 8.8): o quarto
   * subciclo. Ausente quando o avaliador nao foi injetado.
   */
  arrivalOutcomes?: ArrivalOutcomeCycleResult & { failedStage: boolean };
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
    /*
     * O QUARTO SUBCICLO (Entregas V3 8.8): o resultado das sugestoes de saida
     * da Sinapse, sob o mesmo job e a mesma lease. Opcional para os
     * construtores de teste que so exercitam os tres primeiros.
     */
    @Optional()
    private readonly arrivalOutcomes?: ArrivalOutcomeService,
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
    const [evaluationAttempt, expiryAttempt, recoveryAttempt, arrivalAttempt] =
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
        Promise.resolve().then(() =>
          this.arrivalOutcomes
            ? this.arrivalOutcomes.evaluatePending(
                scheduledAt,
                options.execution ? { execution: options.execution } : {},
              )
            : null,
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

    const arrival = this.arrivalResult(arrivalAttempt);
    if (arrival?.failedStage) {
      this.logFailure(
        'arrival',
        arrivalAttempt.status === 'rejected'
          ? arrivalAttempt.reason
          : new Error('Sinapse arrival outcomes reported failed items'),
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
      ...(arrival ? { arrivalOutcomes: arrival } : {}),
    };

    if (
      options.throwOnFailure &&
      (result.failed > 0 ||
        result.expiryFailed ||
        result.recoveryFailed ||
        Boolean(result.arrivalOutcomes?.failedStage))
    ) {
      throw new OutcomeEvaluationCycleError(result);
    }
    return result;
  }

  private arrivalResult(
    attempt: PromiseSettledResult<ArrivalOutcomeCycleResult | null>,
  ): (ArrivalOutcomeCycleResult & { failedStage: boolean }) | null {
    if (attempt.status === 'fulfilled') {
      if (attempt.value === null) return null;
      return { ...attempt.value, failedStage: attempt.value.failed > 0 };
    }
    return {
      scanned: 0,
      written: 0,
      finalized: 0,
      unchanged: 0,
      skipped: 0,
      failed: 1,
      failedStage: true,
    };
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
    stage: 'evaluation' | 'expiry' | 'recovery' | 'arrival',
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
