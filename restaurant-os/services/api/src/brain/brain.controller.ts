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
import { ForecastAccuracyService } from '../core-ai/patterns/forecast-accuracy.service';
import { AgentsService } from '../core-ai/agents/agents.service';
import { CouncilService } from '../core-ai/council/council.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('brain')
export class BrainController {
  constructor(
    private readonly brain: BrainService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly agents: AgentsService,
    private readonly council: CouncilService,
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

  // Previsão de ocupação dos próximos 120min (Fase 8-A) + mira medida (D1).
  @RequirePermissions('report.view')
  @Get('forecast')
  async occupancyForecast(@CurrentUser() user: JwtPayload) {
    const branchId = this.requireBranch(user);
    const [forecast, accuracy] = await Promise.all([
      this.forecast.latest(user.tenantId, branchId),
      this.forecastAccuracy.latest(user.tenantId, branchId),
    ]);
    if (!forecast) return null;
    return { ...forecast, accuracy };
  }

  // SINAPSE: status vivo dos agentes reais da inteligência.
  @RequirePermissions('report.view')
  @Get('agents')
  agentsRoster(@CurrentUser() user: JwtPayload) {
    return this.agents.roster(user.tenantId, this.requireBranch(user));
  }

  // CONSELHO: a deliberação multi-agente ao vivo (os agentes debatendo).
  @RequirePermissions('report.view')
  @Get('council')
  councilDeliberation(@CurrentUser() user: JwtPayload) {
    return this.council.deliberate(user.tenantId, this.requireBranch(user));
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }
}
