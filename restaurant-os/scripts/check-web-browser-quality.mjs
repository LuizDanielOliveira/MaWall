import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import {
  delimiter,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const visualBaselinePath = resolve(
  root,
  "scripts/baselines/web-browser-quality.json",
);
const updateVisualBaseline = process.argv.includes("--update-baseline");
let previewUrl;
const testedPages = [
  { path: "/login", readySelector: "main h1", minimumInteractiveControls: 2 },
  { path: "/app/overview", readySelector: "#ros-overview-title" },
  { path: "/app/floor", readySelector: ".salon-page.ros-floor-v2" },
  { path: "/app/tables", readySelector: ".table-directory-page" },
  { path: "/app/kitchen", readySelector: ".production-page-stack .production-board" },
  { path: "/app/bar", readySelector: ".production-page-stack .production-board" },
  { path: "/app/alerts", readySelector: ".alr-page" },
  { path: "/app/delivery", readySelector: ".rd-page" },
  { path: "/app/orders", readySelector: ".commerce-v2--orders" },
  { path: "/app/billing", readySelector: ".commerce-v2--billing" },
  { path: "/app/cash", readySelector: ".commerce-v2--cash" },
  { path: "/app/menu", readySelector: ".menu-center" },
  { path: "/app/inventory", readySelector: ".inventory-center" },
  { path: "/app/customers", readySelector: ".cust-page" },
  { path: "/app/reservations", readySelector: ".rsv-page" },
  { path: "/app/reports/impact", readySelector: "#impact-title" },
  { path: "/app/integrations", readySelector: "#integrations-title" },
  { path: "/app/onboarding", readySelector: "#onboarding-title" },
  {
    path: "/app/settings/subscription",
    readySelector: "#subscription-title",
  },
  {
    path: "/platform",
    readySelector: "h1.pc-title",
  },
  {
    path: "/platform/tenants/quality-tenant/plan",
    readySelector: "#pt-plan-title",
  },
];
const viewports = [
  { name: "mobile", width: 390, height: 844, deviceScaleFactor: 1 },
  { name: "desktop", width: 1440, height: 900, deviceScaleFactor: 1 },
];
const budget = {
  cumulativeLayoutShift: 0.1,
  largestContentfulPaintMs: 2_500,
  loadMs: 5_000,
  transferBytes: 700 * 1024,
  scriptTransferBytes: 400 * 1024,
  stylesheetTransferBytes: 160 * 1024,
};

async function main() {
  let preview;
  let browser;
  let browserProfile;
  let visualArtifactsDirectory;

  try {
    assert(
      existsSync(resolve(root, "apps/web/dist/index.html")),
      "WEB_BROWSER_BUILD_MISSING: execute o build antes do gate dinâmico",
    );

    const previewPort = await availablePort();
    previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort);
    await waitForHttp(`${previewUrl}/login`, 20_000, "WEB_PREVIEW_NOT_READY");
    await expectHttpStatus(
      `${previewUrl}/%2e%2e%2fpackage.json`,
      400,
      "WEB_PREVIEW_PATH_TRAVERSAL_ACCEPTED",
    );

    const debuggingPort = await availablePort();
    browserProfile = await mkdtemp(
      join(tmpdir(), "restaurant-os-browser-quality-"),
    );
    visualArtifactsDirectory = await mkdtemp(
      join(tmpdir(), "restaurant-os-visual-regression-"),
    );
    browser = launchBrowser({
      debuggingPort,
      userDataDirectory: browserProfile,
    });
    const browserOutput = captureOutput(browser);
    const browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${debuggingPort}/json/version`,
      timeoutMs: 60_000,
      code: "HEADLESS_BROWSER_NOT_READY",
      browser,
      browserOutput,
    });

    const results = [];
    for (const viewport of viewports) {
      for (const page of testedPages) {
        results.push(
          await auditPage({
            browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
            visualArtifactsDirectory,
            ...page,
            viewport,
          }),
        );
      }
    }

    const qualityFailures = results.flatMap((result) =>
      result.failures.map(
        (failure) => `${result.viewport}/${result.path}: ${failure}`,
      ),
    );
    const baseline =
      qualityFailures.length === 0
        ? await auditStructuralBaseline(results, {
            baselinePath: visualBaselinePath,
            update: updateVisualBaseline,
          })
        : {
            failures: [],
            summary: {
              mode: "skipped",
              reason: "quality failures must be resolved before baseline evaluation",
            },
          };
    const failures = [...qualityFailures, ...baseline.failures];
    if (failures.length > 0) {
      throw new Error(`WEB_BROWSER_QUALITY_FAILED\n- ${failures.join("\n- ")}`);
    }

    console.log(
      JSON.stringify(
        {
          gate: "web-browser-quality",
          browser: browserVersion.Browser,
          visualBaseline: baseline.summary,
          screenshots: {
            policy:
              "Temporary PNGs are retained only during baseline updates for human review; their SHA-256 values are diagnostic and non-blocking.",
            directory: updateVisualBaseline
              ? visualArtifactsDirectory
              : null,
          },
          pages: results.map(
            ({ path, readySelector, viewport, finalUrl, performance, visual, interaction }) => ({
              path,
              readySelector,
              viewport,
              finalUrl,
              performance,
              visual,
              interaction,
            }),
          ),
          accessibilityChecks: [
            "document language and viewport",
            "landmarks and heading hierarchy",
            "accessible controls and images",
            "duplicate ids and ARIA focus traps",
            "keyboard focus visibility",
            "WCAG AA text contrast",
            "horizontal overflow at mobile and desktop widths",
            "deterministic screenshot capture with SHA-256 evidence",
            "floor selection keeps table geometry stable",
            "table primary action opens its operational modal",
            "delivery uses vector vehicle markers without emoji",
            "delivery courier action opens its accessible modal",
            "font readiness and image decode before screenshot capture",
            "structural rendering signature and fatal-runtime-error detection",
          ],
        },
        null,
        2,
      ),
    );

    void browserOutput;
  } finally {
    stop(browser);
    await stopPreview(preview);
    if (browserProfile) {
      await rm(browserProfile, { recursive: true, force: true }).catch(
        () => {},
      );
    }
    if (visualArtifactsDirectory && !updateVisualBaseline) {
      await rm(visualArtifactsDirectory, { recursive: true, force: true }).catch(
        () => {},
      );
    }
  }
}

async function auditPage({
  browserHttpUrl,
  path,
  readySelector,
  minimumInteractiveControls = 1,
  viewport,
  visualArtifactsDirectory,
}) {
  const target = await requestJson(
    `${browserHttpUrl}/json/new?${encodeURIComponent("about:blank")}`,
    { method: "PUT" },
  );
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);

  try {
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Performance.enable"),
      cdp.send("Network.enable"),
    ]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor,
      mobile: false,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        globalThis.__restaurantQuality = { cls: 0, lcp: 0, runtimeErrors: [] };
        const qualityNow = Date.parse("2026-07-14T12:00:00.000Z");
        const NativeDate = Date;
        class QualityDate extends NativeDate {
          constructor(...args) {
            super(...(args.length === 0 ? [qualityNow] : args));
          }
          static now() { return qualityNow; }
        }
        Object.setPrototypeOf(QualityDate, NativeDate);
        globalThis.Date = QualityDate;
        const recordRuntimeError = (kind, value) => {
          const message = value instanceof Error
            ? (value.stack || value.message)
            : typeof value === "string"
              ? value
              : (() => {
                  try { return JSON.stringify(value); } catch { return String(value); }
                })();
          globalThis.__restaurantQuality.runtimeErrors.push({ kind, message: String(message).slice(0, 1000) });
        };
        globalThis.addEventListener("error", (event) => {
          recordRuntimeError("error", event.error || event.message);
        });
        globalThis.addEventListener("unhandledrejection", (event) => {
          recordRuntimeError("unhandledrejection", event.reason);
        });
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (!entry.hadRecentInput) globalThis.__restaurantQuality.cls += entry.value;
            }
          }).observe({ type: "layout-shift", buffered: true });
        } catch {}
        try {
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            const last = entries[entries.length - 1];
            if (last) globalThis.__restaurantQuality.lcp = last.startTime;
          }).observe({ type: "largest-contentful-paint", buffered: true });
        } catch {}
      `,
    });
    if (path !== "/login") {
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: authenticatedQualityFixtureScript(),
      });
    }
    await cdp.send("Page.navigate", { url: `${previewUrl}${path}` });
    await waitForDocument(cdp, 12_000);
    await waitForSelector(cdp, readySelector, 12_000);
    await evaluate(cdp, installDeterministicVisualMode);
    await delay(250);

    const accessibility = await evaluate(cdp, browserAccessibilityAudit);
    const structure = await evaluateWithArgument(
      cdp,
      browserVisualStructureAudit,
      readySelector,
    );
    const screenshotResponse = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
    });
    const screenshot = Buffer.from(screenshotResponse.data ?? "", "base64");
    const screenshotName = `${viewport.name}-${routeArtifactName(path)}.png`;
    await writeFile(join(visualArtifactsDirectory, screenshotName), screenshot);
    const screenshotSha256 = sha256(screenshot);
    const structuralSha256 = sha256(Buffer.from(JSON.stringify(structure)));
    const visual = {
      screenshotBytes: screenshot.byteLength,
      screenshotSha256,
      structuralSha256,
      structure,
    };
    const focus = await auditKeyboardFocus(cdp);
    const performance = await evaluate(cdp, browserPerformanceAudit);
    const interaction = await evaluateWithArgument(
      cdp,
      browserInteractionAudit,
      path,
    );
    const failures = [...accessibility.failures, ...interaction.failures];

    if (screenshot.byteLength < 2_048 || !isPng(screenshot)) {
      failures.push(
        `visual screenshot is invalid (${screenshot.byteLength} bytes)`,
      );
    }
    if (!structure.readyVisible) {
      failures.push(`ready selector is not visibly rendered (${readySelector})`);
    }
    if (!structure.mainVisible) {
      failures.push("main landmark has no visible rendered area");
    }
    if (structure.visibleTextLength < 40) {
      failures.push(
        `rendered page has insufficient visible text (${structure.visibleTextLength} characters)`,
      );
    }
    if (structure.visibleInteractiveCount < minimumInteractiveControls) {
      failures.push(
        `rendered page has ${structure.visibleInteractiveCount} visible interactive controls; expected at least ${minimumInteractiveControls}`,
      );
    }
    for (const runtimeError of structure.runtimeErrors) {
      failures.push(
        `runtime ${runtimeError.kind}: ${runtimeError.message}`,
      );
    }
    if (structure.fatalErrorSurface) {
      failures.push(`fatal render surface detected (${structure.fatalErrorSurface})`);
    }

    const finalPath = new URL(accessibility.finalUrl).pathname;
    if (finalPath !== path) {
      failures.push(`unexpected redirect to ${finalPath}`);
    }

    if (!focus.reachedInteractiveControl) {
      failures.push("keyboard Tab did not reach an interactive control");
    } else if (!focus.visibleIndicator) {
      failures.push(
        `keyboard focus has no visible indicator (${focus.selector ?? "unknown"})`,
      );
    }

    enforceBudget(
      failures,
      performance.cumulativeLayoutShift,
      budget.cumulativeLayoutShift,
      "CLS",
    );
    enforceBudget(
      failures,
      performance.largestContentfulPaintMs,
      budget.largestContentfulPaintMs,
      "LCP ms",
    );
    enforceBudget(failures, performance.loadMs, budget.loadMs, "load ms");
    enforceBudget(
      failures,
      performance.transferBytes,
      budget.transferBytes,
      "transfer bytes",
    );
    enforceBudget(
      failures,
      performance.scriptTransferBytes,
      budget.scriptTransferBytes,
      "script transfer bytes",
    );
    enforceBudget(
      failures,
      performance.stylesheetTransferBytes,
      budget.stylesheetTransferBytes,
      "stylesheet transfer bytes",
    );

    return {
      path,
      readySelector,
      viewport: viewport.name,
      finalUrl: accessibility.finalUrl,
      performance,
      visual,
      interaction,
      failures,
    };
  } finally {
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }
}

function authenticatedQualityFixtureScript() {
  const now = "2026-07-14T12:00:00.000Z";
  const periodStart = "2026-07-01T03:00:00.000Z";
  const periodEnd = "2026-08-01T03:00:00.000Z";
  const commercialSubscription = {
    subscription: {
      id: "quality-subscription",
      status: "ACTIVE",
      planCode: "FOUNDATION",
      periodStart,
      periodEnd,
      trialEndsAt: null,
      graceEndsAt: null,
    },
    entitlements: [
      {
        capability: "ai.recommendations.monthly",
        enabled: true,
        limit: 300,
        config: null,
        source: "PLAN",
        subscriptionId: "quality-subscription",
        planCode: "FOUNDATION",
        periodStart,
        periodEnd,
      },
      {
        capability: "integrations.connections.max",
        enabled: true,
        limit: 3,
        config: null,
        source: "PLAN",
        subscriptionId: "quality-subscription",
        planCode: "FOUNDATION",
        periodStart,
        periodEnd,
      },
      {
        capability: "impact.analytics",
        enabled: true,
        limit: null,
        config: null,
        source: "PLAN",
        subscriptionId: "quality-subscription",
        planCode: "FOUNDATION",
        periodStart,
        periodEnd,
      },
    ],
    overrides: [
      {
        id: "quality-override",
        capability: "ai.recommendations.monthly",
        enabled: null,
        limit: 450,
        config: null,
        reason: "Capacidade adicional para o piloto auditado",
        expiresAt: "2026-08-15T03:00:00.000Z",
        createdAt: now,
      },
    ],
  };
  const commercialUsage = {
    periodStart,
    periodEnd,
    metrics: [
      {
        metric: "ai.recommendations.monthly",
        consumed: 128,
        activeReserved: 7,
      },
      {
        metric: "integrations.connections.max",
        consumed: 1,
        activeReserved: 1,
      },
    ],
  };
  const onboardingRun = {
    id: "quality-onboarding",
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    status: "BLOCKED",
    ownerId: "quality-user",
    startedAt: "2026-07-08T12:00:00.000Z",
    targetAt: "2026-07-22T12:00:00.000Z",
    completedAt: null,
    createdAt: "2026-07-08T12:00:00.000Z",
    updatedAt: now,
    steps: [
      onboardingStep("business_profile", "Perfil do negócio", 1, "COMPLETED"),
      onboardingStep("branch_operations", "Operação da filial", 2, "COMPLETED"),
      onboardingStep("catalog", "Cardápio e estoque", 3, "IN_PROGRESS"),
      onboardingStep(
        "team_access",
        "Equipe e permissões",
        4,
        "BLOCKED",
        true,
        "Revisar o acesso do gerente antes do go-live.",
      ),
      onboardingStep(
        "pos_integration",
        "Integração PDV em modo sombra",
        5,
        "SKIPPED",
        false,
      ),
      onboardingStep("impact_baseline", "Baseline de impacto", 6, "PENDING"),
      onboardingStep("go_live_review", "Revisão de go-live", 7, "PENDING"),
    ],
  };
  const qualityTenant = {
    id: "quality-tenant",
    name: "Restaurante Qualidade",
    slug: "restaurante-qualidade",
    createdAt: "2026-06-01T12:00:00.000Z",
    _count: { users: 8, branches: 2 },
  };
  const operationalTables = [
    ["quality-table-1", "01", "AVAILABLE", null, 80, 90],
    ["quality-table-2", "02", "OCCUPIED", "quality-session-2", 280, 90],
    ["quality-table-3", "03", "ORDER_IN_PROGRESS", "quality-session-3", 80, 260],
    ["quality-table-4", "04", "WAITING_PAYMENT", "quality-session-4", 280, 260],
  ].map(([id, code, status, currentSessionId], index) => ({
    id,
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    floorAreaId: "quality-area-main",
    code,
    name: `Mesa ${code}`,
    capacity: index < 2 ? 4 : 6,
    minCapacity: 2,
    status,
    currentSessionId,
    sortOrder: index + 1,
    createdAt: now,
    updatedAt: now,
    floorArea: { id: "quality-area-main", name: "Salão principal" },
    sessions: [],
  }));
  const operationalFloorMap = {
    id: "quality-floor-map",
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    name: "Salão principal",
    version: 1,
    isActive: true,
    data: { width: 760, height: 560 },
    createdAt: now,
    updatedAt: now,
    areas: [
      {
        id: "quality-area-main",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        name: "Salão principal",
        sortOrder: 1,
      },
    ],
    objects: [
      ...operationalTables.map((table, index) => ({
        id: `quality-floor-object-${index + 1}`,
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        tableId: table.id,
        type: "table",
        label: table.name,
        x: index % 2 === 0 ? 80 : 280,
        y: index < 2 ? 90 : 260,
        width: 128,
        height: 104,
        rotation: 0,
        zIndex: index + 1,
        locked: false,
        metadata: { shape: "rounded" },
      })),
      {
        id: "quality-floor-object-kitchen",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        tableId: null,
        type: "kitchen",
        label: "Cozinha",
        x: 520,
        y: 90,
        width: 150,
        height: 150,
        rotation: 0,
        zIndex: 10,
        locked: true,
        metadata: null,
      },
    ],
  };
  const fixtures = {
    "/api/auth/me": {
      id: "quality-user",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      email: "quality@example.invalid",
      name: "Auditoria de qualidade",
      roles: ["owner"],
      permissions: [
        "floor_map.view",
        "table.view",
        "table.manage",
        "kitchen.queue.view",
        "kitchen.item.start",
        "kitchen.item.ready",
        "bar.queue.view",
        "bar.item.start",
        "bar.item.ready",
        "order.view",
        "order.manage",
        "bill.view",
        "bill.manage",
        "cash_register.view",
        "cash_register.manage",
        "product.view",
        "category.view",
        "inventory.view",
        "ingredient.view",
        "customer.view",
        "reservation.view",
        "reservation.manage",
        "alert.view",
        "report.view",
        "report.export",
        "settings.view",
        "settings.manage",
      ],
      isSuperAdmin: false,
    },
    "/api/onboarding/current": onboardingRun,
    "/api/commercial/subscription": commercialSubscription,
    "/api/commercial/usage": commercialUsage,
    "/api/tables": operationalTables,
    "/api/floor-maps/active": operationalFloorMap,
    "/api/reservations": [],
    "/api/waitlist": [],
    "/api/customers": [],
    "/api/categories": [],
    "/api/products": [],
    "/api/kitchen-stations": [],
    "/api/ingredients": { data: [], total: 0, page: 1, limit: 50 },
    "/api/stock-movements": { data: [], total: 0, page: 1, limit: 50 },
    "/api/suppliers": [],
    "/api/purchase-orders": [],
    "/api/operational-alerts": [
      {
        id: "quality-alert-table",
        severity: "WARNING",
        status: "OPEN",
        type: "TABLE_WAITING_SERVICE",
        title: "Mesa 04 aguarda atendimento",
        message: "O chamado foi confirmado pelo salão há 8 minutos.",
        entity: "RestaurantTable",
        entityId: "quality-table-4",
        metadata: { elapsedMinutes: 8 },
        module: "TABLES",
        target: {
          section: "floor",
          entity: "RestaurantTable",
          entityId: "quality-table-4",
          label: "Abrir Mesa 04",
        },
        createdAt: "2026-07-14T11:52:00.000Z",
        acknowledgedAt: null,
        resolvedAt: null,
      },
    ],
    "/api/operational-alerts/summary": {
      totalOpen: 1,
      totalCritical: 0,
      totalWarning: 1,
      byModule: {
        KITCHEN: 0,
        BAR: 0,
        TABLES: 1,
        BILLS: 0,
        CASH: 0,
        INVENTORY: 0,
        RESERVATIONS: 0,
        WAITLIST: 0,
        SYSTEM: 0,
      },
      bySeverity: { INFO: 0, WARNING: 1, CRITICAL: 0 },
    },
    "/api/delivery/overview": {
      serverNow: now,
      liveTraffic: false,
      mapboxToken: null,
      deliveryConfig: {
        maxKm: 12,
        zones: [
          { maxKm: 4, feeCents: 600 },
          { maxKm: 8, feeCents: 900 },
          { maxKm: 12, feeCents: 1400 },
        ],
      },
      origin: {
        lat: -23.5614,
        lng: -46.6559,
        name: "Restaurant OS · Paulista",
        addressLabel: "Avenida Paulista, São Paulo",
      },
      couriers: [
        {
          id: "quality-courier-bike",
          name: "Bruno Entregas",
          phone: null,
          vehicle: "BIKE",
          plate: null,
          document: null,
          notes: null,
          isActive: true,
          status: "ON_ROUTE",
          activeCount: 1,
        },
        {
          id: "quality-courier-moto",
          name: "Sandra Express",
          phone: null,
          vehicle: "MOTO",
          plate: null,
          document: null,
          notes: null,
          isActive: true,
          status: "AVAILABLE",
          activeCount: 0,
        },
      ],
      deliveries: [
        {
          id: "quality-delivery-1",
          code: "DEL-1042",
          customerName: "Cliente Qualidade",
          phone: null,
          addressLine: "Rua Vergueiro, 1000",
          neighborhood: "Liberdade",
          lat: -23.5746,
          lng: -46.6399,
          items: [{ name: "Pedido completo", qty: 1 }],
          totalCents: 6840,
          status: "DISPATCHED",
          courierId: "quality-courier-bike",
          courierName: "Bruno Entregas",
          routeSeq: 1,
          distanceMeters: 3100,
          etaMinutes: 12,
          placedAt: "2026-07-14T11:30:00.000Z",
          minutesOut: 6,
          routeGeometry: [
            [-23.5614, -46.6559],
            [-23.5661, -46.6512],
            [-23.5701, -46.6455],
            [-23.5746, -46.6399],
          ],
          routeDurationSec: 900,
          routeSource: "quality-fixture",
          routeChoiceIndex: 0,
          routeLabel: "Rota principal",
          routeCongestion: "MODERATE",
          deliveryFeeCents: 900,
          returnDistanceMeters: null,
          totalTravelMeters: null,
          returnRouteDurationSec: null,
          arrivedAt: null,
          settledAt: null,
          returnedAt: null,
          paymentStatus: "PREPAID",
          paymentMethod: "PIX",
          amountReceivedCents: 6840,
          changeCents: 0,
          dispatchedAt: "2026-07-14T11:55:00.000Z",
          deliveredAt: null,
          deadlineAt: "2026-07-14T12:20:00.000Z",
        },
      ],
      stats: {
        pending: 0,
        assigned: 0,
        dispatched: 1,
        deliveredToday: 4,
        awaitingSettlement: 0,
        awaitingReturn: 0,
        pendingValueCents: 6840,
        avgTicketCents: 6840,
        feesTodayCents: 3600,
      },
      intel: { batches: [], routes: [], late: [] },
    },
    "/api/kitchen/tickets": [],
    "/api/bar/tickets": [],
    "/api/orders": { data: [], total: 0, page: 1, limit: 50 },
    "/api/bills": { data: [], total: 0, page: 1, limit: 50 },
    "/api/cash-registers/current": null,
    "/api/cash-registers": { data: [], total: 0, page: 1, limit: 20 },
    "/api/cash-registers/unlinked-payments": {
      count: 0,
      amountCents: 0,
      records: [],
    },
    "/api/shifts/current": null,
    "/api/shifts": [],
    "/api/platform/tenants": [qualityTenant],
    "/api/platform/overview": {
      tenants: 1,
      users: 8,
      branches: 2,
      openSessions: 3,
      openRegisters: 1,
    },
    "/api/platform/background-jobs/dead-letter": [],
    "/api/platform/tenants/quality-tenant": {
      ...qualityTenant,
      branches: [
        { id: "quality-branch", name: "Matriz" },
        { id: "quality-branch-two", name: "Unidade Centro" },
      ],
      users: [
        {
          id: "quality-manager",
          name: "Gestora Qualidade",
          email: "gestora@example.invalid",
          status: "ACTIVE",
          createdAt: "2026-06-01T12:00:00.000Z",
          roles: ["manager"],
        },
      ],
      stats: {
        users: 8,
        branches: 2,
        openSessions: 3,
        openRegisters: 1,
      },
    },
    "/api/platform/tenants/quality-tenant/commercial/subscription":
      commercialSubscription,
    "/api/platform/tenants/quality-tenant/commercial/usage": commercialUsage,
    "/api/platform/commercial/plans": [
      {
        id: "quality-plan",
        code: "FOUNDATION",
        name: "Foundation",
        description: "Plano controlado para operações em implantação.",
        isActive: true,
        createdAt: "2026-06-01T12:00:00.000Z",
        updatedAt: now,
        versions: [
          {
            id: "quality-plan-v1",
            planId: "quality-plan",
            version: 1,
            currency: "BRL",
            monthlyPriceCents: 49000,
            effectiveAt: "2026-06-01T12:00:00.000Z",
            retiredAt: null,
            createdAt: "2026-06-01T12:00:00.000Z",
            entitlements: [],
          },
        ],
      },
    ],
    "/api/integrations/providers": [
      {
        provider: "nuvem-fiscal",
        contractVersion: 1,
        supportedVersions: [1],
        streams: ["fiscal-documents"],
        baselineStreams: ["fiscal-documents"],
        mode: "SHADOW_READ_ONLY",
      },
    ],
    "/api/integrations/connections": [],
    "/api/integrations/data-health": [],
    "/api/impact/cockpit": {
      generatedAt: now,
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      timezone: "America/Sao_Paulo",
      window: {
        from: "2026-07-08",
        to: "2026-07-14",
        days: 7,
        startAt: "2026-07-08T03:00:00.000Z",
        endExclusiveAt: "2026-07-15T03:00:00.000Z",
      },
      baselineWindow: {
        from: "2026-07-01",
        to: "2026-07-07",
        days: 7,
        startAt: "2026-07-01T03:00:00.000Z",
        endExclusiveAt: "2026-07-08T03:00:00.000Z",
      },
      dataCoverage: {
        currentEndExclusiveAt: "2026-07-14T12:00:00.000Z",
        baselineEndExclusiveAt: "2026-07-07T12:00:00.000Z",
        isCurrentPartial: true,
        comparisonBasis: "MATCHED_ELAPSED_TIME",
      },
      semantics: {
        impactLabel: "ESTIMATE_AND_OBSERVATIONAL_ASSOCIATION",
        causalClaim: false,
        note: "Estimativa e associacao observacional para auditoria visual.",
      },
      summary: {
        improved: 1,
        worsened: 0,
        stable: 0,
        insufficient: 0,
        averageQualityScore: 88,
      },
      metrics: [
        {
          key: "production_delay_rate",
          label: "Atraso de producao",
          definition: "Prazos operacionais violados sobre prazos vencidos.",
          value: 8.5,
          unit: "percent",
          lowerIsBetter: true,
          numerator: 17,
          denominator: 200,
          sampleSize: 200,
          coverage: 1,
          quality: { grade: "EXCELLENT", score: 88, issues: [] },
          formulaVersion: "production_delay_rate.v1",
          attributionMethod: "OBSERVATIONAL",
          baseline: { value: 10.2, from: "2026-07-01", to: "2026-07-07" },
          comparison: {
            absoluteDelta: -1.7,
            relativeDeltaPercent: -16.67,
            direction: "IMPROVED",
          },
          evidence: { deadlines: 200 },
          breakdown: [],
        },
      ],
    },
  };
  const serialized = JSON.stringify(fixtures);
  return `
    (() => {
      const fixtures = ${serialized};
      fixtures["/api/auth/me"].isSuperAdmin = globalThis.location.pathname.startsWith("/platform");
      const nativeFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = (input, init = {}) => {
        const raw = typeof input === "string" ? input : input.url;
        const url = new URL(raw, globalThis.location.href);
        if (url.origin !== globalThis.location.origin || !url.pathname.startsWith("/api/")) {
          return nativeFetch(input, init);
        }
        const method = String(init.method || "GET").toUpperCase();
        const value = fixtures[url.pathname];
        if (method === "GET" && value !== undefined) {
          return Promise.resolve(new Response(JSON.stringify(value), {
            status: 200,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          }));
        }
        return Promise.resolve(new Response(JSON.stringify({
          code: "QUALITY_FIXTURE_NOT_IMPLEMENTED",
          message: "Endpoint fora do fixture deterministico do gate.",
        }), {
          status: 503,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        }));
      };
    })();
  `;

  function onboardingStep(
    key,
    label,
    sortOrder,
    status,
    required = true,
    blockedReason = null,
  ) {
    const completed = status === "COMPLETED";
    return {
      id: `quality-step-${sortOrder}`,
      key,
      label,
      status,
      required,
      sortOrder,
      evidence: completed
        ? { source: "quality-fixture", reference: key }
        : null,
      blockedReason,
      completedAt: completed ? now : null,
      completedBy: completed ? "quality-user" : null,
      createdAt: "2026-07-08T12:00:00.000Z",
      updatedAt: now,
    };
  }
}

async function auditKeyboardFocus(cdp) {
  await evaluate(cdp, () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    document.body.tabIndex = -1;
    document.body.focus();
  });

  for (let attempt = 0; attempt < 8; attempt += 1) {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    const state = await evaluate(cdp, () => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement) || element === document.body) {
        return { interactive: false, visible: false, selector: null };
      }
      let indicator = element;
      let indicatorVisible = false;
      for (let depth = 0; indicator && depth < 4; depth += 1) {
        const style = getComputedStyle(indicator);
        const outlineVisible =
          style.outlineStyle !== "none" &&
          Number.parseFloat(style.outlineWidth) > 0;
        const shadowVisible = style.boxShadow !== "none";
        if (outlineVisible || shadowVisible) {
          indicatorVisible = true;
          break;
        }
        indicator = indicator.parentElement;
      }
      return {
        interactive: element.matches(
          'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
        ),
        visible: indicatorVisible,
        selector: element.id
          ? `#${element.id}`
          : `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`,
      };
    });
    if (state.interactive) {
      return {
        reachedInteractiveControl: true,
        visibleIndicator: state.visible,
        selector: state.selector,
      };
    }
  }
  return { reachedInteractiveControl: false, visibleIndicator: false };
}

async function installDeterministicVisualMode() {
  await document.fonts?.ready;
  await Promise.all(
    [...document.images].map(async (image) => {
      if (!image.complete) {
        await new Promise((resolvePromise) => {
          image.addEventListener("load", resolvePromise, { once: true });
          image.addEventListener("error", resolvePromise, { once: true });
        });
      }
      if (image.naturalWidth > 0 && typeof image.decode === "function") {
        await image.decode().catch(() => {});
      }
    }),
  );
  const style = document.createElement("style");
  style.dataset.restaurantQuality = "deterministic-visual-mode";
  style.textContent = `
    *, *::before, *::after {
      animation-delay: 0s !important;
      animation-duration: 0.001ms !important;
      animation-iteration-count: 1 !important;
      caret-color: transparent !important;
      scroll-behavior: auto !important;
      transition-delay: 0s !important;
      transition-duration: 0s !important;
    }
  `;
  document.head.append(style);
  window.scrollTo(0, 0);
  for (const element of document.querySelectorAll("main, [role='main']")) {
    element.scrollTop = 0;
    element.scrollLeft = 0;
  }
  await new Promise((resolvePromise) =>
    requestAnimationFrame(() => requestAnimationFrame(resolvePromise)),
  );
}

function browserVisualStructureAudit(readySelector) {
  const visible = (element) => {
    if (!(element instanceof Element)) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const ready = document.querySelector(readySelector);
  const main = document.querySelector("main, [role='main']");
  const interactiveSelector = [
    "a[href]",
    "button",
    "input",
    "select",
    "textarea",
    "summary",
    "[role='button']",
    "[role='link']",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");
  const interactive = [...document.querySelectorAll(interactiveSelector)].filter(
    (element) =>
      visible(element) &&
      !element.matches(":disabled, [aria-disabled='true']"),
  );
  const mainRect = main?.getBoundingClientRect();
  const visibleSections = [...document.querySelectorAll("section")].filter(visible);
  const visibleDialogs = [
    ...document.querySelectorAll("dialog, [role='dialog'], [role='alertdialog']"),
  ].filter(visible);
  const visibleLandmarks = [
    ...document.querySelectorAll("main, nav, aside, header, footer, [role='main'], [role='navigation'], [role='complementary']"),
  ].filter(visible);
  const fatalSelectors = [
    "vite-error-overlay",
    "#webpack-dev-server-client-overlay",
    "[data-error-boundary]",
    ".error-boundary",
  ];
  const fatalSelector = fatalSelectors.find((selector) => {
    const element = document.querySelector(selector);
    return element && visible(element);
  });
  const bodyText = document.body?.innerText?.replace(/\s+/g, " ").trim() ?? "";
  const volatileTextLength = [
    ...document.querySelectorAll(
      ".ds-realtime, .alerts-bell, [data-visual-volatile='true']",
    ),
  ]
    .filter(visible)
    .map((element) => element.innerText?.replace(/\s+/g, " ").trim() ?? "")
    .join(" ").length;
  const fatalText = [
    "Unexpected Application Error!",
    "Application error: a client-side exception",
    "Minified React error #",
  ].find((text) => bodyText.includes(text));
  const h1Text = [...document.querySelectorAll("h1")]
    .filter(visible)
    .map((heading) => heading.textContent?.replace(/\s+/g, " ").trim() ?? "")
    .join(" | ");
  const readyRect = ready?.getBoundingClientRect();
  const runtimeErrors = [
    ...(globalThis.__restaurantQuality?.runtimeErrors ?? []),
  ].filter(
    (error, index, all) =>
      index ===
      all.findIndex(
        (candidate) =>
          candidate.kind === error.kind && candidate.message === error.message,
      ),
  );

  return {
    readyVisible: Boolean(ready && visible(ready)),
    readyElement: ready
      ? {
          tag: ready.tagName.toLowerCase(),
          id: ready.id || null,
          classes: [...ready.classList].sort(),
          width: Math.round(readyRect?.width ?? 0),
          height: Math.round(readyRect?.height ?? 0),
        }
      : null,
    mainVisible: Boolean(main && visible(main)),
    mainRect: mainRect
      ? {
          width: Math.round(mainRect.width),
          height: Math.round(mainRect.height),
        }
      : null,
    h1Text,
    visibleTextLength: bodyText.length,
    volatileTextLength,
    visibleInteractiveCount: interactive.length,
    visibleSectionCount: visibleSections.length,
    visibleDialogCount: visibleDialogs.length,
    visibleLandmarkCount: visibleLandmarks.length,
    runtimeErrors,
    fatalErrorSurface: fatalSelector ?? fatalText ?? null,
  };
}

function browserAccessibilityAudit() {
  const failures = [];
  const visible = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number.parseFloat(style.opacity) > 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const selector = (element) => {
    if (element.id) return `#${element.id}`;
    const classes = [...element.classList].slice(0, 3).join(".");
    const text = (element.textContent ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 28);
    return `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ""}${
      text ? `[text="${text}"]` : ""
    }`;
  };
  const accessibleName = (element) => {
    const labelledBy = element.getAttribute("aria-labelledby");
    const referenced = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
      : "";
    return (
      element.getAttribute("aria-label") ||
      referenced ||
      element.getAttribute("alt") ||
      element.getAttribute("title") ||
      element.textContent ||
      ""
    ).trim();
  };

  if (!document.documentElement.lang.trim()) {
    failures.push("html element has no language");
  }
  if (!document.querySelector('meta[name="viewport"]')) {
    failures.push("viewport metadata is missing");
  }
  if (document.querySelectorAll("main").length !== 1) {
    failures.push("page must expose exactly one main landmark");
  }
  const h1Elements = [...document.querySelectorAll("h1")];
  if (h1Elements.length !== 1) {
    failures.push(
      `page must expose exactly one h1 (found ${h1Elements.length}: ${
        h1Elements.map((element) => selector(element)).join(", ") || "none"
      })`,
    );
  }

  const visualRoot = document.querySelector('[data-ui-version="2"]');
  if (visualRoot) {
    const gradientElements = [...visualRoot.querySelectorAll("*")]
      .filter(
        (element) =>
          visible(element) &&
          !element.closest(".leaflet-container") &&
          getComputedStyle(element).backgroundImage.includes("gradient("),
      )
      .slice(0, 8);
    if (gradientElements.length > 0) {
      failures.push(
        `visible gradients are forbidden: ${gradientElements
          .map((element) => selector(element))
          .join(", ")}`,
      );
    }
  }

  const ids = [...document.querySelectorAll("[id]")].map(
    (element) => element.id,
  );
  const duplicateIds = [
    ...new Set(ids.filter((id, index) => ids.indexOf(id) !== index)),
  ];
  if (duplicateIds.length > 0) {
    failures.push(`duplicate ids: ${duplicateIds.join(", ")}`);
  }

  for (const element of document.querySelectorAll(
    'button,a[href],[role="button"],[role="link"]',
  )) {
    if (visible(element) && !accessibleName(element)) {
      failures.push(
        `interactive control has no accessible name: ${selector(element)}`,
      );
    }
  }
  for (const element of document.querySelectorAll(
    'input:not([type="hidden"]),select,textarea',
  )) {
    if (
      visible(element) &&
      element.labels?.length === 0 &&
      !element.hasAttribute("aria-label") &&
      !element.hasAttribute("aria-labelledby") &&
      !element.hasAttribute("title")
    ) {
      failures.push(`form control has no label: ${selector(element)}`);
    }
  }
  for (const image of document.querySelectorAll("img")) {
    if (!image.hasAttribute("alt")) {
      failures.push(`image has no alt attribute: ${selector(image)}`);
    }
  }
  for (const element of document.querySelectorAll('[aria-hidden="true"]')) {
    if (
      element.matches(
        'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
      ) ||
      element.querySelector(
        'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
      )
    ) {
      failures.push(
        `aria-hidden subtree contains focusable content: ${selector(element)}`,
      );
    }
  }
  for (const element of document.querySelectorAll("[tabindex]")) {
    if (Number(element.getAttribute("tabindex")) > 0) {
      failures.push(
        `positive tabindex changes natural order: ${selector(element)}`,
      );
    }
  }

  const horizontalOverflow =
    document.documentElement.scrollWidth - window.innerWidth;
  if (horizontalOverflow > 2) {
    failures.push(`horizontal overflow is ${horizontalOverflow}px`);
  }

  const textElements = [...document.querySelectorAll("body *")]
    .filter(
      (element) =>
        visible(element) &&
        [...element.childNodes].some(
          (node) =>
            node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        ),
    )
    .slice(0, 300);
  for (const element of textElements) {
    const contrast = textContrast(element);
    if (contrast && contrast.ratio + 0.01 < contrast.required) {
      failures.push(
        `text contrast ${contrast.ratio.toFixed(2)}:1 below ${contrast.required}:1 at ${selector(element)} (foreground ${colorLabel(contrast.foreground)}, background ${colorLabel(contrast.background)})`,
      );
    }
  }

  return {
    finalUrl: location.href,
    failures: [...new Set(failures)].slice(0, 40),
  };

  function textContrast(element) {
    const style = getComputedStyle(element);
    if (style.backgroundImage !== "none") return null;
    const foreground = parseColor(style.color);
    if (!foreground || foreground.alpha < 0.99) return null;

    let current = element;
    let background;
    while (current) {
      const currentStyle = getComputedStyle(current);
      if (currentStyle.backgroundImage !== "none") return null;
      const candidate = parseColor(currentStyle.backgroundColor);
      if (candidate && candidate.alpha >= 0.99) {
        background = candidate;
        break;
      }
      current = current.parentElement;
    }
    background ??= { red: 255, green: 255, blue: 255, alpha: 1 };

    const ratio = contrastRatio(foreground, background);
    const fontSize = Number.parseFloat(style.fontSize);
    const weight = Number.parseInt(style.fontWeight, 10) || 400;
    const large = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
    return {
      ratio,
      required: large ? 3 : 4.5,
      foreground,
      background,
    };
  }

  function colorLabel(color) {
    return `rgb(${Math.round(color.red)}, ${Math.round(color.green)}, ${Math.round(color.blue)})`;
  }

  function parseColor(value) {
    const match = value.match(
      /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/,
    );
    if (!match) return null;
    return {
      red: Number(match[1]),
      green: Number(match[2]),
      blue: Number(match[3]),
      alpha: match[4] === undefined ? 1 : Number(match[4]),
    };
  }

  function contrastRatio(first, second) {
    const firstLuminance = luminance(first);
    const secondLuminance = luminance(second);
    const lighter = Math.max(firstLuminance, secondLuminance);
    const darker = Math.min(firstLuminance, secondLuminance);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function luminance(color) {
    const channels = [color.red, color.green, color.blue].map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }
}

function browserPerformanceAudit() {
  const navigation = performance.getEntriesByType("navigation")[0];
  const resources = performance.getEntriesByType("resource");
  const quality = globalThis.__restaurantQuality ?? { cls: 0, lcp: 0 };
  const bytesFor = (type) =>
    resources
      .filter((entry) => !type || entry.initiatorType === type)
      .reduce(
        (total, entry) =>
          total + (entry.transferSize || entry.encodedBodySize || 0),
        0,
      );

  return {
    cumulativeLayoutShift: Number(quality.cls.toFixed(4)),
    largestContentfulPaintMs: Math.round(
      quality.lcp || navigation?.loadEventEnd || 0,
    ),
    loadMs: Math.round(navigation?.loadEventEnd || 0),
    transferBytes: Math.round(bytesFor()),
    scriptTransferBytes: Math.round(bytesFor("script")),
    stylesheetTransferBytes: Math.round(bytesFor("link")),
    resourceCount: resources.length,
  };
}

class CdpClient {
  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolvePromise, reject) => {
      const timer = setTimeout(
        () => reject(new Error("CDP_WEBSOCKET_TIMEOUT")),
        10_000,
      );
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolvePromise();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP_WEBSOCKET_CONNECTION_FAILED"));
      });
    });
    return new CdpClient(socket);
  }

  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) return;
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) {
        request.reject(
          new Error(`CDP_${request.method}: ${message.error.message}`),
        );
      } else {
        request.resolve(message.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { method, resolve: resolvePromise, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket.close();
  }
}

function launchBrowser({ debuggingPort, userDataDirectory }) {
  const executable = findBrowserExecutable();
  const args = [
    "--headless=new",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--disable-gpu",
    "--disable-sync",
    "--metrics-recording-only",
    "--no-first-run",
    "--no-sandbox",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${debuggingPort}`,
    `--user-data-dir=${userDataDirectory}`,
    "about:blank",
  ];
  return spawn(executable, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.EDGE_BIN,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  const pathDirectories = (process.env.PATH ?? "").split(delimiter);
  for (const candidate of candidates) {
    if (candidate.includes("/") || candidate.includes("\\")) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    for (const directory of pathDirectories) {
      const resolved = resolve(directory, candidate);
      if (existsSync(resolved)) return resolved;
    }
  }
  throw new Error(
    "HEADLESS_BROWSER_NOT_FOUND: configure CHROME_BIN com Chrome, Chromium ou Edge",
  );
}

async function evaluate(cdp, functionValue) {
  const response = await cdp.send("Runtime.evaluate", {
    expression: `(${functionValue.toString()})()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `BROWSER_EVALUATION_FAILED: ${response.exceptionDetails.text ?? "unknown"}`,
    );
  }
  return response.result.value;
}

async function browserInteractionAudit(pathname) {
  const failures = [];
  const result = { pathname, checks: [], failures };
  const settle = () =>
    new Promise((resolvePromise) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setTimeout(resolvePromise, 40)),
      ),
    );

  if (pathname === "/app/floor") {
    const table = document.querySelector("[data-floor-table-id]");
    const object = table?.closest("[data-floor-object-id]") ?? table;
    if (!(table instanceof HTMLElement) || !(object instanceof HTMLElement)) {
      failures.push("floor exposes no stable table interaction target");
      return result;
    }
    const before = object.getBoundingClientRect();
    table.click();
    await settle();
    const after = object.getBoundingClientRect();
    const delta = {
      x: Math.abs(after.x - before.x),
      y: Math.abs(after.y - before.y),
      width: Math.abs(after.width - before.width),
      height: Math.abs(after.height - before.height),
    };
    const maximumDelta = Math.max(...Object.values(delta));
    result.checks.push({ name: "floor-selection-geometry", delta });
    if (maximumDelta > 0.5) {
      failures.push(
        `floor table moved after selection (max delta ${maximumDelta.toFixed(2)}px)`,
      );
    }
  }

  if (pathname === "/app/tables") {
    const open = document.querySelector(
      ".table-visual-card button.is-primary",
    );
    if (!(open instanceof HTMLElement)) {
      failures.push("table directory exposes no primary table action");
      return result;
    }
    open.click();
    const dialogDeadline = Date.now() + 2_000;
    let dialog = null;
    while (Date.now() < dialogDeadline) {
      await settle();
      dialog = document.querySelector(
        '.salon-modal[role="dialog"][aria-modal="true"]',
      );
      if (dialog instanceof HTMLElement) break;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    const visible =
      dialog instanceof HTMLElement &&
      dialog.getBoundingClientRect().width > 0 &&
      getComputedStyle(dialog).visibility !== "hidden";
    result.checks.push({ name: "table-operation-modal", visible });
    if (!visible) failures.push("table primary action did not open its modal");
  }

  if (pathname === "/app/delivery") {
    const vehicleMarkers = document.querySelectorAll(
      ".rd-vehicle-art, .rd-courier-vehicle",
    ).length;
    const hasEmoji = /[\u{1F6B2}\u{1F6F5}\u{1F697}\u{1F3CD}]/u.test(
      document.body.innerText,
    );
    result.checks.push({
      name: "delivery-vector-vehicles",
      vehicleMarkers,
      hasEmoji,
    });
    if (hasEmoji) failures.push("delivery renders emoji vehicle markers");
    if (vehicleMarkers === 0) {
      failures.push("delivery renders no professional vector vehicle marker");
    }

    const registerCourier = [...document.querySelectorAll(
      ".rd-couriers .rd-section-head button",
    )].find((button) => button.textContent?.includes("Cadastrar"));
    if (!(registerCourier instanceof HTMLElement)) {
      failures.push("delivery exposes no courier registration action");
    } else {
      registerCourier.click();
      await settle();
      const courierDialog = document.querySelector(
        '.rd-modal[role="dialog"][aria-modal="true"]',
      );
      const courierDialogVisible =
        courierDialog instanceof HTMLElement &&
        courierDialog.getBoundingClientRect().width > 0 &&
        getComputedStyle(courierDialog).visibility !== "hidden";
      result.checks.push({
        name: "delivery-courier-modal",
        visible: courierDialogVisible,
      });
      if (!courierDialogVisible) {
        failures.push("courier registration action did not open its modal");
      }
    }
  }

  return result;
}

async function evaluateWithArgument(cdp, functionValue, argument) {
  const response = await cdp.send("Runtime.evaluate", {
    expression: `(${functionValue.toString()})(${JSON.stringify(argument)})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `BROWSER_EVALUATION_FAILED: ${response.exceptionDetails.text ?? "unknown"}`,
    );
  }
  return response.result.value;
}

function routeArtifactName(pathname) {
  if (pathname === "/") return "root";
  return pathname
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .toLowerCase();
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function isPng(value) {
  return (
    value.byteLength >= 8 &&
    value[0] === 0x89 &&
    value[1] === 0x50 &&
    value[2] === 0x4e &&
    value[3] === 0x47 &&
    value[4] === 0x0d &&
    value[5] === 0x0a &&
    value[6] === 0x1a &&
    value[7] === 0x0a
  );
}

async function auditStructuralBaseline(results, { baselinePath, update }) {
  const baselineLabel = relative(root, baselinePath).replaceAll("\\", "/");
  const entries = Object.fromEntries(
    results
      .map((result) => {
        const contract = structuralContract(result);
        return [
          `${result.viewport}:${result.path}`,
          {
            signatureSha256: sha256(
              Buffer.from(JSON.stringify(contract), "utf8"),
            ),
            contract,
          },
        ];
      })
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  const manifest = {
    version: 1,
    purpose:
      "Cross-platform structural baseline for the 30-case browser quality matrix.",
    screenshotPolicy:
      "PNG SHA-256 values are diagnostic evidence only; pixel hashes do not block cross-OS builds.",
    updateCommand: "pnpm check:web:browser:update",
    entries,
  };

  if (update) {
    await mkdir(resolve(baselinePath, ".."), { recursive: true });
    await writeFile(
      baselinePath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    return {
      failures: [],
      summary: {
        mode: "updated",
        path: baselineLabel,
        entries: Object.keys(entries).length,
        updateCommand: manifest.updateCommand,
        screenshotPolicy: manifest.screenshotPolicy,
      },
    };
  }

  if (!existsSync(baselinePath)) {
    return {
      failures: [
        `structural baseline is missing at ${baselineLabel}; review the 30 screenshots and run ${manifest.updateCommand}`,
      ],
      summary: {
        mode: "missing",
        path: baselineLabel,
        entries: 0,
        updateCommand: manifest.updateCommand,
        screenshotPolicy: manifest.screenshotPolicy,
      },
    };
  }

  let expected;
  try {
    expected = JSON.parse(await readFile(baselinePath, "utf8"));
  } catch (error) {
    return {
      failures: [
        `structural baseline cannot be read at ${baselineLabel}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ],
      summary: { mode: "invalid", path: baselineLabel, entries: 0 },
    };
  }

  const failures = [];
  if (expected.version !== 1 || !expected.entries) {
    failures.push(
      `structural baseline schema is unsupported at ${baselineLabel}`,
    );
  } else {
    const expectedKeys = Object.keys(expected.entries).sort();
    const actualKeys = Object.keys(entries).sort();
    for (const key of actualKeys.filter((entry) => !expected.entries[entry])) {
      failures.push(`structural baseline has no entry for ${key}`);
    }
    for (const key of expectedKeys.filter((entry) => !entries[entry])) {
      failures.push(`structural baseline contains obsolete entry ${key}`);
    }
    for (const key of actualKeys.filter((entry) => expected.entries[entry])) {
      const actualEntry = entries[key];
      const expectedEntry = expected.entries[key];
      if (actualEntry.signatureSha256 === expectedEntry.signatureSha256) continue;
      const differences = structuralContractDifferences(
        expectedEntry.contract ?? {},
        actualEntry.contract,
      );
      failures.push(
        `structural regression at ${key}: ${differences.join("; ") || "signature changed"}. Review screenshots before running ${manifest.updateCommand}`,
      );
    }
  }

  return {
    failures,
    summary: {
      mode: "verified",
      path: baselineLabel,
      entries: Object.keys(entries).length,
      updateCommand: manifest.updateCommand,
      screenshotPolicy: manifest.screenshotPolicy,
    },
  };
}

function structuralContract(result) {
  const structure = result.visual.structure;
  return {
    path: result.path,
    viewport: result.viewport,
    readySelector: result.readySelector,
    readyVisible: structure.readyVisible,
    readyElement: structure.readyElement
      ? {
          tag: structure.readyElement.tag,
          id: structure.readyElement.id,
          classes: structure.readyElement.classes,
        }
      : null,
    mainVisible: structure.mainVisible,
    h1Text: structure.h1Text,
    stableVisibleTextLengthBand:
      Math.floor(
        Math.max(
          0,
          structure.visibleTextLength - (structure.volatileTextLength ?? 0),
        ) / 32,
      ) * 32,
    visibleInteractiveCount: structure.visibleInteractiveCount,
    visibleSectionCount: structure.visibleSectionCount,
    visibleDialogCount: structure.visibleDialogCount,
    visibleLandmarkCount: structure.visibleLandmarkCount,
  };
}

function structuralContractDifferences(expected, actual) {
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
    .filter(
      (key) => JSON.stringify(expected[key]) !== JSON.stringify(actual[key]),
    )
    .slice(0, 6)
    .map(
      (key) =>
        `${key} expected ${JSON.stringify(expected[key])}, received ${JSON.stringify(actual[key])}`,
    );
}

async function waitForDocument(cdp, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await evaluate(cdp, () => document.readyState);
    if (state === "complete") return;
    await delay(100);
  }
  throw new Error("WEB_DOCUMENT_LOAD_TIMEOUT");
}

async function waitForSelector(cdp, selector, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await cdp.send("Runtime.evaluate", {
      expression: `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      throw new Error(
        `WEB_READY_SELECTOR_EVALUATION_FAILED:${selector}:${
          response.exceptionDetails.text ?? "unknown"
        }`,
      );
    }
    if (response.result.value === true) return;
    await delay(100);
  }
  const diagnostics = await evaluate(cdp, () => ({
    finalUrl: globalThis.location.href,
    title: document.title,
    h1: [...document.querySelectorAll("h1")].map((heading) =>
      heading.textContent?.replace(/\s+/g, " ").trim(),
    ),
    body: document.body?.innerText?.replace(/\s+/g, " ").trim().slice(0, 500),
    runtimeErrors: globalThis.__restaurantQuality?.runtimeErrors ?? [],
  })).catch((error) => ({
    diagnosticError: error instanceof Error ? error.message : String(error),
  }));
  throw new Error(
    `WEB_READY_SELECTOR_TIMEOUT:${selector}:${JSON.stringify(diagnostics)}`,
  );
}

async function waitForHttp(url, timeoutMs, code) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await delay(150);
  }
  throw new Error(code);
}

async function waitForBrowserJson({
  url,
  timeoutMs,
  code,
  browser,
  browserOutput,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastProbeError = "not-started";
  while (Date.now() < deadline) {
    if (browser.exitCode !== null || browser.signalCode !== null) {
      throw browserStartupError({
        code,
        browser,
        browserOutput,
        lastProbeError,
      });
    }
    try {
      return await requestJson(url);
    } catch (error) {
      lastProbeError =
        error instanceof Error ? error.message.slice(0, 256) : "unknown";
    }
    await delay(250);
  }
  throw browserStartupError({
    code,
    browser,
    browserOutput,
    lastProbeError,
  });
}

function browserStartupError({ code, browser, browserOutput, lastProbeError }) {
  const diagnostic = browserOutput()
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(-2_000);
  const state =
    browser.exitCode !== null
      ? `exit-${browser.exitCode}`
      : browser.signalCode !== null
        ? `signal-${browser.signalCode}`
        : "timeout";
  return new Error(
    [
      `${code}:${state}`,
      `lastProbe=${lastProbeError}`,
      ...(diagnostic ? [`browserOutput=${diagnostic}`] : []),
    ].join("\n"),
  );
}

async function expectHttpStatus(url, expectedStatus, code) {
  const response = await fetch(url, { redirect: "manual" });
  if (response.status !== expectedStatus) {
    throw new Error(`${code}:${response.status}`);
  }
}

async function requestJson(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`HTTP_${response.status}:${url}`);
  }
  return response.json();
}

async function availablePort() {
  const server = createNetServer();
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolvePromise) => server.close(resolvePromise));
  assert(port > 0, "HEADLESS_BROWSER_PORT_UNAVAILABLE");
  return port;
}

async function startCompressedPreview(port) {
  const distribution = resolve(root, "apps/web/dist");
  const contentTypes = new Map([
    [".css", "text/css; charset=utf-8"],
    [".html", "text/html; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".png", "image/png"],
    [".svg", "image/svg+xml"],
    [".webp", "image/webp"],
    [".woff2", "font/woff2"],
  ]);
  const compressible = new Set([".css", ".html", ".js", ".json", ".svg"]);
  const server = createHttpServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(
        new URL(request.url ?? "/", previewUrl).pathname,
      );
      const requestPath = pathname === "/" ? "index.html" : pathname.slice(1);
      let file = resolve(distribution, requestPath);
      const pathFromDistribution = relative(distribution, file);
      if (
        pathFromDistribution === ".." ||
        pathFromDistribution.startsWith(`..${sep}`) ||
        isAbsolute(pathFromDistribution)
      ) {
        response.writeHead(400).end();
        return;
      }
      const metadata = await stat(file).catch(() => null);
      if (!metadata?.isFile()) file = resolve(distribution, "index.html");
      const extension = extname(file).toLowerCase();
      const raw = await readFile(file);
      const acceptsBrotli = /(?:^|,)\s*br\s*(?:,|$)/i.test(
        request.headers["accept-encoding"] ?? "",
      );
      const encoded =
        acceptsBrotli && compressible.has(extension)
          ? brotliCompressSync(raw, {
              params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 },
            })
          : raw;
      response.writeHead(200, {
        "Cache-Control":
          extension === ".html"
            ? "no-store"
            : "public, max-age=31536000, immutable",
        "Content-Type":
          contentTypes.get(extension) ?? "application/octet-stream",
        "Content-Length": encoded.byteLength,
        ...(encoded === raw ? {} : { "Content-Encoding": "br" }),
      });
      response.end(encoded);
    } catch (error) {
      response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(
        `quality preview failure: ${
          error instanceof Error ? error.message : "unknown"
        } (${request.url ?? "/"})`,
      );
    }
  });
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolvePromise);
  });
  return server;
}

async function stopPreview(server) {
  if (!server?.listening) return;
  await new Promise((resolvePromise) => server.close(resolvePromise));
}

function captureOutput(child) {
  const lines = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => {
      lines.push(String(chunk));
      if (lines.length > 200) lines.shift();
    });
  }
  child.once("error", (error) => lines.push(error.message));
  return () => lines.join("").trim();
}

function enforceBudget(failures, actual, maximum, label) {
  if (!Number.isFinite(actual) || actual < 0) {
    failures.push(`${label} is unavailable`);
  } else if (actual > maximum) {
    failures.push(`${label} ${actual} exceeds budget ${maximum}`);
  }
}

function stop(child) {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

await main();
