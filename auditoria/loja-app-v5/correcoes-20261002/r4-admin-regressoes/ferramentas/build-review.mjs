// Monta o pacote de revisao das 25 regressoes estruturais do portao do painel
// (R4, agente do painel): um HTML autocontido, sem rede, para o dono decidir
// regressao a regressao entre "aceitar como baseline nova" e "consertar".
// Entradas (scratch/r4-admin): r3-regressions-{light,dark}.txt (as linhas do
// portao na R3), review/dump-*.json (contrato medido agora, na arvore da R4),
// review/images.json (as capturas em WebP) e explanations.json (o porque).
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const HERE = new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const OUT = process.argv[2];
const read = async (name) => readFile(`${HERE}${name}`, "utf8");
const json = async (name) => JSON.parse(await read(name));

const VIEWPORTS = {
  mobile: "390×844 (celular)",
  "tablet-portrait": "768×1024 (tablet em pé)",
  "tablet-landscape": "1024×768 (tablet deitado)",
  short: "1280×640 (notebook baixo)",
  compact: "1366×768 (notebook)",
  desktop: "1440×900 (computador)",
  wide: "1920×920 (tela larga)",
};

function parseR3(text) {
  const map = new Map();
  for (const line of text.split("\n").filter(Boolean)) {
    const match = /^- structural regression at ([^:]+:[^:]+): (.*)\. Review screenshots before running .*$/.exec(line.trim());
    if (match) map.set(match[1], match[2]);
  }
  return map;
}

const r3 = { light: parseR3(await read("r3-regressions-light.txt")), dark: parseR3(await read("r3-regressions-dark.txt")) };
const keys = [...new Set([...r3.light.keys(), ...r3.dark.keys()])].sort((a, b) => {
  const [va, ra] = a.split(":");
  const [vb, rb] = b.split(":");
  return ra === rb ? Object.keys(VIEWPORTS).indexOf(va) - Object.keys(VIEWPORTS).indexOf(vb) : ra.localeCompare(rb);
});
const dumps = {};
for (const run of ["light-a", "light-b", "dark-a", "dark-b"]) {
  for (const entry of await json(`review/dump-${run}.json`)) dumps[`${entry.theme}|${entry.key}`] = { ...entry, run };
}
const images = await json("review/images.json");
const imageClass = new Map();
const explanations = await json("explanations.json");

const escape = (value) =>
  String(value).replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]);

/** Os indices de ancora que a diferenca cita (ou todos que mudaram de lugar ou de identidade). */
/*
 * As ancoras que o PORTAO cita (`visualAnchors[N]` na linha da regressao). Quando
 * a contagem de ancoras mudou, o portao nao cita indice nenhum: ai entram as
 * caixas de estrutura (as 12 primeiras) que mudaram alem da tolerancia dele
 * (24 px em x, y e altura; 8 px na largura) ou trocaram de identidade.
 */
function changedAnchors(entry) {
  const expected = entry.expected;
  const actual = entry.contract;
  const cited = [...new Set([...entry.differences.join(" ").matchAll(/visualAnchors\[(\d+)\]/g)].map((match) => Number(match[1])))];
  const indices = cited.length
    ? cited
    : Array.from({ length: Math.min(12, Math.max(expected?.visualAnchors?.length ?? 0, actual?.visualAnchors?.length ?? 0)) }, (_, index) => index);
  const out = [];
  for (const index of indices) {
    const a = expected?.visualAnchors?.[index];
    const b = actual?.visualAnchors?.[index];
    if (!a || !b) {
      if (cited.length) out.push({ index, expected: a ?? null, actual: b ?? null, kind: a ? "sumiu" : "nova" });
      continue;
    }
    const identity = a.tag !== b.tag || (a.classes ?? []).join(".") !== (b.classes ?? []).join(".");
    const moved =
      ["x", "y", "height"].some((side) => Math.abs(a.rect4[side] - b.rect4[side]) > 24) ||
      Math.abs(a.rect4.width - b.rect4.width) > 8;
    if (cited.length || identity || moved) out.push({ index, expected: a, actual: b, kind: identity ? "trocou" : "mexeu" });
  }
  return out;
}

const anchorName = (anchor) =>
  anchor ? `${anchor.tag}${(anchor.classes ?? []).length ? `.${anchor.classes.join(".")}` : ""}` : "—";

function overlay(entry, image, which) {
  const changed = changedAnchors(entry);
  const [vw, vh] = [image.width, image.height];
  const boxes = changed
    .map((change) => {
      const anchor = which === "expected" ? change.expected : change.actual;
      if (!anchor) return "";
      const { x, y, width, height } = anchor.rect4;
      if (x > vw || y > vh || x + width < 0 || y + height < 0) return "";
      const cls = which === "expected" ? "bx bx--expected" : "bx bx--actual";
      return `<rect class="${cls}" x="${x}" y="${y}" width="${Math.max(width, 2)}" height="${Math.max(height, 2)}"><title>[${change.index}] ${escape(anchorName(anchor))} ${x},${y} ${width}×${height}</title></rect><text class="bx__n" x="${Math.max(x + 4, 4)}" y="${Math.max(y + 14, 14)}">${change.index}</text>`;
    })
    .join("");
  return `<svg class="shot__svg" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="xMinYMin meet" aria-hidden="true">${boxes}</svg>`;
}

function figure(entry, theme, which, caption) {
  if (!entry) return `<figure class="shot shot--missing"><figcaption>${escape(caption)}: sem captura</figcaption></figure>`;
  const image = images[`shots-${entry.run}/${entry.screenshot}`];
  if (!image) return `<figure class="shot shot--missing"><figcaption>${escape(caption)}: captura ausente (${escape(entry.screenshot)})</figcaption></figure>`;
  // Cada captura entra UMA vez no arquivo (classe com o fundo, no <style>); o
  // par "baseline x agora" reaproveita a mesma imagem com caixas diferentes.
  const name = `shots-${entry.run}/${entry.screenshot}`;
  if (!imageClass.has(name)) imageClass.set(name, `im${imageClass.size}`);
  return `<figure class="shot"><div class="shot__frame" style="aspect-ratio:${image.width} / ${image.height}"><div class="shot__img ${imageClass.get(name)}" role="img" aria-label="${escape(caption)}"></div>${overlay(entry, image, which)}</div><figcaption>${escape(caption)}</figcaption></figure>`;
}

/** A tela de HOJE, sem caixa nem numero: e o que o dono olha para decidir. */
function cleanFigure(entry, caption) {
  if (!entry) return "";
  const name = `shots-${entry.run}/${entry.screenshot}`;
  const image = images[name];
  if (!image) return "";
  if (!imageClass.has(name)) imageClass.set(name, `im${imageClass.size}`);
  return `<figure class="shot shot--clean"><div class="shot__frame" style="aspect-ratio:${image.width} / ${image.height}"><div class="shot__img ${imageClass.get(name)}" role="img" aria-label="${escape(caption)}"></div></div></figure>`;
}

/*
 * O BLOCO "PARA VOCE DECIDIR" (revisao de UX da R4, M4): uma tela, quatro
 * cartoes (um por causa), sem jargao do portao, e UMA pergunta no fim. Os 25
 * cartoes tecnicos descem dobrados. Cada cartao mostra a tela de hoje num
 * tamanho que representa o grupo.
 */
const DECIDE = {
  "nav-sinapse": {
    key: "desktop:/app/settings",
    title: "Configurações: um item novo no menu",
    what: "O menu da esquerda de Configurações ganhou o item “Sinapse Chegada”, das Entregas V3 (28/09).",
    why: "É uma tela que já está no ar, para quem cuida das entregas. Nada sumiu e nada ficou por cima de nada.",
  },
  "nav-mobile": {
    key: "mobile:/app/settings",
    title: "Configurações no celular: a lista virou um botão",
    what: "No celular e no tablet em pé, a lista das 18 seções que vinha antes de tudo virou o botão “Trocar seção”.",
    why: "Feito de propósito: o conteúdo aparece logo, e qualquer seção continua a um toque.",
  },
  "delivery-v3": {
    key: "desktop:/app/delivery",
    title: "Entregas: a lista da esquerda redesenhada",
    what: "A lista de Entregas é a das Entregas V3 (28 e 29/09): abas Saídas, Na rua e Recolher, e o seletor de cima saiu.",
    why: "É o desenho novo, já no ar. Vale só olhar na captura se o seletor de cima saiu do jeito que você queria.",
  },
  "rail-short": {
    key: "short:/app/overview",
    title: "Notebook de tela baixa: a faixa de ícones",
    what: "Numa tela baixa (1280×640), a faixa dos ícones da esquerda agora vai até o fim e rola por dentro.",
    why: "Era um conserto: com pouca altura os ícones desciam por cima do botão da conta. Nenhum ícone mudou de lugar.",
  },
};
function decideBlock() {
  const cards = Object.entries(DECIDE).map(([id, item]) => {
    const members = keys.filter((key) => explanations.keys[key] === id).length;
    const shot = cleanFigure(dumps[`light|${item.key}`], `A tela hoje: ${item.title}`);
    return `<article class="decide__card"><h3>${escape(item.title)}</h3>${shot}<p><strong>O que mudou:</strong> ${escape(item.what)}</p><p><strong>Por quê:</strong> ${escape(item.why)}</p><p class="decide__count">${members} das ${keys.length} diferenças · recomendo aceitar</p></article>`;
  });
  return `<section class="decide" aria-labelledby="decide-title">
<h2 id="decide-title">Para você decidir</h2>
<div class="decide__grid">${cards.join("")}</div>
<p class="decide__ask"><strong>Responda “aceito os 4”</strong> ou diga qual tela quer consertar. A regravação da foto de referência e a conferência das capturas ficam com a gente.</p>
<p class="small">Para ser exato: a foto de referência foi gravada em 24/09 e ajustada à mão em 03/10 (R3), quando o botão da Sinapse saiu do canto da tela (131 telas). Nenhuma outra mudança foi feita nela.</p>
</section>`;
}

function numbersTable(entry) {
  if (!entry) return "";
  const rows = [];
  for (const field of ["stableVisibleTextLengthBand", "visibleInteractiveCount", "visibleSectionCount", "visibleDialogCount", "visibleLandmarkCount"]) {
    const a = entry.expected?.[field];
    const b = entry.contract?.[field];
    if (a === b) continue;
    rows.push(`<tr><th scope="row">${escape(LABELS[field] ?? field)}</th><td>${escape(a)}</td><td>${escape(b)}</td><td>${typeof a === "number" && typeof b === "number" ? (b - a > 0 ? "+" : "") + (b - a) : ""}</td></tr>`);
  }
  const ea = entry.expected?.visualAnchors?.length;
  const ca = entry.contract?.visualAnchors?.length;
  if (ea !== ca) rows.push(`<tr><th scope="row">Âncoras visuais</th><td>${ea}</td><td>${ca}</td><td>${ca - ea > 0 ? "+" : ""}${ca - ea}</td></tr>`);
  for (const change of changedAnchors(entry).slice(0, 8)) {
    const before = change.expected ? `${anchorName(change.expected)} ${change.expected.rect4.x},${change.expected.rect4.y} ${change.expected.rect4.width}×${change.expected.rect4.height}` : "—";
    const after = change.actual ? `${anchorName(change.actual)} ${change.actual.rect4.x},${change.actual.rect4.y} ${change.actual.rect4.width}×${change.actual.rect4.height}` : "—";
    rows.push(`<tr><th scope="row">Âncora [${change.index}] (${change.kind})</th><td class="mono">${escape(before)}</td><td class="mono">${escape(after)}</td><td></td></tr>`);
  }
  return `<table class="nums"><thead><tr><th scope="col">Medida</th><th scope="col">Baseline espera</th><th scope="col">Medido agora</th><th scope="col">Δ</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}
const LABELS = {
  stableVisibleTextLengthBand: "Faixa de texto visível (caracteres, de 32 em 32)",
  visibleInteractiveCount: "Controles interativos visíveis",
  visibleSectionCount: "Seções visíveis",
  visibleDialogCount: "Diálogos visíveis",
  visibleLandmarkCount: "Marcos (landmarks)",
};

const cards = [];
const summary = { total: keys.length, same: 0, accept: 0, fix: 0 };
for (const key of keys) {
  const [viewport, route] = key.split(":");
  const light = dumps[`light|${key}`];
  const dark = dumps[`dark|${key}`];
  const group = explanations.keys[key];
  const why = explanations.groups[group];
  if (!why) throw new Error(`sem explicacao para ${key} (${group})`);
  const nowLight = light?.differences?.join("; ") ?? "(não medido)";
  const sameLight = nowLight === r3.light.get(key);
  const nowDark = dark?.differences?.join("; ") ?? "(não medido)";
  const sameDark = nowDark === r3.dark.get(key);
  if (sameLight && sameDark) summary.same += 1;
  summary[why.recommendation === "aceitar" ? "accept" : "fix"] += 1;
  cards.push(`<article class="card" id="${escape(key.replace(/[^a-z0-9]+/gi, "-"))}">
  <header class="card__head">
    <h2><span class="route">${escape(route)}</span> <span class="vp">${escape(VIEWPORTS[viewport] ?? viewport)}</span></h2>
    <p class="rec rec--${why.recommendation === "aceitar" ? "ok" : "fix"}">${why.recommendation === "aceitar" ? "Recomendação: aceitar como baseline nova" : "Recomendação: consertar"}</p>
  </header>
  <p class="why"><strong>O que mudou:</strong> ${escape(why.what)}</p>
  <p class="why why--rec"><strong>Por quê:</strong> ${escape(why.reason)}</p>
  ${explanations.notes?.[key] ? `<p class="why"><strong>Nesta tela:</strong> ${escape(explanations.notes[key])}</p>` : ""}
  <div class="pair">
    ${figure(light, "light", "expected", "Claro — caixas tracejadas: onde a baseline espera as âncoras que mudaram")}
    ${figure(light, "light", "actual", "Claro — caixas cheias: onde elas estão agora")}
  </div>
  <div class="pair">
    ${figure(dark, "dark", "expected", "Escuro — baseline (tracejado)")}
    ${figure(dark, "dark", "actual", "Escuro — agora (cheio)")}
  </div>
  <details class="nums-wrap"><summary>Números: baseline × medido agora (tema claro)</summary>${numbersTable(light)}</details>
  <details class="nums-wrap"><summary>A linha do portão (claro e escuro), na R3 e agora</summary>
    <p class="mono small"><b>Claro, R3:</b> ${escape(r3.light.get(key) ?? "—")}</p>
    <p class="mono small"><b>Claro, agora:</b> ${escape(nowLight)} ${sameLight ? "<em>(idêntica)</em>" : "<em>(diferente)</em>"}</p>
    <p class="mono small"><b>Escuro, R3:</b> ${escape(r3.dark.get(key) ?? "—")}</p>
    <p class="mono small"><b>Escuro, agora:</b> ${escape(nowDark)} ${sameDark ? "<em>(idêntica)</em>" : "<em>(diferente)</em>"}</p>
  </details>
</article>`);
}

const groupsHtml = Object.entries(explanations.groups)
  .map(([id, group]) => {
    const members = keys.filter((key) => explanations.keys[key] === id);
    return `<li><a href="#g-${escape(id)}">${escape(group.title)}</a> — ${members.length} ${members.length === 1 ? "regressão" : "regressões"} · <span class="rec-inline rec--${group.recommendation === "aceitar" ? "ok" : "fix"}">${group.recommendation === "aceitar" ? "aceitar" : "consertar"}</span></li>`;
  })
  .join("");

const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Regressões do painel</title>
<style>
:root{--bg:#f6f3ee;--surface:#fffdf9;--ink:#201c18;--muted:#5d554c;--line:#ddd5ca;--ok:#1d6b45;--ok-bg:#e3f2e8;--fix:#9a3b12;--fix-bg:#fbe7dc;--exp:#c77700;--act:#1f5fbf;color-scheme:light}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#151311;--surface:#1f1c19;--ink:#f1ece4;--muted:#b8ad9f;--line:#3a342e;--ok:#7fd3a2;--ok-bg:#16301f;--fix:#f2a77f;--fix-bg:#3a1f12;--exp:#ffb547;--act:#7db0ff;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#151311;--surface:#1f1c19;--ink:#f1ece4;--muted:#b8ad9f;--line:#3a342e;--ok:#7fd3a2;--ok-bg:#16301f;--fix:#f2a77f;--fix-bg:#3a1f12;--exp:#ffb547;--act:#7db0ff;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1180px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:1.6rem;line-height:1.2;margin:0 0 8px}
.lead{color:var(--muted);margin:0 0 16px;max-width:72ch}
.box{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;margin:16px 0}
.box h2{font-size:1.05rem;margin:0 0 8px}
.box ul{margin:0;padding-left:1.2rem}
.stats{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0}
.stat{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px 12px}
.stat b{display:block;font-size:1.3rem}
.group{margin:32px 0 8px;font-size:1.25rem}
.group-why{color:var(--muted);margin:0 0 12px;max-width:80ch}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;margin:12px 0}
.card__head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px}
.card h2{font-size:1.05rem;margin:0}
.route{font-family:ui-monospace,Consolas,monospace}
.vp{color:var(--muted);font-weight:500}
.rec{margin:0;padding:4px 10px;border-radius:999px;font-weight:700;font-size:.85rem}
.rec--ok{background:var(--ok-bg);color:var(--ok)}
.rec--fix{background:var(--fix-bg);color:var(--fix)}
.rec-inline{padding:0 8px;border-radius:999px;font-weight:700;font-size:.85rem}
.why{margin:8px 0 0;max-width:90ch}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:12px;margin-top:12px}
.shot{margin:0}
.shot__frame{position:relative;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#000}
.shot__img{position:absolute;inset:0;background-size:100% 100%;background-repeat:no-repeat}
.shot__svg{position:absolute;inset:0;width:100%;height:100%}
.bx{fill:none;stroke-width:4}
.bx--expected{stroke:var(--exp);stroke-dasharray:14 8}
.bx--actual{stroke:var(--act)}
.bx__n{fill:#fff;stroke:#000;stroke-width:4px;paint-order:stroke;font:700 22px system-ui,sans-serif}
figcaption{font-size:.85rem;color:var(--muted);margin-top:4px}
.shot--missing{padding:16px;border:1px dashed var(--line);border-radius:10px}
.nums-wrap{margin-top:10px}
.nums-wrap summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center;gap:8px}
.nums-wrap summary::before{content:"▸";color:var(--muted)}
.nums-wrap[open] summary::before{content:"▾"}
a{color:var(--act)}
.nums{width:100%;border-collapse:collapse;font-size:.85rem;display:block;overflow-x:auto}
.nums th,.nums td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
.mono{font-family:ui-monospace,Consolas,monospace}
.small{font-size:.8rem;overflow-wrap:anywhere}
.legend{display:flex;flex-wrap:wrap;gap:16px;font-size:.9rem;color:var(--muted)}
.legend i{display:inline-block;width:28px;height:0;border-top:4px solid var(--act);vertical-align:middle;margin-right:6px}
.legend i.exp{border-top:4px dashed var(--exp)}
.decide{background:var(--surface);border:2px solid var(--ok);border-radius:16px;padding:16px;margin:16px 0}
.decide h2{font-size:1.25rem;margin:0 0 12px}
.decide__grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:12px}
.decide__card{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:12px}
.decide__card h3{font-size:1rem;margin:0 0 8px}
.decide__card p{margin:8px 0 0}
.decide__count{color:var(--ok);font-weight:700;font-size:.9rem}
.decide__ask{font-size:1.1rem;margin:16px 0 4px}
.shot--clean .shot__frame{max-height:200px}
.shot--clean .shot__img{background-size:100% auto;background-position:top left}
@media (max-width:600px){.shot--clean .shot__frame{max-height:110px}.decide__card p{margin-top:6px}}
.tech{margin-top:24px}
.tech>summary{cursor:pointer;font-weight:700;font-size:1.05rem;min-height:44px;display:flex;align-items:center;gap:8px}
.tech>summary::before{content:"▸";color:var(--muted)}
.tech[open]>summary::before{content:"▾"}
${[...imageClass].map(([name, cls]) => `.${cls}{background-image:url(${images[name].src})}`).join(String.fromCharCode(10))}
</style>
</head>
<body>
<main>
<h1>Quatro mudanças no painel para você aprovar</h1>
<p class="lead">O teste automático das telas do painel compara cada tela com uma foto de referência de 24/09. Quatro mudanças feitas depois disso aparecem como diferença, e todas foram feitas de propósito. Olhe as quatro telas abaixo e responda.</p>
${decideBlock()}
<details class="tech"><summary>Detalhes técnicos (as ${keys.length} linhas do portão, com números e caixas)</summary>
<p class="lead">O portão do navegador do painel (<span class="mono">check-web-browser-quality</span>) acusa as mesmas 25 diferenças desde a base <span class="mono">1e567491</span> (R0): a tela mudou e a baseline estrutural, gravada em 24/09 no contêiner Linux, não. Este pacote mostra cada uma para você decidir: aceitar a tela de hoje como baseline nova, ou consertar a tela. Nada foi regravado.</p>
<section class="box">
<h2>Como ler</h2>
<ul>
<li>Cada cartão é uma linha do portão: rota, tamanho de tela e tema (claro e escuro).</li>
<li>Não há captura da época da baseline (ela foi gravada no contêiner em 24/09 e as capturas não ficaram). Por isso as duas imagens de cada par são a tela de <b>hoje</b>: à esquerda com as caixas onde a baseline <b>esperava</b> as âncoras que mudaram (tracejado), à direita com as caixas onde elas <b>estão agora</b> (cheio). Os números exatos ficam em “Números”.</li>
<li>Medido em ${escape(explanations.measuredAt)} na árvore da R4 (${escape(explanations.tree)}), com o mesmo Chrome do portão. A linha de cada regressão foi comparada, texto a texto, com a da prova final da R3.</li>
</ul>
<div class="legend" aria-hidden="true"><span><i class="exp"></i>baseline espera</span><span><i></i>medido agora</span></div>
<div class="stats">
<div class="stat"><b>${summary.total}</b>regressões</div>
<div class="stat"><b>${summary.same}</b>idênticas às da R3 nos dois temas</div>
<div class="stat"><b>${summary.accept}</b>recomendo aceitar</div>
<div class="stat"><b>${summary.fix}</b>recomendo consertar</div>
</div>
</section>
<section class="box">
<h2>Os grupos</h2>
<ul>${groupsHtml}</ul>
<p class="small">Aceitar = rodar <span class="mono">pnpm check:web:browser:rebaseline</span> no contêiner Linux (a gravação no Windows é proibida pelo próprio script), revisar as capturas que ele gera e mesclar as duas baselines. Consertar = abrir a tarefa na tela citada; a baseline fica como está.</p>
</section>
${Object.entries(explanations.groups)
  .map(([id, group]) => {
    const members = keys.filter((key) => explanations.keys[key] === id);
    const memberCards = members.map((key) => cards[keys.indexOf(key)]).join("\n");
    return `<h2 class="group" id="g-${escape(id)}">${escape(group.title)}</h2><p class="group-why">${escape(group.summary)}</p>${memberCards}`;
  })
  .join("\n")}
</details>
</main>
</body>
</html>
`;
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, html);
console.log(`${OUT}: ${(html.length / 1024 / 1024).toFixed(1)} MB; ${JSON.stringify(summary)}`);
