import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChannelAvailabilityService } from '../integrations/channel-availability.service';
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
    // Registrada como CLASSE, e nao importada de IntegrationsModule: aquele
    // modulo importa ESTE, e o import de volta seria ciclo. Mesmo padrao do
    // BackgroundJobLeaseService — o servico so escreve no diario de comandos,
    // entao uma segunda instancia e inofensiva.
    ChannelAvailabilityService,
  ],
  exports: [
    StockService,
    IngredientsService,
    RecipesService,
    ProcurementService,
  ],
})
export class InventoryModule {}
