import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CashRegistersModule } from '../cash-registers/cash-registers.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OrdersModule } from '../orders/orders.module';
import { SettingsModule } from '../settings/settings.module';
import { BillsController } from './bills.controller';
import { BillsService } from './bills.service';
import { BillReceiptDeclarationsService } from './receipt-declarations.service';
import { BillStateProjection } from './bill-state.projection';

@Module({
  // `OrdersModule`: o "fechar sem receber" cancela o pedido pela porta do
  // cancelamento (`OrderAmendService`). Ele nao importa este modulo de volta.
  imports: [
    AuthModule,
    SettingsModule,
    InventoryModule,
    CashRegistersModule,
    OrdersModule,
  ],
  controllers: [BillsController],
  providers: [
    BillsService,
    BillStateProjection,
    BillReceiptDeclarationsService,
  ],
  exports: [BillsService, BillStateProjection],
})
export class BillsModule {}
