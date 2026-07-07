import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KitchenModule } from '../kitchen/kitchen.module';
import { BarController } from './bar.controller';

@Module({
  imports: [AuthModule, KitchenModule],
  controllers: [BarController],
})
export class BarModule {}
