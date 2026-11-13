import { Module } from '@nestjs/common';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { AuthModule } from '../auth/auth.module';
import { CommercialModule } from '../commercial/commercial.module';
import { InventoryModule } from '../inventory/inventory.module';
import { SettingsModule } from '../settings/settings.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderStateProjection } from './order-state.projection';
import { OrderItemStateProjection } from './order-item-state.projection';
import { OrderStateQueryService } from './order-state.query';
import { DirectOrderService } from './direct-order.service';
import { OrderAmendService } from './order-amend.service';
import { OrderCustomerBookService } from './order-customer-book.service';
import { OrderIntakeContextService } from './order-intake-context.service';

@Module({
  // `CommercialModule` entra por causa do `PosCoreGate`: sem ele declarado
  // aqui, o container nao resolve o portao e o boot morre — que e o
  // comportamento desejado, e o que `grafo-de-injecao.spec.ts` mede.
  imports: [AuthModule, SettingsModule, InventoryModule, CommercialModule],
  controllers: [OrdersController],
  providers: [
    OpaqueCursorCodec,
    OrdersService,
    OrderStateProjection,
    OrderItemStateProjection,
    OrderStateQueryService,
    DirectOrderService,
    OrderCustomerBookService,
    OrderAmendService,
    OrderIntakeContextService,
  ],
  exports: [
    OrdersService,
    DirectOrderService,
    OrderCustomerBookService,
    OrderStateProjection,
    OrderItemStateProjection,
    // O "fechar sem receber" da conta cancela o pedido por aqui (#523).
    OrderAmendService,
  ],
})
export class OrdersModule {}
