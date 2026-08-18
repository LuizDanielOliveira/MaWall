import type { HttpRequest } from '../../src/integrations/contracts/integration-adapter';
import { goldenJson } from './golden-fixtures';
import { ScriptedTransport, type ScriptEntry } from './scripted-transport';

/**
 * Fake do PagSeguro (PagBank) construido SOBRE o ScriptedTransport do harness.
 *
 * O PagSeguroClient nao e um IntegrationAdapter de sync — e um client fino da
 * Orders API usado pelo trilho de dinheiro (PaymentCharge). Ainda assim ele
 * fala HTTP pelo MESMO contrato (IntegrationHttpTransport), entao a matriz de
 * falha usa o mesmo vocabulario do harness: fila por rota, `timeout`,
 * `connection-drop` pos-envio, status roteirizado e goldens versionados.
 *
 * As rotas do trilho, na ordem de especificidade exigida pelo
 * ScriptedTransport (fragmento mais especifico primeiro):
 * - `refundCharge`  → POST /charges/{id}/cancel  (fragmento '/cancel')
 * - `captureCharge` → POST /charges/{id}/capture (fragmento '/capture')
 * - `consultOrder`  → GET  /orders/{id}          (fragmento '/orders/')
 * - `createOrder`   → POST /orders               (fragmento '/orders')
 *
 * `createOrder` serve os DOIS trilhos: a cobranca de cartao tambem e um
 * `POST /orders`, e o roteiro e escolhido por URL (nao por metodo nem por
 * corpo). E o `/cancel` serve tanto o estorno quanto o cancelamento de
 * autorizacao (void), que no PagBank sao a mesma rota com semanticas
 * diferentes.
 *
 * Rota sem roteiro fica com fila VAZIA de proposito: uma chamada inesperada
 * rejeita com erro explicito em vez de cair no roteiro da rota vizinha (o
 * fragmento '/orders' tambem casa com '/orders/{id}').
 */
export interface FakePagSeguroScript {
  createOrder?: ScriptEntry[];
  consultOrder?: ScriptEntry[];
  refundCharge?: ScriptEntry[];
  captureCharge?: ScriptEntry[];
}

export class FakePagSeguroTransport extends ScriptedTransport {
  constructor(script: FakePagSeguroScript) {
    super({
      '/cancel': script.refundCharge ?? [],
      '/capture': script.captureCharge ?? [],
      '/orders/': script.consultOrder ?? [],
      '/orders': script.createOrder ?? [],
    });
  }

  /** Chamadas de criacao de pedido — para provar reuso de idempotency key. */
  createOrderCalls(): HttpRequest[] {
    return this.calls.filter(
      (call) => call.method === 'POST' && call.url.endsWith('/orders'),
    );
  }

  /** Chamadas de consulta autoritativa do pedido. */
  consultOrderCalls(): HttpRequest[] {
    return this.calls.filter(
      (call) => call.method === 'GET' && call.url.includes('/orders/'),
    );
  }

  /** Chamadas de estorno — para provar que replay nao repete o provedor. */
  refundCalls(): HttpRequest[] {
    return this.callsTo('/cancel');
  }

  /** Chamadas de captura de autorizacao de cartao. */
  captureCalls(): HttpRequest[] {
    return this.callsTo('/capture');
  }
}

/**
 * Respostas prontas a partir dos goldens de test/fixtures/providers/pagseguro.
 * Sao funcoes (nao constantes) porque cada golden e re-parseado por chamada —
 * o teste pode mutar o corpo sem contaminar o proximo cenario.
 */
export const pagseguroGoldenReplies = {
  /** 201 da Orders API com QR Pix dinamico completo. */
  orderCreated: (): ScriptEntry => ({
    status: 201,
    body: goldenJson('pagseguro', 'order-created.json'),
  }),
  /** Consulta 200 sem nenhuma charge — QR ainda nao pago. */
  orderPending: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'order-pending.json'),
  }),
  /** Consulta 200 com charge PAID — a UNICA prova aceita de pagamento. */
  orderPaid: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'order-paid.json'),
  }),
  /** Consulta 200 com charge DECLINED — tentativa de pagamento recusada. */
  orderDeclined: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'order-declined.json'),
  }),
  /** 200 com HTML de gateway no corpo — payload envenenado. */
  orderPoison: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'order-poison.json'),
  }),
  /** 200 com envelope v2 ({data:{...}}) — schema drift do provedor. */
  orderDrift: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'order-drift.json'),
  }),
  /**
   * Consulta 200 de pedido cujo estorno TOTAL ja foi processado: a charge
   * aparece CANCELED com summary.refunded — e o que a retentativa de um
   * estorno com resposta perdida encontra no provedor.
   */
  orderRefunded: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'order-refunded.json'),
  }),
  /** 201 do cancel/estorno com summary.refunded preenchido. */
  refundAccepted: (): ScriptEntry => ({
    status: 201,
    body: goldenJson('pagseguro', 'refund-accepted.json'),
  }),
  /**
   * 200 de cancel PARCIAL na semantica alternativa plausivel do PagBank: a
   * charge continua PAID e so summary.refunded anda. Ate a homologacao real
   * (BLK-PIX-001) o client aceita AMBAS as formas, sempre validando o valor.
   */
  refundPartialPaid: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'refund-partial-paid.json'),
  }),

  // ── CARTAO ONLINE (BLK-CARD-001: fake e golden, nunca homologacao) ────────

  /** 201 de cobranca de cartao AUTORIZADA e ainda nao capturada (capture=false). */
  cardOrderAuthorized: (): ScriptEntry => ({
    status: 201,
    body: goldenJson('pagseguro', 'card-order-authorized.json'),
  }),
  /** 201 de cobranca de cartao autorizada E capturada na mesma chamada, em 3x. */
  cardOrderPaid: (): ScriptEntry => ({
    status: 201,
    body: goldenJson('pagseguro', 'card-order-paid.json'),
  }),
  /** 201 com charge DECLINED por limite — recusa, que NAO e erro de transporte. */
  cardOrderDeclined: (): ScriptEntry => ({
    status: 201,
    body: goldenJson('pagseguro', 'card-order-declined.json'),
  }),
  /** 201 com charge IN_ANALYSIS — antifraude ainda decidindo (nem pago, nem recusado). */
  cardOrderInAnalysis: (): ScriptEntry => ({
    status: 201,
    body: goldenJson('pagseguro', 'card-order-analysis.json'),
  }),
  /**
   * 201 em que o PROVEDOR vaza o cartao completo no corpo (`card.number`,
   * `security_code` e um `last_digits` com o PAN inteiro).
   *
   * Nao e um payload realista — e o CENARIO ADVERSARIO do escopo PCI: prova
   * que o retrato projetado campo a campo descarta o que nao pode existir, em
   * vez de copiar o objeto do provedor e carregar o vazamento para dentro.
   */
  cardOrderPanLeak: (): ScriptEntry => ({
    status: 201,
    body: goldenJson('pagseguro', 'card-order-pan-leak.json'),
  }),
  /** 200 da captura: a charge autorizada vira PAID com summary.paid preenchido. */
  cardCapturePaid: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'card-capture-paid.json'),
  }),
  /**
   * 200 do cancelamento de AUTORIZACAO (void): charge CANCELED com
   * `summary.paid` e `summary.refunded` em zero — nada foi capturado, entao
   * nao ha dinheiro voltando, so limite liberado.
   */
  cardVoidCanceled: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'card-void-canceled.json'),
  }),
  /** 200 do estorno de cartao JA CAPTURADO — comprovante com refunded cheio. */
  cardRefundAccepted: (): ScriptEntry => ({
    status: 200,
    body: goldenJson('pagseguro', 'card-refund-accepted.json'),
  }),
};

/**
 * Corpo de webhook do PagBank apontando para a cobranca local `referenceId`.
 * O golden guarda o formato real; o teste so troca a referencia — que e a
 * UNICA coisa que o nosso webhook le (anti-spoof por re-consulta).
 */
export function pagseguroWebhookPaidBody(
  referenceId: string,
): Record<string, unknown> {
  const body = goldenJson<Record<string, unknown>>(
    'pagseguro',
    'webhook-charge-paid.json',
  );
  body.reference_id = referenceId;
  return body;
}
