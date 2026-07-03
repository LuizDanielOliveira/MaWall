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
import { BrainService } from './brain.service';
import { PatternService } from '../core-ai/patterns/pattern.service';
import { ForecastService } from '../core-ai/patterns/forecast.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('brain')
export class BrainController {
  constructor(
    private readonly brain: BrainService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
  ) {}

  // Estado do cérebro operacional (estágios + fluxo neural), derivado do spine.
  @RequirePermissions('report.view')
  @Get('state')
  state(@CurrentUser() user: JwtPayload) {
    return this.brain.state(user.tenantId, this.requireBranch(user));
  }

  // Perfil operacional da filial (Fase 8-A): o "normal" aprendido do histórico.
  @RequirePermissions('report.view')
  @Get('profile')
  profile(@CurrentUser() user: JwtPayload) {
    return this.patterns.getProfile(user.tenantId, this.requireBranch(user));
  }

  // Previsão de ocupação dos próximos 120min (Fase 8-A).
  @RequirePermissions('report.view')
  @Get('forecast')
  occupancyForecast(@CurrentUser() user: JwtPayload) {
    return this.forecast.latest(user.tenantId, this.requireBranch(user));
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }
}
