import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { AlertsEngineService } from './alerts-engine.service';
import { OperationalAlertsController } from './operational-alerts.controller';
import { OperationalAlertsService } from './operational-alerts.service';

@Module({
  imports: [AuthModule, SettingsModule],
  controllers: [OperationalAlertsController],
  providers: [OperationalAlertsService, AlertsEngineService],
  exports: [OperationalAlertsService, AlertsEngineService],
})
export class OperationalAlertsModule {}
