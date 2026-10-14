import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';
import { HandoffController } from './handoff/handoff.controller';
import { HandoffService } from './handoff/handoff.service';

@Module({
  imports: [AuthModule],
  controllers: [ShiftsController, HandoffController],
  providers: [ShiftsService, HandoffService],
  exports: [ShiftsService],
})
export class ShiftsModule {}
