import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const center = readFileSync(
  resolve(
    root,
    "apps/web/src/components/integrations/IntegrationManagementCenter.tsx",
  ),
  "utf8",
);
const manifest = readFileSync(
  resolve(
    root,
    "apps/web/src/components/integrations/integration-hub-manifest.ts",
  ),
  "utf8",
);
const apiClient = readFileSync(
  resolve(root, "apps/web/src/lib/api.ts"),
  "utf8",
);
const ordersCenter = readFileSync(
  resolve(root, "apps/web/src/components/orders/OrdersCenter.tsx"),
  "utf8",
);
const autoPrintPlanner = readFileSync(
  resolve(root, "apps/web/src/lib/channel-auto-print.js"),
  "utf8",
);
const webhookPortal = readFileSync(
  resolve(
    root,
    "apps/web/src/components/integrations/WebhookDeliveryPortal.tsx",
  ),
  "utf8",
);
const browserGate = readFileSync(
  resolve(root, "scripts/check-web-browser-quality.mjs"),
  "utf8",
);
const qualityAggregator = readFileSync(
  resolve(root, "scripts/check-web-quality.mjs"),
  "utf8",
);
const autoPrintStart = ordersCenter.indexOf("const autoPrintQuery = useQuery");
const autoPrintEnd = ordersCenter.indexOf(
  "const detailQuery = useQuery",
  autoPrintStart,
);
assert.ok(
  autoPrintStart >= 0 && autoPrintEnd > autoPrintStart,
  "missing auto-print query",
);
const autoPrintQuery = ordersCenter.slice(autoPrintStart, autoPrintEnd);

const required = [
  [/queryKey: \["integrations", "providers"\]/, "providers query"],
  [/queryKey: \["integrations", "connections"\]/, "connections query"],
  [/queryKey: \["integrations", "data-health"\]/, "data-health query"],
  [
    /activeTab === "activity" &&\s*activityView === "summary"/,
    "activity-only run and issue queries",
  ],
  [
    /activityView === "webhooks" && \(\s*<WebhookDeliveryPortal/,
    "explicit activity-view webhook portal",
  ],
  [/activeTab === "store"/, "lazy store tab"],
  [/activeTab === "catalog"/, "lazy catalog tab"],
  [/activeTab === "reviews"/, "lazy reviews tab"],
  [/activeTab === "settings"/, "lazy settings tab"],
  [/hasServerCapabilities/, "server provider capability manifest"],
  [/GENERIC_CAPABILITIES/, "safe generic provider fallback"],
  [/api\.integrationRunsCursor/, "cursor-paged sync runs"],
  [/api\.integrationReconciliationIssuesCursor/, "cursor-paged issues"],
  [/api\.integrationReceiptsCursor/, "cursor-paged inbound receipts"],
  [/api\.integrationCommandsCursor/, "cursor-paged provider commands"],
  [/api\.ordersCursor/, "cursor-paged connection orders"],
  [/api\.ordersSummary/, "server-side order summary"],
];

for (const [pattern, label] of required) {
  assert.match(`${center}\n${manifest}`, pattern, `missing ${label}`);
}

assert.doesNotMatch(
  center,
  /invalidateQueries\(\{\s*queryKey:\s*\["integrations"\]/,
  "integration mutations must not invalidate the whole integration namespace",
);
assert.match(
  apiClient,
  /pagination:\s*"cursor"/,
  "API client must opt in to cursor mode",
);
assert.match(
  webhookPortal,
  /api\.webhookDeliveriesCursor/,
  "webhook journal must use the cursor contract",
);
/*
 * O TAMANHO DO LOTE DE PEDIDOS QUE A CENTRAL BAIXA POR BATIDA.
 *
 * A regra, e nao o numero 200: trocar 200 por 150 satisfazia a linha antiga sem
 * mudar nada do que ela existe para impedir.
 *
 * E a leitura tem de ser BALANCEADA. A versao anterior recortava a chamada com
 * `api\.orders\(\s*token[\s\S]{0,400}?\}\)` — preguicoso, parando no primeiro
 * `})` — e por isso tinha um ponto cego justo na consulta MAIOR: quando os
 * parametros moram num objeto declarado a parte (`listQueryParams`), a chamada
 * nao tem `})` nenhum e o `limit` ficava fora do recorte. O lote grande passava
 * exatamente pelo buraco que o gate existe para tapar.
 *
 * Agora os argumentos saem por contagem de parenteses, e todo identificador
 * passado no lugar do objeto e EXPANDIDO pela sua declaracao. A fila de aceite
 * (`channelOrdersAwaitingCursor`, limite 100) fica de fora de proposito: e
 * pagina de CURSOR, compartilhada com o StorefrontAlert, e nao um lote de
 * objetos de pedido baixado por batida.
 */
function balancedCallArgs(source, needle) {
  const found = [];
  let at = 0;
  while ((at = source.indexOf(needle, at)) !== -1) {
    const open = at + needle.length - 1;
    let depth = 0;
    let i = open;
    for (; i < source.length; i += 1) {
      if (source[i] === "(") depth += 1;
      else if (source[i] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    found.push(source.slice(open + 1, i));
    at = i;
  }
  return found;
}

/** O corpo da declaracao `const NOME = ...;` de topo, por balanceamento. */
function declarationBody(source, name) {
  const at = source.search(new RegExp(`\\bconst\\s+${name}\\b[^=]*=`));
  if (at === -1) return "";
  let i = source.indexOf("=", at) + 1;
  let depth = 0;
  const start = i;
  for (; i < source.length; i += 1) {
    const c = source[i];
    if (c === "(" || c === "{" || c === "[") depth += 1;
    else if (c === ")" || c === "}" || c === "]") depth -= 1;
    else if (c === ";" && depth <= 0) break;
  }
  return source.slice(start, i);
}

/** Todo `limit:` alcancavel a partir dos argumentos da chamada. */
function limitsIn(source, args) {
  const texts = [args];
  for (const identifier of args.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
    const body = declarationBody(source, identifier[1]);
    if (body) texts.push(body);
  }
  const limits = [];
  for (const text of texts) {
    for (const hit of text.matchAll(/\blimit:\s*([A-Za-z0-9_$]+)/g)) {
      const raw = hit[1];
      if (/^\d+$/.test(raw)) {
        limits.push(Number(raw));
        continue;
      }
      const constant = declarationBody(source, raw).trim();
      if (/^\d+$/.test(constant)) limits.push(Number(constant));
    }
  }
  return limits;
}

const orderPageLimits = balancedCallArgs(ordersCenter, "api.orders(").flatMap(
  (args) => limitsIn(ordersCenter, args),
);
// Guarda contra leitura VAZIA: um recorte que nao acha nada passaria calado,
// que e exatamente como o ponto cego anterior sobrevivia.
assert.ok(
  orderPageLimits.length >= 2,
  `order page limits were not read at all (found ${orderPageLimits.length})`,
);
for (const limit of orderPageLimits) {
  assert.ok(
    limit < 100,
    `order queries must not download ${limit} order objects per heartbeat`,
  );
}

/*
 * E o TOTAL do grupo "Pronto para sair" tem de vir de AGREGADO do servidor.
 * Sem esta linha, a cura do limite vira doenca: baixar 24 pedidos e escrever
 * "24" no cabecalho de um grupo que tem 90 faria a tela MENTIR sobre comida
 * pronta esperando saida — pior que o trafego que o limite custava.
 *
 * A regra mora em `orders-summary-scope.ts` (pura, avaliada em teste); aqui so
 * se prende que ela continua sendo um agregado de STATUS e nunca uma contagem
 * de objetos baixados.
 */
const ordersGroups = readFileSync(
  resolve(root, "apps/web/src/components/orders/orders-summary-scope.ts"),
  "utf8",
);
/*
 * REMOVIDO EM 12/09/2026: a assercao que exigia countOf("READY") no grupo
 * "prontos".
 *
 * Ela prendia, por regex sobre o texto-fonte, um defeito que a conferencia
 * mediu: nenhum grupo da Central e funcao pura do status. orderGroup
 * (orders-next-action.ts) manda o READY despachado para "Em rota" e traz de
 * volta para "Pronto para sair" o DELIVERED de canal ainda nao despachado,
 * entao o agregado de READY SUPERESTIMA o grupo e o cabecalho anuncia comida
 * pronta que nao esta ali. Hoje o agregado so descreve "Decidir agora", onde e
 * PISO (todo rascunho cai la).
 *
 * Qual numero o cabecalho diz agora e provado por COMPORTAMENTO, nao por texto,
 * em apps/web/src/lib/orders-group-total-honesty.test.mjs. O que ESTE gate
 * protege continua valendo nas assercoes abaixo: nenhuma consulta da Central
 * baixa 200 pedidos por batida so para escrever um numero.
 */
for (const source of [ordersCenter, ordersGroups]) {
  assert.doesNotMatch(
    source,
    /readyQuery\.data\?\.data\.length|readyOrders\.length/,
    "the ready group total must never be a count of downloaded objects",
  );
}
assert.match(
  autoPrintQuery,
  /api\.orderAutoPrintCandidates/,
  "auto-print must use the ticket-root cursor feed",
);
assert.match(
  autoPrintQuery,
  /pageIndex\s*<\s*AUTO_PRINT_MAX_CURSOR_PAGES/,
  "auto-print must drain every sequential cursor page",
);
assert.match(
  autoPrintQuery,
  /seenCursors\.has\(nextCursor\)/,
  "auto-print must fail closed on a repeated cursor",
);
assert.match(
  autoPrintQuery,
  /AUTO_PRINT_MAX_AGE_MS/,
  "auto-print feed must keep the bounded recovery window",
);
assert.doesNotMatch(
  autoPrintQuery,
  /api\.ordersCursor/,
  "auto-print must not regress to the first generic orders page",
);
assert.match(
  center,
  /selected\.provider\s*===\s*"ifood"[\s\S]{0,160}<IntegrationReadinessPanel/,
  "iFood readiness must not leak into generic provider health",
);
assert.match(
  autoPrintPlanner,
  /done\.has\(ticket\.id\)[\s\S]*claims\.get\(ticket\.id\)/,
  "auto-print dedupe and claims must be ticket-scoped",
);
assert.doesNotMatch(
  autoPrintPlanner,
  /done\.has\(order\.id\)|claims\.get\(order\.id\)/,
  "auto-print must not permanently dedupe a whole order",
);
assert.doesNotMatch(
  center,
  /const readiness = useIntegrationReadiness/,
  "the Hub must not fetch readiness before a connection tab is active",
);

const eagerHubKeys = ["providers", "connections", "data-health"].filter((key) =>
  center.includes(`queryKey: ["integrations", "${key}"]`),
);
const activitySummaryQueries = [
  "api.integrationRunsCursor",
  "api.integrationReconciliationIssuesCursor",
].filter((call) => center.includes(call));
const orderInitialQueries = [
  /queryKey:\s*\[\s*"integrations",\s*selectedId,\s*"orders",/,
  /queryKey:\s*\[\s*"integrations",\s*selectedId,\s*"orders-summary"\s*\]/,
].filter((signature) => signature.test(center));
const boundedCursorCalls = [
  "integrationRunsCursor",
  "integrationReconciliationIssuesCursor",
  "integrationReceiptsCursor",
  "integrationCommandsCursor",
  "ordersCursor",
].filter((call) =>
  new RegExp(`api\\.${call}[\\s\\S]{0,220}?limit:\\s*25`).test(center),
);

assert.match(
  qualityAggregator,
  /id:\s*"integration-budget"[\s\S]{0,100}check-integration-request-budget\.mjs/,
  "integration budget gate must be wired into the CI web-quality aggregator",
);
for (const runtimeCheck of [
  "integration-orders-cursor-pagination",
  "integration-runs-cursor-pagination",
  "integration-unknown-provider-safe-fallback",
  "integration-incompatible-deep-link-canonicalization",
  "integration-missing-connection-canonicalization",
  "integration-legacy-flag-fallback",
]) {
  assert.match(
    browserGate,
    new RegExp(runtimeCheck),
    `browser gate must execute ${runtimeCheck}`,
  );
}
assert.match(
  browserGate,
  /Array\.from\(\{ length: 57 \}/,
  "orders cursor fixture must exceed two 25-row pages",
);
assert.match(
  browserGate,
  /Array\.from\(\{ length: 31 \}/,
  "runs cursor fixture must exceed one 25-row page",
);

const contract = {
  hubSpecificRequests: eagerHubKeys.length,
  hubBudget: 4,
  overviewAdditionalRequests: 1,
  activitySummaryAdditionalRequests: activitySummaryQueries.length,
  ordersAdditionalRequests: orderInitialQueries.length,
  inactiveActivityViewRequests: 0,
  connectionSpecificBudget: 6,
  inactiveTabRequests: 0,
  boundedPageDefault: 25,
  boundedPageMaximum: 100,
  boundedCursorCallCount: boundedCursorCalls.length,
  browserRuntimeChecks: 6,
};

assert.equal(eagerHubKeys.length, 3, "Hub eager request set changed");
assert.equal(activitySummaryQueries.length, 2);
assert.equal(orderInitialQueries.length, 2);
assert.equal(boundedCursorCalls.length, 5);
assert.ok(contract.hubSpecificRequests <= contract.hubBudget);
assert.ok(
  contract.hubSpecificRequests + contract.overviewAdditionalRequests <=
    contract.connectionSpecificBudget,
);

console.log(
  `INTEGRATION_REQUEST_BUDGET_CONTRACT_VALID ${JSON.stringify(contract)}`,
);
