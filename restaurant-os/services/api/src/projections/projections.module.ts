import { Global, Module } from '@nestjs/common';
import { CheckpointService } from './checkpoint.service';
import { ProjectionDriftService } from './projection-drift.service';
import { ProjectionRegistry } from './projection-registry.service';
import { ProjectionRunner } from './projection.runner';
import { ProjectionScheduler } from './projection.scheduler';

/**
 * Infra de read models derivados do event store (Fase 1 do spine).
 * Projeções concretas (OrderState, KitchenQueue, ...) registram-se no
 * ProjectionRegistry e são dirigidas pelo ProjectionRunner/Scheduler.
 * PrismaService é global (DatabaseModule).
 */
@Global()
@Module({
  providers: [
    CheckpointService,
    ProjectionDriftService,
    ProjectionRunner,
    ProjectionRegistry,
    ProjectionScheduler,
  ],
  exports: [
    CheckpointService,
    ProjectionDriftService,
    ProjectionRunner,
    ProjectionRegistry,
    ProjectionScheduler,
  ],
})
export class ProjectionsModule {}
