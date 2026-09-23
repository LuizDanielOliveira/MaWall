import {
  BadRequestException,
  Controller,
  Get,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { PrismaService } from '../database/prisma.service';
import { LoadMonitorService } from './load-monitor.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('operational-load')
export class OperationalLoadController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly loadMonitor: LoadMonitorService,
  ) {}

  // Carga/risco atual da filial: captura ao vivo (off-critical-path). Usa
  // kitchen.queue.view para que a própria cozinha/bar veja o badge de risco.
  @RequirePermissions('kitchen.queue.view')
  @Get('current')
  current(@CurrentUser() user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.loadMonitor.captureBranch(user.tenantId, user.branchId);
  }

  // Last 50 changes/heartbeats, an irregular time series. A missing point is
  // not evidence of continuous sampling; capturedAt is never refreshed in place.
  @RequirePermissions('report.view')
  @Get('history')
  async history(@CurrentUser() user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.prisma.operationalMetricSnapshot.findMany({
      where: { tenantId: user.tenantId, branchId: user.branchId },
      orderBy: { capturedAt: 'desc' },
      take: 50,
    });
  }
}
