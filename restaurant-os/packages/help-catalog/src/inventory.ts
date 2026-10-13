/*
 * Release em que este catalogo foi projetado contra o painel. Nao e um
 * carimbo decorativo: o artefato de cobertura sai com ele, e a evidencia que
 * fecha BLK-HELP-CONTENT-001 exige artefato no mesmo SHA. Ficou 473 commits
 * atras e, nesse intervalo, o relatorio `gateway` e a aba `finance` entraram
 * no painel sem pagina de ajuda enquanto o catalogo seguia declarando 100%.
 * Quem mexer nas telas do painel reancora aqui — e o gate
 * `check-help-catalog.mjs` compara as duas listas a cada rodada, para que a
 * ancora nunca mais seja a unica coisa segurando a verdade.
 */
export const HELP_CATALOG_RELEASE_SHA =
  "ea8082f9549803160d6e526798ff5d9cf86d7123";

// A bandeira mora numa folha propria (`flags.ts`): o painel inteiro a importa
// sem arrastar este inventario. O valor continua com uma fonte so.
export { HELP_CENTER_FLAG } from "./flags.js";

export const DASHBOARD_SECTIONS = [
  "overview",
  "sell",
  "floor",
  "tables",
  "kitchen",
  "bar",
  "orders",
  "billing",
  "cash",
  "menu",
  "inventory",
  "customers",
  "reservations",
  "alerts",
  "reports",
  "integrations",
  "onboarding",
  "delivery",
  "ai",
  "settings",
  "help",
] as const;

export const REPORT_IDS = [
  // "day" e "ask" sao as duas portas de Relatorios desde 08/09/2026: "day" e a
  // RAIZ de /app/reports (o recado do dia) e "ask" monta o relatorio a partir
  // de perguntas. Os quinze relatorios seguem inteiros, atras da gaveta.
  "day",
  "ask",
  "overview",
  "full",
  "impact",
  "reconciliation",
  "consistency",
  "payments",
  "gateway",
  "channels",
  "products",
  "cash",
  "tables",
  "production",
  "inventory",
  "customers",
  "reservations",
] as const;

export const INTEGRATION_TABS = [
  "overview",
  "orders",
  "store",
  "catalog",
  "reviews",
  "finance",
  "activity",
  "health",
  "settings",
] as const;

export const SETTINGS_SURFACES = [
  "general",
  "financial",
  "cash",
  "stock",
  "orders",
  "production",
  "reservations",
  "tables",
  "map",
  "print",
  "security",
  "personal-security",
  "personalization",
  "alert-delivery",
  "storefront",
  "users",
  "subscription",
] as const;

export const BRAIN_SURFACES = [
  "clarification",
  "conversation-memory",
  "now",
  "forecast",
  "memory",
  "autonomy",
  "health",
  "audit",
  "chat",
  "council",
  "menu",
  "stock",
  "daily",
  "benchmark",
  "metacognition",
  "discoveries",
  "initiative",
] as const;

export const ONBOARDING_SURFACES = [
  "business_profile",
  "branch_operations",
  "catalog",
  "team_access",
  "payments_setup",
  "fiscal_setup",
  "pos_integration",
  "impact_baseline",
  "go_live_review",
] as const;

export const KDS_SURFACES = ["flow", "stations", "grid", "pass"] as const;

/*
 * AREAS DENTRO DAS TELAS PRINCIPAIS (11/10/2026).
 *
 * Ate aqui cada tela do painel tinha uma superficie so, e as acoes dela
 * ficavam soltas: a Sinapse sabia que o Cardapio tinha "Alterar
 * disponibilidade" e mais nada, e dizia ao dono que nao dava para criar prato.
 * As areas abaixo sao as abas e os paineis que existem de verdade no codigo
 * da tela (apps/web/src/components/<tela>), para cada acao dizer ONDE fica.
 */
export const DASHBOARD_AREA_SURFACES = {
  menu: ["products", "recipe", "modifiers", "stations", "showcase"],
  inventory: [
    "ingredients",
    "menu-stock",
    "movements",
    "suppliers",
    "purchases",
  ],
  floor: ["table"],
  reservations: ["waitlist"],
} as const satisfies Partial<
  Record<(typeof DASHBOARD_SECTIONS)[number], readonly string[]>
>;

const dashboardAreaSurfaceIds = Object.entries(DASHBOARD_AREA_SURFACES).flatMap(
  ([section, areas]) => areas.map((area) => `dashboard.${section}.${area}`),
);

export const PLATFORM_TABS = [
  "summary",
  "plan",
  "onboarding",
  "integrations",
  "data-health",
  "impact",
] as const;

const dashboardRoutes = DASHBOARD_SECTIONS.map((id) => `/app/${id}`);
// "day" nao entra: ELE e /app/reports, que ja vem em `dashboardRoutes`. Era
// "overview" ate 08/09/2026, quando a raiz da secao mudou de dona.
const reportRoutes = REPORT_IDS.filter((id) => id !== "day").map(
  (id) => `/app/reports/${id}`,
);
const platformRoutes = PLATFORM_TABS.map(
  (tab) => `/platform/tenants/:tenantId/${tab}`,
);

export const HELP_ROUTE_INVENTORY = Object.freeze(
  [
    "/",
    "/auth/set-password",
    ...dashboardRoutes,
    ...reportRoutes,
    "/app/floor/table/:tableId",
    "/app/tables/table/:tableId",
    "/app/settings/subscription",
    "/app/integrations/:publicId/:tab",
    "/platform",
    ...platformRoutes,
    "/waiter",
    "/waiter/tables",
    "/waiter/tables/:tableId",
    "/waiter/tables/:tableId/order",
    "/waiter/tables/:tableId/checkout",
    "/waiter/orders",
    "/kds",
  ].sort(),
);

export const HELP_SURFACE_INVENTORY = Object.freeze(
  [
    ...DASHBOARD_SECTIONS.map((id) => `dashboard.${id}.main`),
    ...dashboardAreaSurfaceIds,
    ...REPORT_IDS.map((id) => `dashboard.reports.${id}`),
    ...SETTINGS_SURFACES.map((id) => `dashboard.settings.${id}`),
    ...BRAIN_SURFACES.map((id) => `dashboard.ai.${id}`),
    "dashboard.integrations.hub",
    ...INTEGRATION_TABS.map((id) => `dashboard.integrations.${id}`),
    ...ONBOARDING_SURFACES.map((id) => `dashboard.onboarding.${id}`),
    "auth.login",
    "auth.mfa",
    "auth.forgot-password",
    "auth.set-password",
    "auth.recovery-codes",
    "platform.accounts",
    "platform.universe",
    ...PLATFORM_TABS.map((id) => `platform.tenant.${id}`),
    "waiter.tables",
    "waiter.table-detail",
    "waiter.order",
    "waiter.checkout",
    "waiter.priorities",
    ...KDS_SURFACES.map((id) => `kds.${id}`),
  ].sort(),
);

export const HELP_ACTION_INVENTORY = Object.freeze(
  [
    "shell.help.open",
    "help.search",
    "help.open-page",
    "help.close-drawer",
    "overview.refresh",
    "overview.open-floor",
    "floor.open-table",
    "floor.change-table-status",
    "tables.open-table",
    "sell.search-product",
    "sell.register-sale",
    "kds.filter-status",
    "kds.change-view",
    "kds.start-ticket",
    "kds.mark-ready",
    "kds.deliver-ticket",
    "kds.toggle-demo",
    "orders.create",
    "orders.cancel-item",
    "orders.send-to-production",
    "billing.open-table",
    "cash.open-shift",
    "cash.close-shift",
    "cash.withdraw",
    "menu.change-availability",
    "inventory.adjust",
    "customers.manage",
    "reservations.manage",
    "alerts.open-target",
    "reports.select",
    "reports.export",
    "integrations.open-connection",
    "integrations.change-tab",
    "onboarding.start-run",
    "onboarding.start-step",
    "onboarding.complete-step",
    "onboarding.block-step",
    "onboarding.skip-step",
    "onboarding.complete-run",
    "delivery.refresh",
    "ai.open-chat",
    "ai.answer-choices",
    "ai.read-conversation-memory",
    "ai.apply-recommendation",
    "ai.dismiss-recommendation",
    "ai.record-feedback",
    "settings.select-panel",
    "settings.save",
    "settings.discard",
    "settings.configure-mfa",
    "auth.login.submit",
    "auth.forgot-password.open",
    "auth.mfa.submit",
    "auth.set-password.submit",
    "auth.recovery-codes.copy",
    "platform.create-tenant",
    "platform.open-tenant",
    "platform.change-tenant-tab",
    "platform.impersonate",
    "waiter.filter-tables",
    "waiter.open-table",
    "waiter.add-item",
    "waiter.request-bill",
    "waiter.register-payment",
    "waiter.release-table",
    "waiter.filter-priorities",
    // Acoes visiveis das telas principais, lidas do codigo das telas em
    // 11/10/2026 (ver DASHBOARD_AREA_SURFACES e catalog.ts).
    "menu.create-product",
    "menu.create-category",
    "menu.rename-category",
    "menu.edit-product",
    "menu.make-available",
    "menu.duplicate-product",
    "menu.deactivate-product",
    "menu.reactivate-product",
    "menu.bulk-change-category",
    "menu.bulk-change-station",
    "menu.recipe-edit",
    "menu.recipe-add-ingredient",
    "menu.recipe-save",
    "menu.create-modifier-group",
    "menu.create-station",
    "menu.publish-order",
    "inventory.create-ingredient",
    "inventory.edit-ingredient",
    "inventory.stock-in",
    "inventory.stock-out",
    "inventory.waste",
    "inventory.create-purchase-from-ingredient",
    "inventory.register-recipe",
    "inventory.create-supplier",
    "inventory.edit-supplier",
    "inventory.create-purchase",
    "inventory.receive-purchase",
    "kitchen.start-ticket",
    "kitchen.mark-ready",
    "kitchen.deliver",
    "bar.start-ticket",
    "bar.mark-ready",
    "bar.deliver",
    "delivery.assign",
    "delivery.assign-batch",
    "delivery.dispatch",
    "delivery.optimize",
    "delivery.register-return",
    "delivery.register-courier",
    "delivery.notify-customer",
    "settings.new",
    "settings.create-user",
    "settings.save-user-roles",
    "settings.block-user",
    "settings.deactivate-user",
    "settings.revoke-sessions",
    "settings.create-role",
    "settings.save-permissions",
    "cash.open-register",
    "cash.cash-in",
    "cash.cash-out",
    "cash.adjust",
    "cash.close-register",
    "customers.create",
    "customers.mark-important",
    "customers.export-data",
    "customers.erase",
    "reservations.confirm",
    "reservations.seat",
    "reservations.edit",
    "reservations.no-show",
    "reservations.cancel",
    "reservations.reactivate",
    "reservations.waitlist-call",
    "reservations.waitlist-seat",
    "floor.edit-map",
    "floor.unblock-table",
    "floor.mark-clean",
    "floor.open-and-order",
    "floor.send-order",
    "floor.close-bill",
    "floor.register-payment",
    "floor.close-attendance",
    "floor.cancel-empty-session",
    "orders.reject",
    "orders.notify-ready",
    "orders.dispatch",
    "orders.confirm-delivery",
    "orders.pause-store",
  ].sort(),
);

export const HELP_PERMISSION_INVENTORY = Object.freeze(
  [
    "alert.manage",
    "alert.view",
    "bar.item.ready",
    "bar.item.start",
    "bar.queue.view",
    "bill.payment.register",
    "bill.request_payment",
    "bill.view",
    "branch.manage",
    // Chaves reais de services/api/src/auth/rbac-catalog.ts que as acoes
    // novas das telas principais exigem (11/10/2026).
    "delivery.assign",
    "delivery.courier.manage",
    "delivery.deliver",
    "delivery.dispatch",
    "delivery.return",
    "table.manage",
    "table.session.close",
    "table.session.open",
    "waitlist.manage",
    "cash_register.adjust",
    "cash_register.manage",
    "cash_register.view",
    "cash_register.withdraw",
    "category.view",
    "customer.manage",
    "customer.view",
    "delivery.config.manage",
    "delivery.create",
    "delivery.view",
    "floor_map.edit",
    "floor_map.view",
    "ingredient.view",
    "inventory.manage",
    "inventory.view",
    "kitchen.item.ready",
    "kitchen.item.start",
    "kitchen.queue.view",
    "menu.manage",
    "order.create",
    "order.item.cancel",
    "order.notify_ready",
    "order.send_to_kitchen",
    "order.view",
    "product.manage",
    "product.view",
    "report.export",
    "report.view",
    "reservation.manage",
    "reservation.view",
    "role.manage",
    "role.view",
    "settings.manage",
    "settings.view",
    "shift.manage",
    "shift.view",
    "supplier.manage",
    "table.view",
    "user.manage",
    "user.view",
  ].sort(),
);
