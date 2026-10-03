// the browser gate's other viewports (check-web-browser-quality.mjs): tablets, short, compact, wide
import { open, go } from "./pw.mjs";
const VP = [[768, 1024], [1024, 768], [1280, 640], [1366, 768], [1920, 920]]; // + the 3 design sizes live in bench.mjs
const ST = ["x=1", "area=aparencia", "area=vitrine", "area=pedidos", "area=pagamentos", "area=clientes", "area=avancado", "demo=first", "panel=marca", "panel=horarios", "panel=horarios&day=6", "panel=recebe", "panel=boasvindas", "panel=boasvindas&tab=regra", "panel=boasvindas&tab=porque", "panel=boasvindas&tab=testar", "panel=clube&tab=banner", "panel=cupons", "panel=protecao", "index=1", "demo=longdata&area=vitrine", "demo=longdata&panel=cupons"];
const b = await open(); let bad = 0;
for (const [w, h] of VP) for (const theme of ["light", "dark"]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
  for (const s of ST) {
    await go(p, s + "&theme=" + theme);
    const m = await p.evaluate(() => { const clip = []; for (const el of document.querySelectorAll(".card, .tile, .hero, .rowtile, .jrow, .li, .cpn, .rcard")) { const r = el.getBoundingClientRect(); if (r.width && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2)) clip.push(el.className.split(" ")[0] + "+" + (el.scrollHeight - el.clientHeight)); } const pb = document.querySelector(".panel__body, .ix__main"); return { page: Math.max(0, document.documentElement.scrollHeight - innerHeight), sw: document.documentElement.scrollWidth - innerWidth, body: pb ? Math.max(0, pb.scrollHeight - pb.clientHeight - 1) : 0, clip }; });
    const fail = (m.page && h >= 700) || m.sw > 0 || m.body || m.clip.length || errs.length;
    if (fail) { bad++; console.log(w + "x" + h, theme, s, JSON.stringify(m), errs.splice(0).join("|")); }
  }
  await ctx.close();
}
await b.close(); console.log("failures", bad);
