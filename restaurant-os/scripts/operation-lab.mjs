import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { authenticatedQualityFixtureScript } from "./check-web-browser-quality.mjs";
import {
  deterministicEnvironmentSource,
  JOURNEYS,
  MENU_FIXTURE,
  publicLinkRules,
  STORE_FIXTURE,
  storeFixtureForJourney,
} from "./check-menu-browser-quality.mjs";
import { courierCaptureCases, tokenOf } from "./capture-courier-portal.mjs";
import {
  anonymousAttempt,
  LAB_EPOCH,
  LAB_SCENARIOS,
  labSeed,
  SyntheticReceiptLedger,
} from "./lib/operation-lab.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const hash = (value) => createHash("sha256").update(value).digest("hex");
const json = (body, status = 200) => ({ body, status });

async function serveBuilt(directory, courier = false) {
  const absolute = resolve(directory);
  await stat(resolve(absolute, "index.html"));
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      // This server has no upstream/proxy and never serves API routes.
      if (request.method !== "GET" || /\/(?:api|public)\//.test(url.pathname)) {
        response.writeHead(403).end();
        return;
      }
      let file = resolve(absolute, `.${decodeURIComponent(url.pathname)}`);
      if (!file.startsWith(`${absolute}${sep}`)) {
        response.writeHead(403).end();
        return;
      }
      try {
        if (!(await stat(file)).isFile()) throw new Error("SPA");
      } catch {
        if (extname(url.pathname)) {
          response.writeHead(404).end();
          return;
        }
        file = resolve(absolute, courier ? "courier.html" : "index.html");
      }
      const mime =
        {
          ".html": "text/html",
          ".js": "text/javascript",
          ".mjs": "text/javascript",
          ".css": "text/css",
          ".json": "application/json",
          ".svg": "image/svg+xml",
          ".webp": "image/webp",
          ".png": "image/png",
          ".woff2": "font/woff2",
          ".woff": "font/woff",
          ".mp4": "video/mp4",
        }[extname(file)] || "application/octet-stream";
      response.writeHead(200, {
        "Content-Type": mime,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'self' data: blob:; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'none'; form-action 'none'; base-uri 'self'",
        "Permissions-Policy":
          "geolocation=(), microphone=(), camera=(), payment=()",
      });
      const content = await readFile(file);
      // The laboratory adds a labelled control panel. Replace only the HTML
      // meta policy in this response; disk artifacts and product policy stay intact.
      response.end(
        extname(file) === ".html"
          ? content
              .toString("utf8")
              .replace(
                /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/gi,
                "",
              )
          : content,
      );
    } catch {
      response.writeHead(500).end();
    }
  });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((res) => {
        server.closeAllConnections();
        server.close(res);
      }),
  };
}

async function buildDigest(directory) {
  const rows = [];
  async function walk(path = "") {
    for (const item of await readdir(resolve(directory, path), {
      withFileTypes: true,
    })) {
      const name = `${path}${item.name}`;
      if (item.isDirectory()) await walk(`${name}/`);
      else
        rows.push({
          path: name,
          sha256: hash(await readFile(resolve(directory, name))),
        });
    }
  }
  await walk();
  return {
    files: rows.length,
    sha256: hash(
      JSON.stringify(rows.sort((a, b) => a.path.localeCompare(b.path))),
    ),
  };
}

function fixtureSource(scenario, config) {
  const initial =
    scenario === "admin"
      ? authenticatedQualityFixtureScript()
      : deterministicEnvironmentSource({
          epoch: LAB_EPOCH,
          slug: "quality-storefront",
          store:
            scenario === "checkout"
              ? storeFixtureForJourney(
                  JOURNEYS.find((j) => j.id === "pix-online"),
                )
              : STORE_FIXTURE,
          menu: MENU_FIXTURE,
          seededCart: scenario === "checkout" ? 1 : null,
          tracking: { awaitingPayment: true, paymentStatus: "PENDING" },
        });
  return `${initial}\n;(${browserLaboratory.toString()})(${JSON.stringify({ ...config, scenario, task: LAB_SCENARIOS[scenario].task, epoch: LAB_EPOCH })});`;
}

/** Executed before the built product's scripts, only inside an ephemeral browser. */
function browserLaboratory(config) {
  let randomState = [...config.seed].reduce(
    (v, c) => (Math.imul(v, 31) + c.charCodeAt(0)) >>> 0,
    1,
  );
  Math.random = () => {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 4294967296;
  };
  let uuid = 0;
  Object.defineProperty(crypto, "randomUUID", {
    value: () =>
      `00000000-0000-4000-8000-${(++uuid).toString(16).padStart(12, "0")}`,
  });
  if (config.scenario === "admin") {
    const NativeDate = Date;
    globalThis.Date = class extends NativeDate {
      constructor(...args) {
        super(...(args.length ? args : [config.epoch]));
      }
      static now() {
        return NativeDate.parse(config.epoch);
      }
    };
  }
  const fixtureFetch = fetch.bind(globalThis);
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.href,
    );
    const method = String(init.method || input.method || "GET").toUpperCase();
    const headers = new Headers(init.headers || input.headers);
    let body = typeof init.body === "string" ? init.body : null;
    if (!body && input instanceof Request && !["GET", "HEAD"].includes(method))
      body = await input.clone().text();
    if (url.origin !== location.origin)
      throw new TypeError("External network disabled by operation laboratory");
    const adminProducts =
      config.scenario === "admin" &&
      url.pathname === "/api/products" &&
      method === "GET";
    const adminWrite =
      config.scenario === "admin" &&
      /^\/api\/products\/[^/]+\/availability$/.test(url.pathname);
    const orders =
      config.scenario === "checkout" &&
      url.pathname.includes("/public/v1/") &&
      url.pathname.endsWith("/orders") &&
      method === "POST";
    const courier =
      config.scenario === "courier" && url.pathname.includes("/public/v1/run/");
    if (adminProducts) {
      const response = await fixtureFetch(input, init);
      const products = await response.json();
      const state = await window.__labBackend({ type: "products" });
      return new Response(
        JSON.stringify(
          products.map((p) => ({
            ...p,
            isAvailable: state[p.id] ?? p.isAvailable,
          })),
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (adminWrite || orders || courier) {
      const reply = await window.__labBackend({
        type: "request",
        path: url.pathname,
        method,
        body,
        key: headers.get("idempotency-key"),
      });
      if (reply.drop)
        throw new TypeError("Synthetic response lost AFTER server receipt");
      if (orders && reply.body?.totalCents)
        window.__menuGate.lastTotalCents = reply.body.totalCents;
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "Content-Type": "application/json" },
      });
    }
    return fixtureFetch(input, init);
  };
  const install = () => {
    const host = document.createElement("aside");
    host.id = "operation-lab";
    host.style.cssText =
      "position:fixed;top:0;left:0;right:0;z-index:2147483647;pointer-events:none";
    const shadow = host.attachShadow({ mode: "open" });
    const element = (tag, text) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const style = element(
      "style",
      ":host{font:13px/1.4 system-ui;color:#fff}*{box-sizing:border-box}header{background:#622800;padding:6px 12px;pointer-events:auto;display:flex;gap:12px;align-items:center}button,select{font:inherit;min-height:30px}details{position:absolute;top:40px;left:8px;pointer-events:auto;background:#19232d;border:1px solid white;border-radius:8px;padding:8px;max-width:min(380px,96vw);max-height:70vh;overflow:auto}summary{cursor:pointer}label{display:block;margin:8px 0}p{margin:6px 0}button{margin:3px}output{display:block}",
    );
    const header = element("header");
    header.append(
      element("strong", "LABORATÓRIO SINTÉTICO · sem pagamento real"),
      element("span", config.scenario),
    );
    const details = element("details");
    const task = element("p", config.task);
    task.id = "task";
    details.append(
      element("summary", "Roteiro e caderno voluntário"),
      task,
      element(
        "p",
        "Use somente dados fictícios. Nada é gravado automaticamente. Sem nome, áudio, tela, valores digitados ou histórico de requisições. O caderno contém contagens, tempo e respostas escolhidas abaixo.",
      ),
    );
    const consentLabel = element("label");
    const consent = element("input");
    consent.id = "consent";
    consent.type = "checkbox";
    consentLabel.append(
      consent,
      document.createTextNode(
        " Consinto em registrar esta tentativa anônima com dados sintéticos.",
      ),
    );
    details.append(consentLabel);
    const select = (id, label, options) => {
      const container = element("label", `${label} `);
      const control = element("select");
      control.id = id;
      for (const [value, text] of options) {
        const option = element("option", text);
        option.value = value;
        control.append(option);
      }
      container.append(control);
      details.append(container);
    };
    const button = (id, text, disabled = false) => {
      const control = element("button", text);
      control.id = id;
      control.type = "button";
      control.disabled = disabled;
      details.append(control);
    };
    select("at", "Leitor/tecnologia assistiva", [
      ["not-reported", "Não informado"],
      ["none", "Nenhum"],
      ["screen-reader", "Leitor de tela"],
      ["other", "Outro"],
    ]);
    button("start", "Iniciar tentativa consentida");
    button("stop", "Encerrar tentativa", true);
    button("discard", "Descartar");
    select("outcome", "Resultado", [
      ["incomplete", "Incompleta"],
      ["completed", "Concluída"],
      ["abandoned", "Abandonada"],
    ]);
    select("help", "Ajuda", [
      ["none", "Sem ajuda"],
      ["facilitator", "Facilitador"],
      ["instructions", "Instrução adicional"],
    ]);
    select("recovery", "Recuperação", [
      ["not-attempted", "Não tentada"],
      ["completed", "Concluída"],
      ["incomplete", "Incompleta"],
    ]);
    button("wrong", "Marcar acionamento incorreto (+1)");
    button("export", "Salvar JSON anônimo nesta máquina", true);
    const output = element("output", "Sem registro iniciado.");
    output.id = "status";
    output.setAttribute("aria-live", "polite");
    details.append(output, element("hr"));
    button("restore", "Restaurar permissão sintética (catálogo)");
    button("clock", "Avançar relógio sintético 5 s");
    details.append(
      element(
        "p",
        "Para repetir, feche e reabra o laboratório com a mesma seed. Tempo da tentativa usa relógio monotônico real; domínio usa relógio fixo.",
      ),
    );
    shadow.append(style, header, details);
    document.documentElement.append(host);
    // Preserve the permanent label without covering the real product's controls.
    document.documentElement.style.scrollPaddingTop = "44px";
    document.body.style.paddingTop = "44px";
    const get = (id) => shadow.getElementById(id);
    let attempt = null;
    const status = (text) => {
      get("status").textContent = text;
    };
    const clear = () => {
      attempt = null;
      get("stop").disabled = true;
      get("export").disabled = true;
      status("Registro descartado. Nada salvo.");
    };
    const count = (event) => {
      if (!attempt || attempt.completed || event.composedPath().includes(host))
        return;
      if (event.type === "click") attempt.clicks++;
      else attempt.keys++;
    };
    document.addEventListener("click", count, true);
    document.addEventListener("keydown", count, true);
    get("consent").addEventListener("change", () => {
      if (!get("consent").checked) clear();
    });
    get("start").onclick = () => {
      if (!get("consent").checked) {
        status("Marque o consentimento antes de iniciar; nada foi registrado.");
        return;
      }
      attempt = {
        consent: true,
        completed: false,
        started: performance.now(),
        durationMs: 0,
        clicks: 0,
        keys: 0,
        wrongActivations: 0,
      };
      get("stop").disabled = false;
      get("export").disabled = true;
      status("Tentativa em memória. Salvar exige Encerrar e Salvar JSON.");
    };
    get("stop").onclick = () => {
      if (!attempt) return;
      attempt.completed = true;
      attempt.durationMs = Math.round(performance.now() - attempt.started);
      get("stop").disabled = true;
      get("export").disabled = false;
      status("Encerrada em memória. Revise respostas e salve, ou descarte.");
    };
    get("discard").onclick = clear;
    get("wrong").onclick = () => {
      if (attempt) {
        attempt.wrongActivations++;
        status(
          `Acionamentos incorretos informados: ${attempt.wrongActivations}`,
        );
      }
    };
    get("export").onclick = async () => {
      if (!attempt?.completed || !get("consent").checked) return;
      const reply = await window.__labExport({
        ...attempt,
        outcome: get("outcome").value,
        help: get("help").value,
        recovery: get("recovery").value,
        assistiveTechnology: get("at").value,
      });
      status(`JSON salvo explicitamente: ${reply}`);
      get("export").disabled = true;
    };
    get("restore").hidden = config.scenario !== "admin";
    get("restore").onclick = async () => {
      await window.__labBackend({ type: "restore-permission" });
      status("Permissão de teste restaurada. Repita a ação no produto.");
    };
    get("clock").onclick = () => {
      window.__menuGate?.advanceClock?.(5000);
      status("Relógio sintético avançou 5 s.");
    };
    window.__operationLab = {
      notebookState: () =>
        attempt
          ? {
              active: !attempt.completed,
              completed: attempt.completed,
              clicks: attempt.clicks,
              keys: attempt.keys,
            }
          : null,
    };
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", install, { once: true });
  else install();
}

async function createBackend(scenario) {
  const ledger = new SyntheticReceiptLedger();
  const availability = Object.fromEntries(
    [1, 2, 3].map((n) => [`quality-product-${n}`, false]),
  );
  let denied = true;
  let arrivalView;
  if (scenario === "courier") {
    const fixture = JSON.parse(
      await readFile(
        resolve(root, "apps/menu/src/courier/fixtures/run.json"),
        "utf8",
      ),
    );
    arrivalView = courierCaptureCases
      .find((c) => c.id === "ajustes-v4")
      .view(fixture);
    arrivalView.serverNow = LAB_EPOCH;
    arrivalView.courier.name = "Entregador sintético";
    arrivalView.branch.name = "Loja de teste";
    arrivalView.branch.phone = null;
    arrivalView.history = [];
    for (const stop of arrivalView.run.stops) {
      stop.customerName = "Cliente sintético";
      stop.phone = null;
      stop.address = "Endereço fictício do laboratório";
      stop.neighborhood = "Bairro sintético";
    }
  }
  const state = {
    ledger,
    availability,
    permissionDenials: 0,
    restores: 0,
    rejectedMutations: 0,
  };
  state.handle = (request) => {
    if (request.type === "products") return availability;
    if (request.type === "restore-permission" && scenario === "admin") {
      denied = false;
      state.restores++;
      return { ok: true };
    }
    const { path, method, body } = request;
    if (scenario === "admin" && method === "PATCH") {
      const id = path.split("/")[3];
      if (!(id in availability))
        return json({ message: "Fixture not found" }, 404);
      if (id === "quality-product-1" && denied) {
        state.permissionDenials++;
        return json(
          {
            message:
              "Permissão sintética revogada; restaure pelo laboratório para retomar",
          },
          403,
        );
      }
      availability[id] = JSON.parse(body).isAvailable;
      return json({ id, isAvailable: availability[id] });
    }
    if (scenario === "checkout" && method === "POST") {
      const parsed = JSON.parse(body);
      assert.equal(parsed.fulfillment, "PICKUP");
      assert.equal(parsed.paymentIntent, "PIX_ONLINE");
      assert.ok(parsed.elapsedMs >= 3000 && !parsed.website);
      const result = ledger.apply({
        key: request.key || parsed.clientRequestId,
        body,
        target: "synthetic-order",
        makeReceipt: () => {
          let subtotal = 0;
          for (const item of parsed.items) {
            const product = MENU_FIXTURE.categories
              .flatMap((c) => c.items)
              .find((p) => p.id === item.productId);
            assert.ok(
              product && Number.isInteger(item.quantity) && item.quantity > 0,
            );
            assert.equal(
              (item.modifiers || []).length,
              0,
              "Lab scenario does not permit unpriced modifiers",
            );
            subtotal += product.priceCents * item.quantity;
          }
          const outcome = publicLinkRules({
            code: "LAB-NO-COUPON",
            percentOff: 0,
          }).orderOutcome(parsed, subtotal, 0);
          return {
            trackingToken: "synthetic-tracking-token",
            status: "PENDING_REVIEW",
            totalCents: outcome.totalCents,
            payment: {
              chargeId: "synthetic-no-charge",
              qrCodeText: "SIMULACAO-SEM-PAGAMENTO-NAO-PAGAVEL",
              qrCodeImageUrl: null,
              expiresAt: "2026-10-13T15:15:00.000Z",
            },
          };
        },
      });
      state.paymentState = "PENDING_SYNTHETIC_NO_PROVIDER";
      return { ...json(result.receipt), drop: !result.replay };
    }
    if (scenario === "courier") {
      if (method === "GET") return json(arrivalView);
      if (method === "POST" && path.endsWith("/stops/del-1042/arrived")) {
        const parsed = JSON.parse(body);
        assert.equal(parsed.runId, arrivalView.run.id);
        assert.equal(parsed.attempt, 1);
        const result = ledger.apply({
          key: request.key,
          body,
          target: "del-1042-arrived-attempt-1",
          makeReceipt: () => {
            const stop = arrivalView.run.stops.find(
              (s) => s.deliveryId === "del-1042",
            );
            stop.arrivedAt = LAB_EPOCH;
            stop.canArrive = false;
            arrivalView.sync.revision++;
            return {
              ...structuredClone(arrivalView),
              command: {
                outcome: "applied",
                target: {
                  deliveryId: stop.deliveryId,
                  runId: arrivalView.run.id,
                  attempt: 1,
                },
              },
            };
          },
        });
        if (result.replay) result.receipt.command.outcome = "replayed";
        return { ...json(result.receipt), drop: !result.replay };
      }
    }
    state.rejectedMutations++;
    return json({ message: "Outside synthetic scenario; rejected" }, 403);
  };
  return state;
}

async function exercise(page, scenario, backend) {
  const tabTo = async (locator) => {
    for (let step = 0; step < 200; step++) {
      if (
        await locator.evaluate(
          (element) => element.getRootNode().activeElement === element,
        )
      )
        return;
      await page.keyboard.press("Tab");
    }
    throw new Error("Control not reachable in 200 native Tab steps");
  };
  const keyboardButton = async (locator) => {
    await tabTo(locator);
    await page.keyboard.press("Enter");
  };
  if (scenario === "admin") {
    await page.locator("section.mw").waitFor();
    const boxes = page.locator('.mw-row[role="row"] input[type="checkbox"]');
    assert.ok((await boxes.count()) >= 3);
    // Native Space activates the actual checkbox. No dispatchEvent/onSelect shortcut.
    for (let n = 0; n < 3; n++) {
      await tabTo(boxes.nth(n));
      await page.keyboard.press("Space");
    }
    assert.equal(
      await page.locator('.mw-row[role="row"] input:checked').count(),
      3,
    );
    await keyboardButton(
      page
        .locator(".mw-bulk button")
        .filter({ hasText: /Disponibilizar/ })
        .first(),
    );
    await keyboardButton(page.locator(".mw-bulk .is-primary"));
    await page.locator(".mw-bulk__failures").waitFor();
    assert.equal(backend.permissionDenials, 1);
    await keyboardButton(page.locator("#operation-lab summary"));
    await keyboardButton(page.locator("#operation-lab #restore"));
    await keyboardButton(page.locator("#operation-lab summary"));
    await keyboardButton(
      page
        .locator(".mw-bulk button")
        .filter({ hasText: /Disponibilizar/ })
        .first(),
    );
    await keyboardButton(page.locator(".mw-bulk .is-primary"));
    await page.waitForFunction(() => !document.querySelector(".mw-bulk"));
    assert.equal(Object.values(backend.availability).every(Boolean), true);
  } else if (scenario === "checkout") {
    await page.locator(".shop-layout__aside .shop-order__cta").click();
    await page.locator(".shop-co").waitFor();
    await page
      .locator(".shop-pay__card")
      .filter({ hasText: /Pix/ })
      .first()
      .click();
    await page.locator(".shop-co__block input[type=tel]").fill("11999990000");
    await page
      .locator(".shop-co__block input[autocomplete=name]")
      .fill("Cliente Sintético");
    if (await page.locator(".shop-co__consent").count())
      await page.locator(".shop-co__consent").click();
    const contact = page.getByRole("button", {
      name: "Confirmar meus dados",
      exact: true,
    });
    if (await contact.count()) await contact.click();
    await page.evaluate(() => window.__menuGate.advanceClock(5000));
    await page.locator(".shop-bar button[type=submit]").click();
    await page
      .getByRole("button", { name: "Verificar o pedido sem duplicar" })
      .click();
    await page
      .locator('[data-screen="tracking"], [data-screen="pix"], .shop-done2')
      .first()
      .waitFor();
    assert.deepEqual(backend.ledger.evidence(), {
      requests: 2,
      effects: 1,
      distinctKeys: 1,
      distinctBodies: 1,
    });
    assert.equal(backend.paymentState, "PENDING_SYNTHETIC_NO_PROVIDER");
  } else {
    await page.getByRole("button", { name: "Cheguei", exact: true }).click();
    await page.locator(".crun-unsettled").waitFor();
    assert.match(
      await page.locator(".crun-unsettled").innerText(),
      /Sem confirmação|Conferir/i,
    );
    await page.locator('[data-action="reconcile"]').first().click();
    await page.waitForFunction(
      () => !document.querySelector(".crun-unsettled"),
    );
    assert.deepEqual(backend.ledger.evidence(), {
      requests: 2,
      effects: 1,
      distinctKeys: 1,
      distinctBodies: 1,
    });
  }
}

async function main() {
  const flags = Object.fromEntries(
    process.argv.slice(2).map((v) => {
      const [key, ...value] = v.replace(/^--/, "").split("=");
      return [key, value.length ? value.join("=") : true];
    }),
  );
  const scenarioNames =
    flags.scenario && flags.scenario !== "all"
      ? [flags.scenario]
      : Object.keys(LAB_SCENARIOS);
  for (const scenario of scenarioNames)
    assert.ok(
      LAB_SCENARIOS[scenario],
      "scenario must be admin, checkout, courier or all",
    );
  const seed = labSeed(flags.seed);
  const phase = flags.phase || "change";
  assert.ok(["baseline", "change"].includes(phase));
  const verify = Boolean(flags.verify);
  const output = resolve(
    root,
    flags.output || "artifacts/agency-evolution/lab",
  );
  const buildRoot = flags.builds ? resolve(flags.builds) : null;
  await mkdir(output, { recursive: true });
  const playwright = createRequire(import.meta.url)(
    process.env.PLAYWRIGHT_MODULE_PATH || "playwright",
  );
  const browser = await playwright.chromium.launch({
    headless: verify,
    executablePath: process.env.AGENCY_CHROMIUM_BIN || undefined,
    args: [
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-domain-reliability",
      "--no-first-run",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    ],
  });
  const environment = {
    browser: `Chromium ${browser.version()}`,
    platform: process.platform,
    architecture: process.arch,
    node: process.version,
    viewport: { width: 1440, height: 1000 },
    sourceSha: execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim(),
    trackedPatchSha256: hash(
      execFileSync("git", ["diff", "--binary", "HEAD"], {
        cwd: root,
        maxBuffer: 64 * 1024 * 1024,
      }),
    ),
  };
  const report = {
    schema: 1,
    kind: "synthetic-operational-laboratory",
    seed,
    phase,
    epoch: LAB_EPOCH,
    environment,
    verification: verify,
    scenarios: [],
    limits: [
      "No human participants, usability efficacy, real payment, provider, production backend or field CWV measured",
      "Built product components; API fixtures/Node receipt ledger do not replace real HTTP/PG integration tests",
      "Chromium on this host is not macOS Intel/iOS/device or screen-reader certification",
      "Fixed domain clock and disabled long fixture timers; elapsed attempt duration uses performance.now",
      "Lab CSP permits its inline controls; not a product CSP test",
      "No baseline build was fabricated; paired comparison requires two explicitly identified build directories",
    ],
  };
  const servers = [];
  let exports = 0;
  try {
    for (const scenario of scenarioNames) {
      const dir = buildRoot
        ? resolve(buildRoot, scenario === "admin" ? "web" : "menu")
        : resolve(root, "apps", scenario === "admin" ? "web" : "menu", "dist");
      const server = await serveBuilt(dir, scenario === "courier");
      servers.push(server);
      const backend = await createBackend(scenario);
      const blocked = [];
      const context = await browser.newContext({
        viewport: environment.viewport,
        serviceWorkers: "block",
        permissions: [],
        acceptDownloads: false,
        locale: "pt-BR",
        timezoneId: "America/Sao_Paulo",
      });
      await context.route("**/*", (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (
          url.origin !== server.origin ||
          request.method() !== "GET" ||
          /\/(?:api|public)\//.test(url.pathname)
        ) {
          blocked.push({
            type: request.resourceType(),
            external: url.origin !== server.origin,
          });
          return route.abort("blockedbyclient");
        }
        return route.continue();
      });
      await context.routeWebSocket("**/*", (socket) => socket.close());
      await context.exposeBinding("__labBackend", (_source, request) =>
        backend.handle(request),
      );
      const scenarioEnv = { ...environment, build: await buildDigest(dir) };
      await context.exposeBinding("__labExport", async (_source, input) => {
        const data = anonymousAttempt(input, {
          scenario,
          seed,
          phase,
          environment: scenarioEnv,
        });
        data.syntheticBackend = {
          receipt: backend.ledger.evidence(),
          availableProducts:
            scenario === "admin"
              ? Object.values(backend.availability).filter(Boolean).length
              : null,
          permissionDenials: backend.permissionDenials,
          paymentState: backend.paymentState ?? null,
        };
        const name = `attempt-${scenario}-${phase}-${Date.now()}-${++exports}.json`;
        await mkdir(resolve(output, "attempts"), { recursive: true });
        await writeFile(
          resolve(output, "attempts", name),
          `${JSON.stringify(data, null, 2)}\n`,
          { flag: "wx" },
        );
        return name;
      });
      await context.addInitScript({
        content: fixtureSource(scenario, { seed, phase }),
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const route =
        scenario === "admin"
          ? "/app/menu"
          : scenario === "checkout"
            ? "/pedir/quality-storefront"
            : `/pedir/e/${tokenOf("agency-lab-courier")}`;
      const result = {
        scenario,
        expected: LAB_SCENARIOS[scenario].expected,
        build: scenarioEnv.build,
        errors,
        blocked,
        status: "open",
      };
      report.scenarios.push(result);
      try {
        await page.goto(`${server.origin}${route}`, {
          waitUntil: "domcontentloaded",
        });
        await page.locator("#operation-lab").waitFor();
        if (verify) {
          assert.equal(
            await page.evaluate(() => window.__operationLab.notebookState()),
            null,
            "No automatic human recording",
          );
          // Explicit outbound probes are intercepted before any server connection.
          assert.equal(
            await page.evaluate(async () => {
              try {
                await fetch("https://example.invalid/lab-network-probe");
                return false;
              } catch {
                return true;
              }
            }),
            true,
          );
          assert.equal(
            await page.evaluate(
              () =>
                new Promise((resolveBlocked) => {
                  const request = new XMLHttpRequest();
                  request.open("POST", "/api/lab-no-proxy-probe");
                  request.onload = () => resolveBlocked(request.status === 403);
                  request.onerror = () => resolveBlocked(true);
                  request.send("synthetic");
                }),
            ),
            true,
            "Unhandled API traffic must never reach a proxy",
          );
          const began = performance.now();
          await exercise(page, scenario, backend);
          result.technicalDurationMs = Math.round(performance.now() - began);
          assert.equal(
            await page.evaluate(() => window.__operationLab.notebookState()),
            null,
            "Technical verification must not become a participant session",
          );
          assert.equal(exports, 0, "No human notebook may be auto-exported");
          await page.locator("#operation-lab summary").click();
          await page.locator("#operation-lab #start").click();
          assert.equal(
            await page.evaluate(() => window.__operationLab.notebookState()),
            null,
            "Start without consent must not count",
          );
          await page.locator("#operation-lab #consent").check();
          await page.locator("#operation-lab #start").click();
          assert.equal(
            (await page.evaluate(() => window.__operationLab.notebookState()))
              .active,
            true,
          );
          await page.locator("#operation-lab #consent").uncheck();
          assert.equal(
            await page.evaluate(() => window.__operationLab.notebookState()),
            null,
            "Withdrawal discards the in-memory attempt",
          );
          assert.equal(exports, 0);
          result.notebook = {
            automaticRecording: false,
            startWithoutConsentRejected: true,
            consentWithdrawalDiscards: true,
            filesWritten: 0,
          };
          await page.locator("#operation-lab summary").click();
          assert.deepEqual(errors, []);
          await page.screenshot({
            path: resolve(output, `${scenario}-verified.png`),
            fullPage: false,
          });
          result.status = "passed";
        }
        console.log(`${scenario}: ${result.status} ${server.origin}${route}`);
      } catch (error) {
        result.status = "failed";
        result.error = error.message;
        result.visibleSyntheticUi = (
          await page.locator("body").innerText()
        ).slice(0, 16000);
        if (verify)
          await page
            .screenshot({
              path: resolve(output, `${scenario}-failure.png`),
              fullPage: false,
            })
            .catch(() => {});
        if (verify) process.exitCode = 1;
      }
      result.backend = {
        receipt: backend.ledger.evidence(),
        availability: backend.availability,
        permissionDenials: backend.permissionDenials,
        restores: backend.restores,
        rejectedMutations: backend.rejectedMutations,
        paymentState: backend.paymentState ?? null,
      };
      if (verify) await context.close();
    }
    if (!verify) {
      console.log(
        "Laboratório aberto. Use só dados fictícios. Feche o navegador ou Ctrl+C para encerrar. Nenhum caderno é salvo sem Iniciar, Encerrar e Salvar JSON.",
      );
      await new Promise((resolveDone) => {
        browser.once("disconnected", resolveDone);
        process.once("SIGINT", resolveDone);
      });
    }
  } finally {
    await browser.close();
    for (const server of servers) await server.close();
    report.status = report.scenarios.some((s) => s.status === "failed")
      ? "failed"
      : verify
        ? "passed"
        : "manual-closed";
    report.anonymousExports = exports;
    // Human mode has no implicit report/attempt persistence, including on exit.
    if (verify)
      await writeFile(
        resolve(output, "verification.json"),
        `${JSON.stringify(report, null, 2)}\n`,
      );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.stack || error);
    process.exitCode = 1;
  });
}
