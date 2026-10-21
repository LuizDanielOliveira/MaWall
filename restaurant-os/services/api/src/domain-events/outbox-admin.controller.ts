import {
  Body,
  Controller,
  Get,
  Headers,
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
import {
  DisposeOutboxNotificationsDto,
  PreviewOutboxNotificationsDto,
} from './dto/dispose-outbox-notifications.dto';
import { OutboxNotificationDispositionService } from './outbox-notification-disposition.service';
import { RequireIdempotency } from './require-idempotency.decorator';
import { requireIdempotencyKey } from './idempotency-key';

@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform/outbox')
export class OutboxAdminController {
  constructor(
    private readonly outbox: OutboxService,
    private readonly dispositions: OutboxNotificationDispositionService,
  ) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('notifications/preview')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Preview restrito aos IDs exatos; transacao somente de leitura sem qualquer publicacao ou disposicao.',
  })
  previewNotifications(@Body() dto: PreviewOutboxNotificationsDto) {
    return this.dispositions.preview(dto);
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('notifications/dispose')
  @RequireIdempotency({
    scope: 'outbox.notification-disposition',
    execution: 'domain',
  })
  disposeNotifications(
    @Body() dto: DisposeOutboxNotificationsDto,
    @CurrentUser() user: JwtPayload,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.dispositions.apply(dto, user.sub, requireIdempotencyKey(key));
  }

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
