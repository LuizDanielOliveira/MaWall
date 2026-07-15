import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  CreateWebhookEndpointDto,
  ListWebhookDeliveriesQueryDto,
  UpdateWebhookEndpointDto,
} from './dto/webhook-endpoint.dto';
import { WebhookDeliveryService } from './webhook-delivery.service';

@ApiExcludeController()
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@Controller('webhook-endpoints')
export class WebhookEndpointsController {
  constructor(private readonly webhooks: WebhookDeliveryService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.webhooks.list(user);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency()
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
  listDeliveries(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListWebhookDeliveriesQueryDto,
  ) {
    return this.webhooks.listDeliveries(user, id, query);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWebhookEndpointDto,
  ) {
    return this.webhooks.update(user, id, dto);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency()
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
  @UseGuards(StepUpGuard)
  @Post('deliveries/:id/replay')
  replay(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.webhooks.replay(user, id);
  }
}
