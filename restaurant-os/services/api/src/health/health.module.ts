import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ObservabilityModule } from '../observability/observability.module';
import { BackgroundJobsModule } from '../background-jobs/background-jobs.module';

@Module({
  imports: [ObservabilityModule, BackgroundJobsModule],
  controllers: [HealthController],
})
export class HealthModule {}
