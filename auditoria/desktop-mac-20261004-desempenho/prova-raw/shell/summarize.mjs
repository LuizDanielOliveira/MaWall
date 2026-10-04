// Resume as rodadas da bancada do shell (prova do integrador): uma linha por execucao e fase.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = new URL("./out/", import.meta.url);
const prefix = process.argv[2] ?? "full-";
const rows = [];
for (const name of readdirSync(dir).filter((n) => n.startsWith(prefix) && n.endsWith(".json")).sort()) {
  const r = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
  const head = { run: name.replace(/\.json$/, ""), error: r.error ?? null, firstPanelLoadMs: r.firstPanelLoadMs,
    throttlingAfterFirstLoad: r.throttlingAfterFirstLoad, autoPrint: r.autoPrint, minimized: r.minimized?.probe };
  rows.push(head);
  for (const [phase, v] of Object.entries(r.phases ?? {})) {
    rows.push({ run: head.run, phase, visibility: v.probe?.visibility, raf: v.probe?.rafPerSecond, infinite: v.probe?.infinite,
      cpuTotal: v.cpu.total, gpu: v.cpu.byRole.GPU, painel: v.cpu.byRole.painel, browser: v.cpu.byRole.Browser,
      apiReq: v.requests.total, autoPrintReq: v.requests.autoPrint, ordersReq: v.requests.orders, secs: v.requests.seconds,
      throttling: v.backgroundThrottling });
  }
}
const lines = rows.map((row) => JSON.stringify(row));
writeFileSync(join(new URL(".", dir).pathname.replace(/^\/([A-Z]:)/, "$1"), `summary-${prefix.replace(/-$/, "")}.jsonl`), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
