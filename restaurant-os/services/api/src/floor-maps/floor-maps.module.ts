import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FloorMapsController } from './floor-maps.controller';
import { FloorMapsService } from './floor-maps.service';

@Module({
  imports: [AuthModule],
  controllers: [FloorMapsController],
  providers: [FloorMapsService],
  exports: [FloorMapsService],
})
export class FloorMapsModule {}
