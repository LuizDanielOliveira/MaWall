import { Injectable, Logger } from '@nestjs/common';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { PrismaService } from '../../database/prisma.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';
import {
  ConsolidationService,
  type ConsolidationDisposition,
} from './consolidation.service';

export interface ConsolidationCycleResult {
  branches: number;
  completedBranches: number;
  failedBranches: number;
  appliedBranches: number;
  replayedBranches: number;
  supersededBranches: number;
  prunedMemories: number;
  enumerationFailed: boolean;
}

export class ConsolidationCycleTickError extends Error {
  constructor(readonly result: ConsolidationCycleResult) {
    super('Consolidation cycle failed');
    this.name = 'ConsolidationCycleTickError';
  }
}

/**
 * Batch queue-facing da consolidacao. Nao possui timer nem leader lock: a fila
 * fornece lease e slot logico; o monitor inline apenas adapta este servico.
 */
@Injectable()
export class ConsolidationCycleService {
  private readonly logger = new Logger(ConsolidationCycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly consolidation: ConsolidationService,
  ) {}

  async tick(
    scheduledAt: Date = new Date(),
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<ConsolidationCycleResult> {
    options.execution?.signal.throwIfAborted();
    let branches: Array<{ id: string; tenantId: string }>;
    try {
      branches = await this.prisma.branch.findMany({
        select: { id: true, tenantId: true },
      });
    } catch (error) {
      options.execution?.signal.throwIfAborted();
      const result = emptyResult(true);
      this.logFailure('enumeration', null, error);
      if (options.throwOnFailure) throw new ConsolidationCycleTickError(result);
      return result;
    }

    const result = emptyResult(false, branches.length);
    for (const branch of branches) {
      options.execution?.signal.throwIfAborted();
      try {
        const consolidated = options.execution
          ? await this.consolidation.consolidate(
              branch.tenantId,
              branch.id,
              scheduledAt,
              options.execution,
            )
          : await this.consolidation.consolidate(
              branch.tenantId,
              branch.id,
              scheduledAt,
            );
        result.completedBranches += 1;
        result.prunedMemories += consolidated.pruned;
        incrementDisposition(result, consolidated.disposition);
      } catch (error) {
        options.execution?.signal.throwIfAborted();
        result.failedBranches += 1;
        this.logFailure('branch', branch.id, error);
      }
    }

    if (result.failedBranches > 0 && options.throwOnFailure) {
      throw new ConsolidationCycleTickError(result);
    }
    return result;
  }

  private logFailure(
    stage: 'enumeration' | 'branch',
    branchId: string | null,
    error: unknown,
  ): void {
    this.logger.error(
      JSON.stringify({
        event: 'sinapse_consolidation_cycle_failed',
        stage,
        ...(branchId ? { branchRef: opaqueOperationalRef(branchId) } : {}),
        ...safeErrorDescriptor(error),
      }),
    );
  }
}

function emptyResult(
  enumerationFailed: boolean,
  branches = 0,
): ConsolidationCycleResult {
  return {
    branches,
    completedBranches: 0,
    failedBranches: 0,
    appliedBranches: 0,
    replayedBranches: 0,
    supersededBranches: 0,
    prunedMemories: 0,
    enumerationFailed,
  };
}

function incrementDisposition(
  result: ConsolidationCycleResult,
  disposition: ConsolidationDisposition,
): void {
  switch (disposition) {
    case 'applied':
      result.appliedBranches += 1;
      break;
    case 'replayed':
      result.replayedBranches += 1;
      break;
    case 'superseded':
      result.supersededBranches += 1;
      break;
  }
}
