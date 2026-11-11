import type { useNp } from "../np-context";
import { addressOf, deliveryFee, quoteReady } from "../model/entrega";

/** A frase da taxa da entrega pelo estado da cotacao (sacola e Conferir). */
export function feeLabel(np: ReturnType<typeof useNp>): string | null {
  const { t, draft } = np;
  if (draft.channel !== "entrega" || draft.created) return null;
  const fee = deliveryFee(draft);
  const address = addressOf(draft);
  // A taxa do gerente: a que vale, e a cotada ao lado (nunca troca calada).
  if (fee != null && draft.adjust?.fee) {
    return t("novoPedido.totals.feeChanged", { amount: np.money(draft.adjust.fee.feeCents), was: np.money(fee) });
  }
  if (fee != null) return t("novoPedido.totals.fee", { amount: np.money(fee) });
  if (address.quote?.state === "loading") return t("novoPedido.totals.feeLoading");
  if (address.quote?.state === "error") return t("novoPedido.totals.feeRetry");
  if (quoteReady(address)?.out) return t("novoPedido.totals.feeDecide");
  return t("novoPedido.totals.feeNone");
}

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
          ? pay.cashCents && pay.cashCents > total
            ? t("novoPedido.pay.sumPickupCashChange", { amount: np.money(pay.cashCents).replace(/,00$/, "") })
            : t("novoPedido.pay.sumPickupCash")
          : pay.method === "cartao"
            ? t("novoPedido.pay.sumPickupCard")
            : pay.method === "pix"
              ? t("novoPedido.pay.sumPickupPix")
              : t("novoPedido.pay.sumPickupVoucher"),
      sub: "",
    };
  }
  // Balcao com "Cobrar depois" (ou sem a permissao de receber): a forma que
  // vai na comanda (#78).
  if (draft.channel === "balcao" && !draft.created && (pay.mode === "depois" || !np.canReceive)) {
    if (!pay.method) return { main: t("novoPedido.pay.later"), sub: "" };
    if (pay.method === "dinheiro" && pay.cashCents && pay.cashCents > total) {
      return { main: t("novoPedido.pay.sumLaterCashChange", { amount: np.money(pay.cashCents).replace(/,00$/, "") }), sub: "" };
    }
    const word = { dinheiro: "sumLaterCash", cartao: "sumLaterCard", pix: "sumLaterPix", vale: "sumLaterVoucher" }[pay.method];
    return { main: t(`novoPedido.pay.${word}`), sub: "" };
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
