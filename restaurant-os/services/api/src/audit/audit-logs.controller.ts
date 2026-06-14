import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { AuditLogService } from './audit.service';
import { AuditQueryDto } from './dto/audit-query.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('audit-logs')
export class AuditLogsController {
  constructor(private readonly auditLogService: AuditLogService) {}

  @RequirePermissions('audit.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: AuditQueryDto) {
    return this.auditLogService.findMany(user.tenantId, user.branchId ?? null, {
      entity: query.entity,
      entityId: query.entityId,
      action: query.action,
      userId: query.userId,
      limit: query.limit,
    });
  }
}
