import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/*
 * A CENTRAL DAS OCORRENCIAS NAO VIAJA NA ABERTURA DE `/app/delivery`
 * (Entregas V3 4.8).
 *
 * A rota mediu 397,58 KiB de 400 na base do 4.8, e o teto nunca sobe. O que
 * a Central ganha aqui (o cartao com as ocorrencias, o painel, o cliente das
 * rotas do 4.5 e o texto delas) chega so por `import()`. O gate de peso
 * (`check-web-bundle-budget.mjs`, `LAZY_ONLY_BY_SECTION`) cobra o mesmo pelos
 * chunks CONSTRUIDOS; aqui a pergunta e feita a FONTE, para a falha dizer o
 * arquivo e a linha.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const routes = read("../components/delivery/RoutesDeliveries.tsx");
const inspector = read("../components/delivery/RunInspector.tsx");
const card = read("../components/delivery/RunCard.tsx");

const staticImports = (source) =>
  [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gms)].map(
    (match) => match[1],
  );

const exportedNames = (source) =>
  [
    ...source.matchAll(
      /^export\s+(?:const|function|type|interface)\s+([A-Za-z0-9_]+)/gm,
    ),
  ]
    .map((match) => match[1])
    .sort();

test("4.8a: o recolhimento se divide — a rota fica so com o estado, a chave e a leitura das respostas", () => {
  const route = read("../components/delivery/run-collect.ts");
  assert.deepEqual(exportedNames(route), [
    "CollectFailure",
    "CollectShownBase",
    "IDLE_COLLECT_STATE",
    "RunCollectUiState",
    "collectBaseChanged",
    "collectFailure",
    "createRunCollectAttempts",
  ]);
  const view = read("../components/delivery/run-collect-view.ts");
  for (const name of [
    "paymentMethodText",
    "resolutionsReady",
    "projectedExpectedCashCents",
    "buildCollectBody",
    "runCodeOf",
    "runPhaseLabel",
    "collectCta",
  ])
    assert.ok(exportedNames(view).includes(name), `run-collect-view exporta ${name}`);
  // A rota nunca importa a parte do cartao; o cartao e o inspetor, so ela.
  assert.ok(
    !staticImports(routes).includes("./run-collect-view"),
    "RoutesDeliveries importa run-collect-view",
  );
  assert.ok(staticImports(card).includes("./run-collect-view"));
  assert.ok(staticImports(inspector).includes("./run-collect-view"));
  assert.ok(
    !staticImports(card).includes("./run-collect") &&
      !staticImports(inspector).includes("./run-collect"),
    "cartao e inspetor so pegam TIPOS do modulo da rota",
  );
});

test("4.8a: o gate de peso cobra o modulo do cartao fora do fecho estatico da rota", () => {
  const gate = read("../../../../scripts/check-web-bundle-budget.mjs");
  const lazyOnly = gate.slice(
    gate.indexOf("const LAZY_ONLY_BY_SECTION"),
    gate.indexOf("});", gate.indexOf("const LAZY_ONLY_BY_SECTION")),
  );
  assert.match(lazyOnly, /"run-collect-view-"/);
  // 4.8d: o painel, o que o cartao/inspetor/painel dividem e o texto.
  for (const prefix of [
    "RunInspector-",
    "DeliveryIncidentPanel-",
    "delivery-incident-",
    "pt-BR.deliveryIncident-",
  ])
    assert.ok(lazyOnly.includes(`"${prefix}"`), `gate sem ${prefix}`);
});

test("4.8d: o painel da ocorrencia chega por import() com a parte `deliveryIncident`; nada dele no fecho estatico da rota", () => {
  assert.match(
    inspector,
    /const DeliveryIncidentPanel = retryableLazyComponent\(\s*withLocalePart\("deliveryIncident", \(\) =>\s*import\("\.\/DeliveryIncidentPanel"\)/,
  );
  for (const [name, source] of [
    ["RoutesDeliveries", routes],
    ["RunInspector", inspector],
    ["RunCard", card],
  ]) {
    const imports = staticImports(source);
    assert.ok(!imports.includes("./DeliveryIncidentPanel"), `${name} importa o painel`);
    assert.ok(!imports.includes("./incident-api"), `${name} importa o cliente`);
  }
  // A rota nao importa nem as decisoes que o cartao e o painel dividem.
  assert.ok(!staticImports(routes).includes("./delivery-incident-view"));
  // O cartao e o inspetor trazem o texto das ocorrencias junto com o chunk.
  assert.match(
    routes,
    /const RunCard = retryableLazyComponent\(\s*withLocalePart\(\["deliveryRun", "deliveryIncident"\], \(\) =>\s*import\("\.\/RunCard"\)/,
  );
  assert.match(
    routes,
    /const RunInspector = retryableLazyComponent\(\s*withLocalePart\(\["runReceipt", "deliveryRun", "deliveryIncident"\], \(\) =>\s*import\("\.\/RunInspector"\)/,
  );
  const index = read("../i18n/index.ts");
  assert.match(index, /^ {2}"deliveryIncident",$/m);
  for (const locale of ["pt-BR", "en-US"])
    assert.ok(
      index.includes(
        `deliveryIncident: () => import("./locales/parts/${locale}.deliveryIncident")`,
      ),
      `loader ${locale}.deliveryIncident`,
    );
});

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

/** As strings `'X'` de uma constante exportada da fonte do servidor. */
function serverList(source, name) {
  const start = source.indexOf(`export const ${name} = [`);
  assert.ok(start >= 0, `servidor sem ${name}`);
  const body = source.slice(start, source.indexOf("]", start));
  return [...body.matchAll(/'([A-Za-z_]+)'/g)].map((match) => match[1]);
}

const incidentSource = read(
  "../../../../services/api/src/delivery/delivery-incident.ts",
);

test("4.8d: a parte existe nos dois idiomas com as mesmas chaves e cobre o vocabulario do servidor", async () => {
  const pt = (await import("../i18n/locales/parts/pt-BR.deliveryIncident.ts")).default;
  const en = (await import("../i18n/locales/parts/en-US.deliveryIncident.ts")).default;
  assert.deepEqual(keyPaths(en).sort(), keyPaths(pt).sort());
  assert.deepEqual(Object.keys(pt), ["deliveryIncident"]);
  const copy = pt.deliveryIncident;
  const covers = (label, codes, table) => {
    assert.ok(codes.length > 0, `${label}: lista vazia na fonte`);
    for (const code of codes) assert.ok(table[code], `${label}: sem texto para ${code}`);
  };
  covers("tipo", [
    ...serverList(incidentSource, "COURIER_INCIDENT_KINDS"),
    ...serverList(incidentSource, "SYSTEM_INCIDENT_KINDS"),
  ], copy.kind);
  covers("estado", serverList(incidentSource, "DELIVERY_INCIDENT_STATUSES"), copy.status);
  covers("resolucao", serverList(incidentSource, "DELIVERY_INCIDENT_RESOLUTIONS"), copy.resolution);
  covers("fio", serverList(incidentSource, "INCIDENT_ENTRY_TYPES"), copy.panel.thread.type);
  covers("encaminhar", serverList(incidentSource, "INCIDENT_ROUTE_TARGETS"), copy.route);
  covers("prova", serverList(incidentSource, "INCIDENT_EVIDENCE_TYPES").map(String), copy.panel.resolve.evidence);
  covers("acao", serverList(incidentSource, "INCIDENT_RESOLVE_ACTIONS"), copy.panel.resolve);
  covers("pedido", serverList(incidentSource, "DELIVERY_INCIDENT_REQUESTED_ACTIONS"), copy.requested);
  covers("custodia", serverList(incidentSource, "GOODS_CUSTODY_STATES"), copy.custody);
  covers("motivo do pedido", serverList(incidentSource, "ORDER_PROBLEM_REASON_CODES"), copy.reason);
  covers(
    "motivo da porta",
    serverList(read("../../../../services/api/src/delivery/door-payment.ts"), "DOOR_PAYMENT_REASON_CODES"),
    copy.reason,
  );
  covers(
    "acerto pendente",
    serverList(
      read("../../../../services/api/src/delivery/delivery-run-collect-plan.ts"),
      "SETTLEMENT_PENDING_REASONS_V2",
    ),
    copy.pendingReason,
  );
  // A copia honesta: encaminhar nao estorna nem baixa estoque.
  assert.match(copy.panel.resolve.routeHint, /não estorna nem baixa estoque/);
});

/** `INCIDENT_RESOLUTIONS_BY_KIND` lido da fonte do servidor: tipo -> resolucoes. */
function serverResolutionsByKind() {
  const all = serverList(incidentSource, "DELIVERY_INCIDENT_RESOLUTIONS");
  const start = incidentSource.indexOf("export const INCIDENT_RESOLUTIONS_BY_KIND");
  const block = incidentSource.slice(start, incidentSource.indexOf("});", start));
  const allowed = new Map();
  for (const match of block.matchAll(
    /([A-Z_]+): (?:ALL_BUT\(([^)]*)\)|Object\.freeze\(\[([^\]]*)\])/g,
  )) {
    const [, kind, excluded, listed] = match;
    const codes = (text) => [...(text ?? "").matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    allowed.set(
      kind,
      excluded !== undefined
        ? all.filter((code) => !codes(excluded).includes(code))
        : codes(listed),
    );
  }
  return allowed;
}

test("4.8d: as acoes que a tela oferece por tipo sao o espelho de INCIDENT_RESOLUTIONS_BY_KIND do servidor", async () => {
  const { incidentActions, DELIVERY_INCIDENT_KINDS } = await import(
    "../components/delivery/delivery-incident-view.ts"
  );
  const allowed = serverResolutionsByKind();
  const kinds = [
    ...serverList(incidentSource, "COURIER_INCIDENT_KINDS"),
    ...serverList(incidentSource, "SYSTEM_INCIDENT_KINDS"),
  ];
  assert.deepEqual([...DELIVERY_INCIDENT_KINDS].sort(), [...kinds].sort());
  assert.deepEqual([...allowed.keys()].sort(), [...kinds].sort());
  const RESOLVING = ["RETRY_NOW", "RETURN_TO_STORE", "NO_ACTION", "CLOSE_WITH_EVIDENCE"];
  for (const kind of kinds) {
    const offered = incidentActions({ kind, status: "OPEN", runId: "run-1" });
    assert.deepEqual(
      offered.filter((action) => RESOLVING.includes(action)).sort(),
      RESOLVING.filter((action) => allowed.get(kind).includes(action)).sort(),
      `acoes de ${kind}`,
    );
  }
  // Encerrada: nada. Encaminhada: nao se encaminha de novo. Sem corrida:
  // sem volta autorizada (409 DELIVERY_INCIDENT_RETURN_NEEDS_RUN).
  assert.deepEqual(incidentActions({ kind: "WRONG_ADDRESS", status: "RESOLVED", runId: "r" }), []);
  assert.ok(!incidentActions({ kind: "WRONG_ADDRESS", status: "ROUTED", runId: "r" }).includes("ROUTE"));
  assert.ok(!incidentActions({ kind: "WRONG_ADDRESS", status: "OPEN", runId: null }).includes("RETURN_TO_STORE"));
});

test("4.8e: o alvo `delivery` do alerta existe dos dois lados, com o endereco da ocorrencia, e a Central recebe a ocorrencia em foco", () => {
  const server = read(
    "../../../../services/api/src/operational-alerts/operational-alerts.service.ts",
  );
  assert.match(server, /\| 'delivery';/);
  assert.match(server, /href: `\/app\/delivery\?\$\{query\.toString\(\)\}`/);
  const api = read("./api.ts");
  const target = api.slice(
    api.indexOf("export type OperationalAlertTarget"),
    api.indexOf("};", api.indexOf("export type OperationalAlertTarget")),
  );
  assert.match(target, /\| "delivery";/);
  assert.match(target, /href\?: string;/);
  const dashboard = read("../pages/OperationalDashboard.tsx");
  assert.match(
    dashboard,
    /focusedIncident=\{\s*operationTarget\?\.section === "delivery"\s*&&\s*operationTarget\.entity !== "delivery"\s*\? operationTarget\.entityId\s*: null\s*\}/,
  );
  // Delivery and incident identifiers belong to different authorities. A
  // handoff delivery must never become an incident-inspector identifier.
  assert.match(
    dashboard,
    /focusedDeliveryId=\{\s*operationTarget\?\.section === "delivery"\s*&&\s*operationTarget\.entity === "delivery"\s*\? operationTarget\.entityId\s*: null\s*\}/,
  );
});

/*
 * 4.6 (V3-INC02): A CORRECAO DO DESTINO E OUTRO CHUNK, pedido pelo painel so
 * quando a loja abre o formulario (o painel ja e sob demanda); o texto vem na
 * parte `deliveryIncident`, que chega com o painel. O botao so aparece nos
 * tipos que o servidor deixa resolver com `ADDRESS_CORRECTED`.
 */
test("4.6: a correcao do destino chega por import() do painel, o gate a cobra e o botao e o espelho dos tipos que aceitam ADDRESS_CORRECTED", async () => {
  const panelSource = read("../components/delivery/DeliveryIncidentPanel.tsx");
  assert.match(
    panelSource,
    /const DeliveryDestinationForm = lazy\(\(\) =>\s*import\("\.\/DeliveryDestinationForm"\)/,
  );
  for (const [name, source] of [
    ["RoutesDeliveries", routes],
    ["RunInspector", inspector],
    ["RunCard", card],
    ["DeliveryIncidentPanel", panelSource],
  ])
    assert.ok(
      !staticImports(source).includes("./DeliveryDestinationForm"),
      `${name} importa o formulario do destino`,
    );
  const gate = read("../../../../scripts/check-web-bundle-budget.mjs");
  const lazyOnly = gate.slice(
    gate.indexOf("const LAZY_ONLY_BY_SECTION"),
    gate.indexOf("});", gate.indexOf("const LAZY_ONLY_BY_SECTION")),
  );
  // O formulario e o cliente que ele divide com o painel (chunk proprio).
  for (const prefix of ["DeliveryDestinationForm-", "incident-api-"])
    assert.ok(lazyOnly.includes(`"${prefix}"`), `gate sem ${prefix}`);

  // O cliente da rota nova: a versao da ENTREGA em If-Match e a chave do gesto.
  const client = read("../components/delivery/incident-api.ts");
  assert.match(client, /`\/delivery\/\$\{encodeURIComponent\(deliveryId\)\}\/destination`/);
  assert.match(client, /headers: \{ "If-Match": `"\$\{version\}"` \}/);

  const { destinationCorrectable } = await import(
    "../components/delivery/delivery-incident-view.ts"
  );
  const allowed = serverResolutionsByKind();
  for (const [kind, resolutions] of allowed) {
    assert.equal(
      destinationCorrectable({ kind, status: "OPEN", deliveryId: "d-1" }),
      resolutions.includes("ADDRESS_CORRECTED"),
      `correcao do destino em ${kind}`,
    );
  }
  // Encerrada ou de nivel corrida: nao ha destino a corrigir.
  assert.equal(destinationCorrectable({ kind: "WRONG_ADDRESS", status: "RESOLVED", deliveryId: "d-1" }), false);
  assert.equal(destinationCorrectable({ kind: "WRONG_ADDRESS", status: "OPEN", deliveryId: null }), false);
});

/*
 * A PILULA NA DOCA ESTREITA (achado das capturas do 4.8): a doca de 20rem
 * (tablet e celular deitado) nao tem lugar para "Entregas", "2 ocorrencias" e
 * "Entregues 37" lado a lado, e o titulo era cortado em "Ent". Ali a palavra
 * sai e fica o numero; o nome acessivel continua inteiro.
 */
test("4.8: na doca estreita a pilula fica so com o numero", () => {
  const css = read("../components/delivery/delivery-workspace.css");
  assert.match(
    css,
    /@media \(max-width: 1024px\) \{[^@]*\.rd-dock-incidents-word \{\s*display: none;\s*\}/,
  );
  assert.match(routes, /className="rd-dock-incidents-word"/);
  assert.match(routes, /aria-label=\{t\("delivery\.incidents\.pill", \{/);
});
