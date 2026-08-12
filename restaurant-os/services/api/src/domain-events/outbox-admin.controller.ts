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
import { RedriveOutboxDeadLetterDto } from './dto/redrive-outbox-dead-letter.dto';
import { OutboxService } from './outbox.service';
import { SkipHttpIdempotency } from './skip-http-idempotency.decorator';

@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform/outbox')
export class OutboxAdminController {
  constructor(private readonly outbox: OutboxService) {}

  @Get('dead-letter')
  listDeadLetters(@Query('limit') rawLimit?: string) {
    const parsed = Number(rawLimit ?? 50);
    return this.outbox.listDeadLetters(Number.isFinite(parsed) ? parsed : 50);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('dead-letter/:id/redrive')
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'OUTBOX_REDRIVE_ENABLED',
    justification:
      'Redrive do outbox permanece fechado ate possuir receipt transacional administrativo.',
  })
  redrive(
    @Param('id') id: string,
    @Body() dto: RedriveOutboxDeadLetterDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.outbox.redriveDeadLetter({
      eventId: id,
      tenantId: dto.tenantId,
      confirmation: dto.confirmation,
      reason: dto.reason,
      actorUserId: user.sub,
    });
  }
}
