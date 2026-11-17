import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KitchenController } from './kitchen.controller';
import { KitchenService } from './kitchen.service';
import { KitchenRankingService } from './kitchen-ranking.service';
import { InventoryModule } from '../inventory/inventory.module';
import { OrderReadyController } from './order-ready.controller';
import { OrderReadyService } from './order-ready.service';
import { ReadyActionAuthorityGuard } from './ready-action-authority.guard';

@Module({
  imports: [AuthModule, InventoryModule],
  // Pronto pelo tempo (15/11/2026): o confirmar, o +5 e a hora do servidor
  // da Tela de Tudo. O guard e provider para o grafo de injecao prova-lo.
  controllers: [KitchenController, OrderReadyController],
  providers: [
    KitchenService,
    KitchenRankingService,
    OrderReadyService,
    ReadyActionAuthorityGuard,
  ],
  exports: [KitchenService, KitchenRankingService],
})
export class KitchenModule {}
