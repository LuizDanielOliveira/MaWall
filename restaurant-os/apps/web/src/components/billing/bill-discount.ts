import type { Bill } from "../../lib/api";
import { discountNeedsApproval, overBranchLimit } from "../manager-approval/discount-rule";

/*
 * O DESCONTO NA TELA DA CONTA com a regra do dono (11/11/2026), a mesma dos
 * Ajustes do novo pedido e do servidor (contrato dos Ajustes, 2):
 * - o caixa sozinho: desconto ABAIXO do teto em R$ (`discountApprovalCents`)
 *   E `desconto * 100 <= limite * itens`;
 * - acima de qualquer um: o gerente (o comprovante dele, ou o proprio step-up
 *   de quem tem `bill.discount.high`); com ele vale ate 100% dos itens;
 * - `allowDiscounts = false`: ninguem da desconto;
 * - motivo obrigatorio; `OUTRO` pede a nota (3 a 60).
 * Comentario sem acento (catraca de i18n).
 */

export const BILL_REASONS = ["CORTESIA", "ERRO_DA_CASA", "CLIENTE_FREQUENTE", "OUTRO"] as const;
export type BillReason = (typeof BILL_REASONS)[number];

/** O que o servidor anuncia no topo de `GET /orders/intake-context` (nulo = nao se sabe). */
export type DiscountRules = {
  approvalCents: number | null;
  limitPct: number | null;
  allowDiscounts: boolean;
  /** `manager-approval`: o gerente confirma no aparelho do caixa. */
  approval: boolean;
};

export const UNKNOWN_RULES: DiscountRules = Object.freeze({
  approvalCents: null,
  limitPct: null,
  allowDiscounts: true,
  approval: false,
});

/**
 * A base do limite: os ITENS. Na conta de um pedido, as linhas com item (sem a
 * taxa de entrega, o acrescimo e o residual do canal); na conta de mesa, o
 * subtotal, como o servidor.
 */
export function billItemsBase(bill: Pick<Bill, "orderId" | "subtotalCents" | "items">): number {
  const items = bill.items ?? [];
  if (bill.orderId && items.some((item) => item.orderItemId)) {
    return items.reduce((sum, item) => sum + (item.orderItemId ? item.totalCents : 0), 0);
  }
  return bill.subtotalCents;
}

/** Por que precisa do gerente (a mesma ordem do servidor: o limite vence). */
export type ManagerWhy = "limit" | "high" | "deny" | "force";

/**
 * Precisa do gerente? Nulo = o caixa da sozinho. A decisao e a REGRA UNICA
 * (`discountNeedsApproval`, a mesma dos Ajustes); aqui so se diz o porque, na
 * ordem do servidor (o limite vence).
 */
export function managerWhy(cents: number, base: number, rules: DiscountRules, canApply: boolean): ManagerWhy | null {
  if (cents <= 0) return null;
  const policy = { approvalCents: rules.approvalCents ?? Number.POSITIVE_INFINITY, limitPct: rules.limitPct };
  if (!discountNeedsApproval(cents, base, { discount: canApply }, policy)) return null;
  if (rules.limitPct !== null && overBranchLimit(cents, base, rules.limitPct)) return "limit";
  if (rules.approvalCents !== null && cents >= rules.approvalCents) return "high";
  return "deny";
}

/**
 * O que o botao faz: `alone` aplica; `self` aplica pelo step-up de quem tem
 * `bill.discount.high` (como sempre foi); `ask` abre a caixa do gerente.
 */
export function discountRoute(why: ManagerWhy | null, rules: DiscountRules, canHigh: boolean): "alone" | "self" | "ask" {
  if (!why) return "alone";
  if (canHigh) return "self";
  return rules.approval ? "ask" : "alone";
}

/** O teto do caixa sozinho, em centavos (o ultimo centavo abaixo do teto em R$). */
export function aloneUpTo(base: number, rules: DiscountRules): { cents: number | null; pct: number | null } {
  const byMoney = rules.approvalCents === null ? null : Math.max(0, rules.approvalCents - 1);
  const byLimit = rules.limitPct === null ? null : Math.floor((rules.limitPct * base) / 100);
  const cents = byMoney === null ? byLimit : byLimit === null ? byMoney : Math.min(byMoney, byLimit);
  return { cents, pct: rules.limitPct };
}

/** A nota: obrigatoria (3 a 60) com OUTRO; ate 60 nos outros. */
export function noteProblem(reason: BillReason | null, note: string): "reason" | "noteShort" | "noteLong" | null {
  if (!reason) return "reason";
  const text = note.trim();
  if (text.length > 60) return "noteLong";
  if (reason === "OUTRO" && text.length < 3) return "noteShort";
  return null;
}

/** As regras a partir da resposta crua do `intake-context` (campos ausentes = nao se sabe). */
export function discountRulesOf(value: unknown): DiscountRules {
  const raw = (value && typeof value === "object" ? value : {}) as {
    features?: unknown;
    discountApprovalCents?: unknown;
    defaultDiscountLimitPercent?: unknown;
    allowDiscounts?: unknown;
  };
  const features = Array.isArray(raw.features) ? raw.features : [];
  return {
    approvalCents: typeof raw.discountApprovalCents === "number" && raw.discountApprovalCents > 0 ? raw.discountApprovalCents : null,
    limitPct: typeof raw.defaultDiscountLimitPercent === "number" ? raw.defaultDiscountLimitPercent : null,
    allowDiscounts: raw.allowDiscounts !== false,
    approval: features.includes("manager-approval"),
  };
}

