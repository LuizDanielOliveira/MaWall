import type { PanelPaymentChoice, PanelPaymentIntent } from "../../lib/api";

/**
 * A FORMA DE PAGAMENTO DO PEDIDO FEITO NO PAINEL (07/11/2026).
 *
 * O dono: "em criar pedidos, tanto balcao, retirada e principalmente entrega,
 * nao tem como colocar opcao de pagamento, dai nao sai opcao de pagamento em
 * lugar nenhum, principalmente na comanda". Este modulo e a parte pura do
 * seletor (sem React), para o teste conferir as regras sem montar a tela.
 *
 * A tela so ajuda: quem decide e o servidor (`resolvePanelPaymentIntent`), que
 * calcula o troco sobre o total da transacao e recusa nota menor que o total
 * ou troco acima do teto da filial. Aqui as mesmas regras viram aviso antes
 * do clique, para o operador nao descobrir o erro no 400.
 */

/** Na ordem do balcao brasileiro: o que mais se usa primeiro. */
export const PANEL_PAYMENT_INTENTS: readonly PanelPaymentIntent[] = [
  "CASH_ON_DELIVERY",
  "CARD_ON_DELIVERY",
  "PIX_ON_DELIVERY",
  "VOUCHER_ON_DELIVERY",
];

export type PaymentDraft = {
  paymentIntent: PanelPaymentIntent | null;
  /** Dinheiro: com quanto o cliente vai pagar; nulo = leva contado. */
  cashTenderedCents: number | null;
};

export const EMPTY_PAYMENT: PaymentDraft = Object.freeze({
  paymentIntent: null,
  cashTenderedCents: null,
});

export type PaymentIssue =
  | { key: "pickOne" }
  | { key: "belowTotal"; totalCents: number }
  | { key: "aboveMax"; maxChangeCents: number };

/**
 * O teto de troco desta tela, pela regra do servidor (`publicCashChangeLimit`):
 * a entrega leva ate o teto da filial; balcao e retirada recebem no caixa, que
 * pode proibir qualquer excedente (`allowOverpayment`).
 */
export function panelChangeLimit(
  settings:
    | { publicOrderMaxChangeCents?: number; allowOverpayment?: boolean }
    | null
    | undefined,
  context: "delivery" | "counter",
): number {
  const max = settings?.publicOrderMaxChangeCents ?? 10_000;
  if (context === "counter" && settings?.allowOverpayment !== true) return 0;
  return Math.max(0, max);
}

/**
 * Notas sugeridas para o "troco para": a proxima de 20, 50, 100 e 200 acima do
 * total, so as que cabem no teto de troco, ate tres. Um pedido de R$ 37,50 vira
 * 40, 50 e 100; um de R$ 80, so 100 (200 passaria do teto de R$ 100).
 */
export function changeSuggestions(
  totalCents: number,
  maxChangeCents: number,
): number[] {
  if (!(totalCents > 0) || !(maxChangeCents > 0)) return [];
  const found = new Set<number>();
  for (const step of [2_000, 5_000, 10_000, 20_000]) {
    const up = Math.ceil(totalCents / step) * step;
    const note = up === totalCents ? up + step : up;
    if (note - totalCents <= maxChangeCents) found.add(note);
  }
  return [...found].sort((a, b) => a - b).slice(0, 3);
}

/** O que impede o envio, com o mesmo criterio do servidor. */
export function paymentIssue(
  draft: PaymentDraft,
  rules: { totalCents: number; maxChangeCents: number; required: boolean },
): PaymentIssue | null {
  if (!draft.paymentIntent) return rules.required ? { key: "pickOne" } : null;
  if (
    draft.paymentIntent !== "CASH_ON_DELIVERY" ||
    draft.cashTenderedCents === null
  ) {
    return null;
  }
  if (draft.cashTenderedCents < rules.totalCents) {
    return { key: "belowTotal", totalCents: rules.totalCents };
  }
  if (draft.cashTenderedCents - rules.totalCents > rules.maxChangeCents) {
    return { key: "aboveMax", maxChangeCents: rules.maxChangeCents };
  }
  return null;
}

/** O troco que a tela mostra; o que vale e o que o servidor calcular. */
export function changePreview(
  draft: PaymentDraft,
  totalCents: number,
): number | null {
  if (
    draft.paymentIntent !== "CASH_ON_DELIVERY" ||
    draft.cashTenderedCents === null ||
    draft.cashTenderedCents < totalCents
  ) {
    return null;
  }
  return draft.cashTenderedCents - totalCents;
}

/** O corpo da requisicao: troco so em dinheiro; sem escolha, nada. */
export function paymentBody(
  draft: PaymentDraft,
): PanelPaymentChoice | undefined {
  if (!draft.paymentIntent) return undefined;
  return {
    paymentIntent: draft.paymentIntent,
    cashTenderedCents:
      draft.paymentIntent === "CASH_ON_DELIVERY"
        ? draft.cashTenderedCents
        : null,
  };
}
