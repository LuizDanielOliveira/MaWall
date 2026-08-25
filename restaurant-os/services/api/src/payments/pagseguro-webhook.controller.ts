import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  ServiceUnavailableException,
  Req,
  UnauthorizedException,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PaymentChargesService } from './payment-charges.service';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import {
  PAGSEGURO_AUTHENTICITY_HEADER,
  PagSeguroWebhookAuthenticityPolicy,
} from './pagseguro-webhook-authenticity';

/**
 * O que o controller precisa da requisicao: o corpo ja decodificado (para
 * achar a referencia) e o corpo CRU (para a autenticidade). Tipado assim para
 * os specs chamarem `receive` sem montar um Request do Express.
 */
export type PagSeguroWebhookRequest = Pick<
  RawBodyRequest<{ body: unknown }>,
  'body' | 'rawBody'
>;

/**
 * M3 — webhook público do PagSeguro. ANTI-SPOOF POR CONSTRUÇÃO: o corpo só
 * aponta QUAL cobrança olhar; quem decide "pago" é a re-consulta autenticada
 * ao provedor. Payload forjado no máximo dispara uma consulta inócua.
 *
 * Desde 23/08/2026 tambem AUTENTICA A ORIGEM (fail-closed): sem o header
 * `x-authenticity-token` valido sobre o corpo cru, a chamada e recusada com
 * 401 ANTES de qualquer consulta ao provedor — forjar o webhook deixa de
 * custar uma re-consulta autenticada por chamada.
 *
 * Com a integração habilitada, responde 200 sem revelar estados internos. Sem
 * credencial do provedor a própria superfície permanece default-off (404).
 */
@PublicRoute(
  'Webhook do PagSeguro, que nao possui sessao no sistema. Autentica a origem ' +
    'pelo x-authenticity-token sobre o corpo cru (fail-closed) e nao confia no ' +
    'corpo: o payload so aponta QUAL cobranca olhar e quem decide pago e a ' +
    're-consulta autenticada ao provedor, entao payload forjado nao altera ' +
    'estado financeiro.',
)
@ApiExcludeController()
@NonCookieMutation('provider-callback')
@Controller('payments/webhooks')
export class PagSeguroWebhookController {
  private readonly logger = new Logger(PagSeguroWebhookController.name);

  constructor(
    private readonly charges: PaymentChargesService,
    private readonly authenticity: PagSeguroWebhookAuthenticityPolicy,
  ) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback autenticado pelo x-authenticity-token sobre o corpo cru: default-off, corpo sem autoridade, reconsulta autenticada, claim e deduplicacao.',
  })
  @HttpCode(200)
  @Post('pagseguro')
  async receive(
    @Req() request: PagSeguroWebhookRequest,
    @Headers(PAGSEGURO_AUTHENTICITY_HEADER)
    authenticityToken?: string | string[],
  ): Promise<{ ok: true }> {
    // Default-off tambem na superficie HTTP: sem credencial do provedor a rota
    // nao anuncia uma integracao que nao pode autenticar a reconsulta.
    if (!this.charges.webhookEnabled()) throw new NotFoundException();

    // Origem ANTES de forma: um corpo forjado e malformado e 401, nao 400 —
    // quem nao prova ser o provedor nao recebe diagnostico do parser.
    const verdict = this.authenticity.verify(
      request.rawBody ?? Buffer.alloc(0),
      authenticityToken,
    );
    if (!verdict.ok) {
      this.logger.warn(
        JSON.stringify({
          event: 'pagseguro_webhook_rejected',
          reason: verdict.reason,
        }),
      );
      throw new UnauthorizedException('Webhook nao autenticado.');
    }

    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Corpo do webhook ilegivel.');
    }
    const reference = extractReference(body);
    if (reference) {
      const desfecho = await this.charges.settleFromWebhook(
        reference,
        'pagseguro',
      );
      // Mesma correcao do callback do Mercado Pago, e pelo mesmo motivo: 200
      // sobre uma liquidacao que falhou faz o provedor riscar a notificacao.
      if (desfecho === 'RETRY') {
        throw new ServiceUnavailableException(
          'Falha ao liquidar a cobranca; reenvie a notificacao.',
        );
      }
    }
    return { ok: true };
  }
}

function extractReference(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const direct = firstText(record.reference_id, record.referenceId, record.id);
  if (direct) return direct;
  const data = record.data;
  if (data && typeof data === 'object') {
    const inner = data as Record<string, unknown>;
    return firstText(inner.reference_id, inner.referenceId, inner.id);
  }
  return null;
}

function firstText(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim())
      return value.trim().slice(0, 191);
  }
  return null;
}
