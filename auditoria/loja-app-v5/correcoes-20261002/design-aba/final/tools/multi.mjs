// node tools/multi.mjs <outdir> size|hash|name ...   — batch captures for design iteration (not the deliverable shots)
import { open, pageAt, go } from "./pw.mjs";
const [out, ...specs] = process.argv.slice(2);
const b = await open();
const pages = {};
for (const spec of specs) {
  const [size, hash, name] = spec.split("|");
  const p = pages[size] || (pages[size] = await pageAt(b, +size || size));
  await go(p, hash || "x=1");
  if (hash.includes("hover=")) { const sel = new URLSearchParams(hash).get("hover"); const t = await p.$(`#phone-screen ${sel}`); if (t) { const bb = await t.boundingBox(); await p.mouse.move(bb.x + bb.width / 2, bb.y + Math.min(60, bb.height / 2)); await p.waitForTimeout(120); } } else { await p.mouse.move(2, 2); }
  await p.screenshot({ path: `${out}/${name}.png` });
  const m = await p.evaluate(() => ({ sh: document.documentElement.scrollHeight - innerHeight, sw: document.documentElement.scrollWidth - innerWidth, body: (() => { const b = document.querySelector(".panel__body"); return b ? b.scrollHeight - b.clientHeight : 0; })() }));
  console.log(name, JSON.stringify(m), p.errors.length ? p.errors.join(" | ") : "");
  p.errors.length = 0;
}
await b.close();
