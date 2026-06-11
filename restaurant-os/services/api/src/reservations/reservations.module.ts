import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TableSessionsModule } from '../table-sessions/table-sessions.module';
import { ReservationsController } from './reservations.controller';
import { ReservationsService } from './reservations.service';

@Module({
  imports: [AuthModule, TableSessionsModule],
  controllers: [ReservationsController],
  providers: [ReservationsService],
  exports: [ReservationsService],
})
export class ReservationsModule {}
