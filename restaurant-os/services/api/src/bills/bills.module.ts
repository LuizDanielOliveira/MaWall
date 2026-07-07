import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { InventoryModule } from '../inventory/inventory.module';
import { SettingsModule } from '../settings/settings.module';
import { BillsController } from './bills.controller';
import { BillsService } from './bills.service';
import { BillStateProjection } from './bill-state.projection';

@Module({
  imports: [AuthModule, SettingsModule, InventoryModule],
  controllers: [BillsController],
  providers: [BillsService, BillStateProjection],
  exports: [BillsService, BillStateProjection],
})
export class BillsModule {}
