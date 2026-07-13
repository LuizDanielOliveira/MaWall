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
}
