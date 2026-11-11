import { apiFetch } from "../../lib/api";
import type { Approver } from "./approval-codes";
import { discountRulesOf, UNKNOWN_RULES, type DiscountRules } from "../billing/bill-discount";

/*
 * As duas chamadas da confirmacao do gerente (contrato dos Ajustes, 1 e 7.2),
 * as mesmas para os Ajustes do novo pedido e para a tela da Conta.
 */

export async function approversFor(token: string, action: string): Promise<Approver[]> {
  const value = await apiFetch<unknown>(`/auth/step-up/approvers?action=${encodeURIComponent(action)}`, { token });
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is { id: string; name: string; role?: unknown } =>
      Boolean(item) && typeof (item as { id?: unknown }).id === "string" && typeof (item as { name?: unknown }).name === "string",
    )
    .map((item) => ({ id: item.id, name: item.name, role: typeof item.role === "string" ? item.role : null }));
}

export type ApprovalReply = {
  approvalToken: string;
  action: string;
  maxAmountCents: number;
  expiresAt: string;
  approver: { id: string; name: string };
};

/**
 * O gerente confirma no aparelho do caixa com o codigo de 6 numeros do app
 * dele (contrato 1). Vale 300 s, uma vez, so para quem pediu. Num 401 o
 * painel NAO renova a sessao e repete: cada repeticao contaria de novo.
 */
export function approveOnThisDevice(
  token: string,
  body: { approverUserId: string; code: string; action: string; amountCents: number },
): Promise<ApprovalReply> {
  return apiFetch<ApprovalReply>(`/auth/step-up/approve`, { method: "POST", token, body });
}

/**
 * As regras do desconto que o servidor aplica. 404/403 (servidor anterior, ou
 * quem nao cria pedido): nao se sabe, e a tela manda como hoje (a recusa do
 * servidor abre o gerente do mesmo jeito).
 */
export async function fetchDiscountRules(token: string): Promise<DiscountRules> {
  try {
    return discountRulesOf(await apiFetch<unknown>("/orders/intake-context", { token }));
  } catch (error) {
    const status = (error as { status?: unknown })?.status;
    if (status === 404 || status === 405 || status === 403) return UNKNOWN_RULES;
    throw error;
  }
}
