import { PaymentMethod, PublicOrderPaymentIntent } from '@prisma/client';

/**
 * A forma que a ENTREGA grava em `DeliveryOrder.paymentMethod` a partir da
 * intencao do cliente: o que o entregador recebe na porta. Cartao fica nulo
 * (so o comprovante diz se foi credito ou debito) e o online tambem (nao ha o
 * que receber). O porque inteiro esta em `public-order-inbox.service.ts`,
 * `metodoDeEntrega`, que usa esta mesma regra; o pedido de entrega feito no
 * painel (07/11/2026) tambem.
 *
 * Mora aqui, e nao em `public-store/payment-intent.ts`, porque aquele arquivo
 * e do trilho de pagamento congelado (`payment-rail-freeze.spec.ts`).
 */
export function doorPaymentMethodOf(
  intent: PublicOrderPaymentIntent | null,
): PaymentMethod | null {
  switch (intent) {
    case PublicOrderPaymentIntent.CASH_ON_DELIVERY:
      return PaymentMethod.CASH;
    case PublicOrderPaymentIntent.PIX_ON_DELIVERY:
      return PaymentMethod.PIX_EXTERNAL;
    case PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY:
      return PaymentMethod.VOUCHER;
    default:
      return null;
  }
}
