/**
 * Quem pode VER dinheiro — decidido uma vez, aplicado em toda select que
 * carrega a conta junto de outra coisa.
 *
 * O PROBLEMA QUE ISTO RESOLVE. `bill.view` guarda a rota canonica
 * (`GET /bills/session/:id`), mas o total da conta viajava embutido em payloads
 * cujo portao e `table.view`: `GET /tables`, `GET /tables/:id`,
 * `GET /table-sessions/:id` e `GET /table-sessions/open`. Um cargo criado de
 * proposito para lancar pedido SEM ver dinheiro ("Garcom junior") recebia
 * total, pago e restante de cada mesa — e, no detalhe da sessao, cada pagamento
 * e cada rateio. A chave existia e era decorativa: negava a porta da frente
 * enquanto quatro janelas ficavam abertas.
 *
 * A REGRA. `@RequirePermissions` decide se a rota abre; isto decide o que a
 * resposta carrega. Sao perguntas diferentes e precisam de respostas
 * diferentes, senao a unica saida seria dar `bill.view` a quem so precisa
 * lancar pedido.
 *
 * FALHA FECHADA de proposito: sem lista de permissoes provada, o dinheiro nao
 * viaja. Um contexto nao inicializado e exatamente a hora de nao vazar.
 */
export const BILL_VIEW_PERMISSION = 'bill.view';

export function canViewBillAmounts(
  permissions: readonly string[] | undefined | null,
): boolean {
  return (
    Array.isArray(permissions) && permissions.includes(BILL_VIEW_PERMISSION)
  );
}
