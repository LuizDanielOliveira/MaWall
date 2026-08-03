import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { BackgroundJobsService } from './background-jobs.service';
import type {
  BackgroundJobName,
  BackgroundSourceQueueName,
} from './background-jobs.types';
import {
  DiscardDeadLetterBatchDto,
  RedriveDeadLetterBatchDto,
} from './dto/dead-letter-batch.dto';
import { DiscardDeadLetterDto } from './dto/discard-dead-letter.dto';
import { RedriveDeadLetterDto } from './dto/redrive-dead-letter.dto';

@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform/background-jobs')
export class BackgroundJobsAdminController {
  constructor(private readonly backgroundJobs: BackgroundJobsService) {}

  @Get('dead-letter')
  listDeadLetters(@Query('limit') rawLimit?: string) {
    const parsed = Number(rawLimit ?? 50);
    const limit = Number.isFinite(parsed) ? parsed : 50;
    return this.backgroundJobs.listDeadLetters(limit);
  }

  @Get('dead-letter/:id/preview')
  preview(@Param('id') id: string) {
    return this.backgroundJobs.previewDeadLetterResolution(id);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('dead-letter/:id/redrive')
  redrive(
    @Param('id') id: string,
    @Body() dto: RedriveDeadLetterDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.backgroundJobs.redriveDeadLetter({
      deadLetterJobId: id,
      confirmation: dto.confirmation,
      reason: dto.reason,
      actor: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.sub,
      },
    });
  }

  /**
   * O throttle de cinco por minuto continua valendo — o que muda e a unidade:
   * ele passa a limitar LOTES, nao grupos. Guardas e step-up sao os mesmos da
   * rota unitaria; a autorizacao nao mudou, so a quantidade por requisicao.
   */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('dead-letter/redrive-batch')
  redriveBatch(
    @Body() dto: RedriveDeadLetterBatchDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.backgroundJobs.redriveDeadLetterBatch({
      sourceJobName: dto.sourceJobName as BackgroundJobName | 'unknown',
      sourceQueue: (dto.sourceQueue as BackgroundSourceQueueName) ?? null,
      attempts: dto.attempts ?? null,
      deadLetterJobIds: dto.deadLetterJobIds ?? null,
      limit: dto.limit,
      confirmation: dto.confirmation,
      reason: dto.reason,
      actor: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.sub,
      },
    });
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('dead-letter/discard-batch')
  discardBatch(
    @Body() dto: DiscardDeadLetterBatchDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.backgroundJobs.discardDeadLetterBatch({
      sourceJobName: dto.sourceJobName as BackgroundJobName | 'unknown',
      sourceQueue: (dto.sourceQueue as BackgroundSourceQueueName) ?? null,
      attempts: dto.attempts ?? null,
      deadLetterJobIds: dto.deadLetterJobIds ?? null,
      limit: dto.limit,
      confirmation: dto.confirmation,
      reason: dto.reason,
      category: dto.category,
      actor: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.sub,
      },
    });
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('dead-letter/:id/discard')
  discard(
    @Param('id') id: string,
    @Body() dto: DiscardDeadLetterDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.backgroundJobs.discardDeadLetter({
      deadLetterJobId: id,
      confirmation: dto.confirmation,
      expectedGroupKey: dto.expectedGroupKey,
      expectedScopeRevision: dto.expectedScopeRevision,
      reason: dto.reason,
      category: dto.category,
      actor: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.sub,
      },
    });
  }
}
