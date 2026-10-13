import {
  BRAIN_SURFACES,
  DASHBOARD_AREA_SURFACES,
  DASHBOARD_SECTIONS,
  HELP_ACTION_INVENTORY,
  HELP_CATALOG_RELEASE_SHA,
  HELP_CENTER_FLAG,
  HELP_PERMISSION_INVENTORY,
  HELP_ROUTE_INVENTORY,
  HELP_SURFACE_INVENTORY,
  INTEGRATION_TABS,
  KDS_SURFACES,
  ONBOARDING_SURFACES,
  PLATFORM_TABS,
  REPORT_IDS,
  SETTINGS_SURFACES,
} from "./inventory.js";
import { HELP_PROCEDURES } from "./procedures.js";
import type {
  HelpAction,
  HelpAudience,
  HelpCatalog,
  HelpPage,
  HelpPermissionMode,
  HelpState,
  HelpSurface,
  LocalizedText,
} from "./types.js";

const text = (ptBR: string, enUS: string): LocalizedText => ({
  "pt-BR": ptBR,
  "en-US": enUS,
});

/*
 * Superfícies e ações continuam sendo referência estrutural, e isso não é
 * defeito: elas descrevem o que a tela tem, e é para isso que servem. O que
 * mudou foi a PÁGINA, que agora pode carregar procedimento de verdade e por
 * isso ganhou resumo próprio logo abaixo.
 */
const structuralSummary = (name: LocalizedText): LocalizedText =>
  text(
    `${name["pt-BR"]}: referência de identificadores, permissões e estados.`,
    `${name["en-US"]}: reference of identifiers, permissions and states.`,
  );

/*
 * O RESUMO CONTA O QUE A PÁGINA REALMENTE TEM.
 *
 * Antes havia um texto só, para todas: "referência estrutural — o procedimento
 * detalhado aguarda validação humana". Ele descrevia o catálogo inteiro num
 * momento em que nenhuma página tinha procedimento, e virou mentira assim que
 * algumas passaram a ter. Pior: era a primeira frase que o dono lia em toda
 * tela de ajuda, o que fazia a Central inteira parecer inacabada mesmo onde já
 * havia conteúdo.
 */
const pageSummary = (
  name: LocalizedText,
  quantidadeDeProcedimentos: number,
): LocalizedText => {
  if (quantidadeDeProcedimentos === 0) {
    return text(
      `Referência estrutural de ${name["pt-BR"]}: telas, ações e permissões. O passo a passo desta área ainda não foi escrito.`,
      `Structural reference for ${name["en-US"]}: screens, actions and permissions. The step-by-step for this area has not been written yet.`,
    );
  }
  const plural = quantidadeDeProcedimentos > 1;
  return text(
    `${quantidadeDeProcedimentos} procedimento${plural ? "s" : ""} passo a passo de ${name["pt-BR"]}, mais a referência de telas, ações e permissões.`,
    `${quantidadeDeProcedimentos} step-by-step procedure${plural ? "s" : ""} for ${name["en-US"]}, plus the reference of screens, actions and permissions.`,
  );
};

export const HELP_STATES: readonly HelpState[] = Object.freeze([
  {
    stateId: "state.default",
    kind: "default",
    label: text("Disponível", "Available"),
    description: text(
      "A superfície pode ser usada.",
      "The surface can be used.",
    ),
  },
  {
    stateId: "state.loading",
    kind: "loading",
    label: text("Carregando", "Loading"),
    description: text(
      "Os dados ainda estão chegando.",
      "Data is still loading.",
    ),
  },
  {
    stateId: "state.empty",
    kind: "empty",
    label: text("Sem dados", "No data"),
    description: text(
      "Não há registros para exibir.",
      "There are no records to show.",
    ),
  },
  {
    stateId: "state.error",
    kind: "error",
    label: text("Falha", "Failure"),
    description: text(
      "A operação não concluiu.",
      "The operation did not complete.",
    ),
  },
  {
    stateId: "state.permission",
    kind: "permission",
    label: text("Acesso restrito", "Restricted access"),
    description: text(
      "A sessão não possui a permissão exigida.",
      "The session does not have the required permission.",
    ),
  },
  {
    stateId: "state.offline",
    kind: "offline",
    label: text("Offline", "Offline"),
    description: text(
      "A conexão está indisponível.",
      "The connection is unavailable.",
    ),
  },
  {
    stateId: "state.disabled",
    kind: "disabled",
    label: text("Desativado", "Disabled"),
    description: text(
      "A capacidade está desativada por configuração.",
      "The capability is disabled by configuration.",
    ),
  },
]);

const DEFAULT_STATE_IDS = HELP_STATES.map((state) => state.stateId);

const DASHBOARD_LABELS: Record<
  (typeof DASHBOARD_SECTIONS)[number],
  LocalizedText
> = {
  overview: text("Visão geral", "Overview"),
  sell: text("Vender", "Sell"),
  floor: text("Mapa do salão", "Floor map"),
  tables: text("Mesas", "Tables"),
  kitchen: text("Cozinha", "Kitchen"),
  bar: text("Bar", "Bar"),
  orders: text("Pedidos", "Orders"),
  billing: text("Conta", "Bill"),
  cash: text("Caixa", "Cash"),
  menu: text("Cardápio", "Menu"),
  inventory: text("Estoque", "Inventory"),
  customers: text("Clientes", "Customers"),
  reservations: text("Reservas", "Reservations"),
  alerts: text("Central operacional", "Operations center"),
  reports: text("Relatórios", "Reports"),
  integrations: text("Integrações", "Integrations"),
  onboarding: text("Implantação", "Implementation"),
  delivery: text("Rotas e entregas", "Routes and delivery"),
  // O menu do painel chama esta tela de "Sinapse" desde 11/10/2026: abre na
  // conversa, com a aba "Turno" ao lado.
  ai: text("Sinapse", "Sinapse"),
  settings: text("Configurações", "Settings"),
  help: text("Central de Ajuda", "Help Center"),
};

const REPORT_LABELS: Record<(typeof REPORT_IDS)[number], LocalizedText> = {
  day: text("O dia", "The day"),
  ask: text("Perguntar", "Ask"),
  overview: text("Visão geral", "Overview"),
  full: text("Relatório completo", "Full report"),
  impact: text("Impacto", "Impact"),
  reconciliation: text("Reconciliação", "Reconciliation"),
  consistency: text("Consistência", "Consistency"),
  payments: text("Pagamentos", "Payments"),
  gateway: text("Extrato do gateway", "Gateway statement"),
  channels: text("Canais", "Channels"),
  products: text("Produtos", "Products"),
  cash: text("Caixa", "Cash"),
  tables: text("Mesas", "Tables"),
  production: text("Produção", "Production"),
  inventory: text("Estoque", "Inventory"),
  customers: text("Clientes", "Customers"),
  reservations: text("Reservas", "Reservations"),
};

const SETTINGS_LABELS: Record<
  (typeof SETTINGS_SURFACES)[number],
  LocalizedText
> = {
  general: text("Geral", "General"),
  financial: text("Financeiro", "Financial"),
  cash: text("Caixa", "Cash"),
  stock: text("Estoque", "Stock"),
  orders: text("Pedidos", "Orders"),
  production: text("Produção", "Production"),
  reservations: text("Reservas", "Reservations"),
  tables: text("Mesas", "Tables"),
  map: text("Mapa", "Map"),
  print: text("Impressão", "Printing"),
  security: text("Segurança", "Security"),
  "personal-security": text("Segurança pessoal", "Personal security"),
  personalization: text("Personalização", "Personalization"),
  "alert-delivery": text("Aviso de alerta", "Alert delivery"),
  storefront: text("Link público", "Public link"),
  // O painel se chama "Usuários e cargos" na tela (admin.title).
  users: text("Usuários e cargos", "Users and roles"),
  subscription: text("Assinatura", "Subscription"),
};

const BRAIN_LABELS: Record<(typeof BRAIN_SURFACES)[number], LocalizedText> = {
  clarification: text("Respostas guiadas", "Guided answers"),
  "conversation-memory": text(
    "O que a Sinapse lembra desta conversa",
    "What Sinapse remembers from this conversation",
  ),
  now: text("Agora", "Now"),
  forecast: text("Previsão", "Forecast"),
  memory: text("Memória", "Memory"),
  autonomy: text("Autonomia", "Autonomy"),
  health: text("Saúde", "Health"),
  audit: text("Auditoria", "Audit"),
  chat: text("Conversa", "Chat"),
  council: text("Conselho", "Council"),
  menu: text("Cardápio", "Menu"),
  stock: text("Estoque", "Stock"),
  daily: text("Resumo diário", "Daily summary"),
  benchmark: text("Benchmark", "Benchmark"),
  metacognition: text("Metacognição", "Metacognition"),
  discoveries: text("Descobertas", "Discoveries"),
  initiative: text("Iniciativa", "Initiative"),
};

const ONBOARDING_LABELS: Record<
  (typeof ONBOARDING_SURFACES)[number],
  LocalizedText
> = {
  business_profile: text("Perfil do negócio", "Business profile"),
  branch_operations: text("Operação da filial", "Branch operations"),
  catalog: text("Catálogo", "Catalog"),
  team_access: text("Acesso da equipe", "Team access"),
  payments_setup: text("Configuração de pagamentos", "Payments setup"),
  fiscal_setup: text("Configuração fiscal", "Fiscal setup"),
  pos_integration: text("Integração de PDV", "POS integration"),
  impact_baseline: text("Linha de base de impacto", "Impact baseline"),
  go_live_review: text("Revisão de go-live", "Go-live review"),
};

const INTEGRATION_LABELS: Record<
  (typeof INTEGRATION_TABS)[number],
  LocalizedText
> = {
  overview: text("Visão geral", "Overview"),
  orders: text("Pedidos", "Orders"),
  store: text("Loja", "Store"),
  catalog: text("Cardápio", "Catalog"),
  reviews: text("Avaliações", "Reviews"),
  finance: text("Financeiro", "Finance"),
  activity: text("Atividade", "Activity"),
  health: text("Saúde", "Health"),
  settings: text("Configurações", "Settings"),
};

type ActionSpec = Readonly<{
  actionId: string;
  surfaceId: string;
  label: LocalizedText;
  permissions?: readonly string[];
  permissionMode?: HelpPermissionMode;
}>;

const action = (
  actionId: string,
  surfaceId: string,
  ptBR: string,
  enUS: string,
  permissions: readonly string[] = [],
  permissionMode: HelpPermissionMode = "all",
): ActionSpec => ({
  actionId,
  surfaceId,
  label: text(ptBR, enUS),
  permissions,
  permissionMode,
});

const ACTION_SPECS: readonly ActionSpec[] = [
  action("shell.help.open", "dashboard.help.main", "Abrir ajuda", "Open help"),
  action("help.search", "dashboard.help.main", "Buscar ajuda", "Search help"),
  action(
    "help.open-page",
    "dashboard.help.main",
    "Abrir artigo",
    "Open article",
  ),
  action(
    "help.close-drawer",
    "dashboard.help.main",
    "Fechar ajuda",
    "Close help",
  ),
  action(
    "overview.refresh",
    "dashboard.overview.main",
    "Atualizar operação",
    "Refresh operation",
  ),
  action(
    "overview.open-floor",
    "dashboard.overview.main",
    "Abrir salão",
    "Open floor",
  ),
  action(
    "floor.open-table",
    "dashboard.floor.main",
    "Abrir mesa",
    "Open table",
    ["table.view"],
  ),
  action("floor.edit-map", "dashboard.floor.main", "Editar mapa", "Edit map", [
    "floor_map.edit",
  ]),
  // O estado da mesa muda pelos botoes da tela da mesa: "Bloquear mesa",
  // "Desbloquear mesa" e "Marcar como limpa", com a permissao table.manage
  // (era floor_map.edit, que e a de editar o desenho do mapa).
  action(
    "floor.change-table-status",
    "dashboard.floor.table",
    "Bloquear mesa",
    "Block table",
    ["table.manage"],
  ),
  action(
    "floor.unblock-table",
    "dashboard.floor.table",
    "Desbloquear mesa",
    "Unblock table",
    ["table.manage"],
  ),
  action(
    "floor.mark-clean",
    "dashboard.floor.table",
    "Marcar como limpa",
    "Mark as clean",
    ["table.manage"],
  ),
  action(
    "floor.open-and-order",
    "dashboard.floor.table",
    "Abrir e adicionar pedido",
    "Open and add order",
    ["table.session.open"],
  ),
  action(
    "floor.send-order",
    "dashboard.floor.table",
    "Enviar pedido",
    "Send order",
    ["order.send_to_kitchen"],
  ),
  action(
    "floor.close-bill",
    "dashboard.floor.table",
    "Fechar conta",
    "Close bill",
    ["bill.request_payment"],
  ),
  action(
    "floor.register-payment",
    "dashboard.floor.table",
    "Registrar pagamento",
    "Register payment",
    ["bill.payment.register"],
  ),
  action(
    "floor.close-attendance",
    "dashboard.floor.table",
    "Encerrar atendimento e enviar para limpeza",
    "End service and send to cleaning",
    ["table.session.close"],
  ),
  action(
    "floor.cancel-empty-session",
    "dashboard.floor.table",
    "Cancelar mesa sem consumo",
    "Cancel table without consumption",
    ["table.session.close"],
  ),
  action(
    "tables.open-table",
    "dashboard.tables.main",
    "Abrir atendimento",
    "Open service",
    ["table.view"],
  ),
  action(
    "sell.search-product",
    "dashboard.sell.main",
    "Buscar produto",
    "Search product",
    ["order.create"],
  ),
  action(
    "sell.register-sale",
    "dashboard.sell.main",
    "Registrar venda",
    "Register sale",
    ["order.create"],
  ),
  action("kds.filter-status", "kds.flow", "Filtrar estado", "Filter status"),
  action("kds.change-view", "kds.flow", "Trocar visualização", "Change view"),
  action(
    "kds.start-ticket",
    "kds.flow",
    "Iniciar preparo",
    "Start preparation",
    ["kitchen.item.start", "bar.item.start"],
    "any",
  ),
  action(
    "kds.mark-ready",
    "kds.flow",
    "Marcar pronto",
    "Mark ready",
    ["kitchen.item.ready", "bar.item.ready"],
    "any",
  ),
  action(
    "kds.deliver-ticket",
    "kds.pass",
    "Entregue ao salão",
    "Delivered to the floor",
    ["kitchen.item.ready", "bar.item.ready"],
    "any",
  ),
  action("kds.toggle-demo", "kds.grid", "Alternar demonstração", "Toggle demo"),
  /*
   * TELAS PRINCIPAIS: OS BOTOES QUE EXISTEM DE VERDADE (11/10/2026).
   *
   * Cada rotulo abaixo e o texto do botao na tela (apps/web/src/i18n), e cada
   * permissao e a que a tela cobra para mostra-lo (apps/web/src/lib/
   * section-access.js) e o servidor cobra para executa-lo. Rotulo antigo que
   * nao existia na tela ("Alterar disponibilidade", "Ajustar estoque",
   * "Encerrar turno", "Gerenciar cliente") virou o rotulo real, mantendo o
   * mesmo actionId. Quem mudar um botao destas telas atualiza aqui: a Sinapse
   * explica o caminho com estes nomes e nao inventa botao que nao esta aqui.
   */
  action("orders.create", "dashboard.orders.main", "Novo pedido", "New order", [
    "order.create",
    "product.view",
  ]),
  action(
    "orders.cancel-item",
    "dashboard.orders.main",
    "Cancelar pedido",
    "Cancel order",
    ["order.item.cancel"],
  ),
  action(
    "orders.send-to-production",
    "dashboard.orders.main",
    "Aceitar pedido",
    "Accept order",
    ["order.send_to_kitchen"],
  ),
  action("orders.reject", "dashboard.orders.main", "Recusar", "Reject", [
    "order.send_to_kitchen",
  ]),
  action(
    "orders.notify-ready",
    "dashboard.orders.main",
    "Avisar que está pronto",
    "Notify it is ready",
    ["order.notify_ready"],
  ),
  action(
    "orders.dispatch",
    "dashboard.orders.main",
    "Saiu para entrega",
    "Out for delivery",
    ["delivery.dispatch"],
  ),
  action(
    "orders.confirm-delivery",
    "dashboard.orders.main",
    "Confirmar entrega com código do cliente",
    "Confirm delivery with the customer code",
    ["delivery.deliver"],
  ),
  action(
    "orders.pause-store",
    "dashboard.orders.main",
    "Pausar loja",
    "Pause store",
    ["branch.manage"],
  ),
  action(
    "billing.open-table",
    "dashboard.billing.main",
    "Abrir mesa",
    "Open table",
    ["bill.view"],
  ),
  action(
    "cash.open-register",
    "dashboard.cash.main",
    "Abrir caixa",
    "Open register",
    ["cash_register.manage"],
  ),
  action("cash.cash-in", "dashboard.cash.main", "Entrada", "Cash in", [
    "cash_register.manage",
  ]),
  action("cash.cash-out", "dashboard.cash.main", "Saída", "Cash out", [
    "cash_register.withdraw",
  ]),
  action("cash.withdraw", "dashboard.cash.main", "Sangria", "Withdrawal", [
    "cash_register.withdraw",
  ]),
  action("cash.adjust", "dashboard.cash.main", "Ajuste", "Adjustment", [
    "cash_register.adjust",
  ]),
  action(
    "cash.close-register",
    "dashboard.cash.main",
    "Fechar caixa",
    "Close register",
    ["cash_register.manage"],
  ),
  action(
    "cash.open-shift",
    "dashboard.cash.main",
    "Abrir turno",
    "Open shift",
    ["shift.manage"],
  ),
  action(
    "cash.close-shift",
    "dashboard.cash.main",
    "Fechar turno",
    "Close shift",
    ["shift.manage"],
  ),
  action(
    "menu.create-product",
    "dashboard.menu.products",
    "Novo produto",
    "New product",
    ["product.manage"],
  ),
  action(
    "menu.create-category",
    "dashboard.menu.products",
    "Nova categoria",
    "New category",
    ["product.manage"],
  ),
  action(
    "menu.rename-category",
    "dashboard.menu.products",
    "Renomear",
    "Rename",
    ["product.manage"],
  ),
  action("menu.edit-product", "dashboard.menu.products", "Editar", "Edit", [
    "product.manage",
  ]),
  action(
    "menu.change-availability",
    "dashboard.menu.products",
    "Pausar",
    "Pause",
    ["product.manage"],
  ),
  action(
    "menu.make-available",
    "dashboard.menu.products",
    "Disponibilizar",
    "Make available",
    ["product.manage"],
  ),
  action(
    "menu.duplicate-product",
    "dashboard.menu.products",
    "Duplicar",
    "Duplicate",
    ["product.manage"],
  ),
  action(
    "menu.deactivate-product",
    "dashboard.menu.products",
    "Inativar",
    "Deactivate",
    ["product.manage"],
  ),
  action(
    "menu.reactivate-product",
    "dashboard.menu.products",
    "Reativar",
    "Reactivate",
    ["product.manage"],
  ),
  action(
    "menu.bulk-change-category",
    "dashboard.menu.products",
    "Alterar categoria",
    "Change category",
    ["product.manage"],
  ),
  action(
    "menu.bulk-change-station",
    "dashboard.menu.products",
    "Alterar estação",
    "Change station",
    ["product.manage"],
  ),
  action(
    "menu.recipe-edit",
    "dashboard.menu.recipe",
    "Editar composição",
    "Edit composition",
    ["inventory.manage"],
  ),
  action(
    "menu.recipe-add-ingredient",
    "dashboard.menu.recipe",
    "Adicionar ingrediente",
    "Add ingredient",
    ["inventory.manage"],
  ),
  action(
    "menu.recipe-save",
    "dashboard.menu.recipe",
    "Salvar ficha",
    "Save recipe",
    ["inventory.manage"],
  ),
  action(
    "menu.create-modifier-group",
    "dashboard.menu.modifiers",
    "Novo grupo",
    "New group",
    ["product.manage"],
  ),
  action(
    "menu.create-station",
    "dashboard.menu.stations",
    "Nova estação",
    "New station",
    ["product.manage"],
  ),
  action(
    "menu.publish-order",
    "dashboard.menu.showcase",
    "Publicar ordem",
    "Publish order",
    ["product.manage"],
  ),
  action(
    "inventory.create-ingredient",
    "dashboard.inventory.ingredients",
    "Novo ingrediente",
    "New ingredient",
    ["inventory.manage"],
  ),
  action(
    "inventory.edit-ingredient",
    "dashboard.inventory.ingredients",
    "Editar ingrediente",
    "Edit ingredient",
    ["inventory.manage"],
  ),
  action(
    "inventory.stock-in",
    "dashboard.inventory.ingredients",
    "Entrada",
    "Stock in",
    ["inventory.manage"],
  ),
  action(
    "inventory.stock-out",
    "dashboard.inventory.ingredients",
    "Saída",
    "Stock out",
    ["inventory.manage"],
  ),
  action(
    "inventory.adjust",
    "dashboard.inventory.ingredients",
    "Ajustar",
    "Adjust",
    ["inventory.manage"],
  ),
  action(
    "inventory.waste",
    "dashboard.inventory.ingredients",
    "Perda",
    "Waste",
    ["inventory.manage"],
  ),
  action(
    "inventory.create-purchase-from-ingredient",
    "dashboard.inventory.ingredients",
    "Criar compra",
    "Create purchase",
    ["inventory.manage"],
  ),
  action(
    "inventory.register-recipe",
    "dashboard.inventory.menu-stock",
    "Cadastrar ficha",
    "Register recipe",
    ["inventory.manage"],
  ),
  action(
    "inventory.create-supplier",
    "dashboard.inventory.suppliers",
    "Novo fornecedor",
    "New supplier",
    ["supplier.manage"],
  ),
  action(
    "inventory.edit-supplier",
    "dashboard.inventory.suppliers",
    "Editar fornecedor",
    "Edit supplier",
    ["supplier.manage"],
  ),
  action(
    "inventory.create-purchase",
    "dashboard.inventory.purchases",
    "Novo pedido",
    "New order",
    ["inventory.manage"],
  ),
  action(
    "inventory.receive-purchase",
    "dashboard.inventory.purchases",
    "Receber compra",
    "Receive purchase",
    ["inventory.manage"],
  ),
  action(
    "kitchen.start-ticket",
    "dashboard.kitchen.main",
    "Iniciar preparo",
    "Start preparation",
    ["kitchen.item.start"],
  ),
  action(
    "kitchen.mark-ready",
    "dashboard.kitchen.main",
    "Marcar pronto",
    "Mark ready",
    ["kitchen.item.ready"],
  ),
  action(
    "kitchen.deliver",
    "dashboard.kitchen.main",
    "Entregue ao salão",
    "Delivered to the floor",
    ["kitchen.item.ready"],
  ),
  action(
    "bar.start-ticket",
    "dashboard.bar.main",
    "Iniciar preparo",
    "Start preparation",
    ["bar.item.start"],
  ),
  action(
    "bar.mark-ready",
    "dashboard.bar.main",
    "Marcar pronto",
    "Mark ready",
    ["bar.item.ready"],
  ),
  action(
    "bar.deliver",
    "dashboard.bar.main",
    "Entregue ao salão",
    "Delivered to the floor",
    ["bar.item.ready"],
  ),
  action(
    "customers.create",
    "dashboard.customers.main",
    "Novo cliente",
    "New customer",
    ["customer.manage"],
  ),
  action("customers.manage", "dashboard.customers.main", "Editar", "Edit", [
    "customer.manage",
  ]),
  action(
    "customers.mark-important",
    "dashboard.customers.main",
    "Marcar como importante",
    "Mark as important",
    ["customer.manage"],
  ),
  action(
    "customers.export-data",
    "dashboard.customers.main",
    "Exportar dados",
    "Export data",
    ["customer.manage"],
  ),
  action(
    "customers.erase",
    "dashboard.customers.main",
    "Apagar cliente",
    "Erase customer",
    ["customer.manage"],
  ),
  action(
    "reservations.manage",
    "dashboard.reservations.main",
    "Nova reserva",
    "New reservation",
    ["reservation.manage"],
  ),
  action(
    "reservations.confirm",
    "dashboard.reservations.main",
    "Confirmar",
    "Confirm",
    ["reservation.manage"],
  ),
  action(
    "reservations.seat",
    "dashboard.reservations.main",
    "Sentar e abrir mesa",
    "Seat and open table",
    ["reservation.manage"],
  ),
  action("reservations.edit", "dashboard.reservations.main", "Editar", "Edit", [
    "reservation.manage",
  ]),
  action(
    "reservations.no-show",
    "dashboard.reservations.main",
    "No-show",
    "No-show",
    ["reservation.manage"],
  ),
  action(
    "reservations.cancel",
    "dashboard.reservations.main",
    "Cancelar",
    "Cancel",
    ["reservation.manage"],
  ),
  action(
    "reservations.reactivate",
    "dashboard.reservations.main",
    "Reativar como confirmada",
    "Reactivate as confirmed",
    ["reservation.manage"],
  ),
  action(
    "reservations.waitlist-call",
    "dashboard.reservations.waitlist",
    "Chamar cliente",
    "Call customer",
    ["waitlist.manage"],
  ),
  action(
    "reservations.waitlist-seat",
    "dashboard.reservations.waitlist",
    "Sentar e abrir mesa",
    "Seat and open table",
    ["waitlist.manage"],
  ),
  action(
    "alerts.open-target",
    "dashboard.alerts.main",
    "Abrir destino do alerta",
    "Open alert target",
    ["alert.view"],
  ),
  action(
    "reports.select",
    "dashboard.reports.main",
    "Selecionar relatório",
    "Select report",
    ["report.view"],
  ),
  action(
    "reports.export",
    "dashboard.reports.main",
    "Exportar relatório",
    "Export report",
    ["report.export"],
  ),
  action(
    "integrations.open-connection",
    "dashboard.integrations.hub",
    "Abrir conexão",
    "Open connection",
    ["settings.manage"],
  ),
  action(
    "integrations.change-tab",
    "dashboard.integrations.hub",
    "Trocar área da conexão",
    "Change connection area",
    ["settings.manage"],
  ),
  action(
    "onboarding.start-run",
    "dashboard.onboarding.main",
    "Iniciar implantação",
    "Start implementation",
    ["settings.manage"],
  ),
  action(
    "onboarding.start-step",
    "dashboard.onboarding.main",
    "Iniciar etapa",
    "Start step",
    ["settings.manage"],
  ),
  action(
    "onboarding.complete-step",
    "dashboard.onboarding.main",
    "Concluir etapa",
    "Complete step",
    ["settings.manage"],
  ),
  action(
    "onboarding.block-step",
    "dashboard.onboarding.main",
    "Bloquear etapa",
    "Block step",
    ["settings.manage"],
  ),
  action(
    "onboarding.skip-step",
    "dashboard.onboarding.main",
    "Pular etapa",
    "Skip step",
    ["settings.manage"],
  ),
  action(
    "onboarding.complete-run",
    "dashboard.onboarding.main",
    "Concluir implantação",
    "Complete implementation",
    ["settings.manage"],
  ),
  action(
    "delivery.refresh",
    "dashboard.delivery.main",
    "Atualizar",
    "Refresh",
    ["delivery.view"],
  ),
  action("delivery.assign", "dashboard.delivery.main", "Atribuir", "Assign", [
    "delivery.assign",
  ]),
  action(
    "delivery.assign-batch",
    "dashboard.delivery.main",
    "Atribuir lote",
    "Assign batch",
    ["delivery.assign"],
  ),
  action("delivery.dispatch", "dashboard.delivery.main", "Saiu", "Dispatched", [
    "delivery.dispatch",
  ]),
  action(
    "delivery.optimize",
    "dashboard.delivery.main",
    "Otimizar",
    "Optimize",
    ["delivery.dispatch"],
  ),
  action(
    "delivery.register-return",
    "dashboard.delivery.main",
    "Registrar retorno desta parada",
    "Register return of this stop",
    ["delivery.return"],
  ),
  action(
    "delivery.register-courier",
    "dashboard.delivery.main",
    "Cadastrar",
    "Register",
    ["delivery.courier.manage"],
  ),
  action(
    "delivery.notify-customer",
    "dashboard.delivery.main",
    "Avisar cliente",
    "Notify customer",
    ["delivery.view"],
  ),
  action(
    "ai.answer-choices",
    "dashboard.ai.clarification",
    "Continuar com essas respostas",
    "Continue with these answers",
    ["report.view"],
  ),
  action(
    "ai.read-conversation-memory",
    "dashboard.ai.conversation-memory",
    "O que a Sinapse lembra desta conversa",
    "What Sinapse remembers from this conversation",
    ["report.view"],
  ),
  action("ai.open-chat", "dashboard.ai.chat", "Abrir conversa", "Open chat"),
  action(
    "ai.apply-recommendation",
    "dashboard.ai.now",
    "Aplicar recomendação",
    "Apply recommendation",
  ),
  action(
    "ai.dismiss-recommendation",
    "dashboard.ai.now",
    "Dispensar recomendação",
    "Dismiss recommendation",
  ),
  action(
    "ai.record-feedback",
    "dashboard.ai.audit",
    "Registrar retorno",
    "Record feedback",
  ),
  action(
    "settings.select-panel",
    "dashboard.settings.main",
    "Selecionar painel",
    "Select panel",
  ),
  action(
    "settings.save",
    "dashboard.settings.general",
    "Salvar alterações",
    "Save changes",
    ["settings.manage"],
  ),
  action(
    "settings.discard",
    "dashboard.settings.general",
    "Descartar alterações",
    "Discard changes",
    ["settings.manage"],
  ),
  action(
    "settings.configure-mfa",
    "dashboard.settings.personal-security",
    "Configurar MFA",
    "Configure MFA",
  ),
  action(
    "settings.new",
    "dashboard.settings.users",
    "Novo",
    "New",
    ["user.manage", "role.manage"],
    "any",
  ),
  action(
    "settings.create-user",
    "dashboard.settings.users",
    "Criar usuário",
    "Create user",
    ["user.manage"],
  ),
  action(
    "settings.save-user-roles",
    "dashboard.settings.users",
    "Salvar cargos",
    "Save roles",
    ["user.manage"],
  ),
  action(
    "settings.block-user",
    "dashboard.settings.users",
    "Bloquear",
    "Block",
    ["user.manage"],
  ),
  action(
    "settings.deactivate-user",
    "dashboard.settings.users",
    "Desativar",
    "Deactivate",
    ["user.manage"],
  ),
  action(
    "settings.revoke-sessions",
    "dashboard.settings.users",
    "Encerrar sessões",
    "End sessions",
    ["user.manage"],
  ),
  action(
    "settings.create-role",
    "dashboard.settings.users",
    "Criar cargo",
    "Create role",
    ["role.manage"],
  ),
  action(
    "settings.save-permissions",
    "dashboard.settings.users",
    "Salvar permissões",
    "Save permissions",
    ["role.manage"],
  ),
  action("auth.login.submit", "auth.login", "Entrar", "Sign in"),
  action(
    "auth.forgot-password.open",
    "auth.forgot-password",
    "Recuperar acesso",
    "Recover access",
  ),
  action(
    "auth.mfa.submit",
    "auth.mfa",
    "Confirmar segundo fator",
    "Confirm second factor",
  ),
  action(
    "auth.set-password.submit",
    "auth.set-password",
    "Definir senha",
    "Set password",
  ),
  action(
    "auth.recovery-codes.copy",
    "auth.recovery-codes",
    "Copiar códigos",
    "Copy codes",
  ),
  action(
    "platform.create-tenant",
    "platform.accounts",
    "Criar conta",
    "Create account",
  ),
  action(
    "platform.open-tenant",
    "platform.accounts",
    "Abrir conta",
    "Open account",
  ),
  action(
    "platform.change-tenant-tab",
    "platform.tenant.summary",
    "Trocar área da conta",
    "Change account area",
  ),
  action(
    "platform.impersonate",
    "platform.tenant.summary",
    "Acessar como conta",
    "Access as account",
  ),
  action(
    "waiter.filter-tables",
    "waiter.tables",
    "Filtrar mesas",
    "Filter tables",
  ),
  action("waiter.open-table", "waiter.tables", "Abrir mesa", "Open table", [
    "table.view",
  ]),
  action("waiter.add-item", "waiter.order", "Adicionar item", "Add item", [
    "order.create",
  ]),
  action(
    "waiter.request-bill",
    "waiter.table-detail",
    "Pedir conta",
    "Request bill",
    ["bill.view"],
  ),
  action(
    "waiter.register-payment",
    "waiter.checkout",
    "Registrar pagamento",
    "Register payment",
    ["bill.view"],
  ),
  action(
    "waiter.release-table",
    "waiter.checkout",
    "Liberar mesa",
    "Release table",
    ["table.view"],
  ),
  action(
    "waiter.filter-priorities",
    "waiter.priorities",
    "Filtrar prioridades",
    "Filter priorities",
  ),
];

const actionBySurface = new Map<string, HelpAction[]>();
for (const spec of ACTION_SPECS) {
  const item: HelpAction = {
    actionId: spec.actionId,
    surfaceId: spec.surfaceId,
    label: spec.label,
    summary: structuralSummary(spec.label),
    requiredPermissions: spec.permissions ?? [],
    permissionMode: spec.permissionMode ?? "all",
    requiredFlags:
      spec.actionId.startsWith("help.") || spec.actionId === "shell.help.open"
        ? [HELP_CENTER_FLAG]
        : [],
    stateIds: DEFAULT_STATE_IDS,
    contentStatus: "STRUCTURAL_ONLY",
  };
  const list = actionBySurface.get(spec.surfaceId) ?? [];
  list.push(item);
  actionBySurface.set(spec.surfaceId, list);
}

const surface = (surfaceId: string, label: LocalizedText): HelpSurface => ({
  surfaceId,
  label,
  summary: structuralSummary(label),
  stateIds: DEFAULT_STATE_IDS,
  actions: (actionBySurface.get(surfaceId) ?? []).sort((a, b) =>
    a.actionId.localeCompare(b.actionId),
  ),
});

/** As abas e paineis das telas principais, com o nome que a tela mostra. */
const AREA_LABELS: {
  [Section in keyof typeof DASHBOARD_AREA_SURFACES]: Record<
    (typeof DASHBOARD_AREA_SURFACES)[Section][number],
    LocalizedText
  >;
} = {
  menu: {
    products: text("Produtos", "Products"),
    recipe: text("Ficha técnica", "Recipe"),
    modifiers: text("Modificadores", "Modifiers"),
    stations: text("Produção", "Production"),
    showcase: text("Vitrine do cliente", "Customer showcase"),
  },
  inventory: {
    ingredients: text("Ingredientes", "Ingredients"),
    "menu-stock": text("Cardápio × estoque", "Menu × stock"),
    movements: text("Movimentações", "Movements"),
    suppliers: text("Fornecedores", "Suppliers"),
    purchases: text("Compras", "Purchases"),
  },
  floor: {
    table: text("Atendimento da mesa", "Table service"),
  },
  reservations: {
    waitlist: text("Fila de espera", "Waitlist"),
  },
};

const SURFACES = new Map<string, HelpSurface>();
for (const section of DASHBOARD_SECTIONS) {
  SURFACES.set(
    `dashboard.${section}.main`,
    surface(`dashboard.${section}.main`, DASHBOARD_LABELS[section]),
  );
}
for (const [section, labels] of Object.entries(AREA_LABELS)) {
  for (const [area, label] of Object.entries(labels) as Array<
    [string, LocalizedText]
  >) {
    const id = `dashboard.${section}.${area}`;
    SURFACES.set(id, surface(id, label));
  }
}
for (const id of REPORT_IDS) {
  SURFACES.set(
    `dashboard.reports.${id}`,
    surface(`dashboard.reports.${id}`, REPORT_LABELS[id]),
  );
}
for (const id of SETTINGS_SURFACES) {
  SURFACES.set(
    `dashboard.settings.${id}`,
    surface(`dashboard.settings.${id}`, SETTINGS_LABELS[id]),
  );
}
for (const id of BRAIN_SURFACES) {
  SURFACES.set(
    `dashboard.ai.${id}`,
    surface(`dashboard.ai.${id}`, BRAIN_LABELS[id]),
  );
}
SURFACES.set(
  "dashboard.integrations.hub",
  surface("dashboard.integrations.hub", text("Conexões", "Connections")),
);
for (const id of INTEGRATION_TABS) {
  SURFACES.set(
    `dashboard.integrations.${id}`,
    surface(`dashboard.integrations.${id}`, INTEGRATION_LABELS[id]),
  );
}
for (const id of ONBOARDING_SURFACES) {
  SURFACES.set(
    `dashboard.onboarding.${id}`,
    surface(`dashboard.onboarding.${id}`, ONBOARDING_LABELS[id]),
  );
}
for (const [id, label] of [
  ["auth.login", text("Acesso", "Sign in")],
  ["auth.mfa", text("Segundo fator", "Second factor")],
  ["auth.forgot-password", text("Recuperação de acesso", "Access recovery")],
  ["auth.set-password", text("Definir senha", "Set password")],
  ["auth.recovery-codes", text("Códigos de recuperação", "Recovery codes")],
  ["platform.accounts", text("Contas da plataforma", "Platform accounts")],
  ["platform.universe", text("Universo da plataforma", "Platform universe")],
  ["waiter.tables", text("Mesas do garçom", "Waiter tables")],
  ["waiter.table-detail", text("Atendimento da mesa", "Table service")],
  ["waiter.order", text("Comanda do garçom", "Waiter order")],
  ["waiter.checkout", text("Fechamento do garçom", "Waiter checkout")],
  ["waiter.priorities", text("Prioridades do garçom", "Waiter priorities")],
] as const) {
  SURFACES.set(id, surface(id, label));
}
const PLATFORM_LABELS: Record<(typeof PLATFORM_TABS)[number], LocalizedText> = {
  summary: text("Resumo", "Summary"),
  plan: text("Plano", "Plan"),
  onboarding: text("Implantação", "Implementation"),
  integrations: text("Integrações", "Integrations"),
  "data-health": text("Saúde dos dados", "Data health"),
  impact: text("Impacto", "Impact"),
};
for (const id of PLATFORM_TABS) {
  SURFACES.set(
    `platform.tenant.${id}`,
    surface(`platform.tenant.${id}`, PLATFORM_LABELS[id]),
  );
}
const KDS_LABELS: Record<(typeof KDS_SURFACES)[number], LocalizedText> = {
  flow: text("Fluxo", "Flow"),
  stations: text("Praças", "Stations"),
  grid: text("Grade", "Grid"),
  pass: text("Passe", "Pass"),
};
for (const id of KDS_SURFACES) {
  SURFACES.set(`kds.${id}`, surface(`kds.${id}`, KDS_LABELS[id]));
}

type PageSpec = Readonly<{
  pageId: string;
  routes: readonly string[];
  title: LocalizedText;
  audience: HelpAudience;
  permissions?: readonly string[];
  permissionMode?: HelpPermissionMode;
  flags?: readonly string[];
  surfaceIds: readonly string[];
  synonyms?: Readonly<Record<"pt-BR" | "en-US", readonly string[]>>;
  related?: readonly string[];
}>;

const dashboardPermission: Partial<
  Record<(typeof DASHBOARD_SECTIONS)[number], readonly string[]>
> = {
  sell: ["order.create"],
  floor: ["floor_map.view", "table.view"],
  tables: ["table.view"],
  kitchen: ["kitchen.queue.view"],
  bar: ["bar.queue.view"],
  orders: ["order.view"],
  billing: ["bill.view"],
  cash: ["cash_register.view"],
  menu: ["product.view", "category.view"],
  inventory: ["inventory.view", "ingredient.view"],
  customers: ["customer.view"],
  reservations: ["reservation.manage", "reservation.view"],
  alerts: ["alert.view"],
  reports: ["report.view"],
  integrations: ["settings.manage"],
  onboarding: ["settings.manage"],
  delivery: ["delivery.view"],
  settings: [
    "settings.view",
    "user.view",
    "role.view",
    "delivery.config.manage",
  ],
};

/*
 * O QUE A PESSOA DIZ QUANDO PROCURA ESTA TELA.
 *
 * "Crie um prato novo" nao tem a palavra "cardapio"; "repor insumo" nao tem
 * "estoque". Sem estes sinonimos, a tela da duvida nao entrava entre as
 * detalhadas do mapa da Sinapse e a resposta saia sem os botoes dela. Servem
 * tambem a busca da Central de Ajuda.
 */
const DASHBOARD_SYNONYMS: Partial<
  Record<
    (typeof DASHBOARD_SECTIONS)[number],
    Readonly<Record<"pt-BR" | "en-US", readonly string[]>>
  >
> = {
  menu: {
    "pt-BR": [
      "prato",
      "pratos",
      "produto",
      "produtos",
      "item do cardápio",
      "ficha técnica",
      "receita",
      "categoria",
      "preço",
      "complemento",
      "modificador",
      "estação",
      "praça",
      "disponibilidade",
    ],
    "en-US": [
      "dish",
      "dishes",
      "product",
      "products",
      "recipe",
      "category",
      "price",
      "modifier",
      "station",
      "availability",
    ],
  },
  inventory: {
    "pt-BR": [
      "insumo",
      "insumos",
      "ingrediente",
      "ingredientes",
      "compra",
      "compras",
      "fornecedor",
      "fornecedores",
      "perda",
      "desperdício",
      "entrada",
      "saída",
      "ajuste",
      "custo",
      "reposição",
    ],
    "en-US": [
      "ingredient",
      "ingredients",
      "purchase",
      "supplier",
      "waste",
      "stock",
      "cost",
    ],
  },
  kitchen: {
    "pt-BR": [
      "preparo",
      "comanda",
      "fila",
      "pedido pronto",
      "iniciar preparo",
      "marcar pronto",
      "KDS",
    ],
    "en-US": ["preparation", "ticket", "queue", "ready"],
  },
  bar: {
    "pt-BR": ["bebida", "bebidas", "drink", "drinks", "preparo", "fila do bar"],
    "en-US": ["drink", "drinks", "preparation", "queue"],
  },
  cash: {
    "pt-BR": [
      "turno",
      "gaveta",
      "abertura",
      "fechamento",
      "conferência",
      "suprimento",
      "troco",
      "fechar o caixa",
      "abrir o caixa",
    ],
    "en-US": ["register", "shift", "drawer", "opening", "closing"],
  },
  customers: {
    "pt-BR": [
      "cliente",
      "cadastro de cliente",
      "preferência",
      "alergia",
      "fidelidade",
    ],
    "en-US": ["customer", "customers", "preference", "allergy"],
  },
  reservations: {
    "pt-BR": [
      "reserva",
      "fila de espera",
      "espera",
      "agenda",
      "no-show",
      "chegada",
    ],
    "en-US": ["reservation", "waitlist", "booking", "no-show"],
  },
  floor: {
    "pt-BR": [
      "mesa",
      "mesas",
      "salão",
      "mapa",
      "atendimento",
      "abrir mesa",
      "fechar conta",
      "pagamento",
    ],
    "en-US": ["table", "tables", "floor", "service", "bill", "payment"],
  },
  tables: {
    "pt-BR": ["mesa", "atendimento", "sessão"],
    "en-US": ["table", "service", "session"],
  },
  orders: {
    "pt-BR": [
      "pedido",
      "pedidos",
      "retirada",
      "iFood",
      "cancelar pedido",
      "aceitar pedido",
    ],
    "en-US": ["order", "orders", "takeaway", "cancel order", "accept order"],
  },
  delivery: {
    "pt-BR": [
      "entrega",
      "entregas",
      "entregador",
      "motoboy",
      "rota",
      "despacho",
      "delivery",
    ],
    "en-US": ["delivery", "deliveries", "courier", "route", "dispatch"],
  },
  settings: {
    "pt-BR": [
      "usuário",
      "usuários",
      "cargo",
      "cargos",
      "permissão",
      "permissões",
      "senha",
      "equipe",
      "configuração",
    ],
    "en-US": [
      "user",
      "users",
      "role",
      "roles",
      "permission",
      "password",
      "team",
    ],
  },
  billing: {
    "pt-BR": ["conta", "pagamento", "fechar conta", "dividir conta"],
    "en-US": ["bill", "payment", "split bill"],
  },
  reports: {
    "pt-BR": ["relatório", "faturamento", "vendas", "CMV", "margem"],
    "en-US": ["report", "revenue", "sales", "margin"],
  },
  ai: {
    "pt-BR": [
      "Sinapse",
      "turno",
      "comando do turno",
      "conversa",
      "recomendação",
      "memória",
      "lembrar",
      "respostas guiadas",
    ],
    "en-US": [
      "Sinapse",
      "shift",
      "chat",
      "recommendation",
      "memory",
      "remember",
      "guided answers",
    ],
  },
  sell: {
    "pt-BR": ["venda rápida", "balcão", "venda sem mesa"],
    "en-US": ["quick sale", "counter"],
  },
};

const dashboardSpecs: PageSpec[] = DASHBOARD_SECTIONS.map((section) => {
  const routes = [`/app/${section}`];
  const surfaceIds = [`dashboard.${section}.main`];
  const areas: Partial<Record<string, readonly string[]>> =
    DASHBOARD_AREA_SURFACES;
  surfaceIds.push(
    ...(areas[section] ?? []).map((area) => `dashboard.${section}.${area}`),
  );
  if (section === "floor" || section === "tables") {
    routes.push(`/app/${section}/table/:tableId`);
  }
  if (section === "reports") {
    // "day" fica de fora porque ELE e /app/reports — a raiz ja esta na lista
    // acima. Era "overview" ate 08/09/2026, quando a raiz mudou de dona.
    routes.push(
      ...REPORT_IDS.filter((id) => id !== "day").map(
        (id) => `/app/reports/${id}`,
      ),
    );
    surfaceIds.push(...REPORT_IDS.map((id) => `dashboard.reports.${id}`));
  }
  if (section === "settings") {
    routes.push("/app/settings/subscription");
    surfaceIds.push(
      ...SETTINGS_SURFACES.map((id) => `dashboard.settings.${id}`),
    );
  }
  if (section === "ai") {
    surfaceIds.push(...BRAIN_SURFACES.map((id) => `dashboard.ai.${id}`));
  }
  if (section === "integrations") {
    routes.push("/app/integrations/:publicId/:tab");
    surfaceIds.push(
      "dashboard.integrations.hub",
      ...INTEGRATION_TABS.map((id) => `dashboard.integrations.${id}`),
    );
  }
  if (section === "onboarding") {
    surfaceIds.push(
      ...ONBOARDING_SURFACES.map((id) => `dashboard.onboarding.${id}`),
    );
  }
  return {
    pageId: `dashboard.${section}`,
    routes,
    title: DASHBOARD_LABELS[section],
    audience: "authenticated",
    permissions: dashboardPermission[section] ?? [],
    permissionMode: "any",
    flags: section === "help" ? [HELP_CENTER_FLAG] : [],
    surfaceIds,
    synonyms: {
      "pt-BR": [
        section,
        DASHBOARD_LABELS[section]["pt-BR"],
        ...(DASHBOARD_SYNONYMS[section]?.["pt-BR"] ?? []),
      ],
      "en-US": [
        section,
        DASHBOARD_LABELS[section]["en-US"],
        ...(DASHBOARD_SYNONYMS[section]?.["en-US"] ?? []),
      ],
    },
    related: section === "help" ? [] : ["dashboard.help"],
  } satisfies PageSpec;
});

const PAGE_SPECS: readonly PageSpec[] = [
  ...dashboardSpecs,
  {
    pageId: "auth.login",
    routes: ["/"],
    title: text("Acesso", "Sign in"),
    audience: "anonymous",
    surfaceIds: ["auth.login", "auth.mfa", "auth.forgot-password"],
  },
  {
    pageId: "auth.set-password",
    routes: ["/auth/set-password"],
    title: text("Definir senha", "Set password"),
    audience: "anonymous",
    surfaceIds: ["auth.set-password", "auth.recovery-codes"],
  },
  {
    pageId: "platform.accounts",
    routes: [
      "/platform",
      ...PLATFORM_TABS.map((tab) => `/platform/tenants/:tenantId/${tab}`),
    ],
    title: text("Plataforma", "Platform"),
    audience: "platform",
    surfaceIds: [
      "platform.accounts",
      "platform.universe",
      ...PLATFORM_TABS.map((id) => `platform.tenant.${id}`),
    ],
  },
  {
    pageId: "waiter.tables",
    routes: ["/waiter", "/waiter/tables"],
    title: text("Mesas do garçom", "Waiter tables"),
    audience: "waiter",
    permissions: ["table.view"],
    surfaceIds: ["waiter.tables"],
  },
  {
    pageId: "waiter.table-detail",
    routes: ["/waiter/tables/:tableId"],
    title: text("Atendimento da mesa", "Table service"),
    audience: "waiter",
    permissions: ["table.view"],
    surfaceIds: ["waiter.table-detail"],
  },
  {
    pageId: "waiter.order",
    routes: ["/waiter/tables/:tableId/order"],
    title: text("Comanda", "Order"),
    audience: "waiter",
    permissions: ["order.create"],
    surfaceIds: ["waiter.order"],
  },
  {
    pageId: "waiter.checkout",
    routes: ["/waiter/tables/:tableId/checkout"],
    title: text("Fechamento", "Checkout"),
    audience: "waiter",
    permissions: ["bill.view"],
    surfaceIds: ["waiter.checkout"],
  },
  {
    pageId: "waiter.priorities",
    routes: ["/waiter/orders"],
    title: text("Prioridades", "Priorities"),
    audience: "waiter",
    surfaceIds: ["waiter.priorities"],
  },
  {
    pageId: "kds.board",
    routes: ["/kds"],
    title: text("KDS", "KDS"),
    audience: "kds",
    permissions: ["kitchen.queue.view", "bar.queue.view"],
    permissionMode: "any",
    surfaceIds: KDS_SURFACES.map((id) => `kds.${id}`),
  },
];

function makePage(spec: PageSpec): HelpPage {
  const surfaces = spec.surfaceIds.map((id) => {
    const item = SURFACES.get(id);
    if (!item) throw new Error(`help_surface_not_registered:${id}`);
    return item;
  });
  const procedures = HELP_PROCEDURES[spec.pageId] ?? [];
  return {
    pageId: spec.pageId,
    routePatterns: [...spec.routes].sort(),
    title: spec.title,
    summary: pageSummary(spec.title, procedures.length),
    audiences: [spec.audience],
    requiredPermissions: spec.permissions ?? [],
    permissionMode: spec.permissionMode ?? "all",
    requiredFlags: spec.flags ?? [],
    surfaces,
    procedures,
    states: HELP_STATES,
    synonyms: spec.synonyms ?? {
      "pt-BR": [spec.pageId, spec.title["pt-BR"]],
      "en-US": [spec.pageId, spec.title["en-US"]],
    },
    relatedPageIds: spec.related ?? [],
    contentStatus: "STRUCTURAL_ONLY",
    owner: "UNASSIGNED_CONTENT_OWNER",
    reviewedAt: null,
    releaseSha: HELP_CATALOG_RELEASE_SHA,
  };
}

export const HELP_CATALOG: HelpCatalog = Object.freeze({
  schemaVersion: "1.0.0",
  releaseSha: HELP_CATALOG_RELEASE_SHA,
  locales: ["pt-BR", "en-US"] as const,
  permissions: HELP_PERMISSION_INVENTORY,
  flags: [HELP_CENTER_FLAG],
  states: HELP_STATES,
  pages: PAGE_SPECS.map(makePage).sort((a, b) =>
    a.pageId.localeCompare(b.pageId),
  ),
  expectedInventory: {
    routePatterns: HELP_ROUTE_INVENTORY,
    surfaceIds: HELP_SURFACE_INVENTORY,
    actionIds: HELP_ACTION_INVENTORY,
  },
  blockers: [
    {
      blockerId: "HELP_CONTENT_OWNER_AND_REVIEW_REQUIRED",
      scope: "release",
      detail: text(
        "O catálogo mede cobertura estrutural, mas nenhum procedimento foi marcado como revisado: falta responsável humano, revisão por função e aceite operacional.",
        "The catalog measures structural coverage, but no procedure is marked reviewed: a human owner, role review and operational acceptance are still required.",
      ),
    },
    /*
     * Continua de pe de proposito (11/10/2026). As telas principais (Cardapio,
     * Estoque, Cozinha, Bar, Rotas e entregas, Configuracoes > Usuarios e
     * cargos, Caixa, Clientes, Reservas, Mapa do salao e Pedidos) ganharam o
     * inventario das acoes visiveis, lido a mao do codigo de cada tela. Isso
     * NAO e a varredura automatizada nem a revisao por tela que este bloqueio
     * pede: as outras telas seguem com a linha de base antiga, e uma acao nova
     * numa tela continua podendo nascer sem entrada aqui.
     */
    {
      blockerId: "HELP_VISIBLE_ACTION_INVENTORY_REQUIRES_FULL_AUDIT",
      scope: "content",
      detail: text(
        "Os actionIds cobrem a linha de base auditada; a certificação de todas as ações visíveis exige varredura automatizada e revisão por tela.",
        "Action IDs cover the audited baseline; certification of every visible action requires automated discovery and screen-by-screen review.",
      ),
    },
  ] as const,
});
