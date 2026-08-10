import { Module } from '@nestjs/common';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { AuthModule } from '../auth/auth.module';
import { InventoryModule } from '../inventory/inventory.module';
import { SettingsModule } from '../settings/settings.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderStateProjection } from './order-state.projection';
import { OrderItemStateProjection } from './order-item-state.projection';
import { OrderStateQueryService } from './order-state.query';
import { DirectOrderService } from './direct-order.service';

@Module({
  imports: [AuthModule, SettingsModule, InventoryModule],
  controllers: [OrdersController],
  providers: [
    OpaqueCursorCodec,
    OrdersService,
    OrderStateProjection,
    OrderItemStateProjection,
    OrderStateQueryService,
    DirectOrderService,
  ],
  exports: [
    OrdersService,
    DirectOrderService,
    OrderStateProjection,
    OrderItemStateProjection,
  ],
})
export class OrdersModule {}
