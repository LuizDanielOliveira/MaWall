import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { IngredientsController } from './ingredients.controller';
import { IngredientsService } from './ingredients.service';
import {
  PurchaseOrdersController,
  SuppliersController,
} from './procurement.controller';
import { ProcurementService } from './procurement.service';
import { RecipesController } from './recipes.controller';
import { RecipesService } from './recipes.service';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';

@Module({
  imports: [AuthModule, SettingsModule],
  controllers: [
    IngredientsController,
    StockController,
    RecipesController,
    SuppliersController,
    PurchaseOrdersController,
  ],
  providers: [
    IngredientsService,
    StockService,
    RecipesService,
    ProcurementService,
  ],
  exports: [
    StockService,
    IngredientsService,
    RecipesService,
    ProcurementService,
  ],
})
export class InventoryModule {}
