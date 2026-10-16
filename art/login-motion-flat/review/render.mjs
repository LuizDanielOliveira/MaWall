// Renderiza um HTML em PNG pelo Chrome sem cabeça (CDP), como
// restaurant-os/scripts/design/check-login-motion.mjs.
// Uso: node review/render.mjs <arquivo.html> <saida.png> [largura=1440] [altura=auto]
//      [--clip x,y,w,h,escala,saida.png]...
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

// o achador do navegador do próprio checkout (antes apontava para um caminho fixo da máquina do dono)
const { findBrowserExecutable } = await import(
  pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../../../restaurant-os/scripts/lib/headless-browser.mjs")).href
);

const args = process.argv.slice(2);
const clips = [];
const pos = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--clip") clips.push(args[++i]);
  else pos.push(args[i]);
}
const [htmlPath, outPath, widthArg, heightArg] = pos;
const width = Number(widthArg || 1440);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = await mkdtemp(join(tmpdir(), "lote-a-"));
const browser = spawn(
  findBrowserExecutable(),
  ["--headless=new", "--no-first-run", "--disable-extensions", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
  { windowsHide: true, stdio: "ignore" },
);

let port;
for (let i = 0; i < 150 && !port; i++) {
  try {
    port = Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
  } catch {
    await pause(100);
  }
}
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((ok, ko) => {
  socket.addEventListener("open", ok, { once: true });
  socket.addEventListener("error", ko, { once: true });
});
let seq = 0;
const pending = new Map();
const events = new Map();
socket.addEventListener("message", ({ data }) => {
  const m = JSON.parse(String(data));
  if (!m.id) return events.get(m.method)?.(m.params);
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  if (m.error) p.ko(new Error(m.error.message));
  else p.ok(m.result);
});
const send = (method, params = {}) =>
  new Promise((ok, ko) => {
    const id = ++seq;
    pending.set(id, { ok, ko });
    socket.send(JSON.stringify({ id, method, params }));
  });

try {
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
  const loaded = new Promise((ok) => events.set("Page.loadEventFired", ok));
  await send("Page.navigate", { url: pathToFileURL(resolve(htmlPath)).href });
  await loaded;
  await pause(150);
  const { result } = await send("Runtime.evaluate", { expression: "Math.ceil(document.documentElement.scrollHeight)", returnByValue: true });
  const height = heightArg ? Number(heightArg) : result.value;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await pause(100);
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
  await writeFile(outPath, Buffer.from(shot.data, "base64"));
  console.log(`ok ${outPath} ${width}x${height}`);
  for (const c of clips) {
    const [x, y, w, h, sc, out] = c.split(",");
    const s = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: +x, y: +y, width: +w, height: +h, scale: +sc } });
    await writeFile(out, Buffer.from(s.data, "base64"));
    console.log(`ok ${out}`);
  }
} finally {
  socket.close();
  browser.kill();
  await pause(300);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
