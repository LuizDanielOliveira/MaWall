import {
  Body,
  Controller,
  HttpCode,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PaymentChargesService } from './payment-charges.service';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';

/**
 * M3 — webhook público do PagSeguro. ANTI-SPOOF POR CONSTRUÇÃO: o corpo só
 * aponta QUAL cobrança olhar; quem decide "pago" é a re-consulta autenticada
 * ao provedor. Payload forjado no máximo dispara uma consulta inócua.
 * Com a integração habilitada, responde 200 sem revelar estados internos. Sem
 * credencial do provedor a própria superfície permanece default-off (404).
 */
@PublicRoute(
  'Webhook do PagSeguro, que nao possui sessao no sistema. Nao confia no corpo: ' +
    'o payload so aponta QUAL cobranca olhar e quem decide pago e a re-consulta ' +
    'autenticada ao provedor, entao payload forjado nao altera estado financeiro.',
)
@ApiExcludeController()
@NonCookieMutation('provider-callback')
@Controller('payments/webhooks')
export class PagSeguroWebhookController {
  constructor(private readonly charges: PaymentChargesService) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Excecao condicionada equivalente a callback autenticado: default-off, corpo sem autoridade, reconsulta autenticada, claim e deduplicacao.',
  })
  @HttpCode(200)
  @Post('pagseguro')
  async receive(@Body() body: unknown): Promise<{ ok: true }> {
    // Default-off tambem na superficie HTTP: sem credencial do provedor a rota
    // nao anuncia uma integracao que nao pode autenticar a reconsulta.
    if (!this.charges.webhookEnabled()) throw new NotFoundException();
    const reference = extractReference(body);
    if (reference) {
      await this.charges.settleFromWebhook(reference);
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
