// Sonda: o que o navegador devolve para navigator.userAgentData e a dica de
// arquitetura (a mesma pergunta que lib/power-mode.js faz). Uso:
//   node sonda-brave-arquitetura.mjs <executavel>
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const exe = process.argv[2];
const headless = process.argv[3] !== "headful";
const server = createServer((_q, r) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>sonda</title>ok"); });
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), "sonda-"));
const args = [headless ? "--headless=new" : "--window-position=-2000,0", "--no-first-run", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`];
const child = spawn(exe, args, { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets = null;
for (let i = 0; i < 100 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (!targets.some((t) => t.type === "page" && t.url.startsWith("http"))) targets = null; } catch { await sleep(200); } }
const page = targets.find((t) => t.type === "page" && t.url.startsWith("http"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok) => ws.addEventListener("open", ok));
let id = 0; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((ok) => { const i = ++id; pending.set(i, ok); ws.send(JSON.stringify({ id: i, method, params })); });
await sleep(1500);
const r = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
  const d = navigator.userAgentData;
  let hi = null, err = null;
  try { hi = d ? await d.getHighEntropyValues(["architecture","bitness","platform","platformVersion","model","fullVersionList"]) : null; } catch (e) { err = String(e); }
  return { ua: navigator.userAgent, platform: navigator.platform, uaData: d ? { platform: d.platform, brands: d.brands, mobile: d.mobile } : null, hi, err, brave: typeof navigator.brave };
})()` });
console.log(JSON.stringify({ exe, headless, result: r.result?.result?.value ?? r }, null, 1));
ws.close(); child.kill(); server.close();
await sleep(800); try { rmSync(profile, { recursive: true, force: true }); } catch {}
