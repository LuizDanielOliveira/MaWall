import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  sectionAccessDecision,
  sectionAllowsAction,
  sectionAllowsQuery,
} from "./section-access.js";

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = (path) => readFile(resolve(srcRoot, path), "utf8");

const accessContext = (permissions) => ({
  permissions,
  featureFlags: { HELP_CENTER_ENABLED: true },
  releaseCapabilities: {
    AI_MODE: "read-only",
    DELIVERY_ENABLED: true,
    INTEGRATION_WRITES_ENABLED: true,
  },
});

test("central printing requires a destination and separates reprint from paper confirmation", () => {
  const operator = accessContext([
    "system.access",
    "order.view",
    "document.view",
    "document.print_kitchen",
  ]);
  assert.equal(
    sectionAllowsQuery("orders", "production-print", operator),
    true,
  );
  assert.equal(sectionAllowsAction("orders", "print-kitchen", operator), true);
  assert.equal(sectionAllowsAction("orders", "print-bar", operator), false);
  assert.equal(sectionAllowsAction("orders", "print-cashier", operator), false);
  assert.equal(sectionAllowsAction("orders", "print-repeat", operator), false);
  assert.equal(
    sectionAllowsAction("orders", "print-repeat", {
      ...operator,
      permissions: [...operator.permissions, "document.reprint"],
    }),
    true,
  );
  assert.equal(
    sectionAllowsQuery(
      "orders",
      "production-print",
      accessContext(["system.access", "order.view", "document.view"]),
    ),
    false,
  );
  // A cashier's document grants do not authorize the orders feed.
  assert.equal(
    sectionAllowsQuery(
      "orders",
      "production-print",
      accessContext(["system.access", "document.view", "document.print_bill"]),
    ),
    false,
  );
  assert.equal(
    sectionAllowsQuery(
      "orders",
      "production-print",
      accessContext(["system.access", "order.view", "document.print_bill"]),
    ),
    false,
  );
});

test("SECTION_ACCESS substitui as matrizes paralelas de capability, mobile e perfil", async () => {
  const [flags, viewport, profile, dashboard] = await Promise.all([
    source("lib/effective-feature-flags.js"),
    source("lib/viewport-gate.js"),
    source("pages/operational-shared.ts"),
    source("pages/OperationalDashboard.tsx"),
  ]);

  assert.match(flags, /sectionCapabilityAllows\(section/);
  assert.doesNotMatch(flags, /case "(?:ai|delivery|integrations)"/);
  assert.match(viewport, /SECTION_ACCESS\[section\]\.mobile === "allow"/);
  assert.doesNotMatch(profile, /STREET_SECTION_PERMISSIONS/);
  assert.match(profile, /isSectionPermissionAllowed\(section, permissions\)/);
  assert.doesNotMatch(dashboard, /sectionPermissions/);
  assert.doesNotMatch(dashboard, /permissions\.includes/);
});

test("deep link autoriza antes do viewport e antes de invocar o loader do dashboard", async () => {
  const app = await source("app/App.tsx");
  const dashboardLazyImport = app.indexOf(
    'import("../pages/OperationalDashboard")',
  );
  const dashboardMount = app.lastIndexOf("loader={loadOperationalDashboard}");
  const authorization = app.indexOf(
    "sectionAccessDecision(",
    dashboardLazyImport,
  );
  const denied = app.indexOf("<SectionAccessDenied", authorization);
  const viewport = app.indexOf("if (!access.allowed)");

  assert.ok(dashboardLazyImport >= 0, "dashboard deve continuar lazy");
  assert.ok(authorization > dashboardLazyImport);
  assert.ok(denied > authorization && denied < viewport);
  assert.ok(viewport < dashboardMount);

  const deniedBranch = app.slice(authorization, viewport);
  assert.doesNotMatch(deniedBranch, /replaceState|pushState|location\.replace/);
  assert.doesNotMatch(deniedBranch, /loader=\{loadOperationalDashboard\}/);
});

test("todas as seções, inclusive as quatro antes estáticas, usam o loader canônico", async () => {
  const dashboard = await source("pages/OperationalDashboard.tsx");
  for (const forbidden of [
    "import { OverviewSection }",
    "import { FloorSection }",
    "import { TablesSection }",
    "import { SellCenter }",
  ]) {
    assert.ok(
      !dashboard.includes(forbidden),
      `${forbidden} não pode ser estático`,
    );
  }
  for (const section of [
    "overview",
    "sell",
    "floor",
    "tables",
    "kitchen",
    "bar",
    "billing",
    "cash",
    "customers",
    "marketing",
    "reservations",
    "settings",
    "reports",
    "integrations",
    "onboarding",
    "alerts",
    "inventory",
    "menu",
    "orders",
    "tudo",
    "ai",
    "delivery",
    "help",
  ]) {
    assert.match(
      dashboard,
      new RegExp(`loadSectionModule<[\\s\\S]{0,180}?\\(\\s*"${section}"`),
      `loader de ${section} deve vir do manifesto`,
    );
  }
  const guard = dashboard.indexOf("sectionAccessDecision(activeSection");
  const sectionSwitch = dashboard.indexOf("switch (activeSection)");
  assert.ok(guard >= 0 && guard < sectionSwitch);
  assert.match(
    dashboard,
    /!sectionAccessDecision\(section, accessContext\)\.allowed[\s\S]*loadSectionModule\(section, accessContext\)/,
  );
});

test("queries, props, ações globais e componentes usam a decisão do manifesto", async () => {
  const [dashboard, settings, shell] = await Promise.all([
    source("pages/OperationalDashboard.tsx"),
    source("app/settings-context.tsx"),
    source("components/layout/AppShell.tsx"),
  ]);

  for (const marker of [
    "authorizedDashboardSections(",
    "sectionAllowsQuery(",
    "sectionsAllowQuery(",
    "sectionAllowsAction(",
    "sectionPermissionSnapshot(",
    "visibleSections.includes(activeSection)",
  ]) {
    assert.ok(dashboard.includes(marker), `faltou ${marker}`);
  }
  assert.match(
    dashboard,
    /visibleSections\.includes\("orders"\)[\s\S]*sectionAllowsQuery\([\s\S]*<StorefrontAlert/,
  );
  assert.match(
    dashboard,
    /tableServiceAuthorized[\s\S]*visibleSections\.includes\(tableServiceSection\)[\s\S]*sectionAccessDecision\(tableServiceSection/,
  );
  assert.match(
    dashboard,
    /tableServiceOpen && tableServiceAuthorized && selectedTable/,
  );
  assert.match(
    dashboard,
    /if \(!tableServiceOpen \|\| tableServiceAuthorized\) return;[\s\S]*setTableServiceOpen\(false\)/,
  );
  assert.match(settings, /sectionAllowsQuery\([\s\S]*"branch-settings"/);
  assert.match(shell, /canViewAlerts && \([\s\S]*<AlertsBell/);
});

test("403 preserva a rota e não recebe token, entidade nem dados protegidos", async () => {
  const denied = await source("components/errors/SectionAccessDenied.tsx");
  assert.match(denied, /data-http-status="403"/);
  assert.match(denied, /SECTION_ACCESS\[section\]/);
  assert.doesNotMatch(
    denied,
    /\btoken\b|\bapi\.|entityId|queryClient|useQuery/,
  );
});

test("revogação em sessão atualiza autoridade e mascara caches já carregados", async () => {
  const [auth, realtime, dashboard, reservations, settings, liveShift] =
    await Promise.all([
      source("auth/auth-context.tsx"),
      source("realtime/RealtimeProvider.tsx"),
      source("pages/OperationalDashboard.tsx"),
      source("components/reservations/ReservationsCenter.tsx"),
      source("app/settings-context.tsx"),
      source("components/layout/LiveShiftChip.tsx"),
    ]);

  for (const marker of [
    "onAuthorizationInvalidated",
    "setInterval(refreshOnFocus, 30_000)",
    'window.addEventListener("focus"',
    'document.addEventListener("visibilitychange"',
    "decideAuthorizationAdvance(",
    "authorizationRefreshQueuedRef.current = true",
    "authorizationRefreshQueuedRef.current &&",
    "void runRefresh()",
    "const sessionEpoch = authorizationSessionEpochRef.current",
    "authorizationSessionEpochRef.current !== sessionEpoch",
  ]) {
    assert.ok(auth.includes(marker), `refresh de autorização sem ${marker}`);
  }
  // A ORDEM CONTINUA SENDO A GARANTIA: decidir, limpar o cache quando a
  // autorizacao mudou, guardar a impressao digital nova, e so entao publicar o
  // usuario. Desde 09/09/2026 a decisao mora em `decideAuthorizationAdvance`
  // (`lib/authorization-session.ts`), que separa "confirmou" de "mudou" — a
  // confusao entre os dois remontava o salao 3D a cada 30 segundos. O
  // comportamento por tras desta linha nao mudou; o teste dele esta em
  // `salao-remonta-por-autorizacao.contract.test.mjs`.
  assert.match(
    auth,
    /const advance = decideAuthorizationAdvance\([\s\S]*?if \(advance\.changed\) \{\s*isolateSessionQueries\(\);\s*\}[\s\S]*?authorizationFingerprintRef\.current = advance\.fingerprint;[\s\S]*?setUser\(/,
  );
  assert.match(realtime, /emitAuthorizationInvalidated\(\)/);
  assert.match(
    dashboard,
    /canQueryTables \? \(tablesQuery\.data \?\? \[\]\) : \[\]/,
  );
  assert.match(
    reservations,
    /canManageReservations[\s\S]*reservationsQuery\.data/,
  );
  assert.match(reservations, /canManageWaitlist \? \(waitlistQuery\.data/);
  assert.match(settings, /canViewSettings \? \(query\.data \?\? null\) : null/);
  assert.match(
    liveShift,
    /const summary = canViewShift \? \(shiftQuery\.data \?\? null\) : null/,
  );
  assert.match(liveShift, /if \(!canViewShift && open\) setOpen\(false\)/);
});

test("bypasses de mutação profunda são guardados antes da chamada à API", async () => {
  const [
    modal,
    pad,
    orders,
    alerts,
    brain,
    initiative,
    delivery,
    storefrontAlert,
    storefrontActions,
    storefrontSheet,
    storefrontTickets,
  ] = await Promise.all([
    source("components/table-action/TableOperationModal.tsx"),
    source("components/table-action/OrderPad.tsx"),
    source("components/orders/OrdersCenter.tsx"),
    source("components/alerts/AlertsCenter.tsx"),
    source("components/brain/BrainCenter.tsx"),
    source("components/brain/Initiative.tsx"),
    source("components/delivery/RoutesDeliveries.tsx"),
    source("features/commerce/StorefrontAlert.tsx"),
    // A decisao do pedido do link saiu da caixa "Pedidos do link" (Onda 2):
    // a chamada que reconfere a autoridade mora no gancho, e a coluna da acao
    // do ticket so oferece a decisao com a permissao.
    source("features/commerce/use-storefront-ticket-actions.ts"),
    source("components/orders/StorefrontTicketSheet.tsx"),
    source("components/orders/use-storefront-tickets.ts"),
  ]);

  for (const permission of [
    "table.session.open",
    "reservation.manage",
    "table.manage",
    "order.create",
    "order.item.add",
    "order.item.cancel",
    "order.send_to_kitchen",
    "table.session.close",
    "bill.request_payment",
    "bill.close",
    "customer.view",
  ]) {
    assert.ok(
      modal.includes(`"${permission}"`),
      `modal sem gate ${permission}`,
    );
  }
  assert.match(modal, /permissionsRef\.current/);
  assert.match(pad, /canEditDraft/);
  assert.match(pad, /canCancelDraft/);
  assert.match(pad, /canSend/);
  // O "Novo pedido" (08/11/2026) so monta com `order.create`; a entrega
  // (W3, dentro dele) so aparece com `delivery.create`, decidida pelo
  // manifesto de Pedidos em `novoPedidoAbilities` (operational-rbac).
  assert.match(orders, /novoPedido && token && canCreate && owner/);
  assert.match(orders, /accessContext=\{accessContext\}/);
  assert.match(alerts, /enabled: Boolean\(token && canViewShift\)/);
  assert.match(alerts, /manageAuthorityRef\.current = canManage/);
  assert.match(alerts, /!token \|\| !manageAuthorityRef\.current/);
  assert.match(
    alerts,
    /const assignableUsers = canManage \? \(usersQuery\.data \?\? \[\]\) : \[\]/,
  );
  assert.match(alerts, /props\.noteEditing && canManage/);
  assert.match(brain, /!token \|\| !canManageInitiative/);
  assert.match(brain, /!token \|\| !canManageAutopilot/);
  assert.match(initiative, /disabled=\{busy \|\| !canManage\}/);
  assert.match(delivery, /permissionsRef\.current\.includes\(permission\)/);
  assert.match(delivery, /canCallIfoodDriver && ifoodDriverDelivery/);
  assert.match(delivery, /canDeliver && settlementDelivery/);
  for (const marker of [
    "reviewAuthorityRef.current = canReview",
    "channelAcceptAuthorityRef.current = canAcceptChannel",
    "const storefrontTickets = canReview ? (data ?? []) : []",
    "canReview && canAcceptChannel ? (channelData?.items ?? []) : []",
    "!token || !reviewAuthorityRef.current",
    "!channelAcceptAuthorityRef.current",
  ]) {
    assert.ok(storefrontAlert.includes(marker), `campainha sem ${marker}`);
  }
  for (const marker of [
    "reviewAuthorityRef.current = canReview",
    "if (!token || !reviewAuthorityRef.current)",
  ]) {
    assert.ok(storefrontActions.includes(marker), `aceite/recusa do link sem ${marker}`);
  }
  for (const marker of [
    "if (!canReview || busy) return;",
    "{canReview ? (",
    "{rejecting && canReview ? (",
  ]) {
    assert.ok(storefrontSheet.includes(marker), `coluna do ticket sem ${marker}`);
  }
  // A leitura dos tickets para a FILA (Onda 2): sem permissao, nada.
  for (const marker of [
    "enabled: Boolean(token) && canReview",
    "canReview ? (data ?? []) : []",
    "canReview ? (scheduledData ?? []) : []",
  ]) {
    assert.ok(storefrontTickets.includes(marker), `gancho dos tickets sem ${marker}`);
  }
});

test("desktop e mobile recebem a mesma lista previamente autorizada", async () => {
  const [app, hook, viewport] = await Promise.all([
    source("app/App.tsx"),
    source("lib/use-viewport-access.ts"),
    source("lib/viewport-gate.js"),
  ]);
  assert.match(app, /authorizedMobileSections\(sectionAccessContext\)/);
  assert.match(app, /allowedSections: mobileSections/);
  assert.match(hook, /allowedSections: input\.allowedSections/);
  assert.match(viewport, /allowedSections\.includes\(section\)/);
});

test("nome de papel waiter nao revoga um deep link autorizado", async () => {
  const app = await source("app/App.tsx");
  const customWaiter = {
    ...accessContext(["system.access", "report.view"]),
    roles: [{ name: "waiter" }],
  };

  assert.equal(sectionAccessDecision("reports", customWaiter).allowed, true);
  assert.doesNotMatch(app, /isWaiterOnly|Garcom "puro"/);
  assert.doesNotMatch(app, /location\.replace\("\/waiter\/tables"\)/);
  assert.match(
    app,
    /path\.startsWith\("\/waiter"\)[\s\S]*loader=\{loadWaiterApp\}/,
  );
});

test("papel customizado separa Personalizacao de Aviso de alerta em menu, render e query", async () => {
  const settings = await source("components/settings/SettingsCenter.tsx");
  const settingsOnly = accessContext(["system.access", "settings.view"]);
  const alertsOnly = accessContext(["system.access", "alert.view"]);

  assert.equal(sectionAccessDecision("settings", settingsOnly).allowed, true);
  assert.equal(
    sectionAllowsQuery("settings", "branch-settings", settingsOnly),
    true,
  );
  assert.equal(
    sectionAllowsQuery("settings", "alert-delivery", settingsOnly),
    false,
  );

  assert.equal(sectionAccessDecision("settings", alertsOnly).allowed, true);
  assert.equal(
    sectionAllowsQuery("settings", "branch-settings", alertsOnly),
    false,
  );
  assert.equal(
    sectionAllowsQuery("settings", "alert-delivery", alertsOnly),
    true,
  );

  // As abas passam por `navButton(panel, ...)` desde 03/09/2026 (o botao
  // ganhou o ponto de rascunho); a permissao que abre cada uma continua
  // sendo a mesma, e e ela que este contrato prende.
  assert.match(settings, /\{canView &&\s*navButton\(\s*"personalization",/);
  assert.match(
    settings,
    /\{canViewAlerts &&\s*navButton\(\s*"alert-delivery",/,
  );
  assert.match(settings, /if \(panel === "personalization"\) return canView;/);
  assert.match(
    settings,
    /if \(panel === "alert-delivery"\) return canViewAlerts;/,
  );
  assert.match(settings, /panelAllowed\(active\) \? \(\s*<SpecialSettingsTab/);
  const panels = await source("components/settings/sections/SpecialPanels.tsx");
  assert.match(panels, /import\("\.\.\/PersonalizationPanel"\)/);
  assert.match(panels, /import\("\.\.\/AlertDeliveryPanel"\)/);
  assert.match(
    settings,
    /if \(!panelAllowed\(active\)\)[\s\S]*setActive\(defaultPanel\)/,
  );
  assert.match(settings, /if \(!panelAllowed\(panel\)\) return;/);
  assert.match(settings, /if \(panel === "subscription"\) return canManage;/);
  assert.match(panels, /import\("\.\.\/\.\.\/commercial\/SubscriptionPanel"\)/);
  assert.match(
    settings,
    /const storefrontOpen = active === "storefront" && canManageStorefront;/,
  );
  assert.match(settings, /storefrontOpen \? \(\s*<StorefrontPanel/);
});

test("revogar order.item.cancel fecha formularios, mascara motivos e bloqueia closures antigos", async () => {
  const [detail, orders] = await Promise.all([
    source("components/orders/OrderDetailPanel.tsx"),
    source("components/orders/OrdersCenter.tsx"),
  ]);

  assert.match(detail, /const cancelAuthorityRef = useRef\(false\)/);
  assert.match(
    detail,
    /cancelAuthorityRef\.current = canCancel && channelCommandAuthorityKnown/,
  );
  assert.match(
    detail,
    /const cancellationReasons = canCancel\s*\? \(reasonsQuery\.data \?\? \[\]\)\s*: \[\]/,
  );
  assert.match(
    detail,
    /if \(canCancel\) return;[\s\S]*setShowCancel\(false\)[\s\S]*setShowReject\(false\)[\s\S]*setRejectCode\(null\)/,
  );
  assert.match(detail, /showReject && canCancel \? \(/);
  assert.match(
    detail,
    /showCancel && canCancel && channelCommandAuthorityKnown && \(/,
  );
  assert.ok(
    detail.match(/if \(!cancelAuthorityRef\.current\) return;/g)?.length >= 3,
    "query/disputa e confirms devem reler a autoridade atual",
  );

  assert.match(orders, /const canCancelRef = useRef\(canCancel\)/);
  assert.match(orders, /canCancelRef\.current = canCancel/);
  assert.ok(
    orders.match(/if \(!canCancelRef\.current\) return false;/g)?.length >= 2,
    "recusa e cancelamento do pai devem bloquear closures antigos",
  );
  assert.match(
    orders,
    /rejectChannelOrder[\s\S]*if \(!canCancelRef\.current\) return false;[\s\S]*api\.rejectChannelOrder/,
  );
  assert.match(
    orders,
    /cancelOrder[\s\S]*if \(!canCancelRef\.current\) return false;[\s\S]*api\.cancelOrder/,
  );
  assert.match(orders, /const canReviewRef = useRef\(canReview\)/);
  assert.match(
    orders,
    /acceptChannelOrder[\s\S]*if \(!canReviewRef\.current\) return false;[\s\S]*api\.acceptChannelOrder/,
  );
  assert.match(
    detail,
    /deliveryConfirmAuthorityRef\.current =\s*canConfirmDelivery && channelCommandAuthorityKnown/,
  );
  assert.match(
    detail,
    /if \(!deliveryConfirmAuthorityRef\.current\)[\s\S]*api\.verifyDeliveryCode/,
  );
  assert.match(
    detail,
    /if \(!readyAuthorityRef\.current\)[\s\S]*api\.notifyChannelOrderReady/,
  );
});
