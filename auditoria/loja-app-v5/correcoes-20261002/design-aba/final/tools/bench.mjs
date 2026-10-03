// node tools/bench.mjs [--quick]  — measures every state: page scroll, panel body overflow, hidden clipping,
// inputs < 16 px, targets < 44 px, controls inside the Sinapse 96×96 corner, JS errors, AA contrast of badges over the branch colour.
// Writes shots/bench.json + prints a summary. This is the base of the browser-gate case `settings-storefront` (SPEC §11).
import { writeFileSync } from "node:fs";
import { open, pageAt, go } from "./pw.mjs";

const PANELS = {
  situacao: [""], pronta: [""], marca: ["fotos", "nomes"], sobre: ["sobre", "contato"], cor: ["tema", "cor"], entrada: [""], aviso: [""],
  banners: [""], stories: [""], destaques: ["categoria", "peca", "novo"], jeito: ["produto", "finalizacao", "capa"], meio: [""],
  recebe: [""], horarios: ["semana", "datas", "pausa"], tempos: ["preparo", "minimo", "frete"], mesas: [""], acompanhamento: ["mostrar", "mapa"],
  pix: [""], cartao: ["cartao", "parcelas"], entrega: [""], contamp: [""],
  cupons: ["lista", "uso"], boasvindas: ["presente", "regra", "porque", "testar"], clube: ["programa", "niveis", "recompensas", "banner"], avaliacoes: ["config", "recebidas"], contacliente: [""], privacidade: [""],
  endereco: ["endereco", "anteriores"], protecao: ["modo", "hora", "dinheiro", "pedido", "mapa"], diagnostico: [""], agendados: [""], sms: [""],
};
const EXTRA = [
  "area=aparencia", "area=vitrine", "area=pedidos", "area=pagamentos", "area=clientes", "area=avancado", "x=1",
  "demo=first", "demo=off", "demo=paused", "demo=closed", "demo=couponsoff", "demo=couponsoff&area=clientes", "demo=accountdown", "demo=nostorage&panel=marca", "demo=noaccount&panel=boasvindas&tab=regra",
  "demo=longdata&area=vitrine", "demo=longdata&area=clientes", "demo=longdata&panel=banners", "demo=longdata&panel=stories", "demo=longdata&panel=cupons", "demo=longdata&panel=clube&tab=niveis", "demo=longdata&panel=clube&tab=recompensas", "demo=longdata&panel=destaques&tab=peca",
  "panel=banners&sub=b2", "panel=banners&sub=b2&subtab=imagem", "panel=banners&sub=b4&subtab=imagem", "panel=banners&sub=b2&subtab=toque", "panel=banners&sub=b2&subtab=quando", "panel=stories&sub=s2", "panel=stories&sub=s2&subtab=imagem",
  "panel=cupons&sub=c1", "panel=cupons&sub=c1&subtab=quem", "panel=cupons&sub=c1&subtab=vitrine", "panel=cupons&sub=c1&subtab=quando", "panel=clube&tab=recompensas&rw=r1", "panel=clube&tab=banner&grp=art", "panel=clube&tab=banner&grp=act",
  "panel=horarios&day=6", "panel=privacidade&lgpd=1", "panel=privacidade&lgpd=1&confirm=erase", "area=pedidos&confirm=acceptsDelivery", "confirm=enabled", "panel=endereco&edit=slug.slug:fishop-centro&confirm=slug",
  "panel=boasvindas&tab=testar&wstep=sacola", "panel=boasvindas&tab=testar&wstep=conta", "panel=boasvindas&tab=testar&wstep=pagar", "panel=boasvindas&tab=testar&wstep=enviar", "panel=boasvindas&profile=member&tab=porque",
  "index=1", "index=1&q=troco", "index=1&ixarea=clientes", "sim=closed", "sim=paused", "mpv=1", "demo=saveerror", "demo=session", "demo=loadfail",
];
const quick = process.argv.includes("--quick");
const states = [...EXTRA, ...Object.entries(PANELS).flatMap(([p, tabs]) => tabs.map((t) => `panel=${p}${t ? "&tab=" + t : ""}`))];
const sizes = [1440, 1280, 390], themes = quick ? ["light"] : ["light", "dark"];

function measure() {
  const out = { scroll: 0, body: 0, clipped: [], smallInput: [], smallTarget: [], sinapse: [], contrast: [] };
  const de = document.documentElement;
  out.scroll = Math.max(de.scrollHeight - innerHeight, de.scrollWidth - innerWidth, 0);
  const b = document.querySelector(".panel__body"); if (b) out.body = Math.max(0, b.scrollHeight - b.clientHeight - 1);
  const ix = document.querySelector(".ix__main"); if (ix) out.body = Math.max(out.body, ix.scrollHeight - ix.clientHeight - 1);
  const vis = (el) => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const s = getComputedStyle(el); return s.visibility !== "hidden" && s.display !== "none" && !el.closest("[hidden],.pv,.msheet__ctl .pv__stage,#phone-screen,.popover--proto,.proto-btn"); };
  const label = (el) => (el.getAttribute("aria-label") || el.textContent || el.className || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
  // hidden clipping: overflow hidden + content larger (ignoring images/illustrations and the phone)
  for (const el of document.querySelectorAll(".card, .tile, .panel__body *, .lnav *, .hero *, .ix *, .m-home *, .m-area *")) {
    if (!vis(el) || el.closest("#phone-screen, .phone, .mini, .marca-vis, .bthumb, .featvis, .sdot, .wa__img")) continue;
    const s = getComputedStyle(el);
    if ((s.overflow === "hidden" || s.overflowX === "hidden" || s.overflowY === "hidden" || s.textOverflow === "ellipsis") && el.children.length === 0 && el.textContent.trim()) {
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) out.clipped.push(label(el));
    }
  }
  for (const el of document.querySelectorAll(".card, .tile, .hero, .rowtile, .jrow, .mtile, .mcard, .rcard, .li, .cpn")) { if (!vis(el)) continue; if (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) out.clipped.push("BOX " + label(el).slice(0, 30) + " +" + (el.scrollHeight - el.clientHeight)); }
  for (const el of document.querySelectorAll("input:not([type=range]):not([type=color]):not([type=radio]):not([type=checkbox]), textarea, select")) {
    if (!vis(el) || el.closest(".popover")) continue; const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 16) out.smallInput.push(label(el) + " " + fs);
  }
  const ctrls = document.querySelectorAll("button, a[href], [role=switch], [role=tab], [role=radio], input, textarea, select, summary");
  for (const el of ctrls) {
    if (!vis(el) || el.closest(".rail, .top, .mbar, .popover, .sinapse") || el.classList.contains("card__open")) continue;
    const r = el.getBoundingClientRect();
    const inText = el.closest("p, .f__hint, .note, .tip, .alert, .wrule, .pv__scr, .card__foot, .hint") && el.classList.contains("linkbtn");
    if (!inText && (r.height < 43.5 || r.width < 43.5) && !el.matches("input[type=color]")) out.smallTarget.push(label(el) + ` ${Math.round(r.width)}×${Math.round(r.height)}`);
    const sin = document.querySelector(".sinapse"); if (sin && getComputedStyle(sin).display !== "none" && r.right > innerWidth - 96 && r.bottom > innerHeight - 96 - (innerWidth < 768 ? 66 : 0) && r.top < innerHeight - (innerWidth < 768 ? 66 : 0)) out.sinapse.push(label(el));
  }
  // contrast of text on its own background for pills and badges (AA 4.5)
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(",").map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.9) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  for (const el of document.querySelectorAll(".pill, .count, .paychip, .tagc, .srv, .savesum, .st, .hero__status, .rcard small, .why__t small, .checks2 b, .rulec__h .pill")) {
    if (!vis(el)) continue; const fg = parse(getComputedStyle(el).color); if (!fg) continue; const bg = bgOf(el);
    const mix = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
    const L1 = lum(mix), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    if (ratio < 4.5) out.contrast.push(label(el) + " " + ratio.toFixed(2));
  }
  return out;
}

const b = await open();
const report = [];
const tot = { states: 0, scroll: 0, body: 0, clipped: 0, smallInput: 0, smallTarget: 0, sinapse: 0, contrast: 0, errors: 0 };
for (const size of sizes) for (const theme of themes) {
  const p = await pageAt(b, size);
  for (const st of states) {
    const hash = `${st}&theme=${theme}`;
    await go(p, hash);
    const m = await p.evaluate(measure);
    m.errors = p.errors.splice(0);
    const bad = m.scroll || m.body || m.clipped.length || m.smallInput.length || m.smallTarget.length || m.sinapse.length || m.contrast.length || m.errors.length;
    tot.states++; for (const k of ["scroll", "body"]) if (m[k]) tot[k]++; for (const k of ["clipped", "smallInput", "smallTarget", "sinapse", "contrast", "errors"]) tot[k] += m[k].length;
    if (bad) report.push({ size, theme, hash: st, ...m });
  }
  await p.context().close();
}
await b.close();
writeFileSync(new URL("../shots/bench.json", import.meta.url), JSON.stringify({ totals: tot, issues: report }, null, 1));
console.log(JSON.stringify(tot));
const agg = (k) => { const m = new Map(); for (const r of report) for (const x of (Array.isArray(r[k]) ? r[k] : r[k] ? [r.hash + " " + r[k]] : [])) m.set(x.replace(/[\d.]+×[\d.]+$/, "").replace(/ [\d.]+$/, ""), (m.get(x.replace(/[\d.]+×[\d.]+$/, "").replace(/ [\d.]+$/, "")) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 14); };
for (const k of ["body", "clipped", "smallInput", "smallTarget", "sinapse", "contrast", "errors"]) { const a = agg(k); if (a.length) console.log("\n" + k + ":\n  " + a.map(([x, n]) => n + "× " + x).join("\n  ")); }
for (const r of report.filter((r) => r.scroll || r.body)) console.log("overflow", r.size, r.theme, r.hash, "page", r.scroll, "body", r.body);
