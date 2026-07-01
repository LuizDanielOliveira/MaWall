import {
  BadRequestException,
  Controller,
  Get,
  Param,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ForensicsService } from './forensics.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('forensics')
export class ForensicsController {
  constructor(private readonly forensics: ForensicsService) {}

  // "Por que a mesa X demorou?" — timeline + atribuição de atrasos, derivada
  // do event store. Só leitura.
  @RequirePermissions('report.view')
  @Get('session/:tableSessionId')
  explainSession(
    @CurrentUser() user: JwtPayload,
    @Param('tableSessionId') tableSessionId: string,
  ) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.forensics.explainSession(
      user.tenantId,
      user.branchId,
      tableSessionId,
    );
  }

  // Timeline causal bruta (todos os eventos da história, por correlationId).
  @RequirePermissions('report.view')
  @Get('timeline/:correlationId')
  timeline(
    @CurrentUser() user: JwtPayload,
    @Param('correlationId') correlationId: string,
  ) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.forensics.timeline(user.tenantId, user.branchId, correlationId);
  }
}
