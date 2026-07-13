import { Injectable } from '@nestjs/common';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Job } from 'bullmq';
import { DeadlineService } from '../deadlines/deadline.service';
import { OutboxService } from '../domain-events/outbox.service';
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
  private readonly tracer = trace.getTracer('restaurant-os-background-jobs');

  constructor(
    private readonly projections: ProjectionScheduler,
    private readonly deadlines: DeadlineService,
    private readonly outbox: OutboxService,
    private readonly lease: BackgroundJobLeaseService,
  ) {}

  async process(
    job: Job<BackgroundJobData, BackgroundJobResult>,
  ): Promise<BackgroundJobResult> {
    const jobName = job.name;
    if (!this.isKnownJob(jobName)) {
      throw new Error('Unknown background job');
    }

    return this.tracer.startActiveSpan(
      `background.${jobName}`,
      { kind: SpanKind.CONSUMER },
      async (span) => {
        try {
          const result = await this.executeKnownJob(jobName);
          span.setStatus({ code: SpanStatusCode.OK });
          return result;
        } catch (error) {
          // Não registra exception: mensagens e stacks podem conter dados.
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  private async executeKnownJob(
    jobName: BackgroundJobName,
  ): Promise<BackgroundJobResult> {
    if (jobName === BackgroundJobName.OutboxRelay) {
      // O claim com FOR UPDATE SKIP LOCKED e lockedBy e a barreira correta
      // para o relay. Nao mantemos uma transacao/advisory lock aberta durante
      // I/O com Kafka.
      const result = await this.outbox.flushPending();
      return { executed: true, detail: result };
    }

    const leased = await this.lease.runExclusive(jobName, async () => {
      switch (jobName) {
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
