import { Module } from '@nestjs/common';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { DeadlineProjection } from './deadline.projection';
import { DeadlineService } from './deadline.service';
import { DeadlineMonitor } from './deadline.monitor';

/**
 * Prazos operacionais (Fase 2 + scan da Fase 3). DeadlineProjection cria/
 * resolve prazos a partir do event store (registra-se no ProjectionRegistry,
 * dirigida pelo ProjectionScheduler). DeadlineMonitor varre os vencidos e
 * levanta alertas operacionais; a projeção resolve o alerta quando o item sai
 * do PENDING. PrismaService e DomainEventsService são globais.
 */
@Module({
  imports: [OperationalAlertsModule],
  providers: [DeadlineProjection, DeadlineService, DeadlineMonitor],
  exports: [DeadlineService],
})
export class DeadlinesModule {}
