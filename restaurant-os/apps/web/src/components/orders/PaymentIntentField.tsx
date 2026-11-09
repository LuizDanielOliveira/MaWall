import { useTranslation } from "react-i18next";
import type { PublicOrderPaymentIntent } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/*
 * A FORMA DE PAGAMENTO DO PEDIDO FEITO NO PAINEL, no detalhe do pedido.
 *
 * O seletor ("Como o cliente vai pagar?") saiu daqui em 09/11/2026: o "Novo
 * pedido" (`features/novo-pedido`) tem o proprio, e nada mais o importava.
 * Fica a linha "Pagamento" do detalhe, sob demanda com o texto em
 * `ordersEdit` (Pedidos mora a poucos KiB do teto de bytes por rota).
 */

/**
 * A forma no detalhe do pedido: "Dinheiro · troco para R$ 100,00". So existe
 * no pedido do painel; o link e o iFood mostram a deles no cartao de canal.
 */
export function PaymentIntentSummary({
  paymentIntent,
  cashTenderedCents,
}: {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null | undefined;
}) {
  const { t } = useTranslation();
  const method = t(`orders.payment.method.${paymentIntent}`);
  if (paymentIntent !== "CASH_ON_DELIVERY") {
    return <>{t("orders.payment.summary", { method })}</>;
  }
  return (
    <>
      {typeof cashTenderedCents === "number"
        ? t("orders.payment.summaryChange", {
            method,
            tendered: formatCurrency(cashTenderedCents),
          })
        : t("orders.payment.summaryExact", { method })}
    </>
  );
}

/** A linha "Pagamento" do cartao de atendimento no detalhe do pedido. */
export function PaymentIntentDetailRow({
  paymentIntent,
  cashTenderedCents,
  agreed = false,
}: {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null | undefined;
  /**
   * A conta ja recebeu: a forma gravada no pedido e o que foi COMBINADO ao
   * criar, nao o pagamento (que pode ter sido outro, L2-9).
   */
  agreed?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <span>{t(agreed ? "orders.payment.agreed" : "orders.payment.title")}</span>
      <strong>
        <PaymentIntentSummary
          paymentIntent={paymentIntent}
          cashTenderedCents={cashTenderedCents}
        />
      </strong>
    </div>
  );
}

/**
 * O que a conta recebeu, por forma e liquido de estorno ("Recebido: Debito
 * R$ 28,90"), no detalhe do pedido (L2-9). Quem chama ja filtrou os que
 * sobraram acima de zero.
 */
export function BillReceivedLine({
  payments,
}: {
  payments: Array<{ method: string; amountCents: number; reversals?: Array<{ amountCents: number }> }>;
}) {
  const { t } = useTranslation();
  const byMethod = new Map<string, number>();
  for (const payment of payments) {
    const net = payment.amountCents - (payment.reversals ?? []).reduce((sum, reversal) => sum + reversal.amountCents, 0);
    if (net > 0) byMethod.set(payment.method, (byMethod.get(payment.method) ?? 0) + net);
  }
  const list = [...byMethod]
    .map(([method, cents]) =>
      t("orders.payment.receivedPart", {
        method: t(`orders.payment.received.${method}`, { defaultValue: method }),
        amount: formatCurrency(cents),
      }),
    )
    .join(" · ");
  return <span id="order-bill-received">{t("orders.payment.receivedLine", { list })}</span>;
}
