import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { AssistantService } from './reasoning/assistant.service';
import { FeedbackService } from './feedback/feedback.service';
import { LearningService } from './learning/learning.service';
import { AiFeedbackDto } from './dto/ai-feedback.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('assistant')
export class AiController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly feedback: FeedbackService,
    private readonly learning: LearningService,
  ) {}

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

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }
}
