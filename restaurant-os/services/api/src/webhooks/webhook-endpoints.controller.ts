import {
  Body,
  Controller,
  Get,
  Header,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  isCursorRequest,
  OpaqueCursorCodec,
} from '../common/pagination/cursor-page';
import {
  CreateWebhookEndpointDto,
  ListWebhookDeliveriesQueryDto,
  UpdateWebhookEndpointDto,
} from './dto/webhook-endpoint.dto';
import { WebhookDeliveryService } from './webhook-delivery.service';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';

@RequireTransactionalMutations('webhook-endpoint')
@ApiExcludeController()
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@Controller('webhook-endpoints')
export class WebhookEndpointsController {
  constructor(
    private readonly webhooks: WebhookDeliveryService,
    @Optional() private readonly cursors?: OpaqueCursorCodec,
  ) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.webhooks.list(user);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(StepUpGuard, ReleaseCapabilityGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A resposta revela o segredo de assinatura uma unica vez e nao pode ser persistida em receipt comum.',
  })
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateWebhookEndpointDto,
  ) {
    return this.webhooks.create(user, dto);
  }

  @Get(':id/deliveries')
  async listDeliveries(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListWebhookDeliveriesQueryDto,
  ) {
    if (!isCursorRequest(query)) {
      return this.webhooks.listDeliveries(user, id, query);
    }
    const cursors = this.cursorCodec();
    const request = cursors.prepare(query, {
      tenantId: user.tenantId,
      branchId: user.branchId,
      resource: 'webhook-deliveries',
      connectionId: id,
      filters: { status: query.status ?? null },
    });
    const rows = await this.webhooks.listDeliveriesPage(
      user,
      id,
      query,
      request,
    );
    return cursors.page(rows, request, ({ createdAt, id: deliveryId }) => ({
      createdAt,
      id: deliveryId,
    }));
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(StepUpGuard, ReleaseCapabilityGuard)
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWebhookEndpointDto,
  ) {
    return this.webhooks.update(user, id, dto);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(StepUpGuard, ReleaseCapabilityGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A rotacao devolve novo segredo de assinatura one-time e exige receipt cifrado especializado.',
  })
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Post(':id/signing-secret/rotate')
  rotateSigningSecret(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.webhooks.rotateSigningSecret(user, id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(StepUpGuard, ReleaseCapabilityGuard)
  @Post('deliveries/:id/replay')
  replay(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.webhooks.replay(user, id);
  }

  private cursorCodec() {
    if (!this.cursors) {
      throw new ServiceUnavailableException({
        code: 'CURSOR_CODEC_UNAVAILABLE',
        message: 'Paginacao por cursor indisponivel.',
      });
    }
    return this.cursors;
  }
}
