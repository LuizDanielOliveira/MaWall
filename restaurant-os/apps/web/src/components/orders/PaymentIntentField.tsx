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
}: {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <span>{t("orders.payment.title")}</span>
      <strong>
        <PaymentIntentSummary
          paymentIntent={paymentIntent}
          cashTenderedCents={cashTenderedCents}
        />
      </strong>
    </div>
  );
}
