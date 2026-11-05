import type { Response } from 'express';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ChatSseWriter } from './chat/chat-sse';
import type { ChatAttachmentUpload } from './chat/chat-attachments.service';
import {
  BadRequestException,
  NotFoundException,
  Res,
  UploadedFiles,
  UseInterceptors,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { requireIdempotencyKey } from '../domain-events/idempotency-key';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { AI_MODES_WITH_CONFIRMED_ACTIONS } from '../config/release-capabilities';
import { AssistantService } from './reasoning/assistant.service';
import { FeedbackService } from './feedback/feedback.service';
import { LearningService } from './learning/learning.service';
import { ActionService } from './actions/action.service';
import { AutopilotService } from './actions/autopilot.service';
import { AssistantChatService } from './chat/assistant-chat.service';
import { ChatActionService } from './chat-actions/chat-action.service';
import { ChatActionAccessGuard } from './chat-actions/chat-action-access.guard';
import { COMPARISON_WRITE_PERMISSIONS } from './chat-actions/dish-comparison';
import { InterventionExposureService } from './exposure/intervention-exposure.service';
import { LaborService } from './labor/labor.service';
import { AiFeedbackDto } from './dto/ai-feedback.dto';
import { SelectDishComparisonDto } from './dto/dish-comparison.dto';
import { AutopilotToggleDto } from './dto/autopilot-toggle.dto';
import {
  AssistantChatDto,
  ShareAssistantChatDto,
} from './dto/assistant-chat.dto';

@RequireTransactionalMutations('assistant')
@RequireReleaseCapability('AI_MODE', ['read-only', 'confirm', 'autonomous'])
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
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
    private readonly chatActions: ChatActionService,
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
      dto.reasonCode,
    );
  }

  // Dashboard de aceitação/precisão das recomendações.
  @RequirePermissions('report.view', 'settings.manage')
  @Get('feedback/review-queue')
  feedbackReview(
    @CurrentUser() user: JwtPayload,
    @Query('sinceDays') sinceDays?: string,
  ) {
    const days = sinceDays === undefined ? 7 : Number(sinceDays);
    if (!/^(?:[1-9]|[12][0-9]|30)$/.test(sinceDays ?? '7'))
      throw new BadRequestException('Use uma janela de 1 a 30 dias.');
    return this.feedback.reviewQueue(
      user.tenantId,
      this.requireBranch(user),
      days,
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
  // `confirm` basta: quem aplica e a pessoa que clicou, nao o piloto.
  @RequirePermissions('report.view')
  @RequireReleaseCapability('AI_MODE', AI_MODES_WITH_CONFIRMED_ACTIONS)
  @Post('recommendations/:id/apply')
  applyRecommendation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    this.requireBranch(user);
    return this.actions.apply(user, id);
  }

  @RequirePermissions('report.view')
  @RequireReleaseCapability('AI_MODE', AI_MODES_WITH_CONFIRMED_ACTIONS)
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
  @RequireReleaseCapability('AI_MODE', ['autonomous'])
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
  @RequireReleaseCapability('AI_MODE', ['autonomous'])
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('autopilot/emergency-stop')
  emergencyStopAutopilot(@CurrentUser() user: JwtPayload) {
    this.requireBranch(user);
    return this.autopilot.emergencyStop(user);
  }

  // Remove apenas o latch; nenhuma capacidade e religada automaticamente.
  @RequirePermissions('table.manage')
  @RequireReleaseCapability('AI_MODE', ['autonomous'])
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Delete('autopilot/emergency-stop')
  resumeAutopilotAfterEmergencyStop(@CurrentUser() user: JwtPayload) {
    this.requireBranch(user);
    return this.autopilot.resumeAfterEmergencyStop(user);
  }

  // "Pergunte ao cérebro" (Degrau 3): chat com tool-use sobre a evidência real.
  @RequirePermissions('report.view')
  // O kernel de conversa possui journal/lease persistente por clientRequestId;
  // manter o provider fora de uma transação HTTP de até 24 segundos faz parte
  // do contrato, não é um bypass do recibo idempotente.
  @RequireIdempotency({
    scope: 'assistant.ask-chat',
    receiptVersion: 1,
    execution: 'domain',
  })
  @Post('chat')
  askChat(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AssistantChatDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const branchId = this.requireBranch(user);
    const idempotencyKey = requireIdempotencyKey(
      request.header('idempotency-key'),
    );
    if (idempotencyKey !== dto.clientRequestId) {
      throw new BadRequestException(
        'Idempotency-Key deve ser igual ao clientRequestId desta pergunta.',
      );
    }
    return this.chat.ask({
      tenantId: user.tenantId,
      branchId,
      subjectId: user.sub,
      question: dto.question,
      conversationId: dto.conversationId,
      brandId: dto.brandId,
      clientRequestId: dto.clientRequestId,
      requestId: dto.clientRequestId,
      idempotencyKey,
      permissions: request.authUser?.permissions ?? [],
      webSearch: dto.webSearch === true,
      deepThinking: dto.deepThinking === true,
    });
  }

  @RequirePermissions('report.view')
  @RequireIdempotency({
    scope: 'assistant.ask-chat',
    receiptVersion: 1,
    execution: 'domain',
  })
  @Post('chat/stream')
  @UseInterceptors(
    FilesInterceptor('anexos', 3, {
      limits: { fileSize: 10 * 1024 * 1024, fields: 5, fieldSize: 4096 },
    }),
  )
  async askChatStream(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AssistantChatDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @UploadedFiles() files?: ChatAttachmentUpload[],
  ) {
    if (!this.chat.streamingAvailable())
      throw new NotFoundException('Streaming indisponível.');
    const branchId = this.requireBranch(user);
    const idempotencyKey = requireIdempotencyKey(
      request.header('idempotency-key'),
    );
    if (idempotencyKey !== dto.clientRequestId)
      throw new BadRequestException(
        'Idempotency-Key deve ser igual ao clientRequestId desta pergunta.',
      );
    const writer = new ChatSseWriter(response);
    try {
      const reply = await this.chat.ask({
        tenantId: user.tenantId,
        branchId,
        subjectId: user.sub,
        question: dto.question,
        conversationId: dto.conversationId,
        brandId: dto.brandId,
        clientRequestId: dto.clientRequestId,
        requestId: dto.clientRequestId,
        idempotencyKey,
        permissions: request.authUser?.permissions ?? [],
        webSearch: dto.webSearch === true,
        deepThinking: dto.deepThinking === true,
        ...(files?.length ? { attachments: files } : {}),
        stream: writer.send,
      });
      writer.send('done', reply);
      writer.end();
    } catch (error) {
      writer.fail(error);
    }
  }

  // O que a conversa pode oferecer a esta conta (pesquisa na web, pensar mais
  // a fundo). So leitura; a pergunta confere de novo no servidor.
  @RequirePermissions('report.view')
  @Get('chat/capabilities')
  chatCapabilities(
    @CurrentUser() user: JwtPayload,
    @Req() request?: AuthenticatedRequest,
  ) {
    return this.chat.capabilities({
      tenantId: user.tenantId,
      branchId: this.requireBranch(user),
      subjectId: user.sub,
      ...(request ? { permissions: request.authUser?.permissions ?? [] } : {}),
    });
  }

  // O que a Sinapse esta fazendo nesta pergunta, ao vivo: so leitura, so do
  // dono da pergunta. A tela consulta enquanto espera a resposta.
  @RequirePermissions('report.view')
  @Get('chat/requests/:requestId/progress')
  chatProgress(
    @CurrentUser() user: JwtPayload,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.chat.progress({
      tenantId: user.tenantId,
      branchId: this.requireBranch(user),
      subjectId: user.sub,
      requestId,
    });
  }

  @RequirePermissions(...COMPARISON_WRITE_PERMISSIONS)
  @RequireReleaseCapability('AI_MODE', AI_MODES_WITH_CONFIRMED_ACTIONS)
  @Post('chat/dish-comparisons/select')
  selectDishComparison(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SelectDishComparisonDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.chatActions.selectDishComparison(
      user,
      request.authUser?.permissions ?? [],
      dto.snapshotToken,
      dto.indice,
    );
  }

  // Acao que a Sinapse preparou no chat: so acontece com este clique, com a
  // permissao de quem clica, na transacao idempotente da rota.
  @RequirePermissions('report.view')
  @RequireReleaseCapability('AI_MODE', AI_MODES_WITH_CONFIRMED_ACTIONS)
  @Post('chat/actions/:id/confirm')
  @UseGuards(ChatActionAccessGuard)
  confirmChatAction(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    this.requireBranch(user);
    return this.chatActions.confirm(
      user,
      request.authUser?.permissions ?? [],
      id,
    );
  }

  @RequirePermissions('report.view')
  @RequireReleaseCapability('AI_MODE', AI_MODES_WITH_CONFIRMED_ACTIONS)
  @Post('chat/actions/:id/cancel')
  @UseGuards(ChatActionAccessGuard)
  cancelChatAction(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    this.requireBranch(user);
    return this.chatActions.cancel(user, id);
  }

  // Histórico das conversas com a Sinapse (perguntas/respostas anteriores).
  @RequirePermissions('report.view')
  @Get('chat/history')
  chatHistory(@CurrentUser() user: JwtPayload) {
    return this.chat.history(user.tenantId, this.requireBranch(user), user.sub);
  }

  @RequirePermissions('report.view')
  @Get('chat/conversations/:id/messages')
  chatMessages(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.chat.messages(
      user.tenantId,
      this.requireBranch(user),
      user.sub,
      id,
    );
  }

  @RequirePermissions('report.view')
  @Get('chat/conversations/:id/summary')
  chatSummary(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.chat.conversationSummary(
      user.tenantId,
      this.requireBranch(user),
      user.sub,
      id,
    );
  }

  @RequirePermissions('report.view', 'settings.manage')
  @Get('chat/conversations/:id/attachments/:ref')
  chatAttachment(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ref') ref: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.chat.readAttachment(
      user.tenantId,
      this.requireBranch(user),
      user.sub,
      request.authUser?.permissions ?? [],
      id,
      ref,
    );
  }

  @RequirePermissions('report.view')
  @Post('chat/conversations/:id/share')
  shareChat(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ShareAssistantChatDto,
  ) {
    return this.chat.share(
      user.tenantId,
      this.requireBranch(user),
      user.sub,
      id,
      dto.targetUserId,
    );
  }

  @RequirePermissions('report.view')
  @Delete('chat/conversations/:id/share/:targetUserId')
  revokeChatShare(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('targetUserId', ParseUUIDPipe) targetUserId: string,
  ) {
    return this.chat.revokeShare(
      user.tenantId,
      this.requireBranch(user),
      user.sub,
      id,
      targetUserId,
    );
  }

  @RequirePermissions('report.view')
  @Delete('chat/requests/:requestId')
  cancelChat(
    @CurrentUser() user: JwtPayload,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    const branchId = this.requireBranch(user);
    return this.chat.cancel({
      tenantId: user.tenantId,
      branchId,
      subjectId: user.sub,
      requestId,
    });
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }
}
