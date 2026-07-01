import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { SettingsModule } from '../settings/settings.module';
import { CashRegistersController } from './cash-registers.controller';
import { CashRegistersService } from './cash-registers.service';
import { CashRegisterStateProjection } from './cash-register-state.projection';

@Module({
  imports: [AuthModule, SettingsModule, OperationalAlertsModule],
  controllers: [CashRegistersController],
  providers: [CashRegistersService, CashRegisterStateProjection],
  exports: [CashRegistersService, CashRegisterStateProjection],
})
export class CashRegistersModule {}
