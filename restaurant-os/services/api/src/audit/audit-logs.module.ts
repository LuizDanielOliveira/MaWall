import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditLogsController } from './audit-logs.controller';

/**
 * Exposição de LEITURA da trilha de auditoria (rastreabilidade). O
 * `AuditLogService` é provido globalmente pelo AuditModule; aqui só entra o
 * controller (com guards via AuthModule).
 */
@Module({
  imports: [AuthModule],
  controllers: [AuditLogsController],
})
export class AuditLogsModule {}
