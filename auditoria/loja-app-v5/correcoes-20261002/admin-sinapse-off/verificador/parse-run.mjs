// Le a saida do gate-copia do verificador (stderr quebrado pelo PowerShell)
// e devolve as linhas FABCOUNT e MEASURE como JSON.
import { readFileSync } from "node:fs";
const raw = readFileSync(process.argv[2], "utf8").replace(/^﻿/, "").replace(/\r?\n/g, "");
const take = (tag) => {
  const items = [];
  let at = 0;
  while ((at = raw.indexOf(tag + " {", at)) !== -1) {
    let i = at + tag.length + 1, depth = 0, inStr = false, esc = false;
    for (; i < raw.length; i++) {
      const ch = raw[i];
      if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) break; }
    }
    try { items.push(JSON.parse(raw.slice(at + tag.length + 1, i + 1))); } catch { /* eco truncado do PowerShell */ }
    at = i;
  }
  return items;
};
const fab = take("FABCOUNT");
const uniq = new Map(fab.map((x) => [`${x.theme}|${x.viewport}|${x.path}`, x]));
const measures = take("MEASURE").map((m) => {
  const o = m.own, axis = o.phone?.cx;
  const d = (v) => (axis == null || v == null ? null : +(v - axis).toFixed(2));
  return {
    theme: m.theme, size: m.size, state: m.state, viewport: o.viewport, file: m.file,
    phoneCx: axis, phoneScale: o.phoneScale, pagerCx: o.pager?.cx ?? null, labelCx: o.label?.cx ?? null,
    dPager: d(o.pager?.cx), dLabel: d(o.label?.cx), dTitleInk: d(o.titleInk), dHintInk: d(o.hintInk),
    arrowsW: [o.prev?.width ?? null, o.next?.width ?? null],
    gapLeft: o.prev && o.phone ? +(o.phone.left - o.prev.left).toFixed(2) : null,
    gapRight: o.next && o.phone ? +(o.next.right - o.phone.right).toFixed(2) : null,
    title: o.titleText, hint: o.hintText, fabInDom: o.fabInDom, sheet: o.previewSheetOpen,
    benchPagerOffset: m.bench?.pagerOffset, benchLauncher: m.bench?.sinapseLauncher,
  };
});
console.log(JSON.stringify({ fabLines: fab.length, fabUnique: uniq.size, fabNonZero: [...uniq.values()].filter((x) => x.fabInDom !== 0), routes: [...uniq.keys()], measures }, null, 1));
