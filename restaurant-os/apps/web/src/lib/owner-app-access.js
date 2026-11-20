/**
 * Quem pode abrir o app do dono (/dono) e o que cada pessoa enxerga nele.
 *
 * UMA DECISAO, UM ARQUIVO, como em `waiter-app-access.js`: o app nao tem papel
 * novo. Cada area usa a permissao que a rota do servidor ja exige, e o que a
 * pessoa nao pode fazer aparece so para leitura ou nao aparece. Isto e
 * honestidade de TELA; quem barra a escrita continua sendo o RBAC do servidor.
 *
 * Politica pura, sem DOM e sem React: o contrato e testavel sem navegador.
 */

/** As abas, na ordem em que aparecem na barra de baixo. */
export const OWNER_TABS = Object.freeze([
  "hoje",
  "cardapio",
  "relatorios",
  "lojas",
]);

/**
 * A aba Hoje junta tres leituras independentes (vendas, pedidos em andamento e
 * avisos). Basta UMA para ela existir: quem so ve avisos ainda tem o que ler.
 */
export const OWNER_TODAY_PERMISSIONS = Object.freeze([
  "report.view",
  "order.view",
  "alert.view",
]);

function permissionsOf(user) {
  const permissions = user?.permissions;
  return Array.isArray(permissions) ? permissions : [];
}

/**
 * @param {{ permissions?: readonly string[] } | null | undefined} user
 * @returns {{
 *   allowed: boolean,
 *   reason: null | "no-permission",
 *   tabs: readonly ("hoje" | "cardapio" | "relatorios" | "lojas")[],
 *   can: Readonly<Record<string, boolean>>,
 * }}
 */
export function resolveOwnerAppAccess(user) {
  const permissions = permissionsOf(user);
  const has = (permission) => permissions.includes(permission);

  // Gerir exige VER: uma chave de escrita sem a de leitura nao desenha nada, e
  // prometer o botao sem a lista seria prometer o que a tela nao entrega.
  const can = Object.freeze({
    sales: has("report.view"),
    liveOrders: has("order.view"),
    alerts: has("alert.view"),
    alertsManage: has("alert.view") && has("alert.manage"),
    menu: has("product.view"),
    menuManage: has("product.view") && has("product.manage"),
    reports: has("report.view"),
    stores: has("settings.view"),
    storesManage: has("settings.view") && has("branch.manage"),
    channelManage: has("settings.view") && has("settings.manage"),
    // A lista de marcas (`GET /v1/storefront/brands`) exige `branch.manage`.
    // Sem ela a lente fica fixa em "Todas as marcas": sem botao que nao abre.
    brandLens: has("branch.manage"),
  });

  const visible = {
    hoje: OWNER_TODAY_PERMISSIONS.some(has),
    cardapio: can.menu,
    relatorios: can.reports,
    lojas: can.stores,
  };
  const tabs = Object.freeze(OWNER_TABS.filter((tab) => visible[tab]));

  return {
    allowed: tabs.length > 0,
    reason: tabs.length > 0 ? null : "no-permission",
    tabs,
    can,
  };
}
