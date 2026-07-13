import { Module } from '@nestjs/common';
import { DeadlinesModule } from '../deadlines/deadlines.module';
import { ProjectionsModule } from '../projections/projections.module';
import { BackgroundJobLeaseService } from './background-job-lease.service';
import { BackgroundJobProcessor } from './background-job.processor';
import { BackgroundJobsController } from './background-jobs.controller';
import { BackgroundJobsService } from './background-jobs.service';

@Module({
  imports: [ProjectionsModule, DeadlinesModule],
  controllers: [BackgroundJobsController],
  providers: [
    BackgroundJobLeaseService,
    BackgroundJobProcessor,
    BackgroundJobsService,
  ],
  exports: [BackgroundJobsService],
})
export class BackgroundJobsModule {}
