import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

// Real production build, synthetic read responses only. No partner writes.
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE_PATH || "playwright",
);
const output = resolve(
  process.env.IFOOD_UX_BROWSER_OUTPUT || "artifacts/ifood-workspace-browser",
);
const sourceSha = process.env.IFOOD_UX_BROWSER_SOURCE_SHA;
assert.match(sourceSha, /^[a-f0-9]{40}$/);
await mkdir(output, { recursive: false });
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const dist = resolve("apps/web/dist");
const report = {
  sourceSha,
  distSha256: await directorySha256(dist),
  scriptSha256: hash(await readFile(new URL(import.meta.url))),
  startedAt: new Date().toISOString(),
  checks: [],
  limits: [
    "Synthetic API responses exercise the compiled interface; no backend permission or provider certification is implied.",
    "All API writes are refused. No production, billing, fiscal or partner mutation is performed.",
    "Full-management notice cases enable the broad capability only in the isolated browser fixture; mobile cases verify the existing administrative-width restriction.",
    "Chromium on Linux does not certify Safari or physical Apple hardware.",
  ],
};

function fixture(theme, hub, fullManagement = false) {
  localStorage.setItem("ros-theme", theme);
  const base = window.fetch;
  const requests = (window.__ifoodUxRequests = []);
  const at = "2026-10-23T12:00:00.000Z";
  const review = {
    externalId: "review-quality-1",
    mirrorId: null,
    rating: 5,
    comment: "A comida chegou quentinha e o atendimento foi muito atencioso.",
    customerName: "Cliente de teste",
    orderId: "order-quality-1",
    createdAt: at,
    answered: false,
    answer: null,
    status: "NOT_REPLIED",
    visibility: "PUBLIC",
    version: "2",
    surveyId: "survey-quality",
    order: { id: "order-quality-1", shortId: "128", createdAt: at },
    questions: [
      {
        id: "food",
        type: "CHOICE",
        title: "Qualidade da comida",
        answers: [{ id: "good", title: "Muito boa" }],
      },
    ],
    replies: [],
  };
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url, location.href);
    const respond = (data, status = 200) => {
      requests.push({
        path: url.pathname,
        search: url.search,
        method: request.method,
        status,
      });
      return new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    };
    if (
      url.pathname.startsWith("/api/") &&
      !["GET", "HEAD"].includes(request.method)
    )
      return respond({ code: "FIXTURE_WRITE_REFUSED" }, 418);
    if (url.pathname === "/api/feature-flags/effective") {
      const data = await (await base(input, init)).json();
      data.flags.INTEGRATION_HUB_V2_ENABLED = hub;
      Object.assign(data.releaseCapabilities, {
        IFOOD_MANAGEMENT_ENABLED: true,
        IFOOD_ORDERS_ENABLED: true,
        INTEGRATION_WRITES_ENABLED: fullManagement,
      });
      return respond(data);
    }
    if (url.pathname === "/api/integrations/connections") {
      const rows = await (await base(input, init)).json();
      return respond(rows.filter((row) => row.provider === "ifood"));
    }
    if (url.pathname.endsWith("/merchant/profile"))
      return respond({
        merchant: {
          id: "merchant-quality",
          name: "Casa Brasa · Matriz",
          corporateName: "Casa Brasa Restaurante de Teste Ltda",
          description: "Cozinha de brasa, feita na hora.",
          averageTicketCents: 8550,
          exclusive: false,
          createdAt: at,
          operations: [
            {
              name: "DELIVERY",
              salesChannels: ["MARKETPLACE"],
              salesChannelAvailability: [
                { name: "MARKETPLACE", enabled: true },
              ],
            },
          ],
          address: {
            street: "Rua de Teste",
            number: "128",
            neighborhood: "Centro",
            city: "São Paulo",
            state: "SP",
            postalCode: "01001000",
            country: "BR",
          },
        },
        merchantReason: null,
        listedMerchantsReason: null,
        listedMerchants: [
          { id: "merchant-quality", name: "Casa Brasa · Matriz" },
          { id: "merchant-quality-2", name: "Casa Brasa · Jardins" },
        ],
        listedPage: { page: 1, size: 50 },
        fetchedAt: at,
      });
    if (url.pathname.endsWith("/merchant/status"))
      return respond([
        {
          operation: "DELIVERY",
          salesChannel: "MARKETPLACE",
          state: "OK",
          available: true,
          validations: [
            { id: "is-connected", state: "OK", message: "Conectada" },
          ],
        },
      ]);
    if (url.pathname.endsWith("/merchant/interruptions")) return respond([]);
    if (url.pathname.endsWith("/merchant/opening-hours"))
      return respond({
        storeId: "merchant-quality",
        shifts: [
          { dayOfWeek: "SATURDAY", start: "10:00:00", duration: 540 },
          { dayOfWeek: "SUNDAY", start: "09:00:00", duration: 180 },
          { dayOfWeek: "SUNDAY", start: "13:00:00", duration: 180 },
          { dayOfWeek: "SUNDAY", start: "17:00:00", duration: 360 },
        ],
      });
    if (url.pathname.endsWith("/catalog-commands/unresolved"))
      return respond({
        executionRevision: 7,
        page: 1,
        hasMore: false,
        items: [],
      });
    if (
      url.pathname === "/api/integrations/connections/quality-ifood/authority"
    )
      return respond({
        entityType: "ORDER",
        isDefault: true,
        authorityMode: "CONTROL_PLANE_READ",
        ownsOrderLifecycle: false,
        ownsStockEffects: false,
        ownsKitchenTickets: false,
        ownsBilling: false,
        ownsFiscal: false,
        reason: null,
        decidedBy: null,
        decidedByName: null,
        decidedAt: null,
        updatedAt: null,
        effects: {
          mayMirror: true,
          mayMaterializeOrder: false,
          mayApplyStockEffects: false,
          mayCreateKitchenTickets: false,
          mayCreateBilling: false,
          mayIssueFiscal: false,
          mayCommandProvider: false,
          decisionReason: "authority_policy_absent",
        },
      });
    if (
      url.pathname ===
      "/api/integrations/connections/quality-ifood/product-links"
    )
      return respond({
        connection: {
          publicId: "quality-ifood",
          status: "ACTIVE",
          executionRevision: 7,
        },
        products: [
          {
            id: "quality-brasa",
            name: "Prato da Brasa",
            sku: null,
            isActive: true,
            hasKitchenStation: false,
            link: null,
          },
        ],
        truncated: false,
        otherLinks: [],
        held: [],
        summary: { linked: 0, held: 0 },
      });
    if (url.pathname === "/api/channel-prices/connections/quality-ifood")
      return respond({
        connection: {
          publicId: "quality-ifood",
          provider: "ifood",
          displayName: "iFood Matriz",
          status: "ACTIVE",
        },
        products: [
          {
            productId: "quality-brasa",
            name: "Prato da Brasa",
            categoryId: "quality-main",
            categoryName: "Pratos principais",
            isActive: true,
            isAvailable: true,
            housePriceCents: 8550,
            channelPriceCents: 8990,
            publishedPriceCents: 8990,
            priceSource: "CHANNEL_PRICE",
            decidedBy: "quality-user",
            decidedAt: at,
          },
          {
            productId: "quality-guarana",
            name: "Guaraná da casa",
            categoryId: "quality-drinks",
            categoryName: "Bebidas",
            isActive: true,
            isAvailable: true,
            housePriceCents: 900,
            channelPriceCents: null,
            publishedPriceCents: 900,
            priceSource: "HOUSE_PRICE",
            decidedBy: null,
            decidedAt: null,
          },
        ],
        summary: { products: 2, withChannelPrice: 1, usingHousePrice: 1 },
      });
    if (url.pathname === "/api/channel-reviews")
      return respond({
        connections: [
          { publicId: "quality-ifood", displayName: "iFood Matriz" },
        ],
        items: [
          {
            id: "mirror-review-quality-1",
            externalId: "review-quality-1",
            orderId: "order-quality-1",
            rating: 5,
            comment: "A equipe cuidou de cada detalhe. Vamos pedir de novo!",
            customerName: "Cliente do espelho",
            publishedAt: at,
            answered: false,
            answerText: null,
            answeredAt: null,
            answerDelivery: null,
            answerError: null,
          },
        ],
        page: 1,
        size: 20,
        total: 1,
        summary: {
          average: 5,
          count: 1,
          validCount: 1,
          distribution: { 5: 1 },
        },
        mirror: { ok: true, reason: null, syncedAt: at },
      });
    if (url.pathname === "/api/channel-reviews/live") {
      const size = Number(url.searchParams.get("pageSize") || 50);
      if (size > 50)
        return respond(
          {
            code: "CHANNEL_REVIEW_PROVIDER_REJECTED",
            message: "O iFood recusou o limite solicitado.",
            partnerStatus: 400,
          },
          400,
        );
      return respond({
        connectionId: "quality-ifood",
        fetchedAt: at,
        page: 1,
        pageSize: size,
        requestedPageSize: size,
        returnedCount: 1,
        total: 1,
        pageCount: 1,
        hasNextPage: false,
        items: [review],
      });
    }
    if (url.pathname === "/api/channel-reviews/live/review-quality-1")
      return respond({
        connectionId: "quality-ifood",
        fetchedAt: at,
        item: review,
      });
    const response = await base(input, init);
    if (url.pathname.startsWith("/api/"))
      requests.push({
        path: url.pathname,
        search: url.search,
        method: request.method,
        status: response.status,
      });
    return response;
  };
}

const variants = [
  {
    name: "desktop-light-legacy",
    width: 1440,
    height: 900,
    theme: "light",
    hub: false,
  },
  {
    name: "desktop-dark-legacy",
    width: 1440,
    height: 900,
    theme: "dark",
    hub: false,
  },
  {
    name: "tablet-light-legacy",
    width: 768,
    height: 1024,
    theme: "light",
    hub: false,
  },
  {
    name: "tablet-dark-legacy",
    width: 768,
    height: 1024,
    theme: "dark",
    hub: false,
  },
  {
    name: "desktop-light-hub",
    width: 1440,
    height: 900,
    theme: "light",
    hub: true,
  },
  {
    name: "desktop-dark-hub",
    width: 1440,
    height: 900,
    theme: "dark",
    hub: true,
  },
  ...["light", "dark"].flatMap((theme) => [
    {
      name: `desktop-${theme}-full-management-notice`,
      width: 1440,
      height: 900,
      theme,
      hub: true,
      fullManagement: true,
    },
    {
      name: `mobile-${theme}-full-management-restriction`,
      width: 390,
      height: 844,
      theme,
      hub: true,
      fullManagement: true,
      mobileRestricted: true,
    },
  ]),
];
const port = await availablePort(),
  origin = `http://127.0.0.1:${port}`;
const server = await startCompressedPreview(port, dist);
let browser;
try {
  browser = await chromium.launch({
    executablePath: findBrowserExecutable(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  report.browser = browser.version();
  for (const variant of variants) {
    const entry = {
      variant: variant.name,
      status: "running",
      screenshots: [],
      errors: [],
      externalRequests: [],
      assertions: [],
    };
    report.checks.push(entry);
    const context = await browser.newContext({
      viewport: { width: variant.width, height: variant.height },
      colorScheme: variant.theme,
      locale: "pt-BR",
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin)
        return route.continue();
      entry.externalRequests.push(route.request().url());
      return route.abort();
    });
    await context.addInitScript({
      content:
        authenticatedQualityFixtureScript() +
        `\n(${fixture.toString()})(${JSON.stringify(variant.theme)},${variant.hub},${variant.fullManagement === true});`,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => entry.errors.push(error.message));
    const capture = async (name) => {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => {})),
        );
      });
      const path = resolve(output, `${variant.name}-${name}.png`);
      await page.screenshot({ path });
      const geometry = await page.evaluate(() => ({
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      entry.screenshots.push({
        name,
        path,
        sha256: hash(await readFile(path)),
        geometry,
      });
      assert.ok(
        geometry.scrollWidth <= geometry.width + 1,
        `${name}: horizontal overflow`,
      );
    };
    const area = async (key) => {
      if (variant.hub) {
        await page.locator(`[data-integration-tab="${key}"]`).focus();
        await page.keyboard.press("Enter");
      } else {
        await page
          .locator(`.integration-area-nav a[href="#integration-area-${key}"]`)
          .focus();
        await page.keyboard.press("Enter");
        assert.equal(
          await page.evaluate(() => document.activeElement?.id),
          `integration-area-${key}`,
        );
      }
    };
    const assertRuntime = async () => {
      entry.requests = await page.evaluate(() => window.__ifoodUxRequests);
      assert.deepEqual(
        entry.requests.filter(
          (request) =>
            /^\/api\/(?:integrations|channel-prices|channel-reviews)(?:\/|$)/.test(
              request.path,
            ) && request.status >= 400,
        ),
        [],
        "Integration read fixtures must not hide failed requests behind loading states",
      );
      assert.equal(
        entry.requests.filter((r) => !["GET", "HEAD"].includes(r.method))
          .length,
        0,
      );
      assert.deepEqual(entry.errors, []);
      assert.deepEqual(entry.externalRequests, []);
    };
    try {
      await page.goto(
        `${origin}${variant.hub ? "/app/integrations/quality-ifood/overview" : "/app/integrations"}`,
        {
          waitUntil: "domcontentloaded",
        },
      );
      if (variant.fullManagement) {
        if (variant.mobileRestricted) {
          await page
            .getByRole("heading", {
              name: "A operação abre no tablet ou no computador",
              exact: true,
            })
            .waitFor();
          assert.equal(await page.locator(".integration-workspace").count(), 0);
          assert.equal(await page.locator(".integration-kpis").count(), 0);
          await capture("supported-width-message");
          entry.assertions.push(
            "At 390 CSS pixels the existing terminal restriction is shown; the administrative workspace and its KPIs are not mounted.",
          );
        } else {
          const workspace = page.locator(
            ".integration-workspace.has-selected-connection",
          );
          await workspace.locator("#integration-detail-title").waitFor();
          assert.equal(
            await workspace.locator("#integration-detail-title").innerText(),
            "iFood Matriz",
          );
          const notice = workspace.locator(".integration-uncertified");
          const kpis = workspace.locator(".integration-kpis");
          await kpis.waitFor();
          await workspace.locator(".integration-readiness-next").waitFor();
          assert.equal(
            await page.locator(".integration-uncertified").count(),
            1,
          );
          assert.equal(await kpis.count(), 1);
          assert.equal(await notice.getAttribute("role"), "note");
          assert.equal(
            await notice.locator("#integration-uncertified-title").innerText(),
            "Cada módulo precisa de autorização própria. Conexão ativa não significa homologação.",
          );
          assert.equal(
            await notice.evaluate((node) =>
              node.classList.contains("is-compact"),
            ),
            true,
          );
          const order = await workspace.evaluate((node) => {
            const notice = node.querySelector(".integration-uncertified");
            const targets = [
              ".integration-head",
              ".integration-kpis",
              ".integration-actions",
            ];
            return targets.map((selector) => {
              const target = node.querySelector(selector);
              const noticeRect = notice?.getBoundingClientRect();
              const targetRect = target?.getBoundingClientRect();
              return {
                selector,
                beforeInDom: Boolean(
                  notice &&
                  target &&
                  notice.compareDocumentPosition(target) &
                    Node.DOCUMENT_POSITION_FOLLOWING,
                ),
                noticeBottom: noticeRect?.bottom ?? null,
                targetTop: targetRect?.top ?? null,
              };
            });
          });
          assert.ok(
            order.every((item) => item.beforeInDom),
            "The single notice must precede the toolbar, KPIs and selected-connection actions in the DOM",
          );
          assert.ok(
            order.every(
              (item) =>
                item.noticeBottom !== null &&
                item.targetTop !== null &&
                item.noticeBottom <= item.targetTop + 1,
            ),
            "The single notice must visually precede the toolbar, KPIs and connection actions",
          );
          entry.scopeNoticeOrder = order;
          await capture("full-management-overview");
          const details = notice.locator("details");
          const summary = details.locator("summary");
          assert.equal(await details.getAttribute("open"), null);
          await summary.focus();
          await page.keyboard.press("Enter");
          assert.equal(await details.evaluate((node) => node.open), true);
          assert.equal(await details.locator("li").count(), 3);
          for (const text of [
            "O checklist separa o ensaio de homologação, a revisão do aplicativo, o acesso à loja e a ativação no MaWall.",
            "Uma aprovação de Order/Events vale para esse escopo; os demais módulos precisam de suas próprias permissões e provas.",
            "A credencial precisa corresponder ao aplicativo e à loja autorizada. Uma conexão marcada como ativa não confirma essas etapas sozinha.",
            "Consultar a prontidão não ativa a integração. As operações continuam sujeitas às permissões e às regras de cada ambiente.",
            "As evidências documentadas mostram a data e o aplicativo a que pertencem.",
          ]) {
            assert.equal(
              await details.getByText(text, { exact: true }).isVisible(),
              true,
            );
          }
          assert.equal(
            await details.evaluate(
              (node) => node.scrollHeight <= node.clientHeight + 1,
            ),
            true,
            "The complete release scope cannot be vertically clipped",
          );
          await capture("full-management-scope-details");
          entry.assertions.push(
            "A selected connection in full management has exactly one compact, translated release notice before the global toolbar, KPIs and operation actions in both DOM and visual order.",
            "Keyboard activation expands the complete release scope without clipping or losing its three limitations and evidence note.",
          );
        }
        await assertRuntime();
        entry.status = "passed";
        continue;
      }
      if (!variant.hub) {
        await page.locator("#integration-catalog-title").waitFor();
        await capture("catalog-entry");
        await page
          .getByRole("button", { name: "Configurar iFood", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Abrir operação", exact: true })
          .waitFor();
        await capture("connection-setup");
        await page
          .getByRole("button", { name: "Abrir operação", exact: true })
          .click();
      }
      await page.locator(".integration-workspace-guide").waitFor();
      await capture("overview");
      await area("store");
      await page
        .getByText("Cozinha de brasa, feita na hora.", { exact: true })
        .waitFor();
      await capture("store");
      const hours = page
        .locator('.integration-merchant-hours input[type="time"]')
        .first();
      await hours.waitFor();
      let savedDraft = false;
      if (!variant.hub && (await hours.isEnabled())) {
        await hours.fill("10:30");
        savedDraft = true;
      }
      await area("catalog");
      await page.locator(".catalog-command-resolution").waitFor();
      const prices = page.locator(".channel-price");
      await prices.locator(".channel-price__summary").waitFor();
      await prices.getByText("Prato da Brasa", { exact: true }).waitFor();
      await prices.getByText("Guaraná da casa", { exact: true }).waitFor();
      assert.equal(
        await prices.locator(".channel-price__table tbody tr").count(),
        2,
      );
      assert.equal(
        await prices.locator(".channel-price__table tbody tr.is-house").count(),
        1,
      );
      const priceInputs = await prices.locator("input").evaluateAll((inputs) =>
        inputs.map((input) => ({
          height: input.getBoundingClientRect().height,
          fontSize: parseFloat(getComputedStyle(input).fontSize),
        })),
      );
      assert.ok(priceInputs.length >= 3);
      assert.ok(
        priceInputs.every(
          (input) => input.height >= 44 && input.fontSize >= 13,
        ),
        "Price inputs must remain readable and usable on desktop/tablet",
      );
      const priceSearch = prices.locator('input[type="search"]');
      await priceSearch.focus();
      await page.keyboard.press("Tab");
      assert.equal(
        await page.evaluate(() =>
          Boolean(document.activeElement?.closest(".channel-price__tabs")),
        ),
        true,
      );
      await priceSearch.fill("Guaraná");
      await prices
        .getByText("Prato da Brasa", { exact: true })
        .waitFor({ state: "hidden" });
      assert.equal(
        await prices.locator(".channel-price__table tbody tr").count(),
        1,
      );
      await priceSearch.fill("");
      await prices.getByText("Prato da Brasa", { exact: true }).waitFor();
      await capture("catalog");
      await prices.evaluate((node) =>
        node.scrollIntoView({ block: "start", behavior: "auto" }),
      );
      await capture("catalog-prices");
      await area("reviews");
      const live = page.locator(".channel-reviews-live");
      await live.waitFor();
      const mirror = page.locator(
        ".channel-reviews:not(.channel-reviews-live)",
      );
      await mirror
        .getByText("A equipe cuidou de cada detalhe. Vamos pedir de novo!", {
          exact: true,
        })
        .waitFor();
      await mirror
        .locator(".channel-review-summary:not(.is-unavailable)")
        .waitFor();
      assert.equal(
        await mirror.locator(".channel-review-list > li").count(),
        1,
      );
      await live
        .locator("form")
        .first()
        .locator('button[type="submit"]')
        .click();
      await live
        .getByText(
          "A comida chegou quentinha e o atendimento foi muito atencioso.",
          { exact: true },
        )
        .waitFor();
      await capture("reviews");
      await live
        .getByRole("button", { name: "Ler detalhe no iFood", exact: true })
        .click();
      await live.getByText("Qualidade da comida", { exact: true }).waitFor();
      await capture("review-detail");
      const lookup = live.locator(".channel-review-lookup-disclosure");
      await lookup.locator("summary").click();
      await lookup.locator('input[type="text"]').fill("review-quality-1");
      await lookup.locator('button[type="submit"]').click();
      await lookup
        .getByText(
          "A comida chegou quentinha e o atendimento foi muito atencioso.",
          { exact: true },
        )
        .waitFor();
      await capture("review-lookup");
      await lookup.locator("summary").click();
      await mirror.evaluate((node) =>
        node.scrollIntoView({ block: "start", behavior: "auto" }),
      );
      await capture("review-mirror");
      await area("settings");
      const authority = page.locator(".integration-authority");
      await authority
        .getByText("Padrão: modo espelho", { exact: true })
        .waitFor();
      assert.equal(
        await authority
          .locator('input[type="radio"][value="CONTROL_PLANE_READ"]')
          .isChecked(),
        true,
      );
      assert.equal(
        await authority
          .locator(".integration-authority-effects li.is-off")
          .count(),
        6,
      );
      assert.equal(
        await authority
          .locator(".integration-authority-effects li.is-on")
          .count(),
        0,
      );
      assert.equal(
        await authority
          .locator(".integration-authority-actions button")
          .isDisabled(),
        true,
      );
      await authority.evaluate((node) =>
        node.scrollIntoView({ block: "start", behavior: "auto" }),
      );
      await capture("connection-authority");
      await area("store");
      if (savedDraft) assert.equal(await hours.inputValue(), "10:30");
      entry.assertions.push(
        "Keyboard navigation reaches each MRC area; synthetic merchant and live review data remain readable.",
        "The review ID disclosure opens, performs a read-only lookup and can be closed again.",
      );
      if (savedDraft)
        entry.assertions.push(
          "Legacy area navigation preserves the unsaved opening-hours draft.",
        );
      await assertRuntime();
      entry.status = "passed";
    } catch (error) {
      entry.status = "failed";
      entry.failure = String(error);
      await capture("failure").catch(() => {});
      entry.requests = await page
        .evaluate(() => window.__ifoodUxRequests)
        .catch(() => []);
    } finally {
      await context.close();
      console.log(
        JSON.stringify({
          variant: variant.name,
          status: entry.status,
          failure: entry.failure,
        }),
      );
    }
  }
} finally {
  await browser?.close();
  await stopPreview(server);
  report.completedAt = new Date().toISOString();
  report.distUnchanged = (await directorySha256(dist)) === report.distSha256;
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
