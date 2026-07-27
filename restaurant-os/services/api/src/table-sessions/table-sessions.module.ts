import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TableSessionsController } from './table-sessions.controller';
import { TableSessionsService } from './table-sessions.service';
import { TableSessionStateProjection } from './table-session-state.projection';
import { KitchenModule } from '../kitchen/kitchen.module';

@Module({
  imports: [AuthModule, KitchenModule],
  controllers: [TableSessionsController],
  providers: [TableSessionsService, TableSessionStateProjection],
  exports: [TableSessionsService, TableSessionStateProjection],
})
export class TableSessionsModule {}
