import {
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { IfoodPartnerWebhookService } from './ifood-partner-webhook.service';

/**
 * Headers repassados ao adapter. Lista fechada porque o `authorization`, o
 * `cookie` e a propria assinatura nao tem o que fazer do outro lado — e o que
 * nao atravessa nao pode vazar em log de adapter.
 */
const IFOOD_HEADER_ALLOWLIST = new Set([
  'content-type',
  'user-agent',
  'x-ifood-event-type',
  'x-ifood-delivery-attempt',
]);

@PublicRoute(
  'Webhook do iFood, que chega sem sessao. Autenticado pela assinatura HMAC ' +
    'SHA256 do corpo cru conferida contra o clientSecret da conexao, em ' +
    'comparacao de tempo constante, com teto de tamanho e de taxa. Assinatura ' +
    'ausente, invalida ou conexao desconhecida recebem a mesma recusa 401.',
)
@ApiExcludeController()
@NonCookieMutation('signed-webhook')
@Controller('webhooks/providers')
export class IfoodPartnerWebhookController {
  constructor(private readonly webhooks: IfoodPartnerWebhookService) {}

  /**
   * O parceiro espera 202 em ate 5 segundos e nao reenvia por falta de
   * acknowledgment — o 202 tambem e o sinal que mantem a loja marcada como
   * online. O handler autentica e espera a ingestao provar o receipt duravel;
   * timeout/falha antes dessa prova devolve 503 para redelivery, nunca 202.
   */
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback iFood autentica o corpo cru por HMAC e o pipeline de ingestao deduplica o evento do parceiro.',
  })
  @HttpCode(202)
  @Post('ifood/:publicId')
  receive(
    @Param('publicId') publicId: string,
    @Headers('x-ifood-signature') signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    return this.webhooks.receive({
      publicId,
      // Assinatura ausente segue o mesmo caminho da invalida: quem decide e o
      // verificador do adapter, e ele responde `false` para as duas.
      signature: typeof signature === 'string' ? signature : null,
      headers: ifoodSafeHeaders(request.headers),
      rawBody: request.rawBody ?? Buffer.alloc(0),
      body: request.body,
    });
  }
}

export function ifoodSafeHeaders(headers: Request['headers']) {
  return Object.fromEntries(
    Object.entries(headers)
      .map(([key, value]) => [key.toLowerCase(), value] as const)
      .filter(
        ([key, value]) =>
          IFOOD_HEADER_ALLOWLIST.has(key) && typeof value === 'string',
      )
      .map(([key, value]) => [key, value as string]),
  );
}
