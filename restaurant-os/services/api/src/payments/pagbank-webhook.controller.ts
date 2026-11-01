import {
  Body,
  Controller,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import { PAGBANK_PROVIDER } from './pagbank-account.client';
import { PaymentChargesService } from './payment-charges.service';

/**
 * O SEGREDO DO CAMINHO — o ultimo segmento de `PAGBANK_WEBHOOK_URL`.
 *
 * A documentacao do Connect nao diz qual token assina o `x-authenticity-token`
 * de um pedido criado com o token do LOJISTA, e um verificador escrito contra o
 * token errado recusaria todo aviso legitimo em silencio. Entao a origem e
 * provada pelo caminho: so quem leu a URL que NOS declaramos no pedido sabe o
 * segmento. E o aviso continua sem autoridade nenhuma: ele so aponta qual
 * cobranca reconsultar, com o token da conta que a recebeu.
 */
export function segredoDoCaminho(url: string): string {
  try {
    const partes = new URL(url).pathname.split('/').filter(Boolean);
    const ultimo = partes[partes.length - 1] ?? '';
    return /^[A-Za-z0-9_-]{24,128}$/.test(ultimo) ? ultimo : '';
  } catch {
    return '';
  }
}

function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function referenciaDoAviso(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const corpo = body as Record<string, unknown>;
  for (const valor of [corpo.id, corpo.reference_id]) {
    if (
      typeof valor === 'string' &&
      /^[A-Za-z0-9_-]{1,191}$/.test(valor.trim())
    ) {
      return valor.trim();
    }
  }
  return null;
}

@PublicRoute(
  'Webhook do PagBank para pedidos das contas vinculadas por Connect. Nao ha ' +
    'sessao; a origem e provada pelo segredo no caminho da URL declarada por nos ' +
    'em cada pedido (token de rota, comparacao em tempo constante) e o corpo nao ' +
    'tem autoridade: quem decide pago e a re-consulta autenticada com o token da ' +
    'conta que recebeu, entao aviso forjado nao altera estado financeiro.',
)
@ApiExcludeController()
@NonCookieMutation('provider-callback')
@Controller('payments/webhooks')
export class PagBankWebhookController {
  private readonly logger = new Logger(PagBankWebhookController.name);

  constructor(
    private readonly charges: PaymentChargesService,
    private readonly config: ConfigService,
  ) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback provado pelo segredo do caminho: corpo sem autoridade, reconsulta autenticada com o token da conta que recebeu e liquidacao idempotente.',
  })
  @HttpCode(200)
  @Post('pagbank/:segredo')
  async receive(
    @Param('segredo') segredo: string,
    @Body() body?: unknown,
  ): Promise<{ ok: true }> {
    const esperado = segredoDoCaminho(
      this.config.get<string>('PAGBANK_WEBHOOK_URL', '') ?? '',
    );
    if (!esperado || !iguais(segredo ?? '', esperado)) {
      throw new NotFoundException();
    }
    const referencia = referenciaDoAviso(body);
    if (!referencia) {
      this.logger.warn(
        JSON.stringify({
          event: 'pagbank_webhook_ignored',
          reason: 'NO_ORDER_ID',
        }),
      );
      return { ok: true };
    }
    const desfecho = await this.charges.settleFromWebhook(
      referencia,
      PAGBANK_PROVIDER,
    );
    if (desfecho === 'RETRY') {
      throw new ServiceUnavailableException(
        'Falha ao liquidar a cobranca; reenvie a notificacao.',
      );
    }
    return { ok: true };
  }
}
