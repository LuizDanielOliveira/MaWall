/**
 * Fotografa uma pagina HTML local com o Chrome sem cabeca por CDP (pagina
 * inteira em 1440 de largura, ou recortes ampliados para conferir traco).
 * Mesmo esquema de scripts/design/check-login-motion.mjs: perfil isolado,
 * porta de depuracao aleatoria, WebSocket nativo do Node.
 *
 * Uso: import { shoot } from "./render-b.mjs";
 *      await shoot(htmlPath, [{ out, width: 1440 }, { out, clip: {x,y,w,h}, scale: 2 }]);
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { findBrowserExecutable } = await import(
  pathToFileURL("C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/scripts/lib/headless-browser.mjs").href
);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.seq = 0;
    this.pending = new Map();
    socket.addEventListener("message", ({ data }) => {
      const msg = JSON.parse(String(data));
      if (!msg.id) return;
      const req = this.pending.get(msg.id);
      if (!req) return;
      this.pending.delete(msg.id);
      if (msg.error) req.reject(new Error(msg.error.message));
      else req.resolve(msg.result);
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
}

export async function shoot(htmlPath, shots) {
  const profile = await mkdtemp(join(process.env.CLAUDE_SCRATCH || tmpdir(), "lote-b-chrome-"));
  const browser = spawn(
    findBrowserExecutable(),
    [
      "--headless=new",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  try {
    let port;
    for (let i = 0; i < 150 && !port; i++) {
      try {
        port = Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
      } catch {
        await pause(100);
      }
    }
    if (!port) throw new Error("navegador nao abriu a porta de depuracao");
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
    await new Promise((ok, ko) => {
      socket.addEventListener("open", ok, { once: true });
      socket.addEventListener("error", ko, { once: true });
    });
    const cdp = new Cdp(socket);
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.navigate", { url: pathToFileURL(htmlPath).href });
    for (let i = 0; i < 100; i++) {
      const r = await cdp.send("Runtime.evaluate", { expression: "document.readyState === 'complete' && document.fonts.status === 'loaded'", returnByValue: true });
      if (r.result.value) break;
      await pause(50);
    }
    await pause(150);
    const size = (await cdp.send("Runtime.evaluate", { expression: "JSON.stringify([document.documentElement.scrollWidth, document.documentElement.scrollHeight])", returnByValue: true })).result.value;
    const [W, H] = JSON.parse(size);
    for (const s of shots) {
      const clip = s.clip ? { x: s.clip.x, y: s.clip.y, width: s.clip.w, height: s.clip.h, scale: s.scale || 1 } : { x: 0, y: 0, width: s.width || W, height: H, scale: 1 };
      const res = await cdp.send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true, fromSurface: true });
      await writeFile(s.out, Buffer.from(res.data, "base64"));
    }
    socket.close();
    return { width: W, height: H };
  } finally {
    browser.kill();
    await pause(300);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}
