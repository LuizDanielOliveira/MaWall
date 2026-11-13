import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { NINETYNINE_FOOD_SIGNATURE_HEADER } from '../integrations/adapters/ninetynine-food.protocol';
import { NinetyNineFoodWebhookService } from './ninetynine-food-webhook.service';

/** Lista fechada: a assinatura e os cookies nao atravessam para o recibo. */
const HEADER_ALLOWLIST = new Set(['content-type', 'user-agent']);

@PublicRoute(
  'Webhook da 99Food, que chega sem sessao. Autenticado pela assinatura MD5 ' +
    'do corpo cru + segredo do app (header didi-header-sign, formato imposto ' +
    'pelo parceiro), em comparacao de tempo constante, com teto de tamanho e ' +
    'de taxa. Fechado por flag propria e indisponivel em producao.',
)
@ApiExcludeController()
@NonCookieMutation('signed-webhook')
@Controller('webhooks/providers')
export class NinetyNineFoodWebhookController {
  constructor(private readonly webhooks: NinetyNineFoodWebhookService) {}

  /**
   * URL unica do app, cadastrada no portal da 99Food. A loja dona vem do
   * `app_shop_id` do corpo.
   *
   * 200 com `{"errno":0,"errmsg":"ok"}` e o unico ack que ela aceita; qualquer
   * outra resposta a faz reenviar. O handler espera so o claim duravel do
   * recibo — o processamento corre depois, no scheduler.
   */
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback 99Food autentica o corpo cru por assinatura e o pipeline de ingestao deduplica o evento pelo recibo.',
  })
  @HttpCode(200)
  @Post('99food')
  receive(
    @Headers(NINETYNINE_FOOD_SIGNATURE_HEADER) signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    return this.webhooks.receive({
      signature: typeof signature === 'string' ? signature : null,
      headers: safeHeaders(request.headers),
      rawBody: request.rawBody ?? Buffer.alloc(0),
    });
  }
}

function safeHeaders(headers: Request['headers']) {
  return Object.fromEntries(
    Object.entries(headers)
      .map(([key, value]) => [key.toLowerCase(), value] as const)
      .filter(
        ([key, value]) =>
          HEADER_ALLOWLIST.has(key) && typeof value === 'string',
      )
      .map(([key, value]) => [key, value as string]),
  );
}
