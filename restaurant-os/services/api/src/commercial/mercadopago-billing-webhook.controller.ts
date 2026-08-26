import {
  Controller,
  HttpCode,
  Headers,
  Logger,
  NotFoundException,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import {
  MERCADOPAGO_REQUEST_ID_HEADER,
  MERCADOPAGO_SIGNATURE_HEADER,
  verifyMercadoPagoWebhookAuthenticity,
} from '../payments/mercadopago-webhook-authenticity';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';

/**
 * O AVISO DE QUE A MENSALIDADE FOI PAGA.
 *
 * Sem esta rota, uma cobranca de assinatura em Pix ou boleto so convergia
 * quando o prazo VENCIA e o relogio devolvia a fatura ao lote: o cliente pagava
 * as onze da noite e continuava marcado como devendo ate a cobranca expirar —
 * com a regua de inadimplencia correndo contra ele nesse meio-tempo.
 *
 * SEGREDO PROPRIO, e nao o do Pix. As duas contas do Mercado Pago sao
 * diferentes — uma recebe as vendas do restaurante, a outra recebe a
 * mensalidade do MaWall — e cada uma assina com a sua chave. Reusar
 * `MERCADOPAGO_WEBHOOK_SECRET` aqui produziria 401 constante com o sintoma mais
 * enganoso possivel: parece ataque, e e configuracao.
 *
 * O CORPO NAO TEM AUTORIDADE. Ele so aponta QUAL cobranca reconsultar; quem
 * decide "pago" e `convergePendingCharge`, que reconsulta o provedor pela
 * mesma chave idempotente que emitiu. Um aviso forjado que passasse pela
 * assinatura no maximo provocaria uma consulta inocua.
 *
 * A assinatura e verificada mesmo assim, e por outro motivo que nao o dinheiro:
 * sem ela qualquer um na internet dispara consultas autenticadas ao provedor
 * (custo, rate-limit da conta do MaWall, ruido) e enumera ids por tempo de
 * resposta.
 *
 * `data.id` vem da QUERY STRING, e nao do corpo: o manifesto que o Mercado Pago
 * assina e montado sobre o parametro da URL, e ler o id do corpo produziria uma
 * assinatura que nunca bate.
 */
@PublicRoute(
  'Webhook da assinatura do MaWall no Mercado Pago, que nao possui sessao no ' +
    'sistema. Autentica a origem por HMAC-SHA256 sobre o manifesto ' +
    'id/request-id/ts com segredo proprio da conta que recebe a mensalidade ' +
    '(fail-closed, sem valvula de escape) e nao confia no corpo: o aviso so ' +
    'aponta QUAL cobranca olhar, e quem decide pago e a re-consulta ' +
    'autenticada pela mesma chave idempotente que emitiu a cobranca.',
)
@ApiExcludeController()
@NonCookieMutation('provider-callback')
@Controller('billing/webhooks')
export class MercadoPagoBillingWebhookController {
  private readonly logger = new Logger(
    MercadoPagoBillingWebhookController.name,
  );

  constructor(
    private readonly lifecycle: SubscriptionLifecycleService,
    private readonly config: ConfigService,
  ) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback autenticado por HMAC sobre o manifesto do provedor: corpo sem autoridade, reconsulta pela chave idempotente da cobranca e liquidacao idempotente por externalPaymentId.',
  })
  @HttpCode(200)
  @Post('mercadopago')
  async receive(
    @Query('data.id') resourceId?: string,
    @Query('type') type?: string,
    @Query('topic') topic?: string,
    @Headers(MERCADOPAGO_SIGNATURE_HEADER) signature?: string | string[],
    @Headers(MERCADOPAGO_REQUEST_ID_HEADER) requestId?: string | string[],
  ): Promise<{ ok: true }> {
    const secret = this.config.get<string>(
      'MERCADOPAGO_SAAS_WEBHOOK_SECRET',
      '',
    );
    /*
     * Default-off na SUPERFICIE: sem segredo configurado a rota nem existe.
     * 404 e nao 401 de proposito — uma instalacao que nao cobra mensalidade
     * pelo Mercado Pago nao deve anunciar que teria um webhook dele se
     * estivesse configurada.
     */
    if (!secret) throw new NotFoundException();

    const id = typeof resourceId === 'string' ? resourceId.trim() : '';

    // Origem ANTES de qualquer outra coisa: quem nao prova ser o provedor nao
    // recebe diagnostico, nem sobre formato nem sobre existencia da cobranca.
    const verdict = verifyMercadoPagoWebhookAuthenticity({
      secret,
      signatureHeader: signature,
      requestIdHeader: requestId,
      resourceId: id || null,
    });
    if (!verdict.ok) {
      this.logger.warn(
        JSON.stringify({
          event: 'mercadopago_billing_webhook_rejected',
          reason: verdict.reason,
        }),
      );
      throw new UnauthorizedException('Webhook nao autenticado.');
    }

    /*
     * So `payment` carrega id de cobranca. Os demais assuntos que a mesma URL
     * recebe sao ACEITOS com 200 e ignorados: recusar o que nao interessa
     * criaria uma fila de reentrega perpetua para avisos corretos.
     */
    const assunto = (type ?? topic ?? '').trim();
    if (assunto !== 'payment') return { ok: true };

    /*
     * SEMPRE 200, inclusive quando a convergencia nao acha nada.
     *
     * Aqui a escolha e OPOSTA a do webhook do Pix do salao, e a diferenca vale
     * escrita. La um 5xx e correto porque a liquidacao acontece dentro da
     * requisicao: responder 200 sobre uma falha diria ao provedor "recebi e
     * resolvi", ele riscaria a notificacao, e o pagamento do cliente ficaria
     * sem ninguem para converge-lo.
     *
     * Aqui a rede de baixo e o reconciliador D+1, que varre por conta propria e
     * nao depende de aviso nenhum. Devolver 5xx para um aviso que simplesmente
     * nao e nosso — a conta do MaWall recebe outras coisas — faria o provedor
     * reentregar por horas um evento perfeitamente correto.
     */
    const desfecho = await this.lifecycle.convergePendingCharge(id);
    if (desfecho !== 'NOT_FOUND') {
      this.logger.log(
        JSON.stringify({
          event: 'mercadopago_billing_webhook_converged',
          outcome: desfecho,
        }),
      );
    }
    return { ok: true };
  }
}
