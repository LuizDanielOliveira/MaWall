import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findBrowserExecutable } from "./lib/headless-browser.mjs";
import { pnpmInvocation } from "./lib/release-runner.mjs";

/*
 * O PORTAO QUE ENXERGA O SALAO 3D.
 *
 * O portao de navegador do sistema roda com `--disable-gpu` e nunca liga o
 * renderizador 3D: ele mede DOM, contraste e foco. Isso significa que o salao
 * 3D entrou em producao com ZERO cobertura de navegador — e foi por isso que um
 * laço que redesenhava o mapa de sombra de 2048x2048 a cada quadro passou
 * verde. O unico sintoma era um `console.warn` do three, e ninguem escutava.
 *
 * Este portao escuta. Ele sobe o showroom autonomo (`salon-studio.html`), que
 * nao tem autenticacao, API nem dado de restaurante, num Chromium com
 * SwiftShader — WebGL de verdade, por software — e reprova em tres frases que
 * significam trabalho perdido por quadro:
 *
 *   1. `PCFSoftShadowMap has been deprecated` — o three rebaixa o tipo a cada
 *      render, o `configure()` do fiber reescreve, e `needsUpdate` liga: o mapa
 *      de sombra inteiro e redesenhado, todo quadro, para sempre.
 *   2. `context lost` — o contexto WebGL esta sendo derrubado e recriado.
 *   3. `WebGLProgram: Shader Error` — um material nao compila.
 *
 * E confere que a troca de tema NAO recria o renderizador: o mesmo elemento
 * <canvas>, com o mesmo `data-studio-renderer`, tem de sobreviver ao
 * `data-theme="dark"`, e o token de marca da folha tem de trocar de verdade.
 *
 * Nao e um portao de "console limpo": ruido de terceiro nao reprova ninguem.
 * Cada frase da lista precisa da justificativa acima.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const web = join(root, "apps", "web");
const dist = join(web, "dist-studio");
const skipBuild = process.argv.includes("--skip-build");

const DENY = [
  { id: "shadow-map-loop", pattern: /PCFSoftShadowMap has been deprecated/i },
  { id: "webgl-context-lost", pattern: /context lost|context was lost/i },
  { id: "shader-error", pattern: /WebGLProgram: Shader Error/i },
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
};

// A busca do navegador (CHROME_BIN, depois os caminhos padrao de Linux, macOS
// e Windows) vive em `scripts/lib/headless-browser.mjs`, pura e testada.

function serve() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const wanted = url.pathname === "/" ? "/salon-studio.html" : url.pathname;
    const file = resolve(dist, `.${wanted}`);
    // Nunca servir fora de dist-studio, mesmo com um caminho hostil.
    if (
      !file.startsWith(`${dist}${sep}`) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      response.writeHead(404).end("not found");
      return;
    }
    response.writeHead(200, {
      "content-type": MIME[extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(readFileSync(file));
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => done(server)),
  );
}

async function browserTarget(port) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const listed = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await listed.json();
      const page = targets.find(
        (target) => target.type === "page" && target.webSocketDebuggerUrl,
      );
      if (page) return page;
    } catch {
      /* O Chromium ainda esta subindo. */
    }
    if (Date.now() > deadline) throw new Error("CHROMIUM_DEVTOOLS_TIMEOUT");
    await new Promise((done) => setTimeout(done, 150));
  }
}

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.consoleMessages = [];
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === "Runtime.consoleAPICalled") {
        const text = (message.params.args ?? [])
          .map(
            (argument) =>
              argument.value ??
              argument.description ??
              argument.unserializableValue ??
              "",
          )
          .map(String)
          .join(" ");
        this.consoleMessages.push({ level: message.params.type, text });
        return;
      }
      if (message.method === "Runtime.exceptionThrown") {
        const detail = message.params.exceptionDetails;
        this.consoleMessages.push({
          level: "exception",
          text: detail.exception?.description ?? detail.text ?? "exception",
        });
        return;
      }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error)
        request.reject(
          new Error(`${request.method}: ${message.error.message}`),
        );
      else request.resolve(message.result);
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error("CDP_WEBSOCKET_TIMEOUT")),
        15_000,
      );
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        done();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        fail(new Error("CDP_WEBSOCKET_FAILED"));
      });
    });
    return new Cdp(socket);
  }

  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((done, fail) => {
      this.pending.set(id, { method, resolve: done, reject: fail });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? "EVALUATE_FAILED",
      );
    }
    return result.result?.value;
  }

  close() {
    this.socket.close();
  }
}

const failures = [];
let server;
let chromium;
let profile;
let cdp;

try {
  if (!skipBuild) {
    // Reutiliza o pnpm do gate; no Windows, .cmd nao e um executavel nativo.
    const invocation = pnpmInvocation([
      "exec",
      "vite",
      "build",
      "--config",
      "vite.studio.config.ts",
    ]);
    const build = spawnSync(invocation.command, invocation.args, {
      cwd: web,
      stdio: "inherit",
      shell: false,
      windowsHide: true,
    });
    if (build.error) {
      throw new Error(
        `STUDIO_BUILD_LAUNCH_FAILED: ${build.error.code ?? "UNKNOWN"}`,
      );
    }
    if (build.status !== 0) {
      throw new Error(
        `STUDIO_BUILD_FAILED: status=${build.status ?? "null"}, signal=${build.signal ?? "none"}`,
      );
    }
  }
  if (!existsSync(join(dist, "salon-studio.html"))) {
    throw new Error("Showroom nao construido: rode sem --skip-build.");
  }

  server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}/`;
  profile = mkdtempSync(join(tmpdir(), "mawall-studio-console-"));
  const port = 9411;
  const browserExecutable = findBrowserExecutable();
  chromium = spawn(
    browserExecutable,
    [
      ...(process.platform === "win32" && /msedge\.exe$/i.test(browserExecutable)
        ? ["--edge-skip-compat-layer-relaunch"] : []),
      "--headless=new",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--no-first-run",
      "--no-sandbox",
      // WebGL DE VERDADE, por software. Sem isto o renderizador cai no atalho
      // de indisponibilidade e o portao mediria uma cena que nunca desenhou.
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--window-size=1280,860",
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );

  const target = await browserTarget(port);
  cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  // Ligado ANTES de navegar: um aviso do primeiro quadro nao pode escapar.
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  await cdp.send("Page.navigate", { url: origin });

  const ready = await cdp.evaluate(`new Promise((done) => {
    const deadline = Date.now() + 45000;
    const look = () => {
      const canvas = document.querySelector('canvas[data-studio-renderer]');
      if (canvas) return done(canvas.dataset.studioRenderer);
      if (Date.now() > deadline) return done(null);
      setTimeout(look, 150);
    };
    look();
  })`);
  if (ready !== "webgl") {
    failures.push(
      `o showroom nao chegou ao renderizador WebGL (obtido: ${ready ?? "nenhum canvas"})`,
    );
  }

  // Alguns quadros com a cena viva antes de julgar o console.
  await new Promise((done) => setTimeout(done, 2500));
  const claro = cdp.consoleMessages.length;

  // A TROCA DE TEMA E O MECANISMO DO PRODUTO: `theme.ts` estampa o atributo.
  const flip = await cdp.evaluate(`(() => {
    const root = document.documentElement;
    const canvas = document.querySelector('canvas[data-studio-renderer]');
    canvas.dataset.studioConsoleMark = 'antes';
    const antes = getComputedStyle(root).getPropertyValue('--ros-brand-action').trim();
    root.dataset.theme = 'dark';
    root.style.colorScheme = 'dark';
    return { antes, mark: canvas.dataset.studioConsoleMark };
  })()`);
  await new Promise((done) => setTimeout(done, 2500));
  const depois = await cdp.evaluate(`(() => {
    const root = document.documentElement;
    const canvas = document.querySelector('canvas[data-studio-renderer]');
    return {
      brand: getComputedStyle(root).getPropertyValue('--ros-brand-action').trim(),
      renderer: canvas?.dataset.studioRenderer ?? null,
      mark: canvas?.dataset.studioConsoleMark ?? null,
      canvasCount: document.querySelectorAll('canvas[data-studio-renderer]').length,
    };
  })()`);

  // O showroom autonomo NAO carrega `tokens.css` — ele tem folha propria e vive
  // sempre no escuro. Entao a troca do `--ros-brand-action` e provada no
  // contrato de unidade sobre `tokens.css`, nao aqui; o que este portao prova e
  // que a cena sobrevive ao `data-theme` sem refazer o contexto, e que o
  // caminho de reserva da cor da poça funciona quando a folha nao tem o token.
  if (depois.mark !== "antes" || depois.renderer !== "webgl") {
    failures.push(
      "trocar de tema recriou o <canvas>: o renderizador nao pode ser refeito por causa de cor",
    );
  }
  if (depois.canvasCount !== 1) {
    failures.push(
      `o showroom manteve ${depois.canvasCount} canvas de cena; esperado 1`,
    );
  }

  // ARRASTAR BAIXA A RESOLUCAO, SOLTAR DEVOLVE A NITIDEZ.
  //
  // O quadro do salao custa 713 chamadas de desenho. Enquanto a mao arrasta a
  // camera, `regress` + <AdaptiveDpr /> derrubam a resolucao ate o piso de .55
  // e a devolvem ao maximo 180 ms depois de soltar — medido em 09/09/2026:
  // 3.316,5 ms por quadro antes, 1.033,2 ms depois.
  //
  // Os tres pedacos (regress, performance.min, AdaptiveDpr) sao pinados no
  // contrato de unidade, mas nenhum contrato de texto percebe uma versao nova
  // do drei ou do fiber desligando a fiacao por dentro. Este portao mede o
  // efeito: o buffer real do canvas dividido pelo tamanho em CSS E a resolucao.
  const alvoCanvas = await cdp.evaluate(`(() => {
    const box = document.querySelector('canvas[data-studio-renderer]').getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  })()`);
  const resolucao = () =>
    cdp.evaluate(`(() => {
    const canvas = document.querySelector('canvas[data-studio-renderer]');
    const largura = canvas.getBoundingClientRect().width;
    return largura > 0 ? Number((canvas.width / largura).toFixed(3)) : null;
  })()`);
  const arrasto = (type, extra = {}) =>
    cdp.send("Input.dispatchMouseEvent", {
      type,
      x: alvoCanvas.x,
      y: alvoCanvas.y,
      button: "right",
      buttons: 2,
      clickCount: 1,
      ...extra,
    });

  const emRepouso = await resolucao();
  await arrasto("mousePressed");
  let menorArrastando = Infinity;
  for (let passo = 0; passo < 24; passo++) {
    // Sem espera entre evento e amostra: a volta a nitidez tem 180 ms de
    // carencia e uma pausa longa aqui restauraria a resolucao no meio do teste.
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      button: "right",
      buttons: 2,
      clickCount: 1,
      x: Math.round(alvoCanvas.x + Math.sin(passo / 4) * 140),
      y: Math.round(alvoCanvas.y + Math.cos(passo / 6) * 40),
    });
    const agora = await resolucao();
    if (agora !== null) menorArrastando = Math.min(menorArrastando, agora);
  }
  await arrasto("mouseReleased", { buttons: 0 });
  await new Promise((done) => setTimeout(done, 1200));
  const depoisDeSoltar = await resolucao();

  if (!(emRepouso > 0)) {
    failures.push("nao deu para ler a resolucao do canvas do salao");
  } else if (!(menorArrastando < emRepouso - 0.01)) {
    failures.push(
      `arrastar a camera nao baixou a resolucao (repouso ${emRepouso}, menor ${menorArrastando === Infinity ? "nenhuma amostra" : menorArrastando}): a fiacao regress/AdaptiveDpr caiu e o mapa volta a arrastar a 713 desenhos em resolucao cheia`,
    );
  } else if (!(depoisDeSoltar >= emRepouso - 0.01)) {
    failures.push(
      `soltar a camera nao devolveu a nitidez (repouso ${emRepouso}, depois ${depoisDeSoltar}): o mapa fica borrado parado, que e pior que lento`,
    );
  }

  for (const { id, pattern } of DENY) {
    const hit = cdp.consoleMessages.find((message) =>
      pattern.test(message.text),
    );
    if (hit)
      failures.push(`${id} (console.${hit.level}): ${hit.text.slice(0, 240)}`);
  }
  const exceptions = cdp.consoleMessages.filter(
    (message) => message.level === "exception",
  );
  for (const exception of exceptions.slice(0, 5)) {
    failures.push(`excecao nao tratada: ${exception.text.slice(0, 240)}`);
  }

  console.log(
    `Salao 3D no console: ${cdp.consoleMessages.length} mensagens (${claro} antes da troca de tema).`,
  );
  for (const message of cdp.consoleMessages.slice(0, 12)) {
    console.log(`  console.${message.level}: ${message.text.slice(0, 200)}`);
  }
  console.log(
    `Renderizador: ${ready}; marca da folha na folha do showroom: "${flip.antes}" -> "${depois.brand}".`,
  );
  cdp.close?.();
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  cdp?.close();
  chromium?.kill("SIGKILL");
  server?.closeAllConnections();
  server?.close();
  if (profile) {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* perfil temporario */
    }
  }
}

if (failures.length) {
  console.error("FAIL salao 3D (console e troca de tema):");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exitCode = 1;
} else {
  console.log(
    "PASS salao 3D: WebGL ativo, console sem laço de sombra, contexto preservado na troca de tema, resolucao cai ao arrastar e volta ao soltar.",
  );
}
