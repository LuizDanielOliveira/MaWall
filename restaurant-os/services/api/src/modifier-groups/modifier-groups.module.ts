import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChannelAvailabilityService } from '../integrations/channel-availability.service';
import { ModifierGroupsController } from './modifier-groups.controller';
import { ModifierGroupsService } from './modifier-groups.service';

@Module({
  imports: [AuthModule],
  controllers: [ModifierGroupsController],
  // ChannelAvailabilityService registrada como CLASSE (nao importada de
  // IntegrationsModule) pelo mesmo motivo do ProductsModule e do
  // InventoryModule: evitar ciclo de modulos. Ela so escreve no diario de
  // comandos — segunda instancia e inofensiva.
  providers: [ModifierGroupsService, ChannelAvailabilityService],
  exports: [ModifierGroupsService],
})
export class ModifierGroupsModule {}
