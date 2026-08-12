import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PaymentChargesService } from './payment-charges.service';

/**
 * M3 — webhook público do PagSeguro. ANTI-SPOOF POR CONSTRUÇÃO: o corpo só
 * aponta QUAL cobrança olhar; quem decide "pago" é a re-consulta autenticada
 * ao provedor. Payload forjado no máximo dispara uma consulta inócua.
 * Responde 200 sempre — provedor não distingue nossos estados internos.
 */
@PublicRoute(
  'Webhook do PagSeguro, que nao possui sessao no sistema. Nao confia no corpo: ' +
    'o payload so aponta QUAL cobranca olhar e quem decide pago e a re-consulta ' +
    'autenticada ao provedor, entao payload forjado nao altera estado financeiro.',
)
@ApiExcludeController()
@Controller('payments/webhooks')
export class PagSeguroWebhookController {
  constructor(private readonly charges: PaymentChargesService) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback nao confia no payload: reconsulta o provedor autenticado e o settlement possui claim e deduplicacao.',
  })
  @HttpCode(200)
  @Post('pagseguro')
  async receive(@Body() body: unknown): Promise<{ ok: true }> {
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
