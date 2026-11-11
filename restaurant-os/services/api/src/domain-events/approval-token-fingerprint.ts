/**
 * OS COMPROVANTES DO GERENTE FICAM FORA DA IMPRESSAO DIGITAL (10/11/2026).
 *
 * `approvalToken` e `deliveryFeeApprovalToken` (ver
 * `auth/approval-grant.service.ts`) sao credenciais de uso unico, nao parte do
 * pedido: refazer o MESMO pedido com outro comprovante (o primeiro venceu na
 * fila) continua sendo o mesmo pedido, e nem o hash do comprovante precisa
 * morar no diario de idempotencia. So as chaves do topo do corpo.
 */
export const APPROVAL_TOKEN_FIELDS = [
  'approvalToken',
  'deliveryFeeApprovalToken',
] as const;

export function withoutApprovalTokens<T>(body: T): T {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const source = body as Record<string, unknown>;
  if (!APPROVAL_TOKEN_FIELDS.some((key) => key in source)) return body;
  const copy = { ...source };
  for (const key of APPROVAL_TOKEN_FIELDS) delete copy[key];
  return copy as T;
}
