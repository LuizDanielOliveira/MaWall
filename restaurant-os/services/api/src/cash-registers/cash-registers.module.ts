import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CommercialModule } from '../commercial/commercial.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { SettingsModule } from '../settings/settings.module';
import { CashMovementAuthorityGuard } from './cash-movement-authority.guard';
import { CashRegistersController } from './cash-registers.controller';
import { CashRegistersService } from './cash-registers.service';
import { CashWalletService } from './cash-wallet.service';
import { CashRegisterStateProjection } from './cash-register-state.projection';

@Module({
  // `CommercialModule` pelo `PosCoreGate` — o portao que recusa ABRIR caixa
  // novo com a assinatura bloqueada. Fechar caixa nunca passa por ele.
  imports: [
    AuthModule,
    SettingsModule,
    OperationalAlertsModule,
    CommercialModule,
  ],
  controllers: [CashRegistersController],
  providers: [
    CashRegistersService,
    CashWalletService,
    CashRegisterStateProjection,
    CashMovementAuthorityGuard,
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
