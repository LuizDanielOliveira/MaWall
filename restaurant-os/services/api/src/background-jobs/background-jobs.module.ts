import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CoreAiModule } from '../core-ai/core-ai.module';
import { DeadlinesModule } from '../deadlines/deadlines.module';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { OutboxAdminController } from '../domain-events/outbox-admin.controller';
import { ObservabilityModule } from '../observability/observability.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { OperationalLoadModule } from '../operational-load/operational-load.module';
import { PaymentsModule } from '../payments/payments.module';
import { ProjectionsModule } from '../projections/projections.module';
import { PublicStoreModule } from '../public-store/public-store.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { FiscalEmissionModule } from '../fiscal/emission/fiscal-emission.module';
import { ReadyOverdueModule } from '../kitchen/ready-overdue.module';
import { BackgroundJobLeaseService } from './background-job-lease.service';
import { BackgroundJobProcessor } from './background-job.processor';
import { BackgroundJobWatermarkService } from './background-job-watermark.service';
import { BackgroundDeadLetterResolutionStore } from './background-dead-letter-resolution.store';
import { BackgroundJobsAdminController } from './background-jobs-admin.controller';
import { BackgroundJobsObservabilityService } from './background-jobs-observability.service';
import { BackgroundJobsController } from './background-jobs.controller';
import { BackgroundJobsService } from './background-jobs.service';
import { DeadLetterSweepScheduler } from './dead-letter-sweep.scheduler';

@Module({
  imports: [
    ProjectionsModule,
    DeadlinesModule,
    DomainEventsModule,
    ObservabilityModule,
    OperationalLoadModule,
    OperationalAlertsModule,
    AuditModule,
    AuthModule,
    CoreAiModule,
    WebhooksModule,
    IntegrationsModule,
    PublicStoreModule,
    // `payment.reconcile`: o processor injeta PaymentChargesService e
    // RefundIntentService — o consumidor de producao das duas tarefas que o
    // monitor inline (dev-only) nunca executou em producao.
    PaymentsModule,
    // `fiscal.issue` (nota fiscal F3): o processor injeta a emissao, e o
    // ouvinte do `bill.closed` se registra no relay do outbox.
    FiscalEmissionModule,
    // `kitchen.ready-overdue.scan` (pronto pelo tempo): o processor injeta o
    // vigia do pronto vencido; o timer inline de desenvolvimento mora junto.
    ReadyOverdueModule,
  ],
  controllers: [
    BackgroundJobsController,
    BackgroundJobsAdminController,
    OutboxAdminController,
  ],
  providers: [
    BackgroundDeadLetterResolutionStore,
    BackgroundJobLeaseService,
    BackgroundJobWatermarkService,
    BackgroundJobProcessor,
    BackgroundJobsObservabilityService,
    BackgroundJobsService,
    // O relogio da faxina da fila de mortos. Depende do servico, e o servico
    // nao depende dele: nao ha ciclo a resolver com forwardRef.
    DeadLetterSweepScheduler,
    SuperAdminGuard,
  ],
  exports: [BackgroundJobsService],
})
export class BackgroundJobsModule {}
