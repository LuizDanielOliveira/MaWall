import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { deriveRemoteDataState } from "./remote-data-state.ts";
import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";
import {
  SECTION_ACCESS,
  sectionCapabilityAllows,
  sectionAllowsAction,
  sectionAllowsQuery,
} from "./section-access.js";
import { CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE } from "./effective-feature-flags.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const kernel = read("./remote-data-state.ts");
const boundary = read("../components/remote-data/RemoteDataBoundary.tsx");
const shell = read("../components/layout/AppShell.tsx");
const signals = read("../components/layout/ShellSignalStrip.tsx");
const dashboard = read("../pages/OperationalDashboard.tsx");
const kdsBoard = read("../kds/KdsBoard.tsx");
const kdsSection = read("../kds/KdsSection.tsx");
const kdsKiosk = read("../kds/KdsKioskPage.tsx");
const overview = read("../features/overview/OverviewSection.tsx");
const sell = read("../components/sell/SellCenter.tsx");
const menu = read("../components/menu/MenuCenter.tsx");
const inventory = read("../components/inventory/InventoryCenter.tsx");
const delivery = read("../components/delivery/RoutesDeliveries.tsx");
const customers = read("../components/customers/CustomersCenter.tsx");
const marketing = read("../components/marketing/MarketingStudio.tsx");
const reservations = read("../components/reservations/ReservationsCenter.tsx");
const reports = read("../components/reports/ReportsCenter.tsx");
const onboarding = read("../components/onboarding/OnboardingChecklist.tsx");
const settingsCenter = read("../components/settings/SettingsCenter.tsx");
const settingsEngine = read(
  "../components/settings/kit/branch-settings-engine.ts",
);
const settingsShell = read("../components/settings/kit/KitShell.tsx");
const settingsTask = read(
  "../components/settings/branch-tabs/BranchTaskPanel.tsx",
);
// A casca delega leitura e escrita ao motor compartilhado; a fronteira remota
// acompanha esse mesmo estado no KitShell, sem mover autoridade para a UI.
const settings = [settingsCenter, settingsEngine, settingsShell].join("\n");
const help = read("../components/help/HelpCenter.tsx");
const tudo = read("../features/tudo/TudoScreen.tsx");

const surfaces = [
  ["cash", read("../components/cash/CashCenter.tsx")],
  ["billing", read("../components/billing/BillingCenter.tsx")],
  ["orders", read("../components/orders/OrdersCenter.tsx")],
  ["alerts", read("../components/alerts/AlertsCenter.tsx")],
];

const batchBSurfaces = [
  ["sell", sell],
  ["menu", menu],
  ["inventory", inventory],
  ["customers", customers],
  ["marketing", marketing],
  ["reservations", reservations],
  ["reports", reports],
  ["onboarding", onboarding],
  ["settings", settings],
];

const sectionHonesty = Object.freeze({
  overview: { kind: "honest", source: `${dashboard}\n${overview}` },
  sell: { kind: "honest", source: sell },
  floor: { kind: "honest", source: dashboard },
  tables: { kind: "honest", source: dashboard },
  kitchen: { kind: "honest", source: `${dashboard}\n${kdsBoard}` },
  bar: { kind: "honest", source: `${dashboard}\n${kdsBoard}` },
  orders: { kind: "honest", source: surfaces[2][1] },
  tudo: { kind: "honest", source: tudo },
  billing: { kind: "honest", source: surfaces[1][1] },
  cash: { kind: "honest", source: surfaces[0][1] },
  menu: { kind: "honest", source: menu },
  inventory: { kind: "honest", source: inventory },
  customers: { kind: "honest", source: customers },
  marketing: { kind: "honest", source: marketing },
  reservations: { kind: "honest", source: reservations },
  alerts: { kind: "honest", source: surfaces[3][1] },
  reports: { kind: "honest", source: reports },
  integrations: { kind: "configuration-only" },
  onboarding: { kind: "honest", source: onboarding },
  delivery: { kind: "honest", source: delivery },
  ai: { kind: "hard-off" },
  settings: { kind: "honest", source: settings },
  help: { kind: "local-only", source: help },
});

test("every UI-01 batch A data surface is wired to the shared state kernel", () => {
  for (const [name, source] of surfaces) {
    assert.match(source, /deriveRemoteDataState\s*\(/, name);
    assert.match(source, /<RemoteDataBoundary\b/, name);
    assert.match(source, /onRetry(?:=|:)/, name);
    assert.match(source, /onRemoteStateChange/, name);
  }

  assert.match(kdsBoard, /<RemoteDataBoundary\b/);
  assert.match(kdsBoard, /remoteState === "stale-refetch"/);
  assert.match(kdsSection, /remoteState=\{remoteState\}/);
  assert.match(kdsKiosk, /deriveRemoteDataState\s*\(/);
  assert.match(dashboard, /remoteState=\{kitchenRemoteState\}/);
  assert.match(dashboard, /remoteState=\{barRemoteState\}/);
});

test("UI-01 batch B surfaces use the shared state kernel and preserve retryable cache", () => {
  for (const [name, source] of batchBSurfaces) {
    assert.match(source, /deriveRemoteDataState\s*\(/, name);
    assert.match(source, /<RemoteData(?:Boundary|Group)\b/, name);
    assert.match(source, /onRetry(?:=|:)/, name);
    assert.match(source, /blockInteractionWhenStale/, name);
    assert.match(source, /onRemoteStateChange/, name);
  }

  for (const section of ["reports", "onboarding", "settings"]) {
    assert.match(
      dashboard,
      new RegExp(
        `onRemoteStateChange=\\{report${section[0].toUpperCase()}${section.slice(1)}RemoteState\\}`,
      ),
      `${section} must reach the AppShell Data signal`,
    );
  }
});

test("all canonical sections are explicitly honest, hard-off, configuration-only, or local-only", () => {
  assert.deepEqual(Object.keys(sectionHonesty), [...DASHBOARD_SECTION_IDS]);

  for (const section of DASHBOARD_SECTION_IDS) {
    const contract = sectionHonesty[section];
    assert.ok(contract, section);
    assert.ok(
      ["honest", "hard-off", "configuration-only", "local-only"].includes(
        contract.kind,
      ),
      section,
    );

    if (contract.kind === "honest") {
      if (section === "overview") {
        // A Visao geral deriva seis fontes por `overviewSourceState` e, desde
        // 03/09/2026, reporta o agregado delas ao sinal "Dados" da barra
        // como as outras secoes — antes era a unica honesta que nao
        // reportava, e o sinal ficava em "Nao observados" na tela inicial.
        assert.match(contract.source, /sourceStates=\{overviewSourceStates\}/);
        assert.match(
          dashboard,
          /reportRemoteState\("overview", overviewRemoteState, overviewRemoteUpdatedAt\)/,
        );
        assert.match(
          dashboard,
          /aggregateRemoteDataSources\(\[\s*toRemoteDataSource\(overviewSourceStates\.floor/,
        );
        const overview = read("../features/overview/OverviewSection.tsx");
        assert.match(
          overview,
          /sourceStates\.floor === "ready" && tables\.length === 0/,
        );
        assert.match(overview, /sourceStates\.floor === "error"/);
      } else {
        assert.match(contract.source, /deriveRemoteDataState\s*\(/, section);
        if (section === "delivery") {
          // Delivery owns its existing dock boundary; the shell observes the
          // same authoritative snapshot, including an empty successful read.
          assert.match(contract.source, /<DockLoadError\b/);
          assert.match(contract.source, /<DockFreshness\b/);
          assert.match(contract.source, /onRemoteStateChange\?\.\(remoteState, snapshotUpdatedAt\)/);
          assert.match(contract.source, /onRemoteStateChange\?\.\(null, 0\)/);
          assert.match(dashboard, /onRemoteStateChange=\{reportDeliveryRemoteState\}/);
          assert.match(dashboard, /reportRemoteState\("delivery", state, updatedAt\)/);
          continue;
        }
        assert.match(
          contract.source,
          /<RemoteData(?:Boundary|Group)\b/,
          section,
        );
      }
      continue;
    }

    if (contract.kind === "configuration-only") {
      assert.equal(section, "integrations");
      const manager = {
        ...CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE,
        permissions: [
          "settings.view",
          "settings.manage",
          "menu.manage",
          "product.view",
        ],
      };
      assert.equal(
        sectionAllowsQuery(section, "integration-configuration", manager),
        true,
      );
      assert.equal(
        sectionAllowsAction(section, "integration-configure", manager),
        true,
      );
      assert.equal(sectionAllowsQuery(section, "integrations", manager), false);
      assert.equal(
        sectionAllowsAction(section, "integration-manage", manager),
        false,
      );
      assert.equal(
        sectionAllowsAction(section, "catalog-publish", manager),
        false,
      );
      const reader = { ...manager, permissions: ["settings.view"] };
      assert.equal(
        sectionAllowsQuery(section, "integration-readiness", reader),
        true,
      );
      assert.equal(
        sectionAllowsQuery(section, "integration-configuration", reader),
        false,
      );
      assert.equal(
        sectionAllowsAction(section, "integration-configure", reader),
        false,
      );
      continue;
    }

    if (contract.kind === "hard-off") {
      assert.ok(SECTION_ACCESS[section].capability, section);
      assert.equal(
        sectionCapabilityAllows(
          section,
          CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE,
        ),
        false,
        `${section} must fail closed in the certified beta baseline`,
      );
      continue;
    }

    assert.doesNotMatch(contract.source, /useQuery\s*\(|\bapi\./, section);
  }
});

test("marketing reports context and selected report authority to the shell", () => {
  assert.match(marketing, /aggregateRemoteDataSources\(/);
  assert.match(marketing, /enabled: observingResults/);
  assert.match(marketing, /onRemoteStateChange\?\.\(observed\.state, observed\.updatedAt\)/);
  assert.match(marketing, /onRemoteStateChange\?\.\(null, 0\)/);
  assert.match(dashboard, /onRemoteStateChange=\{reportMarketingRemoteState\}/);
});

test("batch B mutations and financial output fail closed outside known authority", () => {
  assert.match(onboarding, /requireOnboardingAuthority\(\)/);
  assert.match(
    onboarding,
    /disabled=\{complete\.isPending \|\| !onboardingAuthorityKnown\}/,
  );

  assert.match(
    settingsEngine,
    /const authorityKnown = data !== undefined && isRemoteAuthorityKnown\(state\)/,
  );
  assert.match(settingsEngine, /const editable = canManage && authorityKnown/);
  assert.match(
    settingsEngine,
    /const writable = editable && !saving && pendingSaves === 0/,
  );
  assert.match(
    settingsEngine,
    /if \(\s*!writable \|\|\s*!data \|\|\s*queryClient\.isMutating\(\{ mutationKey: \["branch-settings-save"\] \}\) > 0\s*\)\s*return false/,
  );
  assert.match(settingsTask, /disabled=\{!engine\.editable\}/);
  assert.match(settingsTask, /canSave: engine\.writable && !blocked/);
  assert.match(
    settingsTask,
    /if \(!task \|\| !dirty \|\| blocked \|\| !engine\.writable\) return/,
  );
  assert.match(settingsEngine, /const pendingSaves = useSyncExternalStore\(/);
  assert.match(
    settingsEngine,
    /queryClient\.getMutationCache\(\)\.subscribe\(listener\)/,
  );
});

test("reports: CSV and both print paths require a valid period and current server authority", async (t) => {
  const { mountReportsCenter, deferred, overview, React } =
    await import("./testing/reports-center-harness.mjs");
  const pending = deferred();
  const app = await mountReportsCenter(t, {
    methods: { reportOverview: () => pending.promise },
  });
  const assertOutputBlocked = () => {
    assert.equal(app.button("reports.explorer.exportView").disabled, true);
    assert.equal(app.button("reports.printFull").disabled, true);
    assert.equal(
      app.container.querySelector('[data-testid="daily-report-print"]')
        .disabled,
      true,
    );
  };
  assertOutputBlocked();
  const range = app.calls.find((call) => call.method === "reportOverview")
    .args[1];
  app.api.reportOverview = async (_token, selectedRange) =>
    overview(selectedRange);
  await React.act(async () => pending.resolve(overview(range)));
  await app.settle(
    () => app.button("reports.explorer.exportView").disabled === false,
  );
  assert.equal(app.button("reports.printFull").disabled, false);
  assert.equal(
    app.container.querySelector('[data-testid="daily-report-print"]').disabled,
    false,
  );

  // Invalid dates cannot make a financial export even with a previously loaded report.
  await app.input('input[aria-label="reports.range.toAria"]', "2000-01-01");
  assertOutputBlocked();
  await app.click(app.button("reports.presets.today"));
  await app.settle(
    () => app.button("reports.explorer.exportView").disabled === false,
  );

  // Cached data without current server authority must not enable financial output.
  const key = ["report", "ask", range.from, range.to];
  await React.act(async () =>
    app.client.setQueryData(key, overview(range), {
      updatedAt: Date.now() - 360_000,
    }),
  );
  await app.settle(
    () => app.button("reports.explorer.exportView").disabled === true,
  );
  assertOutputBlocked();
  await app.click(app.container.querySelector(".rep-refresh"));
  await app.settle(
    () => app.button("reports.explorer.exportView").disabled === false,
  );

  await app.setOnline(false);
  assertOutputBlocked();
  await app.setOnline(true);
  await app.settle(
    () => app.button("reports.explorer.exportView").disabled === false,
  );
  app.api.reportOverview = async () => {
    throw new Error("server unavailable");
  };
  await app.click(app.container.querySelector(".rep-refresh"));
  await app.settle(() => app.client.getQueryState(key)?.status === "error");
  await app.settle(
    () => app.button("reports.explorer.exportView").disabled === true,
  );
  assertOutputBlocked();
  await app.click(app.button("reports.explorer.exportView"));
  await app.click(app.button("reports.printFull"));
  assert.equal(app.downloads.length, 0);
  assert.equal(app.dom.window.print.mock.calls.length, 0);
});

test("each surface inherits the mandatory failure matrix from the kernel", () => {
  const surfaceNames = [
    "CashCenter",
    "BillingCenter",
    "OrdersCenter",
    "AlertsCenter",
    "KdsBoard/kitchen",
    "KdsBoard/bar",
    "AppShell data signal",
  ];
  const matrix = [
    [
      "initial loading",
      {
        signals: [{ isLoading: true }],
        hasData: false,
        isEmpty: false,
        online: true,
      },
      "initial-loading",
    ],
    [
      "2xx empty",
      {
        signals: [{ isSuccess: true, dataUpdatedAt: 1 }],
        hasData: true,
        isEmpty: true,
        online: true,
      },
      "ready-empty",
    ],
    [
      "403",
      {
        signals: [
          { isError: true, error: { kind: "permission", status: 403 } },
        ],
        hasData: false,
        isEmpty: false,
        online: true,
      },
      // Estado proprio desde 02/09/2026: nunca "failed" com "tentar de novo".
      "forbidden",
    ],
    [
      "404 with cached payload",
      {
        signals: [
          {
            isError: true,
            dataUpdatedAt: 1,
            error: { kind: "validation", status: 404 },
          },
        ],
        hasData: true,
        isEmpty: false,
        online: true,
      },
      "failed",
    ],
    [
      "409 with cached payload",
      {
        signals: [
          {
            isError: true,
            dataUpdatedAt: 1,
            error: { kind: "conflict", status: 409 },
          },
        ],
        hasData: true,
        isEmpty: false,
        online: true,
      },
      "failed",
    ],
    [
      "validation with cached payload",
      {
        signals: [
          {
            isError: true,
            dataUpdatedAt: 1,
            error: { kind: "validation", status: 400 },
          },
        ],
        hasData: true,
        isEmpty: false,
        online: true,
      },
      "failed",
    ],
    [
      "500",
      {
        signals: [
          { isError: true, error: { kind: "unavailable", status: 500 } },
        ],
        hasData: false,
        isEmpty: false,
        online: true,
      },
      "unavailable",
    ],
    [
      "timeout",
      {
        signals: [{ isError: true, error: { kind: "timeout", status: 0 } }],
        hasData: false,
        isEmpty: false,
        online: true,
      },
      "unavailable",
    ],
    [
      "HTML 502",
      {
        signals: [{ isError: true, error: { kind: "malformed", status: 502 } }],
        hasData: false,
        isEmpty: false,
        online: true,
      },
      "unavailable",
    ],
    [
      "cache stale",
      {
        signals: [
          {
            isError: true,
            dataUpdatedAt: 1,
            error: { kind: "unavailable", status: 500 },
          },
        ],
        hasData: true,
        isEmpty: false,
        online: true,
      },
      "stale-refetch",
    ],
    [
      "offline cache",
      {
        signals: [{ isSuccess: true, dataUpdatedAt: 1 }],
        hasData: true,
        isEmpty: false,
        online: false,
      },
      "offline-stale",
    ],
  ];

  for (const surface of surfaceNames) {
    for (const [scenario, input, expected] of matrix) {
      assert.equal(
        deriveRemoteDataState(input),
        expected,
        `${surface}: ${scenario}`,
      );
    }
  }
});

test("um poll de fundo saudavel dentro da janela de autoridade nao e stale", () => {
  // Mesmo principio do refetchIntervalInBackground:false do contrato de
  // cadencia: o poll de fundo existe para MANTER a autoridade confirmada,
  // nao para revoga-la. Se todo isFetching rebaixasse para "stale-refetch",
  // cada poll saudavel piscaria "Atualizacao pendente" + inert em quase
  // todas as telas. Dado DENTRO da janela declarada (staleAfterMs) e
  // confirmado (updatedAt > 0) continua "ready" durante o refetch; sem
  // janela declarada, sem timestamp ou fora da janela, o rebaixamento
  // permanece (fail-closed).
  assert.match(
    kernel,
    /availabilityFailure \|\| placeholder \|\| expired \|\| \(fetching && !fresh\)/,
    "o kernel deve usar a forma endurecida (fetching && !fresh) — fetching " +
      "sozinho rebaixa todo poll saudavel para stale-refetch",
  );
  assert.match(
    kernel,
    /const fresh = Boolean\(\s*staleAfterMs && updatedAt > 0 && now - updatedAt <= staleAfterMs,?\s*\)/,
    "fresh exige as tres condicoes: janela staleAfterMs declarada, " +
      "dataUpdatedAt confirmado (> 0) e relogio dentro da janela",
  );

  const inFlight = { isSuccess: true, isFetching: true, dataUpdatedAt: 1_000 };

  // Autoridade em janela + refetch em voo = ready (sem banner, sem inert).
  assert.equal(
    deriveRemoteDataState({
      signals: [inFlight],
      hasData: true,
      isEmpty: false,
      online: true,
      staleAfterMs: 60_000,
      now: 30_000,
    }),
    "ready",
  );

  // Sem janela declarada: comportamento fail-closed original permanece.
  assert.equal(
    deriveRemoteDataState({
      signals: [inFlight],
      hasData: true,
      isEmpty: false,
      online: true,
    }),
    "stale-refetch",
  );

  // Sem timestamp confirmado: nada prova a autoridade, rebaixa.
  assert.equal(
    deriveRemoteDataState({
      signals: [{ isSuccess: true, isFetching: true }],
      hasData: true,
      isEmpty: false,
      online: true,
      staleAfterMs: 60_000,
      now: 30_000,
    }),
    "stale-refetch",
  );

  // Fora da janela: expired continua mandando, refetch em voo nao salva.
  assert.equal(
    deriveRemoteDataState({
      signals: [inFlight],
      hasData: true,
      isEmpty: false,
      online: true,
      staleAfterMs: 60_000,
      now: 120_000,
    }),
    "stale-refetch",
  );

  // A janela NAO afrouxa placeholder: dado sintetico nunca vira ready.
  assert.equal(
    deriveRemoteDataState({
      signals: [{ ...inFlight, isPlaceholderData: true }],
      hasData: true,
      isEmpty: false,
      online: true,
      staleAfterMs: 60_000,
      now: 30_000,
    }),
    "stale-refetch",
  );

  // A janela NAO afrouxa availabilityFailure: outage recente rebaixa mesmo
  // com cache dentro da janela.
  assert.equal(
    deriveRemoteDataState({
      signals: [
        { isSuccess: true, dataUpdatedAt: 1_000 },
        {
          isError: true,
          dataUpdatedAt: 1_000,
          error: { kind: "timeout", status: 0 },
        },
      ],
      hasData: true,
      isEmpty: false,
      online: true,
      staleAfterMs: 60_000,
      now: 30_000,
    }),
    "stale-refetch",
  );
});

test("socket health cannot override REST failure on KDS or alerts", () => {
  assert.match(
    kdsBoard,
    /remoteState === "stale-refetch"[\s\S]*realtime\.connected/,
  );
  const alerts = surfaces.find(([name]) => name === "alerts")[1];
  assert.match(alerts, /connected: connected && alertAuthorityKnown/);
});

test("financial and destructive authority is fail-closed", () => {
  const cash = surfaces.find(([name]) => name === "cash")[1];
  const billing = surfaces.find(([name]) => name === "billing")[1];
  const orders = surfaces.find(([name]) => name === "orders")[1];
  const alerts = surfaces.find(([name]) => name === "alerts")[1];
  assert.match(cash, /requireCashAuthority\(\)/);
  assert.match(cash, /canManage=\{canManage && cashAuthorityKnown\}/);
  assert.match(cash, /surface="cash-history-detail"/);
  const cashSignalsStart = cash.indexOf("const cashSignals = [");
  const cashSignalsEnd = cash.indexOf("];", cashSignalsStart);
  assert.ok(cashSignalsStart >= 0 && cashSignalsEnd > cashSignalsStart);
  assert.doesNotMatch(
    cash.slice(cashSignalsStart, cashSignalsEnd),
    /selectedQuery/,
  );
  assert.match(billing, /if \(!billingAuthorityKnown\)/);
  assert.match(billing, /canRegisterPayment:\s+billingAuthorityKnown &&/);
  assert.match(orders, /canCancel=\{canCancel && orderAuthorityKnown\}/);
  assert.match(orders, /canReview=\{canReview && orderAuthorityKnown\}/);
  assert.match(
    alerts,
    /canManage=\{\s*canManage && alertAuthorityKnown && contextAuthorityKnown/,
  );
  assert.match(alerts, /surface="alert-context"/);
  assert.match(alerts, /contextAuthorityKnown/);
  assert.match(kdsBoard, /const mutationPolicy = resolveKdsMutationPolicy\(/);
  assert.match(kdsBoard, /if \(!ticketCommandsAllowed\)/);
  assert.match(kdsBoard, /if \(!directCommandsAllowed\)/);
  assert.match(
    kdsBoard,
    /blockInteractionWhenStale=\{!demo && remoteState === "stale-refetch"\}/,
  );
});

test("AppShell exposes separate Network, Events and Data signals", () => {
  assert.match(shell, /<ShellSignalStrip/);
  for (const signal of ["network", "events", "data"]) {
    assert.match(signals, new RegExp(`data-signal="${signal}"`));
  }
  assert.match(signals, /networkOnline/);
  assert.match(signals, /eventState/);
  assert.match(signals, /dataState/);
});

test("network changes are announced by the panel itself, never on mount", () => {
  // The MaWall Desktop title bar no longer repeats the network signal, so the
  // panel owns the screen-reader announcement.
  assert.match(signals, /role="status" aria-live="polite"/);
  assert.match(signals, /t\("shell\.signals\.announceOnline"\)/);
  assert.match(signals, /t\("shell\.signals\.announceOffline"\)/);
  assert.match(
    signals,
    /if \(previousNetworkOnline\.current === networkOnline\) return;/,
  );
  // Outside the strip, which is hidden on narrow screens.
  assert.ok(
    signals.indexOf('aria-live="polite"') > signals.lastIndexOf("</div>"),
  );
  for (const [catalog, online, offline] of [
    [
      "../i18n/locales/pt-BR.ts",
      "Rede disponível de novo neste dispositivo.",
      "Sem rede neste dispositivo.",
    ],
    [
      "../i18n/locales/en-US.ts",
      "Network available again on this device.",
      "This device is offline.",
    ],
  ]) {
    const text = read(catalog);
    assert.ok(text.includes(`announceOnline: "${online}"`), catalog);
    assert.ok(text.includes(`announceOffline: "${offline}"`), catalog);
  }
});

test("boundary accessibility survives stale banners and terminal failures", () => {
  assert.match(boundary, /role="status"/);
  assert.match(boundary, /aria-busy="true"/);
  assert.match(boundary, /role="alert"/);
  assert.match(boundary, /type="button"/);
  assert.match(boundary, /inert=\{stale && blockInteractionWhenStale/);
  assert.match(boundary, /aria-disabled=/);
});
