import type { PaymentMethod, PublicOrderPaymentIntent } from '@prisma/client';

/**
 * QUANTO O MOTOBOY RECEBE NESTA PORTA — uma definicao, dois leitores.
 *
 * Este modulo existe porque a conta passou a ter DOIS donos. O Portal do
 * Motoboy sempre a leu, para dizer ao entregador quanto cobrar; desde
 * 19/09/2026 o DESPACHO tambem a le, para decidir se aquela porta exige
 * codigo. Deixar a funcao onde ela estava obrigaria `delivery.service` a
 * importar `courier-link.service`, que ja importa `delivery.service` de
 * volta — e a alternativa, reescrever a conta do outro lado, criaria duas
 * verdades sobre dinheiro que divergiriam na primeira mudanca.
 *
 * Mover foi a operacao inteira: nenhuma linha de logica mudou de forma.
 */

/**
 * COMO O CLIENTE VAI PAGAR, na linguagem de quem esta na porta.
 *
 * O vocabulario e o da INTENCAO do pedido publico (`PublicOrderPaymentIntent`)
 * mais `PREPAID`, que e o `paymentStatus` real da entrega ja paga: sao os
 * valores que o sistema grava, nao nomes inventados para a tela. `COURTESY`
 * e cortesia (nada a receber); `UNKNOWN` e a entrega de balcao criada sem
 * forma de pagamento — o motoboy recebe, mas o sistema nao sabe como.
 */
export type CourierStopPaymentMethod =
  | 'PREPAID'
  | 'CASH_ON_DELIVERY'
  | 'CARD_ON_DELIVERY'
  | 'PIX_ON_DELIVERY'
  | 'VOUCHER_ON_DELIVERY'
  | 'COURTESY'
  | 'UNKNOWN';

export type CourierStopPayment = {
  method: CourierStopPaymentMethod;
  /** O troco PROMETIDO ao cliente (dinheiro), congelado no pedido. */
  changeForCents: number | null;
  /** Quanto receber na porta: o que falta da conta, ou o total. Pago = null. */
  totalCents: number | null;
};

/**
 * A forma de pagamento da parada, do que o sistema GRAVOU.
 *
 * Ja pago (`paymentStatus === 'PREPAID'`, intencao online ou do parceiro, ou
 * conta sem saldo) → `PREPAID` e nada a receber. Na porta → a intencao do
 * ticket quando ha ticket (e o troco prometido, so em dinheiro); sem ticket,
 * a forma gravada na entrega. `totalCents` e o que FALTA da conta quando ela
 * existe — o mesmo numero que a baixa cobra sob trava — e o total do pedido
 * quando nao ha conta. Nada aqui e recalculado: e o que a Central mostra.
 */
export function stopPayment(
  row:
    | {
        totalCents: number;
        paymentStatus: string;
        paymentMethod: PaymentMethod | null;
      }
    | undefined,
  ticket:
    | {
        paymentIntent: PublicOrderPaymentIntent | null;
        cashTenderedCents?: number | null;
        cashChangeCents: number | null;
      }
    | undefined,
  bill: { totalCents: number; paidCents: number } | undefined,
): CourierStopPayment {
  if (!row)
    return { method: 'UNKNOWN', changeForCents: null, totalCents: null };
  const remaining = bill
    ? Math.max(0, bill.totalCents - bill.paidCents)
    : row.totalCents;
  const paid =
    row.paymentStatus === 'PREPAID' ||
    ticket?.paymentIntent === 'PIX_ONLINE' ||
    ticket?.paymentIntent === 'CARD_ONLINE' ||
    (bill !== undefined && remaining === 0);
  if (paid)
    return { method: 'PREPAID', changeForCents: null, totalCents: null };
  if (row.paymentMethod === 'COURTESY') {
    return { method: 'COURTESY', changeForCents: null, totalCents: null };
  }
  const method: CourierStopPaymentMethod =
    ticket?.paymentIntent === 'CASH_ON_DELIVERY' ||
    ticket?.paymentIntent === 'CARD_ON_DELIVERY' ||
    ticket?.paymentIntent === 'PIX_ON_DELIVERY' ||
    ticket?.paymentIntent === 'VOUCHER_ON_DELIVERY'
      ? ticket.paymentIntent
      : row.paymentMethod === 'CASH'
        ? 'CASH_ON_DELIVERY'
        : row.paymentMethod === 'CREDIT_MACHINE' ||
            row.paymentMethod === 'DEBIT_MACHINE'
          ? 'CARD_ON_DELIVERY'
          : row.paymentMethod === 'PIX_EXTERNAL'
            ? 'PIX_ON_DELIVERY'
            : row.paymentMethod === 'VOUCHER'
              ? 'VOUCHER_ON_DELIVERY'
              : 'UNKNOWN';
  return {
    method,
    /*
     * "TROCO PARA R$ 100,00" — O VALOR E A NOTA, NAO O TROCO.
     *
     * Este campo estava sendo preenchido com `cashChangeCents`, que e o troco
     * CALCULADO (`tendered - total`, em `payment-intent.ts`). O Portal do
     * Motoboy sempre leu este campo como o valor que o cliente VAI ENTREGAR —
     * esta escrito no proprio contrato dele (`strings.ts`: "`changeFor` e o
     * valor que o cliente vai entregar, nao o troco em si") e fixado no teste
     * (`model.test.ts`: total 8490 com `changeForCents` 10000 imprime "troco
     * para R$ 100,00").
     *
     * O efeito de mandar o numero errado nao era uma frase errada na tela: era
     * frase NENHUMA. O portal so imprime a linha quando o valor e MAIOR que o
     * total (`model.ts`, `paymentLine`), e o troco real quase nunca e — conta
     * de R$ 84,90 com nota de R$ 100 da troco de R$ 15,10, que e menor. A
     * guarda engolia a linha em silencio e o motoboy chegava na porta sem
     * saber que precisava de troco para cem.
     *
     * `cashTenderedCents` e o numero que o cliente digitou, gravado no ticket
     * desde o pedido. O campo opcional mantem compatibilidade com qualquer
     * chamador que ainda nao o traga; nesse caso a linha continua ausente, que
     * e o comportamento de hoje — nunca um numero inventado.
     */
    changeForCents:
      method === 'CASH_ON_DELIVERY'
        ? (ticket?.cashTenderedCents ?? null)
        : null,
    totalCents: remaining,
  };
}
