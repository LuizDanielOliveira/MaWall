/** Local browser evidence for menu, stock and the operations queue.
 * Uses the real production bundle with isolated API fixtures, never a live tenant.
 * WORKSPACE_PLAYWRIGHT_PATH may point at an installed Playwright package.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  authenticatedQualityFixtureScript,
  availablePort,
  startCompressedPreview,
  stopPreview,
} from "./check-web-browser-quality.mjs";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require(
    process.env.WORKSPACE_PLAYWRIGHT_PATH || "playwright",
  ));
} catch (cause) {
  throw new Error(
    "Playwright is required. Install it in your development environment or set WORKSPACE_PLAYWRIGHT_PATH to an installed Playwright package.",
    { cause },
  );
}
const output = resolve(
  process.env.WORKSPACE_UI_OUTPUT ||
    "artifacts/menu-browser-quality/workspaces",
);
const routeFilter = process.env.WORKSPACE_UI_ROUTE;
const viewports = [
  [1366, 768],
  [900, 600],
  [768, 1024],
  [1920, 1080],
  [390, 844],
];
const routes = {
  menu: "section.mw",
  inventory: ".inventory-workbench",
  alerts: ".atw-workbench",
};

function workspaceFixtures(theme) {
  localStorage.setItem("ros-theme", theme);
  sessionStorage.setItem("ros-quality-audit", "realtime-off");
  const now = new Date().toISOString();
  const common = {
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    createdAt: now,
    updatedAt: now,
    isActive: true,
  };
  const categories = Array.from({ length: 32 }, (_, i) => ({
    ...common,
    id: `cat-${i}`,
    name: `${String(i + 1).padStart(2, "0")} · ${["Pratos da casa", "Bebidas artesanais", "Sobremesas", "Entradas para compartilhar"][i % 4]}`,
    description: "Seleção do turno",
    sortOrder: i,
  }));
  const station = {
    ...common,
    id: "station-kitchen",
    name: "Cozinha principal",
    type: "KITCHEN",
  };
  const products = Array.from({ length: 136 }, (_, i) => ({
    ...common,
    id: `product-${i}`,
    name: `${String(i + 1).padStart(3, "0")} · ${["Risoto de cogumelos frescos", "Peixe grelhado com legumes", "Limonada de frutas da estação", "Tiramisù da casa"][i % 4]}`,
    description: "Preparo da casa com ingredientes selecionados",
    categoryId: categories[i % categories.length].id,
    category: categories[i % categories.length],
    kitchenStationId: station.id,
    kitchenStation: station,
    type: "SIMPLE",
    sku: `MENU-${i}`,
    priceCents: 4890 + i * 10,
    costCents: 1500,
    effectiveCostCents: 1500,
    costSource: "MANUAL",
    preparationTimeMinutes: 20,
    imageUrl: null,
    galleryImageUrls: [],
    videoUrl: null,
    isAvailable: i % 12 !== 0,
    sortOrder: i,
    modifierGroups: [],
  }));
  const ingredients = Array.from({ length: 257 }, (_, i) => ({
    ...common,
    id: `ingredient-${i}`,
    name: `${String(i + 1).padStart(3, "0")} · ${["Arroz arbóreo", "Cogumelo fresco", "Azeite extravirgem", "Açúcar refinado", "Leite integral"][i % 5]}`,
    unit: i % 4 === 0 ? "L" : "KG",
    currentStock: i % 11 === 0 ? 0 : i % 5 === 0 ? 2 : 25,
    minimumStock: 5,
    averageCostCents: 1700,
    stockValueCents: 42500,
    stockStatus: i % 11 === 0 ? "OUT" : i % 5 === 0 ? "LOW" : "OK",
    _count: { recipeItems: 3, stockMovements: 10 },
  }));
  const supplier = {
    ...common,
    id: "supplier-1",
    name: "Distribuidora Serra Verde",
    phone: "11999990000",
    email: "compras@example.test",
    document: null,
    notes: "Entrega às terças e sextas",
  };
  const purchases = [
    {
      ...common,
      id: "purchase-1",
      supplierId: supplier.id,
      supplier,
      status: "ORDERED",
      totalCents: 17000,
      notes: "Reposição de insumos do turno",
      orderedAt: now,
      receivedAt: null,
      items: [
        {
          id: "purchase-item-1",
          ingredientId: ingredients[0].id,
          ingredient: ingredients[0],
          quantity: 10,
          receivedQuantity: 0,
          unitCostCents: 1700,
          totalCents: 17000,
        },
      ],
    },
  ];
  const alerts = Array.from({ length: 93 }, (_, i) => ({
    id: `alert-${i}`,
    severity: i < 4 ? "CRITICAL" : i < 60 ? "WARNING" : "INFO",
    status: "OPEN",
    type: `WORKSPACE_SCENARIO_${i}`,
    title: `${String(i + 1).padStart(3, "0")} · ${["Estoque precisa de reposição", "Pedido aguarda revisão", "Atendimento acima do prazo"][i % 3]}`,
    message:
      "Verifique a evidência atual e encaminhe a ocorrência ao responsável pelo turno.",
    entity: "Ingredient",
    entityId: ingredients[i].id,
    metadata: {
      ingredient: ingredients[i].name,
      currentStock: 2,
      minimumStock: 5,
    },
    module: i % 3 === 0 ? "INVENTORY" : "SYSTEM",
    target: {
      section: "inventory",
      entity: "Ingredient",
      entityId: ingredients[i].id,
      label: "Abrir insumo",
    },
    createdAt: new Date(Date.now() - (i + 1) * 60000).toISOString(),
    assignedTo: null,
    assignedAt: null,
    acknowledgedAt: null,
    acknowledgedBy: null,
    resolvedAt: null,
    resolvedReason: null,
    snoozedUntil: null,
    note: null,
  }));
  const state = {
    calls: [],
    failWrites: false,
    products,
    categories,
    ingredients,
    alerts,
    purchases,
  };
  globalThis.__workspaceQuality = state;
  const original = fetch;
  const json = (value, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  const paged = (rows, url) => {
    const page = Number(url.searchParams.get("page") || 1),
      limit = Number(url.searchParams.get("limit") || 50);
    return {
      data: rows.slice((page - 1) * limit, page * limit),
      page,
      limit,
      total: rows.length,
    };
  };
  globalThis.fetch = (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.href,
    );
    const path = url.pathname,
      method = (init.method || "GET").toUpperCase();
    if (!path.startsWith("/api/")) return original(input, init);
    state.calls.push({ path, method, query: url.search, body: init.body });
    const owns =
      /^\/api\/(categories|products|ingredients|stock-movements|suppliers|purchase-orders|operational-alerts|kitchen-stations)(\/|$)/.test(
        path,
      );
    if (owns && method !== "GET") {
      if (state.failWrites)
        return json(
          { message: "Falha simulada: rascunho deve permanecer." },
          409,
        );
      const body = init.body ? JSON.parse(init.body) : {};
      if (path === "/api/categories") {
        const row = {
          ...categories[0],
          ...body,
          id: `cat-created-${categories.length}`,
        };
        categories.push(row);
        return json(row);
      }
      if (path === "/api/ingredients") {
        const row = {
          ...ingredients[0],
          ...body,
          id: `ingredient-created-${ingredients.length}`,
        };
        ingredients.push(row);
        return json(row);
      }
      if (/^\/api\/ingredients\/[^/]+$/.test(path)) {
        const row = ingredients.find(
          (row) => row.id === path.split("/").at(-1),
        );
        Object.assign(row, body);
        return json(row);
      }
      if (/purchase-orders\/.+\/receive$/.test(path)) {
        purchases[0].status = "RECEIVED";
        return json(purchases[0]);
      }
      if (/operational-alerts\/.+\/note$/.test(path)) {
        const row = alerts.find((row) => row.id === path.split("/")[3]);
        row.note = body.note;
        return json(row);
      }
      return json(body);
    }
    if (path === "/api/categories") return json(categories);
    if (path === "/api/products") return json(products);
    if (path === "/api/kitchen-stations") return json([station]);
    if (path === "/api/ingredients")
      return json(
        paged(
          ingredients.filter(
            (row) =>
              !url.searchParams.get("search") ||
              row.name
                .toLowerCase()
                .includes(url.searchParams.get("search").toLowerCase()),
          ),
          url,
        ),
      );
    if (/^\/api\/ingredients\/[^/]+$/.test(path)) {
      const row = ingredients.find((row) => row.id === path.split("/").at(-1));
      return json({
        ...row,
        stockMovements: [],
        wasteRecords: [],
        recipeItems: [],
      });
    }
    if (path === "/api/stock-movements") return json(paged([], url));
    if (path === "/api/suppliers") return json([supplier]);
    if (path === "/api/purchase-orders") return json(purchases);
    if (path === "/api/operational-alerts")
      return json(url.searchParams.get("status") === "RESOLVED" ? [] : alerts);
    if (path === "/api/operational-alerts/assignable-users")
      return json([{ id: "quality-user", name: "Operador do turno" }]);
    if (/^\/api\/operational-alerts\/[^/]+\/context$/.test(path)) {
      const row = alerts.find((row) => row.id === path.split("/")[3]);
      return json({
        alert: row,
        conditionActive: true,
        target: row.target,
        message: "Conferir evidências antes de concluir",
        details: { ...row.metadata, updatedAt: now, supplier: supplier.name },
      });
    }
    if (/^\/api\/products\/[^/]+\/recipe$/.test(path)) {
      const product = products.find((row) => row.id === path.split("/")[3]);
      return json({
        product,
        recipe: {
          id: `recipe-${product.id}`,
          productId: product.id,
          items: [
            {
              id: "recipe-item-1",
              ingredientId: ingredients[0].id,
              ingredient: ingredients[0],
              quantity: 0.2,
              lineCostCents: 340,
            },
          ],
          instructions: "Respeitar o preparo da casa",
          createdAt: now,
          updatedAt: now,
        },
        recipeCostCents: 340,
        effectiveCostCents: 340,
        costKnown: true,
        marginCents: 4550,
        marginPercent: 93,
      });
    }
    if (/^\/api\/products\/[^/]+\/modifier-groups$/.test(path)) return json([]);
    if (/^\/api\/products\/[^/]+$/.test(path))
      return json(products.find((row) => row.id === path.split("/").at(-1)));
    return original(input, init);
  };
}

async function geometry(page, selector) {
  return page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      height: rect.height,
      width: rect.width,
      viewportHeight: innerHeight,
      viewportWidth: innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight,
    };
  });
}

async function main() {
  await mkdir(output, { recursive: true });
  const port = await availablePort();
  const server = await startCompressedPreview(port);
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH ||
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--disable-dev-shm-usage"],
  });
  const report = {
    at: new Date().toISOString(),
    scope:
      "Real Chromium, production UI, local authenticated API fixtures; no production or hardware claims",
    cases: [],
  };
  try {
    for (const theme of ["light", "dark"])
      for (const [width, height] of viewports)
        for (const [route, selector] of Object.entries(routes)) {
          if (routeFilter && route !== routeFilter) continue;
          const name = `${route}-${theme}-${width}x${height}`;
          const context = await browser.newContext({
            viewport: { width, height },
            colorScheme: theme,
            reducedMotion: "reduce",
            serviceWorkers: "block",
          });
          await context.addInitScript({
            content: `${authenticatedQualityFixtureScript()}\n(${workspaceFixtures.toString()})(${JSON.stringify(theme)});`,
          });
          const page = await context.newPage();
          const result = { name, errors: [], screenshots: [] };
          page.on("pageerror", (error) => result.errors.push(error.message));
          const capture = async (label) => {
            const file = resolve(output, `${name}-${label}.png`);
            await page.screenshot({ path: file });
            result.screenshots.push(file);
            if (label !== "failure") {
              const header = await page.evaluate(() => {
                const dialogs = [
                  ...document.querySelectorAll('[role="dialog"]'),
                ].filter(
                  (element) =>
                    element.getClientRects().length &&
                    !element.closest("[hidden], [inert]"),
                );
                const dialog = dialogs.at(-1),
                  button = dialog?.querySelector(":scope > header button");
                if (!button) return null;
                const rect = button.getBoundingClientRect();
                const hit = document.elementFromPoint(
                  rect.x + rect.width / 2,
                  rect.y + rect.height / 2,
                );
                return {
                  visible:
                    rect.y >= 0 &&
                    rect.bottom <= innerHeight &&
                    Boolean(hit && button.contains(hit)),
                  title: dialog.querySelector("header")?.textContent,
                };
              });
              if (header)
                assert.ok(
                  header.visible,
                  `dialog close control covered: ${header.title}`,
                );
            }
          };
          try {
            await page.goto(`http://127.0.0.1:${port}/app/${route}`, {
              waitUntil: "domcontentloaded",
            });
            await page
              .locator(width < 768 ? ".ros-screen-gate" : selector)
              .waitFor({ timeout: 45000 });
            await page.evaluate(() => document.fonts.ready);
            await page.waitForTimeout(350);
            result.geometry = await geometry(
              page,
              width < 768 ? ".ros-screen-gate" : selector,
            );
            assert.ok(
              result.geometry.documentWidth <= width + 1,
              "document overflows horizontally",
            );
            if (width >= 768)
              assert.ok(
                result.geometry.bottom <= height + 2,
                "workspace extends below viewport",
              );
            await capture("overview");
            if (width >= 768) {
              if (route === "alerts") await alertsFlow(page, capture, result);
              if (route === "inventory")
                await inventoryFlow(page, capture, result);
              if (route === "menu") await menuFlow(page, capture, result);
            }
            result.passed = result.errors.length === 0;
          } catch (error) {
            result.passed = false;
            result.failure = error.message;
            await capture("failure").catch(() => {});
          } finally {
            await context.close();
          }
          report.cases.push(result);
          console.log(
            `${result.passed ? "PASS" : "FAIL"} ${name}${result.failure ? `: ${result.failure}` : ""}`,
          );
          await writeFile(
            resolve(output, "report.json"),
            JSON.stringify(report, null, 2),
          );
        }
  } finally {
    await browser.close();
    await stopPreview(server);
  }
  if (report.cases.some((row) => !row.passed)) process.exitCode = 1;
}

async function alertsFlow(page, capture, result) {
  await page.locator(".atw-card").first().waitFor();
  await page.locator(".atw-filters-trigger").click();
  await page.locator(".atw-filters-layer").waitFor();
  assert.equal(
    await page.locator(".atw-filters-layer .atw-filter-group").count(),
    4,
  );
  await capture("filters");
  await page.locator(".atw-filters-layer > header button").click();
  const row = page.locator(".atw-card").first();
  await row.click();
  await page.locator(".atw-note-add").click();
  const field = page.locator(".atw-note-edit textarea");
  await field.fill("Observação preservada após falha de rede");
  await page.evaluate(() => {
    globalThis.__workspaceQuality.failWrites = true;
  });
  await page.locator(".atw-note-actions button").last().click();
  await page.locator(".atw-action-error").waitFor();
  assert.equal(
    await field.inputValue(),
    "Observação preservada após falha de rede",
  );
  assert.equal(
    await page
      .locator(".atw-note-actions button")
      .last()
      .evaluate((button) => {
        const rect = button.getBoundingClientRect(),
          panel = button.closest(".atw-ctx").getBoundingClientRect();
        return (
          rect.bottom <= Math.min(panel.bottom, innerHeight) + 1 &&
          rect.top >= panel.top &&
          button.contains(
            document.elementFromPoint(
              rect.x + rect.width / 2,
              rect.y + rect.height / 2,
            ),
          )
        );
      }),
    true,
    "note save action must remain visible after an error",
  );
  await capture("note-error");
  await page.locator(".atw-note-actions button").first().click();
  await page.locator(".atw-discard-layer").waitFor();
  await page
    .locator(".atw-discard-layer .atw-layer-actions button")
    .first()
    .click();
  assert.equal(
    await field.inputValue(),
    "Observação preservada após falha de rede",
  );
  await page.locator(".atw-note-actions button").first().click();
  await page
    .locator(".atw-discard-layer .atw-layer-actions button")
    .last()
    .click();
  await page.locator(".atw-note-edit").waitFor({ state: "detached" });
  if (await page.locator(".atw-detail-layer").count()) {
    await page.locator(".atw-detail-layer > header button").click();
    assert.equal(
      await row.evaluate((element) => element === document.activeElement),
      true,
    );
  }
  result.flow =
    "filters, full detail, note failure, preserve/discard, return focus";
}

async function inventoryFlow(page, capture, result) {
  // A tela de estoque cabe inteira: pagina em vez de rolar (regra do dono).
  const overflow = await page.evaluate(() => {
    const root = document.querySelector(".inventory-workbench");
    return root ? root.scrollHeight - root.clientHeight : 0;
  });
  assert.ok(overflow <= 1, `inventory workbench overflows by ${overflow}px`);
  const create = page.locator(".inventory-toolbar button.is-primary");
  await create.click();
  const dialog = page.locator(".inventory-dialog:not(.inventory-layer)");
  await dialog.waitFor();
  const name = dialog.locator("input").first();
  await name.fill("Novo insumo de qualidade");
  await page.evaluate(() => {
    globalThis.__workspaceQuality.failWrites = true;
  });
  await dialog.locator('button[type="submit"]').click();
  await dialog.locator('[role="alert"]').waitFor();
  assert.equal(await name.inputValue(), "Novo insumo de qualidade");
  await capture("ingredient-error");
  await page.evaluate(() => {
    globalThis.__workspaceQuality.failWrites = false;
  });
  await dialog.locator('button[type="submit"]').click();
  await dialog.waitFor({ state: "detached" });
  await page.locator(".inventory-search input").first().fill("257");
  await page.locator(".inventory-row-open").first().waitFor();
  assert.ok(
    (await page.locator(".inventory-row-open").first().innerText()).includes(
      "257",
    ),
  );
  await page.locator(".inventory-row-open").first().click();
  await page.locator(".inventory-detail header button").click();
  await dialog.waitFor();
  await dialog.locator("input").first().fill("Insumo editado e preservado");
  await capture("ingredient-edit");
  await dialog.locator('button[type="submit"]').click();
  await dialog.waitFor({ state: "detached" });
  if (await page.locator(".inventory-detail-layer").count())
    await page.locator(".inventory-detail-layer > header button").click();
  await page
    .locator(".inventory-tabs button")
    .filter({ hasText: "Compras" })
    .click();
  await page
    .locator(".inv-po-actions button")
    .filter({ hasText: "Receber" })
    .click();
  await page.locator(".inventory-receive-review").waitFor();
  await capture("purchase-confirm");
  await page
    .locator(".inventory-receive-review")
    .getByRole("button", { name: /Confirmar/ })
    .click();
  await page
    .locator(".inventory-receive-review")
    .waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(
      () =>
        globalThis.__workspaceQuality.calls.filter((call) =>
          call.path.endsWith("/receive"),
        ).length,
    ),
    1,
  );
  result.flow =
    "create retry, find ingredient beyond page 200, edit, receive confirmation";
}

async function menuFlow(page, capture, result) {
  await page
    .locator(".mw-head__actions")
    .getByRole("button", { name: /categoria/i })
    .click();
  const category = page.locator(".menu-form-panel");
  await category.waitFor();
  await category.locator("input").first().fill("Categoria em revisão");
  await capture("category-editor");
  await category.locator("header button").click();
  await page.locator(".mw-discard").waitFor();
  await page.getByRole("button", { name: /^Descartar/ }).click();
  await page.locator(".mw-head__actions .is-primary").click();
  const editor = page.locator(".mw-product-editor");
  await editor.waitFor();
  await editor
    .locator(".menu-product-form input")
    .first()
    .fill("Produto novo em revisão");
  await capture("product-editor");
  await editor.locator("header button").click();
  await page.getByRole("button", { name: /^Descartar/ }).click();
  await page.locator(".mw-product-row, .mw-row").first().click();
  await page
    .locator(".mw-inspector")
    .getByRole("button", { name: /Editar/ })
    .first()
    .click();
  await editor.waitFor();
  await editor.getByRole("tab", { name: /Composição/ }).click();
  await page.locator(".recipe-edit-button").click();
  const quantity = page.locator(".recipe-editor-row input").first();
  await quantity.fill("0,75");
  assert.equal(
    await page
      .locator(".recipe-editor-actions button")
      .last()
      .evaluate((button) => {
        const rect = button.getBoundingClientRect(),
          panel = button.closest(".menu-form-panel").getBoundingClientRect();
        return (
          rect.bottom <= Math.min(panel.bottom, innerHeight) + 1 &&
          button.contains(
            document.elementFromPoint(
              rect.x + rect.width / 2,
              rect.y + rect.height / 2,
            ),
          )
        );
      }),
    true,
    "recipe save must remain fully visible in the editor",
  );
  await capture("recipe-draft");
  await editor.locator("header button").click();
  await page.getByRole("button", { name: /Continuar editando|Manter/ }).click();
  assert.equal(await quantity.inputValue(), "0,75");
  result.flow =
    "top create category/product, explicit discard, persisted recipe nested guard";
}

await main();
