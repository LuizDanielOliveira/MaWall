import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { SettingsModule } from '../settings/settings.module';
import { CashRegistersController } from './cash-registers.controller';
import { CashRegistersService } from './cash-registers.service';
import { CashWalletService } from './cash-wallet.service';
import { CashRegisterStateProjection } from './cash-register-state.projection';

@Module({
  imports: [AuthModule, SettingsModule, OperationalAlertsModule],
  controllers: [CashRegistersController],
  providers: [
    CashRegistersService,
    CashWalletService,
    CashRegisterStateProjection,
  ],
  // `CashWalletService` sai do módulo porque o caminho de pagamento (Bills)
  // precisa dele: é lá que o dinheiro sem caixa aberto nasce.
  exports: [
    CashRegistersService,
    CashWalletService,
    CashRegisterStateProjection,
  ],
})
export class CashRegistersModule {}
