/**
 * Quem pode abrir o app de salao (/waiter) — e, quando nao pode, POR QUE.
 *
 * POR QUE ISTO EXISTE (uma decisao, um arquivo). A regra morava duplicada em
 * `waiter/waiter-data.ts` e em `lib/use-viewport-access.ts`, as duas dizendo
 * apenas `permissions.includes("table.view")`. Duas copias da mesma decisao
 * produziram dois defeitos:
 *
 *  1. O cargo "Visualizador" (somente `*.view`) recebia o app OPERACIONAL —
 *     mesas, valores, fila de prioridades, checkout por URL direta — com quase
 *     tudo desabilitado. A tela prometia "voce opera o salao" e o cargo dizia
 *     o oposto.
 *  2. A "visao de rua" (STREET) recortava o shell administrativo e NAO
 *     alcancava /waiter. O dono ligava a visao achando que tirava o salao do
 *     vendedor de rua; a pessoa abria /waiter (ou era ATIVAMENTE mandada para
 *     la pela tela de contencao em celular) e recebia o salao inteiro.
 *
 * As duas travas — a de permissao e a de contencao — precisam concordar SEMPRE.
 * Se `canUseWaiterApp` negasse e `hasWaiterAccess` continuasse oferecendo, o
 * operador cairia num laco: botao "abrir modo garcom" -> tela de negacao ->
 * "Voltar" -> mesma tela de contencao -> mesmo botao.
 *
 * ESCOPO, para nao vender o que isto nao e: isto e honestidade de TELA, nao
 * autoridade. Quem barra a escrita continua sendo o RBAC no servidor
 * (`@RequirePermissions` nos controllers). Um usuario STREET segue com
 * `table.view`/`table.session.*` e a API segue aceitando via curl ou PWA com
 * bundle velho. Isso e coerente com o desenho declarado ("a visao recorta a
 * TELA; quem da autoridade e o RBAC") e por isso o front e a camada certa.
 *
 * Politica pura, sem DOM e sem React de proposito: o contrato e testavel sem
 * navegador e a decisao vive num lugar so.
 */

/** Sem isto a lista de mesas nem carrega: e o piso do app. */
export const WAITER_VIEW_PERMISSION = "table.view";

/**
 * Ver mesa nao e OPERAR mesa. O app so se justifica para quem consegue mover a
 * operacao — abrir atendimento ou lancar item. Basta UMA das duas.
 *
 * Por que este eixo e nao `bill.payment.register`: a chave de receber vive no
 * cargo Caixa junto com `table.view`, e o Caixa recebe pelo shell
 * administrativo, onde a tela e a dele. Incluir a chave de caixa nesta lista
 * traria o Caixa de volta para dentro do app do garcom — que e exatamente a
 * porta por onde acoes de mesa que ele nao pode executar ficavam visiveis.
 */
export const WAITER_OPERATION_PERMISSIONS = Object.freeze([
  "table.session.open",
  "order.item.add",
]);

/** Motivos possiveis da negacao. A tela escolhe a copy por este valor. */
export const WAITER_DENIAL_REASONS = Object.freeze([
  "no-permission",
  "street-view",
]);

function permissionsOf(user) {
  const permissions = user?.permissions;
  return Array.isArray(permissions) ? permissions : [];
}

/**
 * Decide o acesso ao app de salao e devolve o MOTIVO da negacao.
 *
 * A ordem importa e e deliberada: permissao ANTES de visao. Um Visualizador
 * com visao de rua e barrado pelas duas coisas; dizer "sua visao e de rua"
 * mandaria a pessoa pedir ao gerente uma troca de visao que nao a deixaria
 * entrar mesmo assim. Falta de permissao e a razao mais fundamental, entao e
 * ela que a tela conta.
 *
 * @param {{ permissions?: string[], operationalView?: string } | null | undefined} user
 * @returns {{ allowed: boolean, reason: null | "no-permission" | "street-view" }}
 */
export function resolveWaiterAppAccess(user) {
  const permissions = permissionsOf(user);

  if (!permissions.includes(WAITER_VIEW_PERMISSION)) {
    return { allowed: false, reason: "no-permission" };
  }
  if (
    !WAITER_OPERATION_PERMISSIONS.some((permission) =>
      permissions.includes(permission),
    )
  ) {
    return { allowed: false, reason: "no-permission" };
  }
  if (user?.operationalView === "STREET") {
    return { allowed: false, reason: "street-view" };
  }
  return { allowed: true, reason: null };
}

/**
 * Atalho booleano para os dois consumidores (a montagem do app e a oferta na
 * tela de contencao). Sempre derivado de `resolveWaiterAppAccess`, nunca uma
 * segunda regra escrita a mao.
 *
 * @param {{ permissions?: string[], operationalView?: string } | null | undefined} user
 * @returns {boolean}
 */
export function canOperateFloorApp(user) {
  return resolveWaiterAppAccess(user).allowed;
}
