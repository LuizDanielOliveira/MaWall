import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";

const noRequirements = Object.freeze({
  allOf: Object.freeze([]),
  anyOf: Object.freeze([]),
});

const rule = ({ allOf = [], anyOf = [] } = {}) =>
  Object.freeze({
    allOf: Object.freeze([...allOf]),
    anyOf: Object.freeze([...anyOf]),
  });

const query = (id, requirements = noRequirements) =>
  Object.freeze({
    id,
    ...rule(requirements),
    capability: requirements.capability ?? null,
  });

const action = (id, requirements = noRequirements) =>
  Object.freeze({
    id,
    ...rule(requirements),
    capability: requirements.capability ?? null,
  });

const releaseCapability = (key, allowed) =>
  Object.freeze({
    source: "release",
    key,
    allowed: Object.freeze([...allowed]),
  });

const featureFlagCapability = (key) =>
  Object.freeze({
    source: "feature-flag",
    key,
    allowed: Object.freeze([true]),
  });

const integrationManagementCapability = Object.freeze({
  anyOf: Object.freeze([
    releaseCapability("INTEGRATION_WRITES_ENABLED", [true]),
    releaseCapability("IFOOD_MANAGEMENT_ENABLED", [true]),
  ]),
});

const section = ({
  id,
  allOf = [],
  anyOf = [],
  capability = null,
  mobile = "block",
  queries = [],
  actions = [],
}) =>
  Object.freeze({
    id,
    route: `/app/${id}`,
    ...rule({ allOf, anyOf }),
    capability,
    mobile,
    // Route dependency/preload tables are needed only after access is granted.
    // Keep this public loader lazy; loadSectionModule checks authority first.
    loader: () =>
      import("./section-loaders.js").then(({ SECTION_LOADERS }) =>
        SECTION_LOADERS[id](),
      ),
    queries: Object.freeze([...queries]),
    actions: Object.freeze([...actions]),
    telemetry: `dashboard.section.${id}`,
  });

/**
 * Manifesto canônico das seções autenticadas.
 *
 * `allOf`/`anyOf` descrevem a autoridade mínima para sequer montar a seção.
 * `queries` e `actions` refinam recursos internos sem ampliar essa autoridade.
 * Uma capability é sempre a decisão efetiva devolvida pelo servidor; ausência,
 * erro e valor desconhecido falham fechados.
 */
export const SECTION_ACCESS = Object.freeze({
  overview: section({
    id: "overview",
    allOf: ["system.access"],
    queries: [
      query("tables", { allOf: ["table.view"] }),
      query("sessions", { allOf: ["table.view"] }),
      query("kitchen-tickets", { allOf: ["kitchen.queue.view"] }),
      query("bar-tickets", { allOf: ["bar.queue.view"] }),
      query("cash-current", { allOf: ["cash_register.view"] }),
      query("cash-history", { allOf: ["cash_register.view"] }),
      query("products", { allOf: ["product.view"] }),
      query("delivery-overview", { allOf: ["delivery.view"] }),
    ],
    actions: [
      action("navigate-floor", { allOf: ["table.view", "floor_map.view"] }),
      action("navigate-kitchen", { allOf: ["kitchen.queue.view"] }),
      action("navigate-billing", { allOf: ["bill.view"] }),
      action("navigate-cash", { allOf: ["cash_register.view"] }),
      action("navigate-delivery", { allOf: ["delivery.view"] }),
    ],
  }),
  sell: section({
    id: "sell",
    // A tela cria pedido E consulta o catálogo. order.create sozinho não
    // autoriza GET /products, portanto nunca pode montar uma venda sem itens.
    allOf: ["order.create", "product.view"],
    mobile: "allow",
    queries: [query("products", { allOf: ["product.view"] })],
    actions: [action("order-create", { allOf: ["order.create"] })],
  }),
  floor: section({
    id: "floor",
    // O mapa e o snapshot das mesas são APIs distintas e ambas são
    // essenciais para a tela. Um OR aqui criava uma porta pintada.
    allOf: ["floor_map.view", "table.view"],
    queries: [
      query("tables", { allOf: ["table.view"] }),
      query("table-session", { allOf: ["table.view"] }),
      query("products", { allOf: ["product.view"] }),
      query("customers", { allOf: ["customer.view"] }),
    ],
    actions: [
      action("table-open", { allOf: ["table.session.open"] }),
      action("table-status-update", { allOf: ["table.manage"] }),
      action("floor-map-edit", { allOf: ["floor_map.edit"] }),
      action("reservation-manage", { allOf: ["reservation.manage"] }),
      action("order-create", { allOf: ["order.create"] }),
      action("order-item-add", { allOf: ["order.item.add"] }),
      action("order-item-cancel", { allOf: ["order.item.cancel"] }),
      action("order-send", { allOf: ["order.send_to_kitchen"] }),
      action("bill-request", { allOf: ["bill.request_payment"] }),
      action("bill-payment", { allOf: ["bill.payment.register"] }),
      action("bill-close", { allOf: ["bill.close"] }),
      action("table-session-close", { allOf: ["table.session.close"] }),
      action("session-customer", {
        allOf: ["table.session.open", "customer.view"],
      }),
      action("deliver-kitchen", { allOf: ["kitchen.item.ready"] }),
      action("deliver-bar", { allOf: ["bar.item.ready"] }),
    ],
  }),
  tables: section({
    id: "tables",
    allOf: ["table.view"],
    queries: [
      query("tables", { allOf: ["table.view"] }),
      query("table-session", { allOf: ["table.view"] }),
      query("products", { allOf: ["product.view"] }),
      query("customers", { allOf: ["customer.view"] }),
    ],
    actions: [
      action("table-open", { allOf: ["table.session.open"] }),
      action("table-status-update", { allOf: ["table.manage"] }),
      action("reservation-manage", { allOf: ["reservation.manage"] }),
      action("order-create", { allOf: ["order.create"] }),
      action("order-item-add", { allOf: ["order.item.add"] }),
      action("order-item-cancel", { allOf: ["order.item.cancel"] }),
      action("order-send", { allOf: ["order.send_to_kitchen"] }),
      action("bill-request", { allOf: ["bill.request_payment"] }),
      action("bill-payment", { allOf: ["bill.payment.register"] }),
      action("bill-close", { allOf: ["bill.close"] }),
      action("table-session-close", { allOf: ["table.session.close"] }),
      action("session-customer", {
        allOf: ["table.session.open", "customer.view"],
      }),
      action("deliver-kitchen", { allOf: ["kitchen.item.ready"] }),
      action("deliver-bar", { allOf: ["bar.item.ready"] }),
    ],
  }),
  kitchen: section({
    id: "kitchen",
    allOf: ["kitchen.queue.view"],
    queries: [query("kitchen-tickets", { allOf: ["kitchen.queue.view"] })],
    actions: [
      action("kitchen-start", { allOf: ["kitchen.item.start"] }),
      action("kitchen-ready", { allOf: ["kitchen.item.ready"] }),
      action("kitchen-notify", { allOf: ["order.notify_ready"] }),
    ],
  }),
  bar: section({
    id: "bar",
    allOf: ["bar.queue.view"],
    queries: [query("bar-tickets", { allOf: ["bar.queue.view"] })],
    actions: [
      action("bar-start", { allOf: ["bar.item.start"] }),
      action("bar-ready", { allOf: ["bar.item.ready"] }),
      action("bar-notify", { allOf: ["order.notify_ready"] }),
    ],
  }),
  orders: section({
    id: "orders",
    allOf: ["order.view"],
    queries: [
      query("orders", { allOf: ["order.view"] }),
      query("production-print", {
        allOf: ["document.view"],
        anyOf: [
          "document.print_kitchen",
          "document.print_bar",
          "document.print_bill",
        ],
      }),
      query("storefront-inbox", {
        allOf: ["order.view", "order.create"],
      }),
      // A pilula da loja le o turno (sem grade, quem abre a loja e ele).
      query("shift-current", { allOf: ["shift.view"] }),
    ],
    actions: [
      action("order-create", {
        allOf: ["order.create", "product.view"],
      }),
      action("order-create-delivery", {
        allOf: ["delivery.create", "product.view"],
      }),
      action("order-cancel", { allOf: ["order.item.cancel"] }),
      // Editar o pedido ja feito (06/11/2026): a mesma permissao de por item
      // no pedido, mais ver o cardapio para escolher o que entra.
      action("order-edit", { allOf: ["order.item.add", "product.view"] }),
      action("order-send", { allOf: ["order.send_to_kitchen"] }),
      action("print-kitchen", {
        allOf: ["document.view", "document.print_kitchen"],
      }),
      action("print-bar", { allOf: ["document.view", "document.print_bar"] }),
      action("print-cashier", {
        allOf: ["document.view", "document.print_bill"],
      }),
      action("print-repeat", { allOf: ["document.view", "document.reprint"] }),
      action("order-notify", { allOf: ["order.notify_ready"] }),
      /*
       * PAUSA DE EMERGENCIA DA LOJA, NA TELA EM QUE O TURNO ACONTECE.
       *
       * O controle existia so em Configuracoes > Loja online, e quem opera a
       * fila no meio do turno nao chega la: quando a cozinha afoga, o caminho
       * para parar de receber pedido novo tinha quatro cliques e uma troca de
       * secao. Aqui ele fica ao lado da fila que esta transbordando.
       *
       * `branch.manage` E A MESMA PERMISSAO DO SERVIDOR, e nao uma escolha da
       * tela: `PUT /v1/storefront/config/pause` cobra exatamente isso
       * (`route-authority-inventory.spec.ts`, "PUT /v1/storefront/config/pause
       * | branch.manage"). Afrouxar aqui nao daria o poder a mais ninguem —
       * daria um botao que responde 403, que e pior que botao nenhum.
       */
      action("storefront-pause", { allOf: ["branch.manage"] }),
      action("channel-delivery-confirm", { allOf: ["delivery.deliver"] }),
      // "Saiu para entrega" do pedido do iFood com frota propria: o MESMO ato
      // do despacho na Central de Rotas, a mesma permissao.
      action("channel-dispatch", { allOf: ["delivery.dispatch"] }),
    ],
  }),
  /*
   * TELA DE TUDO (07/11/2026): pedidos novos, cozinha, prontos, motoboys e
   * mesas numa tela so. Ela NAO concede nada: cada pedaco continua fechado
   * pela permissao que o controller dele cobra (route-authority-inventory),
   * e quem nao tem uma parte ve a tela sem aquela parte. Entra quem ve
   * pedidos; o que ela mostra e faz
   * e decidido pelos manifestos que ja existem (Pedidos, Entregas, Cozinha,
   * Bar, Mesas, Caixa), pela mesma funcao (`features/tudo/TudoScreen.tsx`,
   * `tudoAccess`): a mesma pessoa pode o mesmo aqui e la, e o manifesto nao
   * repete regra -- nem bytes, porque ele viaja na entrada do painel.
   */
  tudo: section({
    id: "tudo",
    allOf: ["order.view"],
    queries: [query("orders", { allOf: ["order.view"] })],
    actions: [],
  }),
  billing: section({
    id: "billing",
    allOf: ["bill.view"],
    queries: [
      query("bills", { allOf: ["bill.view"] }),
      query("tables", { allOf: ["table.view"] }),
      query("cash-current", { allOf: ["cash_register.view"] }),
    ],
    actions: [
      action("bill-request", { allOf: ["bill.request_payment"] }),
      action("bill-payment", { allOf: ["bill.payment.register"] }),
      action("bill-discount", { allOf: ["bill.discount.apply"] }),
      action("bill-reverse", { allOf: ["bill.payment.reverse"] }),
      action("bill-close", { allOf: ["bill.close"] }),
      action("table-session-close", { allOf: ["table.session.close"] }),
    ],
  }),
  cash: section({
    id: "cash",
    allOf: ["cash_register.view"],
    queries: [
      query("cash-current", { allOf: ["cash_register.view"] }),
      query("cash-history", { allOf: ["cash_register.view"] }),
      query("shifts", { allOf: ["shift.view"] }),
    ],
    actions: [
      action("cash-manage", { allOf: ["cash_register.manage"] }),
      action("cash-withdraw", { allOf: ["cash_register.withdraw"] }),
      action("cash-adjust", { allOf: ["cash_register.adjust"] }),
      action("shift-manage", { allOf: ["shift.manage"] }),
    ],
  }),
  menu: section({
    id: "menu",
    // category.view nunca existiu na API; produtos e categorias são ambos
    // protegidos por product.view no backend.
    allOf: ["product.view"],
    queries: [
      query("products", { allOf: ["product.view"] }),
      query("inventory", { allOf: ["inventory.view"] }),
    ],
    actions: [
      action("product-manage", { allOf: ["product.manage"] }),
      action("inventory-manage", { allOf: ["inventory.manage"] }),
      action("brand-manage", { allOf: ["branch.manage"] }),
    ],
  }),
  inventory: section({
    id: "inventory",
    // ingredient.view também nunca existiu na API; todas as leituras de
    // insumo/estoque exigem inventory.view.
    allOf: ["inventory.view"],
    queries: [
      query("inventory", { allOf: ["inventory.view"] }),
      query("products", { allOf: ["product.view"] }),
    ],
    actions: [
      action("inventory-manage", { allOf: ["inventory.manage"] }),
      action("supplier-manage", { allOf: ["supplier.manage"] }),
    ],
  }),
  customers: section({
    id: "customers",
    allOf: ["customer.view"],
    mobile: "allow",
    queries: [query("customers", { allOf: ["customer.view"] })],
    actions: [action("customer-manage", { allOf: ["customer.manage"] })],
  }),
  marketing: section({
    id: "marketing",
    allOf: ["branch.manage", "product.view"],
    mobile: "allow",
    queries: [
      query("campaigns", { allOf: ["branch.manage", "product.view"] }),
      query("results", { allOf: ["report.view"] }),
    ],
    actions: [
      action("campaign-manage", { allOf: ["branch.manage", "product.view"] }),
      action("catalog-import", { allOf: ["product.manage", "product.view"] }),
    ],
  }),
  reservations: section({
    id: "reservations",
    // A tela pode operar agenda ou fila de forma independente. Cada subfonte
    // continua fechada pela permissão que o respectivo controller cobra.
    anyOf: ["reservation.manage", "waitlist.manage"],
    queries: [
      query("reservations", { allOf: ["reservation.manage"] }),
      query("waitlist", { allOf: ["waitlist.manage"] }),
      query("tables", { allOf: ["table.view"] }),
    ],
    actions: [
      action("reservation-manage", { allOf: ["reservation.manage"] }),
      action("waitlist-manage", { allOf: ["waitlist.manage"] }),
    ],
  }),
  alerts: section({
    id: "alerts",
    allOf: ["alert.view"],
    queries: [
      query("alerts", { allOf: ["alert.view"] }),
      query("shift-current", { allOf: ["shift.view"] }),
      query("assignable-users", { allOf: ["alert.manage"] }),
    ],
    actions: [action("alert-manage", { allOf: ["alert.manage"] })],
  }),
  reports: section({
    id: "reports",
    allOf: ["report.view"],
    mobile: "allow",
    queries: [query("reports", { allOf: ["report.view"] })],
    actions: [action("report-export", { allOf: ["report.export"] })],
  }),
  integrations: section({
    id: "integrations",
    allOf: ["settings.view"],
    queries: [
      query("integration-readiness", { allOf: ["settings.view"] }),
      query("integration-configuration", { allOf: ["settings.manage"] }),
      query("integrations", {
        allOf: ["settings.manage"],
        capability: integrationManagementCapability,
      }),
    ],
    actions: [
      action("integration-configure", { allOf: ["settings.manage"] }),
      action("integration-manage", {
        allOf: ["settings.manage"],
        capability: integrationManagementCapability,
      }),
      // Piloto de pedidos do iFood (25/09/2026): quem manda no pedido e o
      // vinculo item do iFood -> produto daqui, sem abrir o pacote amplo.
      // Mesmo gate e mesma permissao das rotas no servidor.
      action("integration-orders-prepare", {
        allOf: ["settings.manage"],
        capability: releaseCapability("IFOOD_ORDERS_ENABLED", [true]),
      }),
      action("catalog-publish", {
        allOf: ["settings.manage", "menu.manage", "product.view"],
        capability: integrationManagementCapability,
      }),
    ],
  }),
  onboarding: section({
    id: "onboarding",
    allOf: ["settings.manage"],
    queries: [query("onboarding", { allOf: ["settings.manage"] })],
    actions: [action("onboarding-manage", { allOf: ["settings.manage"] })],
  }),
  delivery: section({
    id: "delivery",
    allOf: ["delivery.view"],
    capability: releaseCapability("DELIVERY_ENABLED", [true]),
    queries: [query("delivery-overview", { allOf: ["delivery.view"] })],
    actions: [
      action("delivery-assign", { allOf: ["delivery.assign"] }),
      action("delivery-dispatch", { allOf: ["delivery.dispatch"] }),
      action("delivery-confirm", { allOf: ["delivery.deliver"] }),
      action("delivery-return", { allOf: ["delivery.return"] }),
      // Fechar a entrega sem o codigo da porta (a Tela de Tudo faz isso com um
      // aviso): a mesma chave da liberacao da Central de Rotas.
      action("delivery-code-waive", { allOf: ["delivery.code.waive"] }),
      action("delivery-courier-manage", {
        allOf: ["delivery.courier.manage"],
      }),
      action("delivery-driver-manage", { allOf: ["delivery.manage"] }),
      action("delivery-optimize", { allOf: ["delivery.dispatch"] }),
    ],
  }),
  ai: section({
    id: "ai",
    allOf: ["report.view"],
    capability: releaseCapability("AI_MODE", [
      "read-only",
      "confirm",
      "autonomous",
    ]),
    queries: [
      query("brain", { allOf: ["report.view"] }),
      query("branch-current", { allOf: ["system.access"] }),
    ],
    actions: [
      action("brain-command", { allOf: ["report.view"] }),
      action("initiative-manage", { allOf: ["settings.manage"] }),
      action("autopilot-manage", { allOf: ["table.manage"] }),
    ],
  }),
  settings: section({
    id: "settings",
    anyOf: [
      "settings.view",
      "user.view",
      "role.view",
      "delivery.config.manage",
      "alert.view",
    ],
    mobile: "allow",
    queries: [
      query("branch-settings", { allOf: ["settings.view"] }),
      query("users", { allOf: ["user.view"] }),
      query("roles", { allOf: ["role.view"] }),
      query("delivery-config", { allOf: ["delivery.view"] }),
      query("storefront-config", { allOf: ["branch.manage"] }),
      query("alert-delivery", { allOf: ["alert.view"] }),
    ],
    actions: [
      action("settings-manage", { allOf: ["settings.manage"] }),
      action("users-manage", { allOf: ["user.manage"] }),
      action("roles-manage", { allOf: ["role.manage"] }),
      action("storefront-manage", { allOf: ["branch.manage"] }),
      action("delivery-config-manage", {
        allOf: ["delivery.config.manage"],
      }),
      action("tenant-manage", { allOf: ["tenant.manage"] }),
    ],
  }),
  help: section({
    id: "help",
    allOf: ["system.access"],
    capability: featureFlagCapability("HELP_CENTER_ENABLED"),
    mobile: "direct",
    queries: [],
    actions: [],
  }),
});

const manifestIds = Object.keys(SECTION_ACCESS);
if (
  manifestIds.length !== DASHBOARD_SECTION_IDS.length ||
  DASHBOARD_SECTION_IDS.some((id) => !SECTION_ACCESS[id])
) {
  throw new Error(
    "SECTION_ACCESS must define every dashboard section exactly once",
  );
}

/**
 * As duas filas de produção do KDS, ligadas às seções do manifesto.
 *
 * O KDS (`src/kds/`) roda em DOIS modos — embutido no dashboard (`KdsSection`,
 * carregado pelo loader das seções `kitchen`/`bar` acima) e em quiosque numa
 * rota própria (`/kds?queue=bar`). O modo quiosque redigitava as permissões à
 * mão (`granted.includes("kitchen.item.start")`), o que é a mesma autoridade
 * escrita duas vezes: a tela cheia do monitor da cozinha podia divergir da aba
 * do dashboard sem que nada acusasse, porque nenhuma das duas cópias era prova
 * da outra. Agora as duas leem daqui.
 */
const PRODUCTION_QUEUE_ACTIONS = Object.freeze({
  kitchen: Object.freeze({
    start: "kitchen-start",
    ready: "kitchen-ready",
    notify: "kitchen-notify",
  }),
  bar: Object.freeze({
    start: "bar-start",
    ready: "bar-ready",
    notify: "bar-notify",
  }),
});

// Integridade em tempo de carga, igual à verificação das seções acima: se
// alguém renomear `kitchen-ready` no manifesto, o KDS não pode passar a
// responder "não pode" em silêncio — a folha inteira precisa recusar a carga.
for (const [sectionId, actions] of Object.entries(PRODUCTION_QUEUE_ACTIONS)) {
  const definition = sectionDefinition(sectionId);
  if (!definition) {
    throw new Error(`Production queue section is missing: ${sectionId}`);
  }
  for (const actionId of Object.values(actions)) {
    if (!definition.actions.some(({ id }) => id === actionId)) {
      throw new Error(
        `Production queue action is missing from SECTION_ACCESS: ${sectionId}.${actionId}`,
      );
    }
  }
}

/**
 * Busca a seção pelo id, SEM cair na cadeia de protótipos.
 *
 * `SECTION_ACCESS["__proto__"]` não é `undefined`: devolve `Object.prototype`,
 * que é truthy e passa direto pelo `if (!definition)` de todo mundo aqui. O
 * resultado não era "seção desconhecida" — era `requirements.allOf.every` sobre
 * `undefined`, ou seja, um TypeError estourando dentro da decisão de acesso.
 * O mesmo vale para `constructor`, `toString` e o resto de `Object.prototype`.
 *
 * O id não é literal do código: ele vem da URL (`/app/:section`). Uma exceção
 * dentro da função que decide quem pode ver o quê é a pior forma de recusar —
 * ela não recusa, ela quebra a tela, e o que a chamou pode nem ter `catch`.
 * Encontrado em 29/08/2026 ao escrever o teste de fila desconhecida do KDS.
 */
function sectionDefinition(sectionId) {
  return Object.hasOwn(SECTION_ACCESS, sectionId)
    ? SECTION_ACCESS[sectionId]
    : undefined;
}

function requirementsAllow(requirements, permissionSet) {
  const allAllowed = requirements.allOf.every((permission) =>
    permissionSet.has(permission),
  );
  const anyAllowed =
    requirements.anyOf.length === 0 ||
    requirements.anyOf.some((permission) => permissionSet.has(permission));
  return allAllowed && anyAllowed;
}

function capabilityAllows(capability, context) {
  if (!capability) return true;
  if (Array.isArray(capability.anyOf)) {
    return capability.anyOf.some((candidate) =>
      capabilityAllows(candidate, context),
    );
  }
  const source =
    capability.source === "feature-flag"
      ? context.featureFlags
      : context.releaseCapabilities;
  return capability.allowed.includes(source?.[capability.key]);
}

export function sectionCapabilityAllows(sectionId, context = {}) {
  const definition = sectionDefinition(sectionId);
  return Boolean(
    definition && capabilityAllows(definition.capability, context),
  );
}

export function sectionAccessDecision(sectionId, context = {}) {
  const definition = sectionDefinition(sectionId);
  if (!definition) {
    return Object.freeze({ allowed: false, reason: "unknown-section" });
  }

  const permissionSet = new Set(context.permissions ?? []);
  if (!requirementsAllow(definition, permissionSet)) {
    return Object.freeze({ allowed: false, reason: "permission" });
  }
  if (!sectionCapabilityAllows(sectionId, context)) {
    return Object.freeze({ allowed: false, reason: "capability" });
  }
  return Object.freeze({ allowed: true, reason: null });
}

export function isSectionPermissionAllowed(sectionId, permissions = []) {
  const definition = sectionDefinition(sectionId);
  return Boolean(
    definition && requirementsAllow(definition, new Set(permissions)),
  );
}

export function authorizedDashboardSections(context = {}, candidates) {
  const source = candidates ?? DASHBOARD_SECTION_IDS;
  return source.filter(
    (sectionId) => sectionAccessDecision(sectionId, context).allowed,
  );
}

export function authorizedMobileSections(context = {}) {
  return authorizedDashboardSections(context).filter(
    (sectionId) => SECTION_ACCESS[sectionId].mobile === "allow",
  );
}

export function sectionAllowsQuery(sectionId, queryId, context = {}) {
  if (!sectionAccessDecision(sectionId, context).allowed) return false;
  const definition = sectionDefinition(sectionId);
  const queryDefinition = definition.queries.find(({ id }) => id === queryId);
  return Boolean(
    queryDefinition &&
    requirementsAllow(queryDefinition, new Set(context.permissions ?? [])) &&
    capabilityAllows(queryDefinition.capability, context),
  );
}

export function sectionsAllowQuery(sectionIds, queryId, context = {}) {
  return sectionIds.some((sectionId) =>
    sectionAllowsQuery(sectionId, queryId, context),
  );
}

export function sectionAllowsAction(sectionId, actionId, context = {}) {
  if (!sectionAccessDecision(sectionId, context).allowed) return false;
  const definition = sectionDefinition(sectionId);
  const actionDefinition = definition.actions.find(({ id }) => id === actionId);
  return Boolean(
    actionDefinition &&
    requirementsAllow(actionDefinition, new Set(context.permissions ?? [])) &&
    capabilityAllows(actionDefinition.capability, context),
  );
}

const DENIED_QUEUE = Object.freeze({
  canView: false,
  canStart: false,
  canReady: false,
  canDeliver: false,
  canSignalReady: false,
});

/**
 * Autoridade de uma fila de produção (`kitchen` | `bar`), DERIVADA do manifesto.
 *
 * É o que o KDS consome nos dois modos. Fila desconhecida devolve tudo negado —
 * fail-closed, e não o antigo `kind === "bar" ? "bar" : "kitchen"`, que
 * silenciosamente tratava qualquer valor estranho como cozinha.
 *
 * `canDeliver` acompanha `canReady` de propósito: entregar o pedido no passe é
 * a mesma autoridade de declará-lo pronto (`*.item.ready` no backend), e não
 * existe ação separada no manifesto porque não existe permissão separada.
 */
export function productionQueueAuthority(queueId, context = {}) {
  const actions = PRODUCTION_QUEUE_ACTIONS[queueId];
  if (!actions) return DENIED_QUEUE;

  if (!sectionAccessDecision(queueId, context).allowed) return DENIED_QUEUE;

  const canReady = sectionAllowsAction(queueId, actions.ready, context);
  return Object.freeze({
    canView: true,
    canStart: sectionAllowsAction(queueId, actions.start, context),
    canReady,
    canDeliver: canReady,
    canSignalReady: sectionAllowsAction(queueId, actions.notify, context),
  });
}

/**
 * Portão do console de plataforma (`/platform`), fora do manifesto de seções
 * porque não é uma seção do dashboard — é a superfície CROSS-TENANT, cujo par
 * no servidor é o `SuperAdminGuard`.
 *
 * Estava escrito na página como `Boolean(user?.isSuperAdmin)`, sem nenhum teste
 * (era o único portão do front nessa situação). `Boolean` é um coador largo
 * demais para um portão: qualquer valor TRUTHY abre. A string `"false"` abre.
 * O número `1` abre. `"no"` abre. O campo chega do servidor como opcional
 * (`isSuperAdmin?: boolean` em `lib/api.ts`), ou seja, atravessa JSON — e um
 * dia em que ele voltasse como texto, o console cross-tenant abriria para
 * quem não é super-admin, sem erro nenhum na tela.
 *
 * A comparação estrita é a mesma que `auth-context.tsx` já usa na impressão
 * digital de autorização (`user.isSuperAdmin === true`); a página é que estava
 * fora de compasso com o resto da sessão.
 */
export function platformConsoleDecision(user) {
  if (!user || typeof user !== "object") {
    return Object.freeze({ allowed: false, reason: "no-session" });
  }
  if (user.isSuperAdmin !== true) {
    return Object.freeze({ allowed: false, reason: "not-super-admin" });
  }
  return Object.freeze({ allowed: true, reason: null });
}

/** Atalho booleano do portão acima, para uso direto na renderização. */
export function isPlatformConsoleAllowed(user) {
  return platformConsoleDecision(user).allowed;
}

export function sectionRequiresCapability(sectionId) {
  return Boolean(sectionDefinition(sectionId)?.capability);
}

export function sectionPermissionSnapshot(sectionId, context = {}) {
  if (!sectionAccessDecision(sectionId, context).allowed) return [];
  return [...(context.permissions ?? [])];
}

export function loadSectionModule(sectionId, context, loaderOverride) {
  const definition = sectionDefinition(sectionId);
  if (!definition)
    return Promise.reject(new Error("Unknown dashboard section"));
  if (context && !sectionAccessDecision(sectionId, context).allowed) {
    return Promise.reject(new Error("Forbidden dashboard section"));
  }
  return (loaderOverride ?? definition.loader)();
}
