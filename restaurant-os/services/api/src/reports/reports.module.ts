import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OperationalConsistencyService } from './operational-consistency.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [AuthModule],
  controllers: [ReportsController],
  providers: [ReportsService, OperationalConsistencyService],
  exports: [ReportsService],
})
export class ReportsModule {}
