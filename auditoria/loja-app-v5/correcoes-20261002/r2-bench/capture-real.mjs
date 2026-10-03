// Bancada "desenho x real" da aba Configuracoes › Loja publica (R2, integracao
// R1/R2 de 02/10/2026).
//
// Usa a MESMA infraestrutura do gate de navegador do painel
// (`restaurant-os/scripts/check-web-browser-quality.mjs`): o preview comprimido
// do `apps/web/dist` construido, o Chrome headless, o cliente CDP e o script de
// fixtures autenticadas (a loja Design de
// `scripts/fixtures/storefront-design-quality.fixture.json`, escolhida pela
// variante em sessionStorage). Nada grava: a fixture responde 409 a qualquer
// PUT da aba.
//
// Para cada captura do desenho (design-aba/final/shots/NN-*.png) abre o MESMO
// estado no app real, no mesmo tamanho e tema, pelo caminho do dono (trilho ->
// quadro -> cartao -> aba; celular: ladrilho -> cartao), e salva
// `real-NN-*.png` nesta pasta.
//
// Uso (PowerShell, toolchain no PATH, depois do build do web):
//   node auditoria/loja-app-v5/correcoes-20261002/r2-bench/capture-real.mjs [filtro]
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../../restaurant-os");
const gate = await import(
  pathToFileURL(join(repo, "scripts/check-web-browser-quality.mjs")).href
);
const {
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} = gate;

const D = { width: 1440, height: 900 };
const L = { width: 1280, height: 800 };
const M = { width: 390, height: 844, mobile: true };

// Estado = o que a pessoa faz. `steps` roda dentro da pagina (ver `act`).
const SHOTS = [
  { name: "01-inicio-1440-claro", size: D, steps: [["home"]] },
  { name: "02-inicio-1440-escuro", size: D, theme: "dark", steps: [["home"]] },
  { name: "03-inicio-1280-claro", size: L, steps: [["home"]] },
  { name: "05-primeira-vez-1440", size: D, variant: "first", steps: [["home"]] },
  { name: "09-tirar-do-ar-confirmacao-1440", size: D, steps: [["home"], ["airOff"]] },
  { name: "12-aparencia-quadro-1440", size: D, steps: [["area", "aparencia"]] },
  { name: "13-cardapio-quadro-1280", size: L, steps: [["area", "vitrine"]] },
  { name: "14-pedidos-quadro-1440", size: D, steps: [["area", "pedidos"]] },
  { name: "15-pagamentos-quadro-1280", size: L, steps: [["area", "pagamentos"]] },
  { name: "16-clientes-quadro-1440", size: D, steps: [["area", "clientes"]] },
  { name: "17-avancado-quadro-1280", size: L, steps: [["area", "avancado"]] },
  { name: "20-boasvindas-presente-1440", size: D, steps: [["panel", "clientes", "boasvindas"]] },
  { name: "21-boasvindas-quem-ganha-1440", size: D, steps: [["panel", "clientes", "boasvindas", "regra"]] },
  {
    name: "22-boasvindas-quem-ganha-sem-exigir-conta-1280",
    size: L,
    config: { requireCustomerAccountBeforePayment: false },
    steps: [["panel", "clientes", "boasvindas", "regra"]],
  },
  { name: "23-boasvindas-por-que-nao-ganhou-1440", size: D, steps: [["panel", "clientes", "boasvindas", "porque"]] },
  // Extra (sem par no desenho): a mesma aba a 1280x800, a faixa de densidade
  // mais apertada do desktop, depois das recusas reais entrarem.
  { name: "23b-boasvindas-por-que-nao-ganhou-1280", size: L, steps: [["panel", "clientes", "boasvindas", "porque"]] },
  // Extra: a mesma aba no celular (folha cheia), com as recusas reais.
  { name: "23c-boasvindas-por-que-nao-ganhou-celular", size: M, steps: [["panel", "clientes", "boasvindas", "porque"]] },
  { name: "30-marca-fotos-1440", size: D, steps: [["panel", "aparencia", "marca", "fotos"]] },
  { name: "35-horarios-linha-do-tempo-1280", size: L, steps: [["panel", "pedidos", "horarios", "semana"]] },
  { name: "37-como-recebe-1440", size: D, steps: [["panel", "pedidos", "recebe"]] },
  { name: "40-pix-1280", size: L, steps: [["panel", "pagamentos", "pix"]] },
  { name: "43-cupons-lista-1440", size: D, steps: [["panel", "clientes", "cupons"]] },
  { name: "44-cupom-editor-1280", size: L, steps: [["panel", "clientes", "cupons"], ["editCoupon", "BEMVINDO10"], ["tabId", "sfx-tab-cupons-quem"]] },
  { name: "45-clube-programa-frase-1440", size: D, steps: [["panel", "clientes", "clube"]] },
  { name: "46-clube-banner-editor-1440", size: D, steps: [["panel", "clientes", "clube", "banner"]] },
  { name: "48-conta-do-cliente-1440", size: D, steps: [["panel", "clientes", "contacliente"]] },
  { name: "52-todas-as-configuracoes-1440", size: D, steps: [["index"], ["indexArea", "pagamentos"]] },
  { name: "54-clique-no-celular-1440", size: D, steps: [["home"], ["hover", '.sfx-preview [data-hot-label="Capa"]']] },
  { name: "55-simular-fechada-1280", size: L, steps: [["home"], ["simulate", "Fechada"]] },
  { name: "70-celular-inicio-claro", size: M, steps: [["home"]] },
  { name: "71-celular-inicio-escuro", size: M, theme: "dark", steps: [["home"]] },
  { name: "77-celular-horarios", size: M, steps: [["panel", "pedidos", "horarios"]] },
  { name: "78-celular-como-recebe-confirmacao", size: M, steps: [["panel", "pedidos", "recebe"], ["switchOff", "acceptsDelivery"]] },
  { name: "80-celular-todas-as-configuracoes", size: M, steps: [["index"], ["indexArea", "clientes"]] },
];

/** Roda UM passo dentro da pagina (o mesmo caminho do caso settings-storefront do gate). */
async function act([kind, a, b, c]) {
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  const waitFor = async (probe, ms = 6000) => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      const value = probe();
      if (value) return value;
      await pause(50);
    }
    return null;
  };
  const shown = (el) =>
    el instanceof HTMLElement &&
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden" &&
    !el.closest("[hidden], [inert]");
  const mobile = innerWidth < 768;
  const drawer = () => document.querySelector(".sfx-drawer:not([hidden])");
  if (kind === "home") {
    const ok = await waitFor(() => document.querySelector(mobile ? ".sfx-mhome" : ".sfx-home, .sfx-journey"));
    await pause(400);
    return ok ? "ok" : "o Inicio nao apareceu";
  }
  if (kind === "area" || kind === "panel") {
    if (mobile) {
      const tile = await waitFor(() => {
        const el = document.querySelector(`.sfx-mtile[data-area="${a}"]`);
        return shown(el) ? el : null;
      });
      if (!tile) return `ladrilho ${a} ausente`;
      tile.click();
      if (kind === "area") {
        await waitFor(() => document.querySelector(".sfx-mcard"));
        await pause(400);
        return "ok";
      }
      const card = await waitFor(() => {
        const el = document.querySelector(`.sfx-mcard[data-panel="${b}"]`);
        return shown(el) ? el : null;
      });
      if (!card) return `cartao ${b} ausente no celular`;
      card.click();
    } else {
      const nav = await waitFor(() => {
        const el = document.querySelector(`.sfx-nav .sfx-navi.sfx-tone--${a}`);
        return shown(el) ? el : null;
      });
      if (!nav) return `area ${a} ausente no trilho`;
      nav.click();
      if (kind === "area") {
        await waitFor(() => document.querySelector("[data-card]"));
        await pause(500);
        return "ok";
      }
      const card = await waitFor(() => {
        const el = document.querySelector(`[data-card="${b}"]`);
        return shown(el) ? el : null;
      });
      if (!card) return `cartao ${b} ausente no quadro`;
      (card.querySelector(".sfx-card__open") ?? card).click();
    }
    const open = await waitFor(() => (drawer()?.dataset.panel === b ? drawer() : null));
    if (!open) return `painel ${b} nao abriu`;
    if (c && open.dataset.tab !== c) {
      const tab = document.getElementById(`sfx-tab-${b}-${c}`);
      if (!shown(tab)) return `aba ${c} ausente`;
      tab.click();
      await waitFor(() => drawer()?.dataset.tab === c);
    }
    await pause(600);
    return "ok";
  }
  if (kind === "index") {
    const opener = [...document.querySelectorAll('[data-sfx-action="index"]')].find(shown);
    if (!opener) return "botao Todas as configuracoes ausente";
    opener.click();
    const item = await waitFor(() => document.querySelector(".sfx-index .sfx-index__item"));
    await pause(400);
    return item ? "ok" : "indice vazio";
  }
  if (kind === "indexArea") {
    const btn = document.querySelector(`.sfx-index__area.sfx-tone--${a}`);
    if (!btn) return `filtro ${a} ausente`;
    btn.click();
    await pause(400);
    return "ok";
  }
  if (kind === "airOff") {
    const sw = document.querySelector('.sfx-air input[role="switch"], .sfx-air input');
    if (!sw) return "chave Loja no ar ausente";
    sw.click();
    const q = await waitFor(() => document.querySelector(".sfx-airconfirm"));
    await pause(300);
    return q ? "ok" : "a pergunta nao apareceu";
  }
  if (kind === "switchOff") {
    const sw = document.querySelector(`.sfx-drawer:not([hidden]) [data-field="${a}"] input`);
    if (!sw) return `interruptor ${a} ausente`;
    sw.click();
    const q = await waitFor(() => document.querySelector(".sfx-drawer:not([hidden]) .sfx-confirm"));
    await pause(300);
    return q ? "ok" : "a confirmacao nao apareceu";
  }
  if (kind === "editCoupon") {
    const row = await waitFor(() => document.querySelector(`[data-coupon="${a}"]`));
    if (!row) return `cupom ${a} ausente`;
    const edit = row.querySelector(".sfk-cpn__acts button");
    if (!edit) return "botao editar ausente";
    edit.click();
    const ed = await waitFor(() => document.querySelector(".sfk-editor"));
    await pause(400);
    return ed ? "ok" : "editor nao abriu";
  }
  if (kind === "tabText") {
    const tab = [...document.querySelectorAll('.sfx-drawer:not([hidden]) [role="tab"]')].find((el) => el.textContent.trim() === a);
    if (!tab) return `aba "${a}" ausente`;
    tab.click();
    await pause(400);
    return "ok";
  }
  if (kind === "tabId") {
    const tab = document.getElementById(a);
    if (!tab) return `aba #${a} ausente`;
    tab.click();
    await pause(400);
    return "ok";
  }
  if (kind === "simulate") {
    const btn = [...document.querySelectorAll(".sfx-preview button")].find((el) => el.textContent.trim() === a);
    if (!btn) return `simular ${a} ausente`;
    btn.click();
    await pause(600);
    return "ok";
  }
  if (kind === "hoverRect") {
    const el = document.querySelector(a);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 60) };
  }
  return `passo desconhecido ${kind}`;
}

const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const port = await availablePort();
const previewUrl = `http://127.0.0.1:${port}`;
const preview = await startCompressedPreview(port, join(repo, "apps/web/dist"));
await waitForHttp(`${previewUrl}/login`, 20_000, "WEB_PREVIEW_NOT_READY");
const debuggingPort = await availablePort();
const profile = await mkdtemp(join(tmpdir(), "r2-bench-"));
const browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
const output = captureOutput(browser);
await waitForBrowserJson({
  url: `http://127.0.0.1:${debuggingPort}/json/version`,
  timeoutMs: 60_000,
  code: "HEADLESS_BROWSER_NOT_READY",
  browser,
  browserOutput: output,
});
const report = [];
try {
  for (const shot of SHOTS) {
    if (filter && !filter.test(shot.name)) continue;
    const target = await requestJson(
      `http://127.0.0.1:${debuggingPort}/json/new?${encodeURIComponent("about:blank")}`,
      { method: "PUT" },
    );
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const errors = [];
    try {
      await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable")]);
      await cdp.send("Network.setBlockedURLs", { urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"] });
      await cdp.send("Emulation.setEmulatedMedia", {
        features: [
          { name: "prefers-reduced-motion", value: "reduce" },
          { name: "prefers-color-scheme", value: shot.theme === "dark" ? "dark" : "light" },
        ],
      });
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: shot.size.width,
        height: shot.size.height,
        deviceScaleFactor: 1,
        mobile: Boolean(shot.size.mobile),
        screenWidth: shot.size.width,
        screenHeight: shot.size.height,
      });
      await cdp.send("Emulation.setTouchEmulationEnabled", {
        enabled: Boolean(shot.size.mobile),
        maxTouchPoints: shot.size.mobile ? 5 : 1,
      });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `try {
          localStorage.setItem("ros-theme", ${JSON.stringify(shot.theme ?? "light")});
          sessionStorage.setItem("ros-quality-audit", "realtime-off");
          sessionStorage.setItem("ros-quality-storefront", ${JSON.stringify(shot.variant ?? "ready")});
        } catch {}`,
      });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: authenticatedQualityFixtureScript(),
      });
      if (shot.config) {
        // Um estado que a fixture do gate nao tem (ex.: loja sem "Exigir
        // conta"): so o config da aba muda, por cima da resposta da fixture.
        await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: `(() => {
            const patch = ${JSON.stringify(shot.config)};
            const base = window.fetch;
            window.fetch = async (input, init) => {
              const response = await base(input, init);
              const url = new URL(typeof input === "string" ? input : input.url, location.href);
              if (url.pathname === "/api/v1/storefront/config" && (!init || !init.method || init.method === "GET")) {
                const body = await response.clone().json();
                return new Response(JSON.stringify({ ...body, ...patch }), { status: response.status, headers: { "content-type": "application/json" } });
              }
              return response;
            };
          })();`,
        });
      }
      cdp.on?.("Runtime.exceptionThrown", (event) => errors.push(event.exceptionDetails?.text ?? "exception"));
      await cdp.send("Page.navigate", { url: `${previewUrl}/app/settings/storefront` });
      const ready = await cdp.send("Runtime.evaluate", {
        expression: `new Promise((done) => { const end = Date.now() + 15000; (function loop() { if (document.querySelector('.sfx-shell')) return done(true); if (Date.now() > end) return done(false); setTimeout(loop, 100); })(); })`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (!ready.result.value) throw new Error("a aba nao montou");
      await cdp.send("Runtime.evaluate", {
        expression: `(async () => { await document.fonts?.ready; const s = document.createElement('style'); s.textContent = '*,*::before,*::after{animation-duration:0.001ms!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}'; document.head.append(s); })()`,
        awaitPromise: true,
      });
      const steps = [];
      for (const step of shot.steps) {
        if (step[0] === "hover") {
          const rect = await cdp.send("Runtime.evaluate", {
            expression: `(${act.toString()})(${JSON.stringify(["hoverRect", step[1]])})`,
            awaitPromise: true,
            returnByValue: true,
          });
          const point = rect.result.value;
          if (!point) {
            steps.push(`hover: alvo ${step[1]} ausente`);
            continue;
          }
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x - 4, y: point.y - 4 });
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
          await new Promise((done) => setTimeout(done, 500));
          steps.push("ok");
          continue;
        }
        const result = await cdp.send("Runtime.evaluate", {
          expression: `(${act.toString()})(${JSON.stringify(step)})`,
          awaitPromise: true,
          returnByValue: true,
        });
        steps.push(result.result.value ?? result.exceptionDetails?.text ?? "?");
      }
      await new Promise((done) => setTimeout(done, 500));
      const image = await cdp.send("Page.captureScreenshot", { format: "png" });
      const file = join(here, `real-${shot.name}.png`);
      await writeFile(file, Buffer.from(image.data, "base64"));
      if (process.env.BENCH_ZOOM) {
        // Lupa: o mesmo estado, so o elemento pedido, em 2x (investigacao).
        const box = await cdp.send("Runtime.evaluate", {
          expression: `(() => { const r = document.querySelector(${JSON.stringify(process.env.BENCH_ZOOM)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null; })()`,
          returnByValue: true,
        });
        if (box.result.value) {
          const zoom = await cdp.send("Page.captureScreenshot", {
            format: "png",
            clip: { ...box.result.value, scale: 2 },
          });
          await writeFile(join(here, `zoom-${shot.name}.png`), Buffer.from(zoom.data, "base64"));
        }
      }
      const metrics = await cdp.send("Runtime.evaluate", {
        // A regra da bancada do gate: o corpo do painel aberto e o indice nao
        // podem transbordar (o desenho nao rola). Medido aqui tambem, para o
        // veredito de cada estado sair com numero e nao so com o olho.
        expression: `(() => { const over = (s) => { const e = document.querySelector(s); return e ? e.scrollHeight - e.clientHeight : null; }; return { scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight, drawerBodyOverflow: over(".sfx-drawer:not([hidden]) .sfx-drawer__body"), indexOverflow: over(".sfx-index__main") }; })()`,
        returnByValue: true,
      });
      report.push({ shot: shot.name, steps, errors, page: metrics.result.value });
      if (process.env.BENCH_EVAL) {
        // Sonda: uma expressao livre no estado capturado (investigacao).
        const probe = await cdp.send("Runtime.evaluate", {
          expression: process.env.BENCH_EVAL,
          returnByValue: true,
        });
        console.log(shot.name, "sonda", JSON.stringify(probe.result.value ?? probe.exceptionDetails?.text));
      }
      const over = metrics.result.value ?? {};
      console.log(
        shot.name,
        steps.join(" | "),
        `corpo+${over.drawerBodyOverflow ?? "-"} indice+${over.indexOverflow ?? "-"} pagina ${over.scrollW}x${over.scrollH}/${over.w}x${over.h}`,
        errors.length ? `ERROS ${errors.length}` : "",
      );
    } catch (error) {
      report.push({ shot: shot.name, error: String(error) });
      console.log(shot.name, "FALHOU", String(error));
    } finally {
      cdp.close?.();
      await requestJson(`http://127.0.0.1:${debuggingPort}/json/close/${target.id}`).catch(() => {});
    }
  }
} finally {
  browser.kill();
  await stopPreview(preview);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  await writeFile(join(here, "capture-real.json"), JSON.stringify(report, null, 2) + "\n");
}
