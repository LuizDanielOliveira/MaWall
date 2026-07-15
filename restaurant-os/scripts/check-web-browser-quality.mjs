import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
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
const previewUrl = "http://127.0.0.1:4173";
const testedPages = [
  { path: "/login", readySelector: "main h1" },
  { path: "/app/reports/impact", readySelector: "#impact-title" },
  { path: "/app/integrations", readySelector: "#integrations-title" },
  { path: "/app/onboarding", readySelector: "#onboarding-title" },
  {
    path: "/app/settings/subscription",
    readySelector: "#subscription-title",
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

  try {
    assert(
      existsSync(resolve(root, "apps/web/dist/index.html")),
      "WEB_BROWSER_BUILD_MISSING: execute o build antes do gate dinâmico",
    );

    preview = await startCompressedPreview();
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
            ...page,
            viewport,
          }),
        );
      }
    }

    const failures = results.flatMap((result) =>
      result.failures.map(
        (failure) => `${result.viewport}/${result.path}: ${failure}`,
      ),
    );
    if (failures.length > 0) {
      throw new Error(`WEB_BROWSER_QUALITY_FAILED\n- ${failures.join("\n- ")}`);
    }

    console.log(
      JSON.stringify(
        {
          gate: "web-browser-quality",
          browser: browserVersion.Browser,
          pages: results.map(
            ({ path, readySelector, viewport, finalUrl, performance }) => ({
              path,
              readySelector,
              viewport,
              finalUrl,
              performance,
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
  }
}

async function auditPage({ browserHttpUrl, path, readySelector, viewport }) {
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
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor,
      mobile: false,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        globalThis.__restaurantQuality = { cls: 0, lcp: 0 };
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
    await delay(750);

    const accessibility = await evaluate(cdp, browserAccessibilityAudit);
    const focus = await auditKeyboardFocus(cdp);
    const performance = await evaluate(cdp, browserPerformanceAudit);
    const failures = [...accessibility.failures];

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
  const fixtures = {
    "/api/auth/me": {
      id: "quality-user",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      email: "quality@example.invalid",
      name: "Auditoria de qualidade",
      roles: ["owner"],
      permissions: [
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
  if (document.querySelectorAll("h1").length !== 1) {
    failures.push("page must expose exactly one h1");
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
        `text contrast ${contrast.ratio.toFixed(2)}:1 below ${contrast.required}:1 at ${selector(element)}`,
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
    return { ratio, required: large ? 3 : 4.5 };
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
  throw new Error(`WEB_READY_SELECTOR_TIMEOUT:${selector}`);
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

async function startCompressedPreview() {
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
    server.listen(4173, "127.0.0.1", resolvePromise);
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
