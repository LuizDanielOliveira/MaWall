import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ObservabilityModule } from '../observability/observability.module';
import { BackgroundJobsModule } from '../background-jobs/background-jobs.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';

@Module({
  // OperationalAlertsModule ja entrava aqui por dentro de BackgroundJobsModule;
  // declara-lo apenas torna `WebPushTransport` injetavel na sonda, sem aresta
  // nova no grafo de modulos.
  imports: [ObservabilityModule, BackgroundJobsModule, OperationalAlertsModule],
  controllers: [HealthController],
})
export class HealthModule {}
