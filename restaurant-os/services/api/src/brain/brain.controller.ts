import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { BrainService } from './brain.service';
import { PatternService } from '../core-ai/patterns/pattern.service';
import { ForecastService } from '../core-ai/patterns/forecast.service';
import { ForecastAccuracyService } from '../core-ai/patterns/forecast-accuracy.service';
import { AgentsService } from '../core-ai/agents/agents.service';
import { CouncilService } from '../core-ai/council/council.service';
import { MenuIntelService } from '../core-ai/menu/menu-intel.service';
import { DemandService } from '../core-ai/stock/demand.service';
import { DailySummaryService } from '../core-ai/daily/daily-summary.service';
import { BenchmarkService } from '../core-ai/benchmark/benchmark.service';
import { EpisodeService } from '../core-ai/memory/episode.service';
import { CalibrationService } from '../core-ai/metacognition/calibration.service';
import { ConsolidationService } from '../core-ai/consolidation/consolidation.service';
import { InitiativeService } from '../core-ai/initiative/initiative.service';
import { InitiativeConfigDto } from './dto/initiative-config.dto';
import { BanditService } from '../core-ai/learning/bandit.service';
import { ObservationalAssociationService } from '../core-ai/learning/causal.service';
import { EconomicsService } from '../core-ai/economics/economics.service';
import { AutonomyService } from '../core-ai/autonomy/autonomy.service';

@RequireReleaseCapability('AI_MODE', ['read-only', 'confirm', 'autonomous'])
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@RequireTransactionalMutations('brain')
@Controller('brain')
export class BrainController {
  constructor(
    private readonly brain: BrainService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly agents: AgentsService,
    private readonly council: CouncilService,
    private readonly menu: MenuIntelService,
    private readonly demand: DemandService,
    private readonly daily: DailySummaryService,
    private readonly benchmark: BenchmarkService,
    private readonly episodes: EpisodeService,
    private readonly calibration: CalibrationService,
    private readonly consolidation: ConsolidationService,
    private readonly initiative: InitiativeService,
    private readonly bandit: BanditService,
    private readonly observedAssociation: ObservationalAssociationService,
    private readonly economics: EconomicsService,
    private readonly autonomy: AutonomyService,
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

  // CONSELHO: leitura pura da ultima deliberacao materializada.
  @RequirePermissions('report.view')
  @Get('council')
  councilDeliberation(@CurrentUser() user: JwtPayload) {
    return this.council.latest(user.tenantId, this.requireBranch(user));
  }

  @RequirePermissions('report.view')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('council/deliberations')
  createCouncilDeliberation(@CurrentUser() user: JwtPayload) {
    return this.council.deliberate(user.tenantId, this.requireBranch(user));
  }

  // Engenharia de cardápio (Degrau 4): matriz margem × popularidade.
  @RequirePermissions('report.view')
  @Get('menu')
  menuEngineering(@CurrentUser() user: JwtPayload) {
    return this.menu.latest(user.tenantId, this.requireBranch(user));
  }

  // Demanda + estoque (Degrau 4): risco de ruptura + sugestão de compra.
  @RequirePermissions('report.view')
  @Get('stock')
  stockRisk(@CurrentUser() user: JwtPayload) {
    return this.demand.latest(user.tenantId, this.requireBranch(user));
  }

  // Resumo do dia: leitura pura da ultima narrativa materializada.
  @RequirePermissions('report.view')
  @Get('daily')
  dailySummary(@CurrentUser() user: JwtPayload) {
    return this.daily.latest(user.tenantId, this.requireBranch(user));
  }

  @RequirePermissions('report.view')
  @Throttle({ default: { limit: 2, ttl: 5 * 60_000 } })
  @Post('daily/summaries')
  refreshDailySummary(@CurrentUser() user: JwtPayload) {
    return this.daily.refresh(user.tenantId, this.requireBranch(user));
  }

  // Benchmark multi-filial (Degrau 5): compara as filiais do tenant.
  @RequirePermissions('report.view')
  @Get('benchmark')
  benchmarkNetwork(@CurrentUser() user: JwtPayload) {
    return this.benchmark.compute(user.tenantId);
  }

  // Memória episódica (Fase 9): a linha do tempo dos casos vividos.
  @RequirePermissions('report.view')
  @Get('episodes')
  episodeTimeline(@CurrentUser() user: JwtPayload) {
    return this.episodes.list(user.tenantId, this.requireBranch(user), 50);
  }

  // Recall: o que a IA recorda AGORA (situação parecida no passado).
  @RequirePermissions('report.view')
  @Get('memory/recall')
  memoryRecall(@CurrentUser() user: JwtPayload) {
    return this.episodes.recall(
      user.tenantId,
      this.requireBranch(user),
      new Date(),
      3,
    );
  }

  // Metacognição (Fase 9): a autoavaliação da IA — o que ela sabe e não sabe.
  @RequirePermissions('report.view')
  @Get('metacognition')
  metacognition(@CurrentUser() user: JwtPayload) {
    return this.calibration.assess(user.tenantId, this.requireBranch(user));
  }

  // Consolidação: padrões observacionais recorrentes no histórico da filial.
  @RequirePermissions('report.view')
  @Get('hypotheses')
  hypotheses(@CurrentUser() user: JwtPayload) {
    return this.consolidation.latest(user.tenantId, this.requireBranch(user));
  }

  // Iniciativa / Proatividade (Fase 9): os nudges ativos + governança da IA.
  @RequirePermissions('report.view')
  @Get('initiative')
  initiativeState(@CurrentUser() user: JwtPayload) {
    return this.initiative.state(user.tenantId, this.requireBranch(user));
  }

  // Aprendizado com atribuição de crédito (Passo 2): o que a IA aprendeu que
  // funciona, por tipo de recomendação × contexto (crédito medido de verdade).
  @RequirePermissions('report.view')
  @Get('learning')
  learningBandit(@CurrentUser() user: JwtPayload) {
    return this.bandit.report(user.tenantId, this.requireBranch(user));
  }

  // Associação observacional: compara aceites e não aceites por tipo×contexto.
  // O endpoint legado `/causal` permanece temporariamente por compatibilidade.
  @RequirePermissions('report.view')
  @Get(['observed-association', 'causal'])
  observedAssociationReport(@CurrentUser() user: JwtPayload) {
    return this.observedAssociation.report(
      user.tenantId,
      this.requireBranch(user),
    );
  }

  // Camada econômica (Passo 3): o impacto MEDIDO da IA — tempo protegido e R$
  // de giro que se concretizaram na semana (valor esperado × realizado).
  @RequirePermissions('report.view')
  @Get('economics')
  economicsImpact(@CurrentUser() user: JwtPayload) {
    return this.economics.report(user.tenantId, this.requireBranch(user));
  }

  // Escada de autonomia por MÉRITO: cada ação conquista/perde o direito de agir
  // pela própria performance medida (resolução + associação + calibração),
  // limitada pelo teto humano. A IA que sobe e desce de autonomia sozinha.
  @RequirePermissions('report.view')
  @Get('autonomy')
  autonomyLadder(@CurrentUser() user: JwtPayload) {
    return this.autonomy.ladder(user.tenantId, this.requireBranch(user));
  }

  // Governança "não incomodar": limite/hora, silêncio, limiar, opt-out.
  @RequirePermissions('settings.manage')
  @RequireReleaseCapability('AI_MODE', ['autonomous'])
  @Post('initiative/config')
  setInitiativeConfig(
    @CurrentUser() user: JwtPayload,
    @Body() body: InitiativeConfigDto,
  ) {
    return this.initiative.setConfig(
      user.tenantId,
      this.requireBranch(user),
      body,
    );
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }
}
