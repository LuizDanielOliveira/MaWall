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
 *                    conexao (lastHealthAt sem lastErrorCode), ou conexao viva,
 *                    ou a primeira leitura de eventos do iFood confirmou a loja
 *                    (merchantAuthorizationConfirmedAt). Quando o iFood nao
 *                    libera a consulta de lojas (IFOOD_MERCHANT_MODULE_REFUSED,
 *                    26/09), o passo ESPERA em vez de travar: vale a
 *                    autorizacao no Portal do Parceiro, e o MaWall confirma na
 *                    primeira leitura;
 *   3. authority     politica gravada (isDefault = false) que abre o pedido
 *                    aqui (effects.mayMaterializeOrder);
 *   4. menu          ao menos um vinculo e nenhum item retido agora;
 *   5. release       conexao viva (ACTIVE/DEGRADED), que em producao so existe
 *                    com o grant valido emitido pelo MaWall. Espera o MaWall
 *                    quando os passos da loja estao prontos, inclusive com o
 *                    acesso so esperando o modulo Merchant;
 *   6. orders        leitura do iFood com sucesso nos ultimos 10 minutos. Viva
 *                    sem essa prova e "aguardando", nunca "recebendo".
 *
 * `authority` e `links` chegam `undefined` quando este perfil nao os le (sem
 * `settings.manage` ou sem a chave do piloto): o passo fica "unknown", e o
 * texto diz onde isso se faz, ou que o piloto nem esta ligado.
 *
 * Cada passo ja sai com a chave do texto (`hint`, relativa a
 * `integrations.center.onboarding`) e os valores dela: a tela so desenha, sem
 * refazer os desvios de estado. A rota de Integracoes tem teto de bytes.
 */

/** Janela de "leitura recente": o polling do iFood roda a cada 30 s. */
export const PILOT_SYNC_FRESH_MS = 10 * 60_000;

const ACCESS_REFUSED = {
  IFOOD_MERCHANT_NOT_OWNED: "notOwned",
  IFOOD_MERCHANT_NOT_AUTHORIZED: "notAuthorized",
  IFOOD_MERCHANT_PROBE_FAILED: "probeFailed",
  IFOOD_MERCHANT_MODULE_REFUSED: "moduleRefused",
};

const refused = (code) => [
  code === "IFOOD_MERCHANT_MODULE_REFUSED" ? "waiting" : "blocked",
  `journey.authorization.${ACCESS_REFUSED[code] ?? "failed"}`,
  { code },
];

/**
 * @param {{
 *   connection: import("./api").IntegrationConnection,
 *   check?: { ok: boolean, revision: number, code?: string | null } | null,
 *   authority?: import("./api").IntegrationAuthorityPolicy,
 *   links?: import("./api").IntegrationProductLinks,
 *   ordersPilot?: boolean,
 *   now?: number,
 * }} input
 */
export function ifoodPilotJourney({
  connection: c,
  check = null,
  authority,
  links,
  ordersPilot = false,
  now = Date.now(),
}) {
  const live = c.status === "ACTIVE" || c.status === "DEGRADED";
  const unknown = [
    "unknown",
    ordersPilot ? "journey.elsewhere" : "journey.pilotOff",
  ];

  const store =
    typeof c.config?.merchantId === "string" && c.config.merchantId.trim()
      ? ["done", "savedHint"]
      : ["current", "journey.store.missing"];

  // A leitura de eventos com sucesso e a prova mais forte: vale acima de
  // qualquer sondagem, inclusive a desta sessao.
  const confirmedAt = c.merchantAuthorizationConfirmedAt;
  const access = confirmedAt
    ? ["done", "journey.authorization.confirmed", { at: confirmedAt }]
    : check && check.revision === c.executionRevision
      ? check.ok
        ? ["done", "accessChecked"]
        : refused(check.code ?? "IFOOD_ACCESS_UNCONFIRMED")
      : live
        ? ["done", "journey.authorization.live"]
        : c.lastErrorCode
          ? refused(c.lastErrorCode)
          : c.lastHealthAt
            ? ["done", "journey.authorization.stored", { at: c.lastHealthAt }]
            : ["current", "journey.authorization.pending"];

  const policy = !authority
    ? unknown
    : authority.isDefault
      ? ["current", "journey.authority.pending"]
      : !authority.effects?.mayMaterializeOrder
        ? [
            "blocked",
            "journey.authority.blocked",
            { code: "ORDER_NOT_OPENED_HERE" },
          ]
        : authority.effects.mayCreateKitchenTickets
          ? ["done", "journey.authority.done"]
          : ["done", "journey.authority.doneNoKitchen"];

  let menu = unknown;
  if (links) {
    const linked = links.summary?.linked ?? 0;
    const held = links.summary?.held ?? 0;
    // Lista cortada: o total nao e conhecido, e o passo nao inventa um.
    const total = links.truncated
      ? null
      : links.products.filter((product) => product.isActive).length;
    menu =
      held > 0
        ? ["blocked", "journey.menu.held", { count: held }]
        : linked === 0
          ? ["current", "journey.menu.pending"]
          : total === null
            ? ["done", "journey.menu.linked", { count: linked }]
            : ["done", "journey.menu.done", { linked, total }];
  }

  // "waiting" so existe no acesso, com o modulo Merchant recusado: ai quem
  // confirma a loja e o MaWall, no grant, e a liberacao ja pode esperar.
  const release = live
    ? ["done", "journey.release.done"]
    : [store, access, policy, menu].every(
          ([state]) => state === "done" || state === "waiting",
        )
      ? ["waiting", "journey.release.waiting"]
      : ["todo", "journey.release.todo"];

  const at = c.lastSuccessfulSyncAt;
  const fresh =
    typeof at === "string" && now - Date.parse(at) <= PILOT_SYNC_FRESH_MS;
  const orders =
    c.status === "PAUSED"
      ? ["blocked", "journey.orders.paused", { code: "PAUSED" }]
      : c.status === "DEGRADED"
        ? ["blocked", "journey.orders.degraded", { code: "DEGRADED" }]
        : c.status !== "ACTIVE"
          ? ["todo", "ordersHint"]
          : fresh
            ? ["done", "journey.orders.done", { at }]
            : at
              ? ["waiting", "journey.orders.stale", { at }]
              : ["waiting", "journey.orders.waiting"];

  const steps = [
    ["store", "you", "savedStep", store],
    ["authorization", "store", "accessStep", access],
    ["authority", "you", "journey.authority.title", policy],
    ["menu", "you", "journey.menu.title", menu],
    ["release", "mawall", "journey.release.title", release],
    ["orders", "auto", "ordersStep", orders],
  ].map(([key, owner, title, [state, hint, values = {}]]) => ({
    key,
    owner,
    title,
    state,
    hint,
    values,
  }));
  const next = steps.find((step) => step.state !== "done");
  return {
    steps,
    done: steps.filter((step) => step.state === "done").length,
    total: steps.length,
    next: next ? next.key : null,
  };
}
