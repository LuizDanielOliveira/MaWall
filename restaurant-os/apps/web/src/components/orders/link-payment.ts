import type { OrderLinkPayment, PublicOrderPaymentIntent } from "../../lib/api";

/*
 * COMO O PEDIDO DO LINK FOI PAGO, NA TELA (Onda 2, PR S2, 12/11/2026).
 *
 * Uma regra so para os dois lugares que carimbam o papel do pedido da loja
 * online: a comanda do pedido ja aceito (`OrderDetailPanel`) e o ticket que
 * ainda espera aceite (`StorefrontTicketSheet`). Puro: sem React, sem
 * catalogo, sem formatador; quem chama passa o `t` e o dinheiro formatado.
 *
 * O dado vem do servidor (contrato do S2, secao 0): `onlinePaid` diz se o
 * provedor CONFIRMOU o dinheiro do link, e NAO que a conta esta quitada. Por
 * isso "PAGO NO LINK" sem ressalva exige as duas coisas: dinheiro confirmado
 * e conta sem saldo. Um "pago" falso faz o entregador nao cobrar.
 */

export type LinkPayMethod = "CASH" | "CARD" | "PIX" | "VOUCHER";

const METHOD_OF: Record<PublicOrderPaymentIntent, LinkPayMethod> = {
  CASH_ON_DELIVERY: "CASH",
  CARD_ON_DELIVERY: "CARD",
  PIX_ON_DELIVERY: "PIX",
  VOUCHER_ON_DELIVERY: "VOUCHER",
  PIX_ONLINE: "PIX",
  CARD_ONLINE: "CARD",
};

/** Pix ou cartao pagos pelo proprio link (e nao na porta). */
export function isOnlineIntent(intent: PublicOrderPaymentIntent): boolean {
  return intent === "PIX_ONLINE" || intent === "CARD_ONLINE";
}

/**
 * O carimbo da comanda do pedido aceito. `null` = o de hoje (a situacao da
 * conta, ou o CANCELADO).
 */
export type OrderLinkStamp =
  /** Dinheiro confirmado e conta quitada. */
  | { kind: "PAID_LINK"; method: LinkPayMethod }
  /** Dinheiro confirmado, conta ainda com saldo: conferir no caixa. */
  | { kind: "PAID_UNSETTLED"; method: LinkPayMethod }
  /** Forma online sem dinheiro confirmado: carimbo da conta + a ressalva. */
  | { kind: "ONLINE_PENDING"; method: LinkPayMethod }
  /** Forma da porta com saldo: cobrar o que falta, com o troco. */
  | {
      kind: "COLLECT";
      method: LinkPayMethod;
      dueCents: number;
      pickup: boolean;
      tenderedCents: number | null;
      changeCents: number | null;
    };

export function orderLinkPaymentStamp(input: {
  /** Ausente (API antiga) vale como nulo. */
  linkPayment: OrderLinkPayment | null | undefined;
  bill: { totalCents: number; paidCents: number } | null | undefined;
  cancelled: boolean;
  channel: string | null | undefined;
}): OrderLinkStamp | null {
  const { linkPayment, bill } = input;
  // 1. O CANCELADO que ja existe vence.
  if (input.cancelled) return null;
  // 2. Sem o dado: tudo como hoje.
  if (!linkPayment) return null;
  const method = METHOD_OF[linkPayment.paymentIntent];
  if (!method) return null;
  const dueCents = bill ? Math.max(0, bill.totalCents - bill.paidCents) : null;

  if (isOnlineIntent(linkPayment.paymentIntent)) {
    if (linkPayment.onlinePaid === true) {
      // 3. Confirmado e quitado. 4. Confirmado com saldo (ou sem conta lida):
      // nunca "COBRAR" -- o dinheiro ja esta no provedor.
      return dueCents === 0
        ? { kind: "PAID_LINK", method }
        : { kind: "PAID_UNSETTLED", method };
    }
    // 5. Online sem dinheiro confirmado: nao dizer "pago".
    if (linkPayment.onlinePaid === false) {
      return { kind: "ONLINE_PENDING", method };
    }
    // `null` numa forma online nao existe no contrato: o de hoje.
    return null;
  }

  // 6. Forma da porta com saldo: cobrar o que FALTA, com o troco sobre isso
  // (a regra da via impressa). 7. Sem saldo, ou sem conta: o de hoje.
  if (dueCents === null || dueCents <= 0) return null;
  const tendered =
    method === "CASH" && typeof linkPayment.cashTenderedCents === "number"
      ? linkPayment.cashTenderedCents
      : null;
  return {
    kind: "COLLECT",
    method,
    dueCents,
    pickup: input.channel === "TAKEAWAY",
    tenderedCents: tendered,
    changeCents: tendered !== null && tendered > dueCents ? tendered - dueCents : null,
  };
}

/** O carimbo do ticket que ainda espera aceite. `null` = sem forma, sem carimbo. */
export type TicketLinkStamp =
  | { kind: "PAID_LINK" }
  /** Forma online e o dinheiro ainda nao caiu. */
  | { kind: "ONLINE_PENDING" }
  | { kind: "COLLECT" };

export function ticketLinkPaymentStamp(ticket: {
  paymentIntent?: PublicOrderPaymentIntent | null;
  /** Ausente (API antiga) = como hoje. */
  onlinePaid?: boolean | null;
}): TicketLinkStamp | null {
  if (!ticket.paymentIntent) return null;
  if (!isOnlineIntent(ticket.paymentIntent)) return { kind: "COLLECT" };
  return ticket.onlinePaid === false
    ? { kind: "ONLINE_PENDING" }
    : { kind: "PAID_LINK" };
}

/*
 * OS TEXTOS. Chaves LITERAIS, todas na parte da rota de Pedidos
 * (`parts/*.ordersQueue.ts`): o carimbo nao espera pedaco sob demanda.
 */
const METHOD_LABEL: Record<LinkPayMethod, string> = {
  CASH: "orders.linkPay.method.cash",
  CARD: "orders.linkPay.method.card",
  PIX: "orders.linkPay.method.pix",
  VOUCHER: "orders.linkPay.method.voucher",
};

type Translate = (key: string, options?: Record<string, unknown>) => string;

export type OrderLinkStampText = {
  /** `null` = o carimbo da situacao da conta, como hoje. */
  stamp: string | null;
  tone: "success" | "warning" | "danger";
  note: string;
};

export function orderLinkStampText(
  stamp: OrderLinkStamp,
  t: Translate,
  money: (cents: number) => string,
): OrderLinkStampText {
  const method = t(METHOD_LABEL[stamp.method]);
  switch (stamp.kind) {
    case "PAID_LINK":
      return {
        stamp: t("orders.ticketSheet.stampPaid"),
        tone: "success",
        note: t("orders.linkPay.paidNote", { method }),
      };
    case "PAID_UNSETTLED":
      return {
        stamp: t("orders.ticketSheet.stampPaid"),
        tone: "warning",
        note: t("orders.linkPay.paidUnsettledNote"),
      };
    case "ONLINE_PENDING":
      return {
        stamp: null,
        tone: "warning",
        note: t("orders.linkPay.pendingNote", { method }),
      };
    case "COLLECT": {
      const where = stamp.pickup
        ? t("orders.linkPay.where.pickup")
        : t("orders.linkPay.where.delivery");
      return {
        stamp: t("orders.ticketSheet.stampCollect", {
          amount: money(stamp.dueCents),
        }),
        tone: "danger",
        note:
          stamp.changeCents !== null && stamp.tenderedCents !== null
            ? t("orders.linkPay.collectNoteChange", {
                method,
                where,
                tendered: money(stamp.tenderedCents),
                change: money(stamp.changeCents),
              })
            : t("orders.linkPay.collectNote", { method, where }),
      };
    }
  }
}

/**
 * O carimbo do ticket. A nota so existe no pendente: nas outras formas a
 * comanda do ticket segue dizendo a forma e o troco COMBINADO, como hoje.
 */
export function ticketLinkStampText(
  stamp: TicketLinkStamp,
  t: Translate,
  money: (cents: number) => string,
  totalCents: number,
): { stamp: string; tone: "success" | "warning" | "danger"; note: string | null } {
  switch (stamp.kind) {
    case "PAID_LINK":
      return { stamp: t("orders.ticketSheet.stampPaid"), tone: "success", note: null };
    case "ONLINE_PENDING":
      return {
        stamp: t("orders.ticketSheet.stampPending"),
        tone: "warning",
        note: t("orders.ticketSheet.pendingNote"),
      };
    case "COLLECT":
      return {
        stamp: t("orders.ticketSheet.stampCollect", { amount: money(totalCents) }),
        tone: "danger",
        note: null,
      };
  }
}
