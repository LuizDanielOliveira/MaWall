import {
  Body,
  Controller,
  HttpCode,
  Headers,
  Logger,
  NotFoundException,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import {
  MERCADOPAGO_REQUEST_ID_HEADER,
  MERCADOPAGO_SIGNATURE_HEADER,
  MercadoPagoWebhookAuthenticityPolicy,
} from './mercadopago-webhook-authenticity';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import { PaymentChargesService } from './payment-charges.service';

/**
 * OS NOMES DO TOPICO DE CHARGEBACKS (02/09/2026).
 *
 * `topic_chargebacks_wh` e o valor que o provedor envia em `type`; `chargebacks`
 * e o nome que o painel dele mostra ao marcar o topico, e entra por seguranca —
 * ler os dois custa nada e errar o nome custaria o aviso inteiro, em silencio.
 * O aviso traz o id do CHARGEBACK em `data.id`, nao o do pagamento.
 */
const ASSUNTOS_DE_CHARGEBACK: ReadonlySet<string> = new Set([
  'topic_chargebacks_wh',
  'chargebacks',
]);

/**
 * A CONTA QUE O CORPO APONTA — e so isso que o corpo pode fazer.
 *
 * O aviso de chargeback nao carrega o id do pagamento, e a cobranca so e
 * encontravel por ele. A consulta que traduz chargeback em pagamento e
 * autenticada com a credencial DA FILIAL, entao e preciso saber QUAL filial:
 * `user_id` e o `collector_id` do lojista, o mesmo numero gravado em
 * `PaymentProviderAccount.externalAccountRef` no vinculo.
 *
 * Isso NAO da autoridade ao corpo. Ele escolhe a quem perguntar; quem responde
 * e o provedor, com a credencial daquela conta, e a cobranca so muda pela
 * reconsulta do PAGAMENTO. Um `user_id` forjado no maximo provoca uma consulta
 * inocua na conta apontada (404, ou um chargeback que existe de verdade).
 *
 * Tratado como OPCIONAL: sem ele nao ha a quem perguntar, e o aviso e aceito
 * com 200 como no-op — o topico `payment` cobre a mesma mudanca de status.
 */
function contaApontadaPeloCorpo(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const valor = (body as Record<string, unknown>).user_id;
  if (typeof valor === 'number' && Number.isSafeInteger(valor) && valor > 0) {
    return String(valor);
  }
  if (typeof valor === 'string' && /^[0-9]{1,32}$/.test(valor.trim())) {
    return valor.trim();
  }
  return null;
}

/**
 * WEBHOOK DO MERCADO PAGO.
 *
 * O corpo nao tem autoridade nenhuma — nem sobre "pago", nem sobre valor, nem
 * sobre quem recebeu. Ele so aponta QUAL cobranca reconsultar; quem decide e a
 * consulta autenticada ao provedor, feita com a credencial DA FILIAL dona da
 * cobranca. Um aviso forjado que passasse pela assinatura no maximo provocaria
 * uma consulta inocua.
 *
 * A assinatura e verificada mesmo assim, e por um motivo diferente do dinheiro:
 * sem ela, qualquer um na internet dispara consultas autenticadas ao provedor
 * (custo, rate-limit da conta do LOJISTA, ruido de log) e enumera ids por tempo
 * de resposta.
 *
 * Repare que o `data.id` vem da QUERY STRING e nao do corpo. Nao e preferencia:
 * o manifesto que o Mercado Pago assina e montado sobre o parametro da URL, e
 * ler o id do corpo produziria uma assinatura que nunca bate — com o sintoma
 * mais enganoso possivel, um 401 constante que parece ataque e e erro de
 * montagem. `readMercadoPagoWebhookVerdicts` existe para distinguir os dois.
 */
@PublicRoute(
  'Webhook do Mercado Pago, que nao possui sessao no sistema. Autentica a ' +
    'origem por HMAC-SHA256 sobre o manifesto id/request-id/ts (fail-closed, ' +
    'sem valvula de escape) e nao confia no corpo: o aviso so aponta QUAL ' +
    'cobranca olhar e quem decide pago e a re-consulta autenticada com a ' +
    'credencial da filial, entao aviso forjado nao altera estado financeiro.',
)
@ApiExcludeController()
@NonCookieMutation('provider-callback')
@Controller('payments/webhooks')
export class MercadoPagoWebhookController {
  private readonly logger = new Logger(MercadoPagoWebhookController.name);

  constructor(
    private readonly charges: PaymentChargesService,
    private readonly authenticity: MercadoPagoWebhookAuthenticityPolicy,
    private readonly config: ConfigService,
  ) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback autenticado por HMAC sobre o manifesto do provedor: corpo sem autoridade, reconsulta autenticada por filial e liquidacao idempotente.',
  })
  @HttpCode(200)
  @Post('mercadopago')
  async receive(
    @Query('data.id') resourceId?: string,
    @Query('type') type?: string,
    @Query('topic') topic?: string,
    @Headers(MERCADOPAGO_SIGNATURE_HEADER) signature?: string | string[],
    @Headers(MERCADOPAGO_REQUEST_ID_HEADER) requestId?: string | string[],
    // Lido SO para o topico de chargebacks, e so o `user_id`. Ver
    // `contaApontadaPeloCorpo`: o corpo escolhe a quem perguntar, nunca decide.
    @Body() body?: unknown,
  ): Promise<{ ok: true }> {
    /*
     * Default-off na SUPERFICIE: sem segredo configurado a rota nem existe.
     * 404 e nao 401 de proposito — uma instalacao que nao usa Mercado Pago nao
     * deve anunciar que teria um webhook dele se estivesse configurada.
     */
    if (!this.config.get<string>('MERCADOPAGO_WEBHOOK_SECRET', '')) {
      throw new NotFoundException();
    }

    const id = typeof resourceId === 'string' ? resourceId.trim() : '';

    /*
     * SEM `data.id` NAO HA O QUE AUTENTICAR NEM O QUE FAZER — e a resposta
     * certa e 200, nao 401.
     *
     * As formas LEGADAS do provedor (IPN: `topic=merchant_order&id=...`,
     * `topic=payment&id=...`) nao carregam o manifesto assinado, porque ele e
     * montado sobre `data.id` — entao a recusa nunca vira "assinatura
     * corrigida" do outro lado: vira reentrega por horas (o primeiro Pix real,
     * 27/08 20:02, rendeu 4 reentregas rejeitadas em 401 enquanto o pagamento
     * ja estava liquidado pela forma nova). Aceitar com 200 e um no-op
     * honesto: nenhum estado muda, nenhuma consulta ao provedor acontece e
     * nada fica enumeravel — o corpo nunca teve autoridade mesmo. A
     * liquidacao nao perde nada: a forma nova (com manifesto) segue
     * autenticada e processada abaixo, e a varredura de 5 min cobre callback
     * perdido.
     */
    if (!id) {
      const assuntoLegado = (type ?? topic ?? '').trim().slice(0, 32);
      this.logger.warn(
        JSON.stringify({
          event: 'mercadopago_webhook_ignored',
          reason: assuntoLegado
            ? `NO_RESOURCE_ID ${assuntoLegado}`
            : 'NO_RESOURCE_ID',
        }),
      );
      return { ok: true };
    }

    // Origem ANTES de qualquer outra coisa: quem nao prova ser o provedor nao
    // recebe diagnostico, nem sobre formato nem sobre existencia da cobranca.
    const verdict = this.authenticity.verify({
      signatureHeader: signature,
      requestIdHeader: requestId,
      resourceId: id || null,
    });
    if (!verdict.ok) {
      this.logger.warn(
        JSON.stringify({
          event: 'mercadopago_webhook_rejected',
          reason: verdict.reason,
        }),
      );
      throw new UnauthorizedException('Webhook nao autenticado.');
    }

    /*
     * O Mercado Pago manda varios assuntos pela mesma URL — `payment`,
     * `merchant_order`, `mp-connect` (vinculo autorizado/revogado),
     * `topic_chargebacks_wh` e outros que o painel permitir marcar. `payment`
     * carrega id de cobranca e o de chargebacks carrega id de chargeback (ver
     * abaixo); os demais sao ACEITOS com 200 e ignorados.
     *
     * 200 e nao 400 porque o provedor trata resposta de erro como falha de
     * entrega e reentrega por horas: recusar o que nao interessa criaria uma
     * fila de reentrega perpetua para avisos que estao perfeitamente corretos.
     * O campo veio como `type` na notificacao nova e `topic` na legada, e nos
     * lemos os dois porque a conta pode ter as duas marcadas no painel.
     */
    const assunto = (type ?? topic ?? '').trim();

    /*
     * O TOPICO DE CHARGEBACKS (02/09/2026) entra pela mesma porta, com a mesma
     * doutrina: o id que chega e do chargeback, a credencial e da conta que o
     * corpo aponta, e o estado so muda pela reconsulta autenticada do
     * PAGAMENTO — `settleFromChargebackNotice` traduz um no outro e entrega ao
     * mesmo caminho do topico `payment`. `RETRY` vira 5xx pelo mesmo motivo de
     * sempre: um aviso de dinheiro saindo que morre em 200 nao volta mais.
     */
    if (ASSUNTOS_DE_CHARGEBACK.has(assunto)) {
      const conta = contaApontadaPeloCorpo(body);
      if (!conta) {
        this.logger.warn(
          JSON.stringify({
            event: 'mercadopago_webhook_ignored',
            reason: 'CHARGEBACK_WITHOUT_ACCOUNT_HINT',
          }),
        );
        return { ok: true };
      }
      const desfecho = await this.charges.settleFromChargebackNotice(
        id,
        MERCADOPAGO_PROVIDER,
        conta,
      );
      if (desfecho === 'RETRY') {
        throw new ServiceUnavailableException(
          'Falha ao convergir o chargeback; reenvie a notificacao.',
        );
      }
      return { ok: true };
    }

    if (assunto === 'order') {
      const outcome = await this.charges.settleFromTerminalOrderNotice(
        id,
        contaApontadaPeloCorpo(body),
      );
      if (outcome === 'RETRY')
        throw new ServiceUnavailableException(
          'Falha ao conferir a order; reenvie a notificacao.',
        );
      return { ok: true };
    }

    if (assunto !== 'payment') return { ok: true };

    const desfecho = await this.charges.settleFromWebhook(
      id,
      MERCADOPAGO_PROVIDER,
    );
    /*
     * 5xx quando a liquidacao falhou — e nao 200 com log.
     *
     * Responder 200 diz ao provedor "recebi e resolvi", e ele risca a
     * notificacao. Se a liquidacao tinha falhado, o aviso morre ali e o
     * pagamento do cliente fica sem ninguem para converge-lo. Ver o porque
     * inteiro em `settleFromWebhook`.
     */
    if (desfecho === 'RETRY') {
      throw new ServiceUnavailableException(
        'Falha ao liquidar a cobranca; reenvie a notificacao.',
      );
    }
    return { ok: true };
  }
}
