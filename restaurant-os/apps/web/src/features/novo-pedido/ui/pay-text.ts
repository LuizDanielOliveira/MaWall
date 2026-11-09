import type { useNp } from "../np-context";

/*
 * A FRASE DA FORMA DE PAGAMENTO ("Dinheiro · recebe R$ 100", "Cartao na
 * retirada"), a mesma no resumo da sacola, no Conferir e na barra do tablet.
 * Arquivo sem componente (o recarregamento rapido do Vite pede isso).
 * Comentario sem acento (catraca de i18n).
 */
export function payText(np: ReturnType<typeof useNp>): { main: string; sub: string } {
  const { t, draft } = np;
  const pay = draft.payment;
  const total = np.total;
  if (draft.channel === "entrega" && !draft.created) {
    // A porta: o entregador leva o troco (ou a maquininha).
    if (pay.method === "dinheiro") {
      if (pay.cashCents) {
        const change = pay.cashCents - total;
        return {
          main: t("novoPedido.pay.sumDeliveryCash", { amount: np.money(pay.cashCents).replace(/,00$/, "") }),
          sub: change > 0 ? t("novoPedido.pay.sumDeliveryTake", { amount: np.money(change) }) : "",
        };
      }
      return { main: t("novoPedido.pay.sumCashExact"), sub: "" };
    }
    return {
      main:
        pay.method === "cartao"
          ? t("novoPedido.pay.sumDeliveryCard")
          : pay.method === "pix"
            ? t("novoPedido.pay.sumDeliveryPix")
            : t("novoPedido.pay.sumDeliveryVoucher"),
      sub: "",
    };
  }
  if (draft.channel === "retirada" && !draft.created) {
    return {
      main:
        pay.method === "dinheiro"
          ? t("novoPedido.pay.sumPickupCash")
          : pay.method === "cartao"
            ? t("novoPedido.pay.sumPickupCard")
            : pay.method === "pix"
              ? t("novoPedido.pay.sumPickupPix")
              : t("novoPedido.pay.sumPickupVoucher"),
      sub: "",
    };
  }
  if (pay.method === "dinheiro") {
    if (pay.cashCents) {
      return {
        main: t("novoPedido.pay.sumCashGot", { amount: np.money(pay.cashCents).replace(/,00$/, "") }),
        sub: pay.cashCents > total && !np.allowOverpayment ? t("novoPedido.pay.sumCashNoOver", { total: np.money(total) }) : "",
      };
    }
    return { main: t("novoPedido.pay.sumCashExact"), sub: "" };
  }
  if (pay.method === "cartao") {
    return {
      main: pay.cardKind
        ? t("novoPedido.pay.sumCard", { kind: t(pay.cardKind === "DEBIT" ? "novoPedido.pay.debit" : "novoPedido.pay.credit").toLocaleLowerCase() })
        : t("novoPedido.pay.sumCardNoKind"),
      sub: "",
    };
  }
  if (pay.method === "vale") return { main: t("novoPedido.pay.sumVoucher"), sub: "" };
  return { main: t("novoPedido.pay.sumPix"), sub: "" };
}
