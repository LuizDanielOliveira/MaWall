import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  authenticatedQualityFixtureScript,
  availablePort,
  startCompressedPreview,
  stopPreview,
} from "./check-web-browser-quality.mjs";
import { findBrowserExecutable } from "./lib/headless-browser.mjs";
import { directorySha256 } from "./lib/web-browser-quality-evidence.mjs";

// Built application + deterministic API responses. This is browser interaction
// evidence, not provider confirmation or proof of backend authorization.
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE_PATH || "playwright",
);
const output = resolve(
  process.env.CATALOG_BROWSER_OUTPUT || "artifacts/catalog-resolution-browser",
);
await mkdir(output, { recursive: false });
const distribution = resolve(
  process.env.CATALOG_BROWSER_DIST || "apps/web/dist",
);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
// An isolated container cannot resolve a Windows worktree's .git pointer.
// Its caller binds these values before mounting the source and dist read-only.
const sourceSha =
  process.env.CATALOG_BROWSER_SOURCE_SHA ||
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const trackedDiffSha256 =
  process.env.CATALOG_BROWSER_DIFF_SHA256 ||
  sha(
    execFileSync("git", ["diff", "--binary", "HEAD"], {
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
assert.match(sourceSha, /^[a-f0-9]{40}$/);
assert.match(trackedDiffSha256, /^[a-f0-9]{64}$/);
const report = {
  schema: 1,
  startedAt: new Date().toISOString(),
  sourceSha,
  trackedDiffSha256,
  scriptSha256: sha(await readFile(new URL(import.meta.url))),
  distSha256: await directorySha256(distribution),
  runtime: { node: process.version, os: process.platform, arch: process.arch },
  checks: [],
  limits: [
    "The production build runs against synthetic local API responses, including MFA and CAS failures.",
    "Backend permissions, transaction isolation and audit writes require separate server/PostgreSQL tests.",
    "No real login, partner request, fiscal emission, deployment or physical Apple device is exercised.",
    "Screenshots and geometry establish only the inspected browser layouts; no visual baseline is changed.",
  ],
};

function fixture(theme) {
  localStorage.setItem("ros-theme", theme);
  const command = (id, type, externalId, revision) => ({
    id,
    type,
    externalId,
    merchantRef: "merchant-quality",
    executionRevision: revision,
    updatedAt: "2026-10-22T12:00:00.000Z",
    createdAt: "2026-10-22T11:00:00.000Z",
    lastError: "CATALOG_OUTCOME_UNKNOWN",
    providerRef: type.includes("OPTION") ? null : "batch-synthetic-known",
  });
  const state = (window.__catalogResolution = {
    requests: [],
    uiEvents: [],
    mfa: false,
    staleOnce: true,
    revision: 7,
    items: [
      command(
        "00000000-0000-4000-8000-000000000001",
        "UPDATE_CATALOG_ITEM_PRICE",
        "product-synthetic",
        6,
      ),
      command(
        "00000000-0000-4000-8000-000000000002",
        "PAUSE_CATALOG_OPTION",
        "option-synthetic",
        null,
      ),
    ],
  });
  window.addEventListener("resize", () =>
    state.uiEvents.push({
      type: "resize",
      width: innerWidth,
      height: innerHeight,
      formPresent: Boolean(
        document.querySelector(".catalog-command-resolution form"),
      ),
    }),
  );
  const base = window.fetch;
  window.fetch = async (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.href,
    );
    const method = String(init.method || input.method || "GET").toUpperCase();
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    const headers = new Headers(
      init.headers || (typeof input === "object" ? input.headers : undefined),
    );
    const respond = (data, status = 200) => {
      state.requests.push({
        path: url.pathname,
        method,
        body,
        key: headers.get("Idempotency-Key"),
        status,
      });
      return new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    };
    if (url.pathname.endsWith("/catalog-commands/unresolved"))
      return respond({
        executionRevision: state.revision,
        page: 1,
        hasMore: false,
        items: state.items,
      });
    if (url.pathname === "/api/auth/mfa")
      return respond({ enabled: true, recoveryCodesRemaining: 5 });
    if (url.pathname === "/api/auth/mfa/step-up") {
      if (body?.code !== "123456")
        return respond(
          { code: "MFA_INVALID_CODE", message: "Código inválido." },
          401,
        );
      state.mfa = true;
      return respond({ success: true, verifiedAt: Date.now() });
    }
    if (/\/catalog-commands\/[^/]+\/resolve$/.test(url.pathname)) {
      if (!state.mfa)
        return respond(
          { code: "MFA_STEP_UP_REQUIRED", message: "Confirme sua identidade." },
          403,
        );
      if (state.staleOnce) {
        state.staleOnce = false;
        state.items[0].updatedAt = "2026-10-22T12:00:01.000Z";
        return respond(
          {
            code: "CATALOG_COMMAND_RESOLUTION_STALE",
            message: "O comando mudou. Atualize a pendência.",
          },
          409,
        );
      }
      const item = state.items.find((row) =>
        url.pathname.endsWith(`/${row.id}/resolve`),
      );
      if (
        !item ||
        body?.expectedUpdatedAt !== item.updatedAt ||
        body?.expectedExecutionRevision !== state.revision ||
        body?.expectedCommandRevision !== item.executionRevision ||
        body?.merchantRef !== item.merchantRef ||
        body?.confirm !== item.id ||
        body?.finalityConfirmed !== true ||
        !["APPLIED", "NOT_APPLIED"].includes(body?.outcome) ||
        !headers.get("Idempotency-Key")
      )
        return respond(
          {
            code: "FIXTURE_INVALID_DISPOSITION",
            message: "Contrato da decisão inválido.",
          },
          422,
        );
      state.items = state.items.filter((row) => row.id !== item.id);
      return respond({
        id: item.id,
        status: "ABANDONED",
        outcome: body.outcome,
        resolvedAt: new Date().toISOString(),
      });
    }
    if (url.pathname.startsWith("/api/") && !["GET", "HEAD"].includes(method))
      return respond({ code: "FIXTURE_UNEXPECTED_MUTATION" }, 418);
    return base(input, init);
  };
}

const port = await availablePort();
const origin = `http://127.0.0.1:${port}`;
const server = await startCompressedPreview(port, distribution);
let browser;
const variants = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light" },
  { name: "desktop-dark", width: 1440, height: 900, theme: "dark" },
  { name: "tablet-light", width: 768, height: 1024, theme: "light" },
  { name: "tablet-dark", width: 768, height: 1024, theme: "dark" },
  {
    name: "mobile-light",
    width: 390,
    height: 844,
    theme: "light",
    blocked: true,
  },
  {
    name: "mobile-dark",
    width: 390,
    height: 844,
    theme: "dark",
    blocked: true,
  },
];
try {
  browser = await chromium.launch({
    executablePath: findBrowserExecutable(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  report.runtime.browser = browser.version();
  for (const variant of variants) {
    const context = await browser.newContext({
      viewport: { width: variant.width, height: variant.height },
      colorScheme: variant.theme,
      locale: "pt-BR",
      serviceWorkers: "block",
    });
    const errors = [],
      externalRequests = [];
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin)
        return route.continue();
      externalRequests.push(route.request().url());
      return route.abort();
    });
    await context.addInitScript({
      content:
        authenticatedQualityFixtureScript() +
        `\n(${fixture.toString()})(${JSON.stringify(variant.theme)});`,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (error) => errors.push(error.message));
    const entry = {
      variant: variant.name,
      status: "running",
      screenshots: [],
      geometry: [],
      errors,
      externalRequests,
    };
    report.checks.push(entry);
    const screenshot = async (name, locator = null) => {
      const path = resolve(output, `${variant.name}-${name}.png`);
      if (locator) await locator.scrollIntoViewIfNeeded();
      // Element screenshots can temporarily resize Chromium to fit tall forms.
      // Capture the real viewport so the probe never changes application layout.
      await page.screenshot({ path });
      entry.screenshots.push({ name, path, sha256: sha(await readFile(path)) });
      const geometry = await page.evaluate(() => ({
        viewport: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflowControls: [
          ...document.querySelectorAll(
            ".catalog-command-resolution :is(input,select,textarea,button)",
          ),
        ]
          .filter((node) => node.getClientRects().length > 0)
          .map((node) => ({
            left: node.getBoundingClientRect().left,
            right: node.getBoundingClientRect().right,
          }))
          .filter((box) => box.left < -1 || box.right > innerWidth + 1),
      }));
      entry.geometry.push({ name, ...geometry });
      assert.ok(
        geometry.scrollWidth <= geometry.viewport + 1,
        `${name}: horizontal page overflow`,
      );
      assert.deepEqual(
        geometry.overflowControls,
        [],
        `${name}: control outside viewport`,
      );
    };
    try {
      await page.goto(`${origin}/app/integrations/quality-ifood/catalog`, {
        waitUntil: "domcontentloaded",
      });
      const panel = page.locator(".catalog-command-resolution");
      if (variant.blocked) {
        await page
          .getByRole("heading", {
            name: "A operação abre no tablet ou no computador",
          })
          .waitFor();
        await page.evaluate(async () => {
          const animations = document
            .getAnimations()
            .filter(
              (animation) =>
                animation.effect?.getTiming().iterations !== Infinity,
            );
          await Promise.all(
            animations.map((animation) => animation.finished.catch(() => {})),
          );
        });
        assert.equal(await panel.count(), 0);
        await screenshot("supported-width-message");
        assert.equal(
          await page.evaluate(() =>
            window.__catalogResolution.requests.some((r) => r.method !== "GET"),
          ),
          false,
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(externalRequests, []);
        entry.scope =
          "Existing mobile restriction only; catalog operations require at least 768 CSS pixels.";
        entry.status = "passed";
        continue;
      }
      await panel.locator("li").nth(1).waitFor();
      assert.match(await panel.innerText(), /produto/i);
      assert.match(await panel.innerText(), /complemento/i);
      await screenshot("pending", panel);
      const identifiers = panel.locator(".catalog-command-identifiers").first();
      await identifiers.locator("summary").click();
      await identifiers
        .getByText("batch-synthetic-known", { exact: true })
        .waitFor();
      await screenshot("pending-identifiers", panel);
      await identifiers.locator("summary").click();
      const review = () =>
        panel
          .getByRole("button", { name: "Revisar conclusão", exact: true })
          .first();
      const save = () =>
        panel.getByRole("button", {
          name: "Registrar decisão e liberar próximas alterações",
          exact: true,
        });
      const fill = async (id, outcome) => {
        await review().click();
        await panel.locator("select").selectOption(outcome);
        await panel
          .locator("textarea")
          .nth(0)
          .fill(
            "Cenário sintético: protocolo de suporte ABC confirma o encerramento definitivo desta solicitação às 12h.",
          );
        await panel
          .locator("textarea")
          .nth(1)
          .fill("Operador conferiu a conclusão definitiva com o parceiro.");
        await panel.locator('input:not([type="checkbox"])').fill(id);
        assert.equal(await save().isDisabled(), true);
        await panel.getByRole("checkbox").check();
        assert.equal(await save().isEnabled(), true);
      };
      await fill("00000000-0000-4000-8000-000000000001", "APPLIED");
      await screenshot("confirmation", panel);
      assert.equal(
        await save().count(),
        1,
        "Capturing the viewport must preserve the open decision form",
      );
      await save().click();
      await page.locator("#mfa-step-code").waitFor();
      await screenshot("step-up");
      await page
        .locator(".mfa-step-actions")
        .getByRole("button", { name: "Cancelar", exact: true })
        .click();
      await panel.getByRole("alert").waitFor();
      await page.locator("#mfa-step-code").waitFor({ state: "detached" });
      assert.equal(
        await page.evaluate(
          () =>
            window.__catalogResolution.requests.filter((r) =>
              r.path.endsWith("/resolve"),
            ).length,
        ),
        1,
      );
      assert.equal(await panel.locator("li").count(), 2);
      await save().click();
      await page.locator("#mfa-step-code").fill("654321");
      await page.locator('.mfa-step-form button[type="submit"]').click();
      await page.locator("#mfa-step-error").waitFor();
      assert.equal(
        await page.evaluate(
          () =>
            window.__catalogResolution.requests.filter(
              (r) => r.path === "/api/auth/mfa/step-up" && r.status === 401,
            ).length,
        ),
        1,
      );
      assert.equal(
        await page.evaluate(
          () =>
            window.__catalogResolution.requests.filter((r) =>
              r.path.endsWith("/resolve"),
            ).length,
        ),
        2,
      );
      assert.equal(await panel.locator("li").count(), 2);
      await page.locator("#mfa-step-code").fill("123456");
      await page.locator('.mfa-step-form button[type="submit"]').click();
      await panel
        .getByRole("alert")
        .filter({ hasText: "O comando mudou" })
        .waitFor();
      await page.locator("#mfa-step-code").waitFor({ state: "detached" });
      assert.equal(await panel.locator("li").count(), 2);
      await screenshot("stale", panel);
      const beforeReload = await page.evaluate(() =>
        window.__catalogResolution.requests.filter((r) =>
          r.path.endsWith("/resolve"),
        ),
      );
      assert.deepEqual(
        beforeReload.map((r) => r.status),
        [403, 403, 409],
      );
      assert.ok(beforeReload[0].key);
      assert.equal(new Set(beforeReload.map((r) => r.key)).size, 1);
      assert.deepEqual(beforeReload[0].body, beforeReload[2].body);
      await panel
        .getByRole("button", { name: "Atualizar pendências", exact: true })
        .click();
      await fill("00000000-0000-4000-8000-000000000001", "APPLIED");
      await save().click();
      await panel
        .getByRole("status")
        .filter({ hasText: "Decisão registrada" })
        .waitFor();
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".catalog-command-resolution li").length ===
          1,
      );
      await fill("00000000-0000-4000-8000-000000000002", "NOT_APPLIED");
      await save().click();
      await panel.getByText(/Nenhuma tentativa de catálogo/).waitFor();
      await screenshot("resolved", panel);
      entry.requests = await page.evaluate(
        () => window.__catalogResolution.requests,
      );
      const dispositions = entry.requests.filter((r) =>
        r.path.endsWith("/resolve"),
      );
      assert.deepEqual(
        dispositions.map((r) => r.status),
        [403, 403, 409, 200, 200],
      );
      assert.notEqual(dispositions[3].key, dispositions[2].key);
      assert.equal(
        dispositions[3].body.expectedUpdatedAt,
        "2026-10-22T12:00:01.000Z",
      );
      assert.equal(dispositions[4].body.expectedCommandRevision, null);
      assert.equal(dispositions[4].body.outcome, "NOT_APPLIED");
      assert.ok(!entry.requests.some((r) => r.status === 418));
      assert.deepEqual(errors, []);
      assert.deepEqual(externalRequests, []);
      entry.status = "passed";
    } catch (error) {
      entry.status = "failed";
      entry.error = error.stack;
      entry.requests = await page
        .evaluate(() => window.__catalogResolution?.requests)
        .catch(() => null);
      await screenshot("failure").catch(() => {});
    } finally {
      entry.uiEvents = await page
        .evaluate(() => window.__catalogResolution?.uiEvents)
        .catch(() => null);
      await context.close();
    }
    console.log(
      JSON.stringify({
        variant: variant.name,
        status: entry.status,
        error: entry.error,
      }),
    );
  }
} finally {
  await browser?.close();
  await stopPreview(server);
  report.completedAt = new Date().toISOString();
  report.distUnchanged =
    (await directorySha256(distribution)) === report.distSha256;
  report.status =
    report.checks.length === variants.length &&
    report.checks.every((c) => c.status === "passed") &&
    report.distUnchanged
      ? "passed"
      : "failed";
  await writeFile(
    resolve(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" },
  );
}
if (report.status !== "passed") process.exitCode = 1;
