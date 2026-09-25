/**
 * PASSO A PASSO DO PILOTO DE PEDIDOS DO IFOOD (25/09/2026).
 *
 * O dono do restaurante precisa saber, olhando o cartao da conexao, em que
 * ponto ele esta, o que falta e QUEM faz o proximo passo: ele, a loja no
 * Portal do Parceiro ou o MaWall. Cada passo sai de um fato que o sistema tem.
 * Nenhum passo fica "feito" por suposicao:
 *
 *   1. store         conexao salva com o ID da loja (config.merchantId);
 *   2. authorization Verificar acesso passou: nesta sessao, ou gravado na
 *                    conexao (lastHealthAt sem lastErrorCode), ou conexao viva;
 *   3. authority     politica gravada (isDefault = false) que abre o pedido
 *                    aqui (effects.mayMaterializeOrder);
 *   4. menu          ao menos um vinculo e nenhum item retido agora;
 *   5. release       conexao viva (ACTIVE/DEGRADED), que em producao so existe
 *                    com o grant valido emitido pelo MaWall;
 *   6. orders        leitura do iFood com sucesso nos ultimos 10 minutos. Viva
 *                    sem essa prova e "aguardando", nunca "recebendo".
 *
 * `authority` e `links` chegam `undefined` quando este perfil nao os le (sem
 * `settings.manage` ou sem a chave do piloto): o passo fica "unknown", e a
 * tela diz onde isso se faz, sem inventar estado.
 */

export const IFOOD_PILOT_STEPS = [
  "store",
  "authorization",
  "authority",
  "menu",
  "release",
  "orders",
];

/** Janela de "leitura recente": o polling do iFood roda a cada 30 s. */
export const PILOT_SYNC_FRESH_MS = 10 * 60_000;

const OWNER = {
  store: "you",
  authorization: "store",
  authority: "you",
  menu: "you",
  release: "mawall",
  orders: "auto",
};

function isLive(status) {
  return status === "ACTIVE" || status === "DEGRADED";
}

function authorizationStep(connection, check) {
  if (check && check.revision === connection.executionRevision) {
    return check.ok
      ? { state: "done", detail: { via: "session" } }
      : {
          state: "blocked",
          detail: { code: check.code ?? "IFOOD_ACCESS_UNCONFIRMED" },
        };
  }
  if (isLive(connection.status)) {
    return { state: "done", detail: { via: "live" } };
  }
  if (connection.lastErrorCode) {
    return { state: "blocked", detail: { code: connection.lastErrorCode } };
  }
  if (connection.lastHealthAt) {
    return {
      state: "done",
      detail: { via: "stored", at: connection.lastHealthAt },
    };
  }
  return { state: "current", detail: {} };
}

function authorityStep(authority) {
  if (!authority) return { state: "unknown", detail: {} };
  if (authority.isDefault) return { state: "current", detail: {} };
  if (!authority.effects?.mayMaterializeOrder) {
    return { state: "blocked", detail: { code: "ORDER_NOT_OPENED_HERE" } };
  }
  return {
    state: "done",
    detail: { kitchen: authority.effects.mayCreateKitchenTickets === true },
  };
}

function menuStep(links) {
  if (!links) return { state: "unknown", detail: {} };
  const linked = links.summary?.linked ?? 0;
  const held = links.summary?.held ?? 0;
  const total = links.truncated
    ? null
    : links.products.filter((product) => product.isActive).length;
  const detail = { linked, held, total };
  if (held > 0) return { state: "blocked", detail };
  if (linked === 0) return { state: "current", detail };
  return { state: "done", detail };
}

function ordersStep(connection, now) {
  const at = connection.lastSuccessfulSyncAt;
  const fresh =
    typeof at === "string" &&
    Number.isFinite(Date.parse(at)) &&
    now - Date.parse(at) <= PILOT_SYNC_FRESH_MS;
  if (connection.status === "PAUSED") {
    return { state: "blocked", detail: { code: "PAUSED" } };
  }
  if (connection.status === "DEGRADED") {
    return { state: "blocked", detail: { code: "DEGRADED", at: at ?? null } };
  }
  if (connection.status === "ACTIVE") {
    return fresh
      ? { state: "done", detail: { at } }
      : { state: "waiting", detail: { at: at ?? null } };
  }
  return { state: "todo", detail: {} };
}

/**
 * @param {{
 *   connection: import("./api").IntegrationConnection,
 *   check?: { ok: boolean, revision: number, code?: string | null } | null,
 *   authority?: import("./api").IntegrationAuthorityPolicy,
 *   links?: import("./api").IntegrationProductLinks,
 *   now?: number,
 * }} input
 */
export function ifoodPilotJourney({
  connection,
  check = null,
  authority,
  links,
  now = Date.now(),
}) {
  const merchantId =
    typeof connection.config?.merchantId === "string"
      ? connection.config.merchantId.trim()
      : "";
  const store = merchantId
    ? { state: "done", detail: {} }
    : { state: "current", detail: {} };
  const authorization = authorizationStep(connection, check);
  const authorityResult = authorityStep(authority);
  const menu = menuStep(links);
  const release = isLive(connection.status)
    ? { state: "done", detail: {} }
    : store.state === "done" &&
        authorization.state === "done" &&
        authorityResult.state === "done" &&
        menu.state === "done"
      ? { state: "waiting", detail: {} }
      : { state: "todo", detail: {} };
  const orders = ordersStep(connection, now);

  const byKey = {
    store,
    authorization,
    authority: authorityResult,
    menu,
    release,
    orders,
  };
  const steps = IFOOD_PILOT_STEPS.map((key) => ({
    key,
    owner: OWNER[key],
    ...byKey[key],
  }));
  const done = steps.filter((step) => step.state === "done").length;
  const next = steps.find((step) => step.state !== "done") ?? null;
  return {
    steps,
    done,
    total: steps.length,
    next: next ? next.key : null,
  };
}
