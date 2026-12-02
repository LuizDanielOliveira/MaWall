/**
 * A rota do app do dono.
 *
 * O app inteiro mora em UM caminho, `/dono`, e navega por parametros
 * (`?aba=`, `?aviso=`, `?produto=`). Nao e preguica de roteador: o servidor
 * resolve `/dono` para o documento irmao `dono.html` (o que carrega o manifesto
 * proprio do app), e um caminho como `/dono/cardapio` cairia no `index.html`,
 * com o manifesto do app do garcom. Com parametros, toda tela do app nasce do
 * documento certo.
 *
 * Politica pura, sem DOM: o contrato e testavel sem navegador.
 */

export const OWNER_PATH = "/dono";

const TAB_PARAM = "aba";
const ALERT_PARAM = "aviso";
const PRODUCT_PARAM = "produto";

/**
 * `?aviso=todos` e a LISTA de avisos (o sino), sem um aviso aberto. Ids do
 * servidor sao uuid/cuid: nenhum se chama "todos".
 */
export const OWNER_ALERT_LIST = "todos";

/** Ids do servidor sao uuid/cuid: letras, numeros, `_` e `-`. O resto e lixo de link. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isOwnerPath(pathname) {
  const path = String(pathname ?? "");
  return path === OWNER_PATH || path.startsWith(`${OWNER_PATH}/`);
}

function tabsOf(allowedTabs) {
  return Array.isArray(allowedTabs) ? allowedTabs : [];
}

function idOf(value) {
  const text = String(value ?? "").trim();
  return ID_PATTERN.test(text) ? text : null;
}

/**
 * Le a rota a partir da query. Aba desconhecida ou nao permitida cai na
 * primeira aba que a pessoa pode ver, nunca numa tela vazia.
 *
 * @param {string} search
 * @param {readonly string[]} allowedTabs
 * @returns {{ tab: string | null, alertId: string | null, productId: string | null }}
 */
export function parseOwnerRoute(search, allowedTabs) {
  const params = new URLSearchParams(String(search ?? ""));
  const tabs = tabsOf(allowedTabs);
  const wanted = params.get(TAB_PARAM);
  return {
    tab: wanted !== null && tabs.includes(wanted) ? wanted : (tabs[0] ?? null),
    alertId: idOf(params.get(ALERT_PARAM)),
    productId: idOf(params.get(PRODUCT_PARAM)),
  };
}

/**
 * Monta o endereco de uma rota. A primeira aba permitida e o endereco limpo
 * (`/dono`), para o link do app instalado nao carregar parametro a toa.
 *
 * @param {{ tab?: string | null, alertId?: string | null, productId?: string | null }} route
 * @param {readonly string[]} allowedTabs
 */
export function ownerHref(route, allowedTabs) {
  const tabs = tabsOf(allowedTabs);
  const params = new URLSearchParams();
  const tab = route?.tab ?? null;
  if (tab !== null && tabs.includes(tab) && tab !== tabs[0]) {
    params.set(TAB_PARAM, tab);
  }
  const alertId = idOf(route?.alertId);
  if (alertId) params.set(ALERT_PARAM, alertId);
  const productId = idOf(route?.productId);
  if (productId) params.set(PRODUCT_PARAM, productId);
  const query = params.toString();
  return query ? `${OWNER_PATH}?${query}` : OWNER_PATH;
}
