import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { AssistantService } from './reasoning/assistant.service';
import { FeedbackService } from './feedback/feedback.service';
import { LearningService } from './learning/learning.service';
import { ActionService } from './actions/action.service';
import { AutopilotService } from './actions/autopilot.service';
import { AssistantChatService } from './chat/assistant-chat.service';
import { InterventionExposureService } from './exposure/intervention-exposure.service';
import { LaborService } from './labor/labor.service';
import { AiFeedbackDto } from './dto/ai-feedback.dto';
import { AutopilotToggleDto } from './dto/autopilot-toggle.dto';
import { AssistantChatDto } from './dto/assistant-chat.dto';

@RequireTransactionalMutations('assistant')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('assistant')
export class AiController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly feedback: FeedbackService,
    private readonly learning: LearningService,
    private readonly actions: ActionService,
    private readonly autopilot: AutopilotService,
    private readonly chat: AssistantChatService,
    private readonly exposure: InterventionExposureService,
    private readonly labor: LaborService,
  ) {}

  /**
   * A4 — escala sugerida para as próximas 2h a partir do forecast de
   * ocupação. Determinístico, com razões declaradas; sem forecast → null.
   */
  @RequirePermissions('report.view')
  @Get('labor-plan')
  laborPlan(@CurrentUser() user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.labor.plan(user.tenantId, branchId);
  }

  /**
   * A3 — relatório offline do valor das intervenções (funil de exposição +
   * estimativas naive/IPS/doubly-robust). Leitura pura, sem efeito.
   */
  @RequirePermissions('report.view')
  @Get('interventions')
  interventions(
    @CurrentUser() user: JwtPayload,
    @Query('sinceDays') sinceDays?: string,
  ) {
    const branchId = this.requireBranch(user);
    const parsed = Number.parseInt(sinceDays ?? '', 10);
    return this.exposure.report(user.tenantId, branchId, {
      sinceDays: Number.isFinite(parsed) ? parsed : undefined,
    });
  }

  // Briefing operacional: só recomenda a partir de evidência do spine; sem
  // evidência, recusa. Humano decide.
  @RequirePermissions('report.view')
  @Get('briefing')
  briefing(@CurrentUser() user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.assistant.briefing(user.tenantId, branchId);
  }

  // Feedback humano sobre uma decisão (Fase 7): aceito/rejeitado/ignorado.
  @RequirePermissions('report.view')
  @Post('feedback')
  giveFeedback(@CurrentUser() user: JwtPayload, @Body() dto: AiFeedbackDto) {
    const branchId = this.requireBranch(user);
    return this.feedback.record(
      user.tenantId,
      branchId,
      dto.decisionLogId,
      dto.verdict,
      dto.note,
      user.sub,
      dto.statementRef,
    );
  }

  // Dashboard de aceitação/precisão das recomendações.
  @RequirePermissions('report.view')
  @Get('eval')
  evaluation(@CurrentUser() user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.feedback.evaluate(user.tenantId, branchId);
  }

  // Memória de aprendizado da IA: o que o feedback humano ensinou por filial
  // (aceitação por tipo, notas do gestor, ajustes aplicados no último briefing).
  @RequirePermissions('report.view')
  @Get('learning')
  learningProfile(@CurrentUser() user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.learning.profile(user.tenantId, branchId);
  }

  // Recomendações executáveis (Fase 8-C): PENDING vivas do catálogo fechado.
  @RequirePermissions('report.view')
  @Get('recommendations')
  recommendations(@CurrentUser() user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.actions.pending(user.tenantId, branchId);
  }

  // Aplica com 1 clique: revalida estado + permissão do USUÁRIO no momento.
  @RequirePermissions('report.view')
  @Post('recommendations/:id/apply')
  applyRecommendation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    this.requireBranch(user);
    return this.actions.apply(user, id);
  }

  @RequirePermissions('report.view')
  @Post('recommendations/:id/dismiss')
  dismissRecommendation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    this.requireBranch(user);
    return this.actions.dismiss(user, id);
  }

  // Governança do piloto automático (Degrau 2): estado + régua por ação.
  @RequirePermissions('report.view')
  @Get('autopilot')
  autopilotGovernance(@CurrentUser() user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.autopilot.getGovernance(user.tenantId, branchId);
  }

  // Liga/desliga a autonomia de uma ação. Exige gestão da operação + gate.
  @RequirePermissions('table.manage')
  @Post('autopilot')
  setAutopilot(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AutopilotToggleDto,
  ) {
    this.requireBranch(user);
    return this.autopilot.setEnabled(user, dto.actionKey, dto.enabled);
  }

  // Kill switch por filial: um unico comando atomico, auditado e fail-closed.
  @RequirePermissions('table.manage')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('autopilot/emergency-stop')
  emergencyStopAutopilot(@CurrentUser() user: JwtPayload) {
    this.requireBranch(user);
    return this.autopilot.emergencyStop(user);
  }

  // Remove apenas o latch; nenhuma capacidade e religada automaticamente.
  @RequirePermissions('table.manage')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Delete('autopilot/emergency-stop')
  resumeAutopilotAfterEmergencyStop(@CurrentUser() user: JwtPayload) {
    this.requireBranch(user);
    return this.autopilot.resumeAfterEmergencyStop(user);
  }

  // "Pergunte ao cérebro" (Degrau 3): chat com tool-use sobre a evidência real.
  @RequirePermissions('report.view')
  @Post('chat')
  askChat(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AssistantChatDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const branchId = this.requireBranch(user);
    return this.chat.ask(
      user.tenantId,
      branchId,
      dto.question,
      dto.history ?? [],
      request.authUser?.permissions ?? [],
    );
  }

  // Histórico das conversas com a Sinapse (perguntas/respostas anteriores).
  @RequirePermissions('report.view')
  @Get('chat/history')
  chatHistory(@CurrentUser() user: JwtPayload) {
    return this.chat.history(user.tenantId, this.requireBranch(user));
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }
}
