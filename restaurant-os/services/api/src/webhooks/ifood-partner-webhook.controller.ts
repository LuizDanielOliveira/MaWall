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
    'comparacao de tempo constante, com allowlist de IPs de origem ANTES do ' +
    'HMAC, teto de tamanho e de taxa. Assinatura ausente, invalida, IP fora ' +
    'da lista ou conexao desconhecida recebem a mesma recusa 401.',
)
@ApiExcludeController()
@NonCookieMutation('signed-webhook')
@Controller('webhooks/providers')
export class IfoodPartnerWebhookController {
  constructor(private readonly webhooks: IfoodPartnerWebhookService) {}

  /**
   * URL UNICA por app (P1-3) — a forma que o Portal do parceiro aceita: um
   * app tem UMA URL HTTPS, e os eventos de todos os merchants dele chegam
   * nela. A conexao dona e resolvida pelo `merchantId` do corpo; a
   * assinatura e conferida contra o clientSecret da(s) conexao(oes) desse
   * merchant.
   *
   * O parceiro espera 202 em ate 2 s e trata o 202 como confirmacao
   * definitiva. O handler autentica e espera so o CLAIM duravel (recibo com
   * o corpo gravado); o processamento corre depois, no scheduler. Falha ou
   * timeout antes do claim devolve 503 para redelivery, nunca 202.
   */
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback iFood autentica o corpo cru por HMAC e o pipeline de ingestao deduplica o evento do parceiro.',
  })
  @HttpCode(202)
  @Post('ifood')
  receiveForApp(
    @Headers('x-ifood-signature') signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    return this.webhooks.receive({
      publicId: null,
      ...ifoodWebhookRequest(signature, request),
    });
  }

  /**
   * Forma antiga, uma URL por conexao (compat com cadastros feitos antes da
   * URL unica). Mesma autenticacao, mesmo pipeline; so a resolucao da
   * conexao muda (pelo publicId da URL em vez do merchantId do corpo).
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
      ...ifoodWebhookRequest(signature, request),
    });
  }
}

function ifoodWebhookRequest(
  signature: string | undefined,
  request: RawBodyRequest<Request>,
) {
  return {
    // Assinatura ausente segue o mesmo caminho da invalida: quem decide e o
    // verificador do adapter, e ele responde `false` para as duas.
    signature: typeof signature === 'string' ? signature : null,
    headers: ifoodSafeHeaders(request.headers),
    rawBody: request.rawBody ?? Buffer.alloc(0),
    body: request.body,
    // `req.ip` ja passou pelo trust proxy do bootstrap: e o IP de origem que
    // a allowlist confere. Ausente (socket sem endereco) vira null e a
    // allowlist ligada recusa.
    ip: typeof request.ip === 'string' ? request.ip : null,
  };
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
