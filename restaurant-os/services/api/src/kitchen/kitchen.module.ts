import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KitchenController } from './kitchen.controller';
import { KitchenService } from './kitchen.service';
import { KitchenRankingService } from './kitchen-ranking.service';
import { InventoryModule } from '../inventory/inventory.module';

@Module({
  imports: [AuthModule, InventoryModule],
  controllers: [KitchenController],
  providers: [KitchenService, KitchenRankingService],
  exports: [KitchenService, KitchenRankingService],
})
export class KitchenModule {}
