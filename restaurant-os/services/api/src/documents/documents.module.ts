import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FiscalEmissionModule } from '../fiscal/emission/fiscal-emission.module';
import { ReportsModule } from '../reports/reports.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { ProductionPrintController } from './production-print.controller';
import { ProductionPrintService } from './production-print.service';

@Module({
  imports: [AuthModule, ReportsModule, FiscalEmissionModule],
  controllers: [DocumentsController, ProductionPrintController],
  providers: [DocumentsService, ProductionPrintService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
