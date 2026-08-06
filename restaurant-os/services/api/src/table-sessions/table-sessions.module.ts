import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillsModule } from '../bills/bills.module';
import { TableSessionsController } from './table-sessions.controller';
import { TableSessionsService } from './table-sessions.service';
import { TableSessionStateProjection } from './table-session-state.projection';
import { KitchenModule } from '../kitchen/kitchen.module';

/**
 * `BillsModule` não fecha ciclo: ele importa Auth/Settings/Inventory/
 * CashRegisters e nenhum deles conhece as sessões de mesa. Entra aqui porque
 * fechar a sessão de uma conta zerada é fechar a conta, e fechar conta é um
 * ato só — o primitivo `closeBillWithin`.
 */
@Module({
  imports: [AuthModule, KitchenModule, BillsModule],
  controllers: [TableSessionsController],
  providers: [TableSessionsService, TableSessionStateProjection],
  exports: [TableSessionsService, TableSessionStateProjection],
})
export class TableSessionsModule {}
