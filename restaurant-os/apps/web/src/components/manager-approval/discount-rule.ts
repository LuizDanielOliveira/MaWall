/*
 * A REGRA UNICA DO DESCONTO (decisao do dono, 11/11/2026: "Gerente pode
 * passar"), a mesma nos Ajustes do novo pedido e na tela da Conta, e a mesma
 * conta do servidor (contrato 2.3):
 * - pede o comprovante do gerente quando quem esta no teclado nao tem
 *   `bill.discount.apply`, quando chega ao teto em R$ (`approvalCents`) ou
 *   quando passa do limite % da filial sobre os ITENS;
 * - com o comprovante (teto >= desconto), vale ate 100% dos itens.
 * Comentario sem acento (catraca de i18n).
 */

/** `approvalCents`: teto em R$ do caixa (servidor); `limitPct`: % da filial (`null` = nao se sabe). */
export type DiscountPolicy = { approvalCents: number; limitPct: number | null };

/** Passa do limite da filial? O caixa da sozinho quando `desconto * 100 <= limite * itens` (12,5% vale). */
export function overBranchLimit(cents: number, baseCents: number, limitPct: number): boolean {
  return cents * 100 > limitPct * baseCents;
}

export function discountNeedsApproval(cents: number, baseCents: number, perms: { discount: boolean }, policy: DiscountPolicy): boolean {
  if (!perms.discount) return true;
  if (cents >= policy.approvalCents) return true;
  return policy.limitPct !== null && overBranchLimit(cents, baseCents, policy.limitPct);
}
