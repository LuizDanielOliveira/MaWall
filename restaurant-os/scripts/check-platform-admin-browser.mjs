#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { platform, release } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  authenticatedQualityFixtureScript,
  availablePort,
  startCompressedPreview,
  stopPreview,
} from "./check-web-browser-quality.mjs";
import { directorySha256 } from "./lib/web-browser-quality-evidence.mjs";
import { findBrowserExecutable } from "./lib/headless-browser.mjs";
import {
  PLATFORM_BROWSER_NOW,
  PLATFORM_BROWSER_PAGES,
  PLATFORM_TENANT_TABS,
  platformBrowserFixtures,
} from "./lib/platform-browser-fixture.mjs";
import { installPlatformBrowserScenario } from "./lib/platform-browser-scenario.mjs";
import {
  previewFixture,
  receiptFixture,
  commandFixture,
} from "../apps/web/src/lib/test-support/outbox-disposition-fixture.mjs";

export const PLATFORM_VIEWPORTS = Object.freeze([
  { name: "short", width: 1280, height: 640 },
  { name: "tablet-portrait", width: 768, height: 1024 },
  { name: "tablet-landscape", width: 1024, height: 768 },
  { name: "desktop", width: 1440, height: 900 },
]);
export const PLATFORM_SCENARIOS = Object.freeze([
  "navigation",
  "review-cancel",
  "receipt",
  "lost-response",
  "invalid-receipt",
  "forbidden",
  "read-failures",
  "late-read",
  "mfa-cancel",
  "outbox-recovery",
  "queue-contract",
]);
export function parsePlatformBrowserOptions(args) {
  const allowed = [
    "--output=",
    "--source-sha=",
    "--theme=",
    "--viewport=",
    "--scenario=",
  ];
  assert(
    args.every((arg) => allowed.some((prefix) => arg.startsWith(prefix))),
    "PLATFORM_BROWSER_UNKNOWN_OPTION",
  );
  const values = (name) =>
    args
      .filter((arg) => arg.startsWith(`--${name}=`))
      .map((arg) => arg.slice(name.length + 3));
  const one = (name) => {
    const found = values(name);
    assert(found.length <= 1, `PLATFORM_BROWSER_DUPLICATE_OPTION:${name}`);
    return found[0];
  };
  const themes = values("theme"),
    viewports = values("viewport"),
    scenarios = values("scenario");
  for (const [items, known, name] of [
    [themes, ["light", "dark"], "theme"],
    [viewports, PLATFORM_VIEWPORTS.map((entry) => entry.name), "viewport"],
    [scenarios, PLATFORM_SCENARIOS, "scenario"],
  ]) {
    for (const item of items)
      assert(
        known.includes(item),
        `PLATFORM_BROWSER_UNKNOWN_${name.toUpperCase()}:${item}`,
      );
    assert(
      new Set(items).size === items.length,
      `PLATFORM_BROWSER_DUPLICATE_${name.toUpperCase()}`,
    );
  }
  return {
    output: one("output"),
    sourceSha: one("source-sha"),
    themes: themes.length ? themes : ["light", "dark"],
    viewports: viewports.length
      ? viewports
      : PLATFORM_VIEWPORTS.map((entry) => entry.name),
    scenarios: scenarios.length ? scenarios : [...PLATFORM_SCENARIOS],
    scoped: Boolean(themes.length || viewports.length || scenarios.length),
  };
}
const sha = (value) => createHash("sha256").update(value).digest("hex");
const tenantPath = (tab, tenant = "quality-tenant") =>
  `/platform/tenants/${tenant}/${tab}`;

export async function main(args = process.argv.slice(2)) {
  const options = parsePlatformBrowserOptions(args);
  assert(
    options.output,
    "PLATFORM_BROWSER_OUTPUT_REQUIRED: use a new private directory",
  );
  assert.match(
    options.sourceSha ?? "",
    /^[a-f0-9]{40}$/,
    "PLATFORM_BROWSER_SOURCE_SHA_REQUIRED",
  );
  const root = fileURLToPath(new URL("..", import.meta.url));
  const git = (...argv) =>
    execFileSync("git", argv, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  assert.equal(
    git("rev-parse", "HEAD"),
    options.sourceSha,
    "PLATFORM_BROWSER_SOURCE_SHA_MISMATCH",
  );
  const dist = resolve(root, "apps/web/dist"),
    output = resolve(options.output);
  const documentBytes = await readFile(resolve(dist, "index.html"));
  const report = {
    sourceSha: options.sourceSha,
    branch: git("branch", "--show-current"),
    sourceStatus: git("status", "--short"),
    trackedDiffSha256: sha(git("diff", "--binary", "HEAD")),
    distSha256: await directorySha256(dist),
    documentDelivery: "exact-compiled-index-via-route-fulfill",
    documentSha256: sha(documentBytes),
    scriptSha256: sha(await readFile(fileURLToPath(import.meta.url))),
    fixtureSha256: sha(
      await readFile(
        new URL("./lib/platform-browser-scenario.mjs", import.meta.url),
      ),
    ),
    fixtureDataSha256: sha(
      await readFile(
        new URL("./lib/platform-browser-fixture.mjs", import.meta.url),
      ),
    ),
    os: `${platform()} ${release()}`,
    startedAt: new Date().toISOString(),
    requested: options,
    executed: [],
    checks: [],
    limits: [
      "Real compiled application, synthetic API contracts and browser interaction. No production, provider, database or live-tenant proof.",
      "Document HTTP transport is intercepted with the exact compiled index.html bytes, preserving its original CSP metadata. Assets use the local preview network; external requests are denied without exceptions.",
      "Lost-response scenarios fail transport immediately after one synthetic effect; they do not exercise the real 25-second deadline.",
      "Realtime is disabled; all WebSocket/EventSource attempts are denied. This does not certify reconnection.",
      "Chromium only. Keyboard and supported viewport checks do not certify assistive technology, native browser zoom, Safari or physical devices.",
      "Shared auth/idempotency unit tests separately cover refresh, MFA completion/enrollment, authorization changes, cooldowns and exact-key conflicts. This browser run adds MFA cancellation composition.",
      "Provisioning secret/journal races remain in component tests; this runner covers its initial real route, reload and navigation only.",
      "Dirty-source metadata and dist hashes are retained. The integrator must associate the build log with this exact source state. Baselines are never updated by this runner.",
    ],
  };
  await mkdir(output, { recursive: false });
  const require = createRequire(import.meta.url);
  const { chromium } = require(
    process.env.PLAYWRIGHT_MODULE_PATH || "playwright",
  );
  const port = await availablePort(),
    origin = `http://127.0.0.1:${port}`;
  let preview, browser;
  try {
    preview = await startCompressedPreview(port, dist);
    browser = await chromium.launch({
      executablePath: findBrowserExecutable(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    report.browser = browser.version();
    for (const theme of options.themes)
      for (const viewportName of options.viewports)
        for (const scenario of options.scenarios) {
          // Every requested combination is executed, including filtered runs; none is silently omitted.
          const viewport = PLATFORM_VIEWPORTS.find(
            (entry) => entry.name === viewportName,
          );
          const id = `${theme}-${viewportName}-${scenario}`;
          const entry = {
            id,
            theme,
            viewport,
            scenario,
            status: "running",
            assertions: [],
            screenshots: [],
            externalRequests: [],
            errors: [],
          };
          report.checks.push(entry);
          const context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            colorScheme: theme,
            locale: "pt-BR",
            serviceWorkers: "block",
          });
          assert.equal(
            typeof context.routeWebSocket,
            "function",
            "PLATFORM_BROWSER_WEBSOCKET_INTERCEPTION_REQUIRED",
          );
          await context.routeWebSocket("**/*", (socket) => {
            entry.externalRequests.push(
              `WS ${new URL(socket.url()).origin}${new URL(socket.url()).pathname}`,
            );
            socket.close();
          });
          await context.route("**/*", (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin === origin && !url.pathname.startsWith("/api/")) {
              // Preserve the compiled document without host HTTP injection.
              if (
                request.method() === "GET" &&
                request.resourceType() === "document"
              )
                return route.fulfill({
                  status: 200,
                  contentType: "text/html; charset=utf-8",
                  body: documentBytes,
                });
              return route.continue();
            }
            entry.externalRequests.push(
              `${route.request().method()} ${url.origin}${url.pathname}`,
            );
            return route.abort("blockedbyclient");
          });
          const outbox = {
            preview: previewFixture(),
            receipt: receiptFixture(),
          };
          // Builders use a different historical clock. Normalize all synthetic instants to this run's clock.
          outbox.preview = JSON.parse(
            JSON.stringify(outbox.preview).replaceAll(
              "2026-10-20T10:00:00.000Z",
              PLATFORM_BROWSER_NOW,
            ),
          );
          const mode =
            scenario === "mfa-cancel"
              ? "mfa"
              : scenario === "outbox-recovery"
                ? "lost-response"
                : scenario;
          await context.addInitScript({
            content:
              authenticatedQualityFixtureScript() +
              `\n(${installPlatformBrowserScenario.toString()})(${JSON.stringify({ fixtures: platformBrowserFixtures(), now: PLATFORM_BROWSER_NOW, theme, mode, outbox })});`,
          });
          const page = await context.newPage();
          page.setDefaultTimeout(15000);
          page.on("pageerror", (error) =>
            entry.errors.push(error.message.slice(0, 500)),
          );
          page.on("console", (message) => {
            if (
              message.type() === "error" &&
              message.text().includes("[restaurant-os:client-error]")
            )
              entry.errors.push(
                "SafeErrorBoundary reported a fatal client error",
              );
          });
          const capture = async (name) => {
            await page.evaluate(async () => {
              await document.fonts.ready;
              await new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              );
            });
            const filename = `${id}-${name}.png`,
              path = resolve(output, filename);
            await page.screenshot({ path });
            entry.screenshots.push({
              file: filename,
              sha256: sha(await readFile(path)),
            });
          };
          const ready = async (path) => {
            const definition = PLATFORM_BROWSER_PAGES.find(
              (entry) => entry.path === path,
            );
            assert(definition, `PLATFORM_BROWSER_UNKNOWN_ROUTE:${path}`);
            await page
              .locator(definition.readySelector)
              .first()
              .waitFor({ state: "visible" });
            assert.equal(new URL(page.url()).pathname, path);
            await page.waitForFunction(
              () =>
                window.__platformFixture.requests.filter(
                  (request) =>
                    request.method === "GET" &&
                    [
                      "/api/platform/tenants",
                      "/api/platform/overview",
                      "/api/platform/background-jobs/dead-letter/summary",
                    ].includes(request.path) &&
                    request.status === 200,
                ).length >= 3,
            );
          };
          const go = async (path) => {
            await page.goto(origin + path, { waitUntil: "domcontentloaded" });
            await ready(path);
          };
          const snapshot = () =>
            page.evaluate(() => window.__platformFixture.snapshot());
          const recordRouteTransport = async (path, navigation) => {
            const transport = await snapshot();
            assert.deepEqual(transport.unknown, [], `Unmodeled API on ${path}`);
            assert.deepEqual(
              transport.external,
              [],
              `External fetch on ${path}`,
            );
            assert.deepEqual(transport.sockets, [], `WebSocket on ${path}`);
            assert.deepEqual(
              transport.fatal,
              [],
              `Fatal client error on ${path}`,
            );
            (entry.routeTransports ??= []).push({
              path,
              navigation,
              ...transport,
            });
          };
          const commands = async () =>
            (await snapshot()).requests.filter(
              (request) =>
                request.method === "POST" &&
                request.path.includes("/lifecycle/"),
            );
          const review = async () => {
            await page
              .getByRole("button", {
                name: "Revisar esta ação: Suspender acesso",
                exact: true,
              })
              .click();
            const form = page.locator(".platform-lifecycle-review");
            await form
              .locator("textarea")
              .fill("Synthetic operator review reason");
            await form
              .locator("input")
              .fill(
                await form
                  .locator(".platform-lifecycle-confirmation")
                  .innerText(),
              );
            await form
              .getByRole("button", { name: "Conferir comando", exact: true })
              .click();
            await form.locator(".platform-lifecycle-final-review").waitFor();
            return form;
          };
          try {
            if (scenario === "navigation") {
              entry.executedRoutes = [];
              for (const definition of PLATFORM_BROWSER_PAGES) {
                await go(definition.path);
                await recordRouteTransport(definition.path, "direct");
                await page.reload({ waitUntil: "domcontentloaded" });
                await ready(definition.path);
                await recordRouteTransport(definition.path, "reload");
                const state = await page.evaluate(() => ({
                  heading: document.querySelector(".pa-page-heading h1")
                    ?.textContent,
                  overflow:
                    document.documentElement.scrollWidth > innerWidth + 1,
                  current: document
                    .querySelector('.pa-client-nav a[aria-current="page"]')
                    ?.getAttribute("href"),
                  links: document.querySelectorAll(".pa-client-nav a").length,
                }));
                assert(state.heading?.trim());
                assert.equal(
                  state.overflow,
                  false,
                  `Horizontal page overflow: ${definition.path}`,
                );
                if (definition.path.includes("/tenants/")) {
                  assert.equal(state.current, definition.path);
                  assert.equal(state.links, 10);
                  assert.match(state.heading, /Restaurante Qualidade/);
                }
                if (definition.path === "/platform/clients")
                  assert.equal(
                    (await snapshot()).requests.some((request) =>
                      /\/commercial\/(subscription|usage)$/.test(request.path),
                    ),
                    false,
                    "Portfolio must not fetch commercial resources per tenant",
                  );
                await capture(
                  definition.path.replaceAll("/", "_") || "operation",
                );
                entry.executedRoutes.push(definition.path);
              }
              assert.deepEqual(
                entry.executedRoutes,
                PLATFORM_BROWSER_PAGES.map((entry) => entry.path),
              );
              await go("/platform/clients");
              await page.locator("#pa-client-search").fill("Qualidade");
              await page.locator("#pa-client-sort").selectOption("za");
              const returnUrl = page.url();
              await page.locator("#pa-client-quality-tenant").focus();
              await page.keyboard.press("Enter");
              await ready(tenantPath("summary"));
              await page.waitForFunction(
                () =>
                  document.activeElement ===
                  document.querySelector(".pa-page-heading h1"),
              );
              for (const tab of PLATFORM_TENANT_TABS) {
                await page
                  .locator(`.pa-client-nav a[href="${tenantPath(tab)}"]`)
                  .focus();
                await page.keyboard.press("Enter");
                await ready(tenantPath(tab));
              }
              await page.locator(".pa-back").click();
              await ready("/platform/clients");
              assert.equal(page.url(), returnUrl);
              assert.equal(
                await page.locator("#pa-client-search").inputValue(),
                "Qualidade",
              );
              assert.equal(
                await page.locator("#pa-client-sort").inputValue(),
                "za",
              );
              await page.waitForFunction(
                () => document.activeElement?.id === "pa-client-quality-tenant",
              );
              await page.goBack();
              await ready(tenantPath("account"));
              await page.goForward();
              await ready("/platform/clients");
              for (const path of [
                "/platform/tenants/quality-tenant/not-a-tab",
                "/platform/review/not-a-review",
              ]) {
                await page.goto(origin + path);
                await page
                  .getByRole("heading", {
                    name: "Página não encontrada",
                    exact: true,
                  })
                  .waitFor();
                assert.equal(
                  await page.locator(".platform-lifecycle").count(),
                  0,
                );
              }
              entry.assertions.push(
                "All 16 direct routes and reloads, ten real keyboard links, active destination, target identity, page width, list search/sort/focus return, back/forward and invalid-route refusal.",
              );
            } else if (scenario === "queue-contract") {
              await go("/platform/review/queue");
              assert.equal(await page.locator(".pc-dlq-row").count(), 4);
              for (let index = 0; index < 4; index++) {
                await page
                  .locator(".pc-dlq-row")
                  .nth(index)
                  .getByRole("button")
                  .click();
                await page.locator(".pc-dlq-preview").waitFor();
                await page.waitForFunction(
                  () =>
                    document.activeElement?.id === "pc-dlq-inspection-title",
                );
                assert.equal(
                  await page
                    .locator('.pc-dlq-inspection [role="dialog"]')
                    .count(),
                  0,
                );
                assert.equal(
                  await page
                    .locator(
                      ".pc-dlq-inspection textarea, .pc-dlq-inspection input",
                    )
                    .count(),
                  0,
                );
                await page
                  .locator(".pc-dlq-inspection select")
                  .selectOption("discard");
                assert.equal(
                  await page
                    .locator(
                      ".pc-dlq-inspection textarea, .pc-dlq-inspection input",
                    )
                    .count(),
                  0,
                );
                await capture(`lane-${index}`);
                await page
                  .getByRole("button", {
                    name: "Voltar à consulta da fila",
                    exact: true,
                  })
                  .click();
                await page.waitForFunction(() =>
                  Boolean(document.activeElement?.closest(".pc-dlq-row")),
                );
              }
              const audit = await snapshot();
              assert.equal(
                audit.requests.some(
                  (request) =>
                    request.method !== "GET" &&
                    request.path.includes("/background-jobs/"),
                ),
                false,
              );
              entry.assertions.push(
                "All four source lanes have inline inspection, heading/return focus and unavailable discard/redrive controls; zero mutations.",
              );
            } else if (scenario === "outbox-recovery") {
              await go("/platform/review/outbox");
              const command = commandFixture();
              for (const [id, value] of [
                ["tenant", command.tenantId],
                ["branch", command.branchId],
                ["ids", command.eventIds.join("\n")],
                ["change", command.changeRecordId],
                ["hash", command.changeRecordSha256],
                ["reason", command.reason],
              ])
                await page.locator(`#outbox-${id}`).fill(value);
              await page
                .getByRole("button", {
                  name: "Conferir prévia somente leitura",
                  exact: true,
                })
                .click();
              await page.locator("#outbox-preview-title").waitFor();
              await page
                .locator("#outbox-confirmation")
                .fill(command.confirmation);
              await page.locator(".pc-outbox-approval label.ds-toggle").click();
              assert.equal(
                await page
                  .locator(".pc-outbox-approval")
                  .getByRole("switch")
                  .isChecked(),
                true,
              );
              await page
                .getByRole("button", {
                  name: "Encerrar somente estas notificações",
                  exact: true,
                })
                .click();
              await page
                .getByRole("button", {
                  name: "Repetir a mesma tentativa",
                  exact: true,
                })
                .waitFor();
              assert.equal((await snapshot()).outboxEffects, 1);
              assert.equal(await page.locator(".pc-outbox-receipt").count(), 0);
              await page
                .locator('.pa-sidebar a[href="/platform/clients"]')
                .click();
              await ready("/platform/clients");
              await page.locator('.pa-sidebar a[href="/platform"]').click();
              await ready("/platform");
              await page.locator('a[href="/platform/review/outbox"]').click();
              assert.equal(
                (await snapshot()).requests.filter((r) =>
                  r.path.endsWith("/dispose"),
                ).length,
                1,
              );
              await page
                .getByRole("button", {
                  name: "Repetir a mesma tentativa",
                  exact: true,
                })
                .click();
              await page.locator(".pc-outbox-receipt").waitFor();
              const final = await snapshot();
              assert.equal(final.outboxEffects, 1);
              assert.equal(
                final.requests.filter((r) => r.path.endsWith("/dispose")).at(-1)
                  .sameBodyReplay,
                true,
              );
              entry.assertions.push(
                "Outbox commit/lost response survives Clients/Operation navigation; only explicit retry, same journal key and body, one effect and original receipt.",
              );
              await capture("receipt");
            } else if (scenario === "late-read") {
              await go("/platform/clients");
              await page.evaluate(() =>
                window.__platformFixture.hold(
                  "/api/platform/tenants/quality-tenant",
                ),
              );
              await page.locator("#pa-client-quality-tenant").click();
              await page.waitForFunction(() =>
                window.__platformFixture.requests.some(
                  (r) =>
                    r.path === "/api/platform/tenants/quality-tenant" &&
                    r.events.includes("dispatch"),
                ),
              );
              await page
                .locator('.pa-sidebar a[href="/platform/clients"]')
                .click();
              await ready("/platform/clients");
              await page.locator("#pa-client-quality-tenant-b").click();
              await page.locator(".pa-overview-grid").waitFor();
              await page.waitForFunction(() =>
                document
                  .querySelector("h1")
                  ?.textContent.includes("Bistro Horizonte"),
              );
              assert.equal(
                await page.evaluate(() =>
                  window.__platformFixture.release(
                    "/api/platform/tenants/quality-tenant",
                  ),
                ),
                1,
              );
              await page.waitForFunction(() =>
                window.__platformFixture.requests.some(
                  (r) =>
                    r.path === "/api/platform/tenants/quality-tenant" &&
                    r.events.includes("settle"),
                ),
              );
              assert.match(
                await page.locator(".pa-page-heading h1").innerText(),
                /Bistro Horizonte/,
              );
              assert.equal(
                await page
                  .locator(".pa-client-content")
                  .getByText("Gestora Qualidade", { exact: true })
                  .count(),
                0,
              );
              entry.assertions.push(
                "Delayed A detail resolves after B; B identity and content stay bound to B.",
              );
              await capture("tenant-b");
            } else if (scenario === "read-failures") {
              await go(tenantPath("account"));
              const path = "/api/platform/tenants/quality-tenant/lifecycle";
              await page.evaluate((path) => {
                window.__platformFixture.readFailures[path] = 503;
              }, path);
              await page.locator(".platform-lifecycle-header button").click();
              await page.waitForFunction(
                (path) =>
                  window.__platformFixture.requests.some(
                    (r) => r.path === path && r.status === 503,
                  ),
                path,
              );
              await page
                .getByText(
                  "Exibindo a última leitura confirmada. Atualize antes de revisar uma ação.",
                  { exact: true },
                )
                .waitFor();
              assert.equal(
                await page.locator(".platform-lifecycle-identity").count(),
                1,
              );
              await capture("previous-read");
              await page.evaluate((path) => {
                window.__platformFixture.readFailures[path] = 403;
              }, path);
              await page.locator(".platform-lifecycle-header button").click();
              await page.waitForFunction(
                () => !document.querySelector(".platform-lifecycle-identity"),
              );
              assert.equal(
                await page.locator(".platform-lifecycle-receipt").count(),
                0,
              );
              assert.equal((await commands()).length, 0);
              await page.evaluate((path) => {
                window.__platformFixture.readFailures[path] = 503;
              }, path);
              await page.locator(".platform-lifecycle-header button").click();
              await page.waitForFunction(
                (path) =>
                  window.__platformFixture.requests.filter(
                    (r) => r.path === path && r.status === 503,
                  ).length >= 2,
                path,
              );
              assert.equal(
                await page.locator(".platform-lifecycle-identity").count(),
                0,
              );
              entry.assertions.push(
                "503 preserves permitted previous snapshot; 403 removes data and controls; a later503 cannot restore denied cache. Zero commands.",
              );
              await capture("access-denied");
              await page
                .locator(`.pa-client-nav a[href="${tenantPath("summary")}"]`)
                .click();
              await ready(tenantPath("summary"));
              await page
                .locator(`.pa-client-nav a[href="${tenantPath("account")}"]`)
                .click();
              await page.waitForFunction(
                (path) =>
                  window.__platformFixture.requests.filter(
                    (request) =>
                      request.path === path && request.status === 503,
                  ).length >= 3,
                path,
              );
              assert.equal(
                await page.locator(".platform-lifecycle-identity").count(),
                0,
              );
              await capture("access-denied-after-remount");
              await page.evaluate((path) => {
                delete window.__platformFixture.readFailures[path];
              }, path);
              await page.locator(".platform-lifecycle-header button").click();
              await page.locator(".platform-lifecycle-identity").waitFor();
              assert.equal((await commands()).length, 0);
              entry.assertions.push(
                "Navigation remount preserves the denied Query snapshot; only a new successful read restores the identity and controls.",
              );
            } else {
              await go(tenantPath("account"));
              const form = await review();
              assert.equal((await commands()).length, 0);
              if (scenario === "review-cancel") {
                await form
                  .getByRole("button", {
                    name: "Cancelar revisão",
                    exact: true,
                  })
                  .click();
                assert.equal(
                  await page.locator(".platform-lifecycle-review").count(),
                  0,
                );
                assert.equal((await commands()).length, 0);
                entry.assertions.push(
                  "Review then cancel sends zero mutation requests.",
                );
              } else {
                await form
                  .getByRole("button", {
                    name: "Confirmar ação revisada",
                    exact: true,
                  })
                  .click();
                if (scenario === "receipt") {
                  await page.locator(".platform-lifecycle-receipt").waitFor();
                  assert.equal((await snapshot()).effects, 1);
                  entry.assertions.push(
                    "Validated receipt belongs to the reviewed tenant and renders the server outcome.",
                  );
                } else if (scenario === "mfa-cancel") {
                  await page
                    .locator('[role="dialog"] #mfa-step-code')
                    .waitFor();
                  await page
                    .locator('[role="dialog"]')
                    .getByRole("button", { name: /cancelar/i })
                    .click();
                  await page.waitForFunction(
                    () => !document.querySelector('[role="dialog"]'),
                  );
                  assert.equal((await commands()).length, 1);
                  assert.equal((await snapshot()).effects, 0);
                  assert.equal(
                    await page.locator(".platform-lifecycle-receipt").count(),
                    0,
                  );
                  entry.assertions.push(
                    "Real MFA provider dialog cancels; no late command dispatch and no effect/receipt.",
                  );
                } else if (scenario === "forbidden") {
                  await page.locator(".pt-command-feedback").waitFor();
                  await page.waitForFunction(() =>
                    window.__platformFixture.requests.some(
                      (r) =>
                        r.method === "POST" &&
                        r.path.includes("/lifecycle/") &&
                        r.status === 403,
                    ),
                  );
                  assert.equal(
                    await page.locator('[role="dialog"]').count(),
                    0,
                  );
                  assert.equal(
                    await page.locator(".platform-lifecycle-receipt").count(),
                    0,
                  );
                  assert.equal((await snapshot()).effects, 0);
                  entry.assertions.push(
                    "Ordinary403 does not open MFA or claim success; conservative command state is preserved.",
                  );
                } else {
                  await page
                    .locator(".pt-command-feedback")
                    .getByRole("button", {
                      name: "Reenviar a mesma tentativa",
                      exact: true,
                    })
                    .waitFor();
                  assert.equal(
                    await page.locator(".platform-lifecycle-receipt").count(),
                    0,
                  );
                  const before = await commands();
                  assert.equal(before.length, 1);
                  assert.equal((await snapshot()).effects, 1);
                  await page
                    .locator(".pt-command-feedback")
                    .getByRole("button", {
                      name: "Verificar estado atual",
                      exact: true,
                    })
                    .click();
                  assert.equal(
                    await page.locator(".platform-lifecycle-receipt").count(),
                    0,
                  );
                  assert.equal((await commands()).length, 1);
                  await page
                    .locator(".pt-command-feedback")
                    .getByRole("button", {
                      name: "Reenviar a mesma tentativa",
                      exact: true,
                    })
                    .click();
                  await page.locator(".platform-lifecycle-receipt").waitFor();
                  assert.equal((await snapshot()).effects, 1);
                  assert.equal((await commands()).at(-1).sameBodyReplay, true);
                  entry.assertions.push(
                    "Lost/malformed response is uncertain; GET is not receipt; explicit exact retry replays one effect and validates receipt.",
                  );
                }
              }
              await capture("outcome");
            }
            entry.transport = await snapshot();
            assert.deepEqual(
              entry.transport.unknown,
              [],
              "Unmodeled API request",
            );
            assert.deepEqual(
              entry.transport.external,
              [],
              "External fetch attempt",
            );
            assert.deepEqual(entry.transport.sockets, [], "WebSocket attempt");
            assert.deepEqual(entry.transport.fatal, [], "Fatal client error");
            assert.deepEqual(
              entry.externalRequests,
              [],
              "Network boundary violation",
            );
            assert.deepEqual(entry.errors, [], "Browser runtime error");
            entry.status = "passed";
            report.executed.push(id);
            console.log(
              JSON.stringify({
                event: "platform-browser-case",
                id,
                status: entry.status,
                screenshots: entry.screenshots.length,
              }),
            );
          } catch (error) {
            entry.status = "failed";
            entry.failure = String(error.message);
            entry.transport = await snapshot().catch(() => null);
            await capture("failure").catch(() => {});
            throw error;
          } finally {
            await context.close();
            await writeFile(
              resolve(output, "report.json"),
              JSON.stringify(report, null, 2),
            );
          }
        }
    assert.equal(
      report.executed.length,
      options.themes.length *
        options.viewports.length *
        options.scenarios.length,
      "PLATFORM_BROWSER_REQUESTED_EXECUTED_MISMATCH",
    );
    report.status = "passed";
  } catch (error) {
    report.status = "failed";
    report.failure = String(error.message);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    await browser?.close();
    if (preview) await stopPreview(preview);
    await writeFile(
      resolve(output, "report.json"),
      JSON.stringify(report, null, 2),
    );
  }
  console.log(
    JSON.stringify({
      status: report.status,
      executed: report.executed.length,
      output,
    }),
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
