import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TableSessionsModule } from '../table-sessions/table-sessions.module';
import { WaitlistController } from './waitlist.controller';
import { WaitlistService } from './waitlist.service';

@Module({
  imports: [AuthModule, TableSessionsModule],
  controllers: [WaitlistController],
  providers: [WaitlistService],
  exports: [WaitlistService],
})
export class WaitlistModule {}
