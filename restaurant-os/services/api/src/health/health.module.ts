import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ObservabilityModule } from '../observability/observability.module';
import { BackgroundJobsModule } from '../background-jobs/background-jobs.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import {
  SHUTDOWN_STATE,
  processShutdownState,
} from '../telemetry/shutdown-state';

@Module({
  // OperationalAlertsModule ja entrava aqui por dentro de BackgroundJobsModule;
  // declara-lo apenas torna `WebPushTransport` injetavel na sonda, sem aresta
  // nova no grafo de modulos.
  imports: [ObservabilityModule, BackgroundJobsModule, OperationalAlertsModule],
  // O bit de draining e escrito pelo handler de sinal, fora do Nest; aqui ele
  // entra como valor para a sonda de readiness ler (ver shutdown-state.ts).
  providers: [{ provide: SHUTDOWN_STATE, useValue: processShutdownState }],
  controllers: [HealthController],
})
export class HealthModule {}
