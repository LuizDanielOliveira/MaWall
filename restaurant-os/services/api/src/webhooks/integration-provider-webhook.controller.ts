import {
  Controller,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { IntegrationProviderWebhookService } from './integration-provider-webhook.service';

@PublicRoute(
  'Webhook de provedor externo, que nao possui sessao. Autenticado pela assinatura ' +
    'HMAC do corpo cru conferida contra o segredo da conexao, com janela de timestamp ' +
    'e deduplicacao por x-provider-event-id.',
)
@ApiExcludeController()
@NonCookieMutation('signed-webhook')
@Controller('integrations/v1/providers')
export class IntegrationProviderWebhookController {
  constructor(private readonly webhooks: IntegrationProviderWebhookService) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback externo autentica corpo cru por HMAC, limita timestamp e deduplica pelo x-provider-event-id.',
  })
  @HttpCode(202)
  @Post(':provider/connections/:publicId/events')
  receive(
    @Param('provider') provider: string,
    @Param('publicId') publicId: string,
    @Headers('x-provider-event-id') providerEventId: string | undefined,
    @Headers('x-restaurant-os-timestamp') timestamp: string | undefined,
    @Headers('x-restaurant-os-signature') signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    const rawBody = request.rawBody;
    if (!providerEventId || !timestamp || !signature || !rawBody) {
      // Não diferencia header ausente de assinatura incorreta.
      return this.webhooks.receive({
        provider,
        publicId,
        providerEventId: providerEventId ?? '',
        timestamp: timestamp ?? '',
        signature: signature ?? '',
        headers: safeHeaders(request.headers),
        rawBody: rawBody ?? Buffer.alloc(0),
        body: request.body,
      });
    }
    return this.webhooks.receive({
      provider,
      publicId,
      providerEventId,
      timestamp,
      signature,
      headers: safeHeaders(request.headers),
      rawBody,
      body: request.body,
    });
  }
}

@ApiExcludeController()
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@Controller('integrations/connections')
export class IntegrationWebhookManagementController {
  constructor(private readonly webhooks: IntegrationProviderWebhookService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A rotacao retorna segredo HMAC exibido uma unica vez e requer armazenamento cifrado especializado.',
  })
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Post(':publicId/webhook-secret/rotate')
  rotate(@CurrentUser() user: JwtPayload, @Param('publicId') publicId: string) {
    return this.webhooks.rotateSecret(user, publicId);
  }
}

const ADAPTER_HEADER_ALLOWLIST = new Set([
  'content-type',
  'user-agent',
  'x-provider-event-type',
  'x-provider-resource-type',
  'x-provider-delivery-attempt',
]);

export function safeHeaders(headers: Request['headers']) {
  return Object.fromEntries(
    Object.entries(headers)
      .map(([key, value]) => [key.toLowerCase(), value] as const)
      .filter(
        ([key, value]) =>
          ADAPTER_HEADER_ALLOWLIST.has(key) && typeof value === 'string',
      )
      .map(([key, value]) => [key, value as string]),
  );
}
