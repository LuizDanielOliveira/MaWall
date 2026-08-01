import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChannelAvailabilityService } from '../integrations/channel-availability.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [AuthModule],
  controllers: [ProductsController],
  // ChannelAvailabilityService registrada como CLASSE (nao importada de
  // IntegrationsModule) pelo mesmo motivo do InventoryModule: evitar ciclo de
  // modulos. Ela so escreve no diario de comandos — segunda instancia e
  // inofensiva.
  providers: [ProductsService, ChannelAvailabilityService],
  exports: [ProductsService],
})
export class ProductsModule {}
