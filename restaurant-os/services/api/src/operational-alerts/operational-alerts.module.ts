import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { AlertsEngineService } from './alerts-engine.service';
import { OperationalAlertsController } from './operational-alerts.controller';
import { OperationalAlertsService } from './operational-alerts.service';

@Module({
  // DomainEventsModule entra por causa de `checkIdempotencyPressure`: o motor
  // precisa ler quantos comandos ambiguos a conta acumulou para avisar ANTES de
  // o teto recusar registro de pagamento.
  imports: [AuthModule, SettingsModule, DomainEventsModule],
  controllers: [OperationalAlertsController],
  providers: [OperationalAlertsService, AlertsEngineService],
  exports: [OperationalAlertsService, AlertsEngineService],
})
export class OperationalAlertsModule {}
