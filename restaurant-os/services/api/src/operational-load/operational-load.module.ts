import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LoadMonitorService } from './load-monitor.service';
import { LoadMonitor } from './load-monitor';
import { OperationalLoadController } from './operational-load.controller';

/**
 * Carga operacional + risco (Fase 3). LoadMonitorService captura snapshots e
 * emite overload.detected; LoadMonitor é o worker em intervalo. Prisma e
 * DomainEvents são globais.
 */
@Module({
  imports: [AuthModule],
  controllers: [OperationalLoadController],
  providers: [LoadMonitorService, LoadMonitor],
  exports: [LoadMonitorService],
})
export class OperationalLoadModule {}
