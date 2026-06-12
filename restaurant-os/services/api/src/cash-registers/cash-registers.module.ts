import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { SettingsModule } from '../settings/settings.module';
import { CashRegistersController } from './cash-registers.controller';
import { CashRegistersService } from './cash-registers.service';

@Module({
  imports: [AuthModule, SettingsModule, OperationalAlertsModule],
  controllers: [CashRegistersController],
  providers: [CashRegistersService],
  exports: [CashRegistersService],
})
export class CashRegistersModule {}
