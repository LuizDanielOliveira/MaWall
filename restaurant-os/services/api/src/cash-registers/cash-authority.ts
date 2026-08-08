import { CashMovementType } from '@prisma/client';

/**
 * AUTORIDADE SOBRE A GAVETA — quem pode o quê, num lugar só.
 *
 * O defeito que este arquivo fecha (P0-06 da Auditoria 360, item 10):
 * `cash_register.manage` autorizava, com uma chave única, abrir, fechar,
 * reabrir, conferir, SANGRAR e AJUSTAR. Não havia segregação de função nenhuma
 * — quem confere a gaveta é quem tira dinheiro dela e quem reescreve o saldo
 * esperado. Um operador podia sacar e, no mesmo turno, lançar um `ADJUSTMENT`
 * do mesmo valor: o fechamento bate, a conferência não acusa nada, e a única
 * pista fica no log de auditoria que ninguém lê.
 *
 * Agora são três chaves (o texto normativo está em `src/auth/rbac-catalog.ts`,
 * junto do catálogo):
 *
 *   `cash_register.manage`    abrir, fechar, reabrir, conferir, entrada (`IN`)
 *   `cash_register.withdraw`  `WITHDRAWAL` (sangria), `OUT` (saída) e a
 *                             retirada da carteira da filial
 *   `cash_register.adjust`    `ADJUSTMENT` (reescrever o saldo esperado)
 *
 * POR QUE `OUT` FICA COM `withdraw`. `OUT` e `WITHDRAWAL` são o mesmo fato
 * físico — dinheiro deixando a gaveta — separados só pelo destino declarado.
 * Se `OUT` continuasse em `manage`, revogar `withdraw` de alguém não tiraria
 * poder algum: bastaria escolher o outro rótulo no mesmo formulário. A
 * separação seria teatro.
 *
 * DECISÃO DE ROTA. `POST /cash-registers/:id/movements` recebe os quatro tipos
 * no CORPO, então nenhum `@RequirePermissions` estático pode decidir sozinho.
 * A rota declara a base (`cash_register.view`) e delega a autoridade de
 * dinheiro ao `CashMovementAuthorityGuard`, que lê o tipo e cobra a chave
 * correspondente. `cash-authority.spec.ts` afirma essa fiação lendo os
 * metadados REAIS do controller: quem tirar o guard derruba o teste.
 */
export const CASH_PERMISSIONS = {
  view: 'cash_register.view',
  manage: 'cash_register.manage',
  withdraw: 'cash_register.withdraw',
  adjust: 'cash_register.adjust',
} as const;

/**
 * Tipo de movimento manual -> chave que o autoriza.
 *
 * `OPENING`/`CLOSING` NÃO aparecem: são escritos pelo próprio serviço dentro
 * de `open()`/`close()`, que já são guardados por `cash_register.manage`.
 * Deixá-los de fora é o que faz a função abaixo devolver `null` para eles —
 * e `null` é recusa, não passe livre.
 */
const MOVEMENT_AUTHORITY: Partial<Record<CashMovementType, string>> = {
  [CashMovementType.IN]: CASH_PERMISSIONS.manage,
  [CashMovementType.OUT]: CASH_PERMISSIONS.withdraw,
  [CashMovementType.WITHDRAWAL]: CASH_PERMISSIONS.withdraw,
  [CashMovementType.ADJUSTMENT]: CASH_PERMISSIONS.adjust,
};

/**
 * A chave exigida por um movimento manual, ou `null` quando NENHUMA chave o
 * autoriza (tipo desconhecido, ausente, ou movimento que só o serviço escreve).
 *
 * Recebe `unknown` de propósito: o guard roda ANTES do `ValidationPipe`, então
 * o corpo ainda é o que o cliente mandou. Um tipo que não está no mapa é
 * recusa — fail-closed. Quem inventar um `CashMovementType` novo e esquecer
 * de decidir a autoridade dele descobre no 403, não no caixa do cliente.
 */
export function requiredPermissionForCashMovement(
  type: unknown,
): string | null {
  if (typeof type !== 'string') {
    return null;
  }
  return MOVEMENT_AUTHORITY[type as CashMovementType] ?? null;
}
