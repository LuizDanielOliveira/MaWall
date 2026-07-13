import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KitchenStationsController } from './kitchen-stations.controller';
import { KitchenStationsService } from './kitchen-stations.service';

@Module({
  imports: [AuthModule],
  controllers: [KitchenStationsController],
  providers: [KitchenStationsService],
  exports: [KitchenStationsService],
})
export class KitchenStationsModule {}
