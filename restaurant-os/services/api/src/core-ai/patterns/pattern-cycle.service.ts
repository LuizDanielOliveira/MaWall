import { Injectable, Logger } from '@nestjs/common';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { PrismaService } from '../../database/prisma.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';
import { BanditService } from '../learning/bandit.service';
import { MenuIntelService } from '../menu/menu-intel.service';
import { DemandService } from '../stock/demand.service';
import { ForecastAccuracyService } from './forecast-accuracy.service';
import { ForecastService } from './forecast.service';
import { PatternService } from './pattern.service';

export interface PatternCycleResult {
  branches: number;
  completedBranches: number;
  failedBranches: number;
  completedStages: number;
  failedStages: number;
}

export class PatternCycleTickError extends Error {
  constructor(readonly result: PatternCycleResult) {
    super(`Pattern cycle failed in ${result.failedStages} stage(s)`);
    this.name = 'PatternCycleTickError';
  }
}

/** Queue-facing pattern batch. It intentionally owns no timer or leader lock. */
@Injectable()
export class PatternCycleService {
  private readonly logger = new Logger(PatternCycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly menu: MenuIntelService,
    private readonly demand: DemandService,
    private readonly bandit: BanditService,
  ) {}

  async tick(
    scheduledAt: Date = new Date(),
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<PatternCycleResult> {
    options.execution?.signal.throwIfAborted();
    let branches: Array<{ id: string; tenantId: string }>;
    try {
      branches = await this.prisma.branch.findMany({
        select: { id: true, tenantId: true },
      });
    } catch (error) {
      options.execution?.signal.throwIfAborted();
      const result: PatternCycleResult = {
        branches: 0,
        completedBranches: 0,
        failedBranches: 0,
        completedStages: 0,
        failedStages: 1,
      };
      this.logFailure('enumeration', null, error);
      if (options.throwOnFailure) throw new PatternCycleTickError(result);
      return result;
    }

    const result: PatternCycleResult = {
      branches: branches.length,
      completedBranches: 0,
      failedBranches: 0,
      completedStages: 0,
      failedStages: 0,
    };

    for (const branch of branches) {
      options.execution?.signal.throwIfAborted();
      let branchFailed = false;
      const stages: Array<[string, () => Promise<unknown>]> = [
        [
          'profile',
          () =>
            options.execution
              ? this.patterns.computeAndStore(
                  branch.tenantId,
                  branch.id,
                  scheduledAt,
                  undefined,
                  options.execution,
                )
              : this.patterns.computeAndStore(
                  branch.tenantId,
                  branch.id,
                  scheduledAt,
                ),
        ],
        [
          'forecast',
          () =>
            options.execution
              ? this.forecast.computeAndStore(
                  branch.tenantId,
                  branch.id,
                  scheduledAt,
                  options.execution,
                )
              : this.forecast.computeAndStore(
                  branch.tenantId,
                  branch.id,
                  scheduledAt,
                ),
        ],
        [
          'forecast-accuracy',
          () =>
            options.execution
              ? this.forecastAccuracy.computeAndStore(
                  branch.tenantId,
                  branch.id,
                  scheduledAt,
                  options.execution,
                )
              : this.forecastAccuracy.computeAndStore(
                  branch.tenantId,
                  branch.id,
                  scheduledAt,
                ),
        ],
        [
          'menu',
          () =>
            this.menu.latest(
              branch.tenantId,
              branch.id,
              scheduledAt,
              options.execution
                ? {
                    throwOnFailure: options.throwOnFailure,
                    execution: options.execution,
                  }
                : { throwOnFailure: options.throwOnFailure },
            ),
        ],
        [
          'demand',
          () =>
            this.demand.latest(
              branch.tenantId,
              branch.id,
              scheduledAt,
              options.execution
                ? {
                    throwOnFailure: options.throwOnFailure,
                    execution: options.execution,
                  }
                : { throwOnFailure: options.throwOnFailure },
            ),
        ],
        [
          'bandit',
          () =>
            options.execution
              ? this.bandit.ingest(
                  branch.tenantId,
                  branch.id,
                  scheduledAt,
                  undefined,
                  options.execution,
                )
              : this.bandit.ingest(branch.tenantId, branch.id, scheduledAt),
        ],
      ];

      for (const [stage, operation] of stages) {
        options.execution?.signal.throwIfAborted();
        try {
          await operation();
          result.completedStages += 1;
        } catch (error) {
          options.execution?.signal.throwIfAborted();
          branchFailed = true;
          result.failedStages += 1;
          this.logFailure(stage, branch.id, error);
        }
      }

      if (branchFailed) result.failedBranches += 1;
      else result.completedBranches += 1;
    }

    if (result.failedStages > 0 && options.throwOnFailure) {
      throw new PatternCycleTickError(result);
    }
    return result;
  }

  private logFailure(
    stage: string,
    branchId: string | null,
    error: unknown,
  ): void {
    this.logger.error(
      JSON.stringify({
        event: 'sinapse_pattern_cycle_failed',
        stage,
        ...(branchId ? { branchRef: opaqueOperationalRef(branchId) } : {}),
        ...safeErrorDescriptor(error),
      }),
    );
  }
}
