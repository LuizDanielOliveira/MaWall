import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';
import { DeadlineService } from '../deadlines/deadline.service';
import { ProjectionScheduler } from '../projections/projection.scheduler';
import { BackgroundJobLeaseService } from './background-job-lease.service';
import {
  BackgroundJobName,
  type BackgroundJobData,
} from './background-jobs.types';

export type BackgroundJobResult =
  | { executed: false; reason: 'lease-held' }
  | { executed: true; detail: Record<string, unknown> };

@Injectable()
export class BackgroundJobProcessor {
  constructor(
    private readonly projections: ProjectionScheduler,
    private readonly deadlines: DeadlineService,
    private readonly lease: BackgroundJobLeaseService,
  ) {}

  async process(
    job: Job<BackgroundJobData, BackgroundJobResult>,
  ): Promise<BackgroundJobResult> {
    if (!this.isKnownJob(job.name)) {
      throw new Error('Unknown background job');
    }

    const leased = await this.lease.runExclusive(job.name, async () => {
      switch (job.name) {
        case BackgroundJobName.ProjectionCatchUp: {
          const result = await this.projections.tick({ throwOnFailure: true });
          return {
            projections: result.projections,
            applied: result.applied,
          };
        }
        case BackgroundJobName.DeadlineScan: {
          const result = await this.deadlines.scanBreaches();
          return { scanned: result.scanned, breached: result.breached };
        }
        default:
          throw new Error('Unknown background job after validation');
      }
    });

    if (!leased.acquired) {
      return { executed: false, reason: 'lease-held' };
    }

    return { executed: true, detail: leased.value };
  }

  private isKnownJob(name: string): name is BackgroundJobName {
    return Object.values(BackgroundJobName).includes(name as BackgroundJobName);
  }
}
