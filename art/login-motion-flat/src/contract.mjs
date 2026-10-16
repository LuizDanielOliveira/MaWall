/**
 * CONTRATO DO AO VIVO — o que um filme tem de cumprir para tocar no mesmo player
 * do login (worker → motion-frames.js → player.ts), e a prova de que os remendos
 * reproduzem cada quadro.
 *
 * checkContract(film, meta)
 *   - LAYER_KEYS: lista de nomes únicos, não vazia; layers(f, ctxFor) devolve uma
 *     string por chave em TODO quadro 0..TOTAL (camada sem nada = "").
 *   - draw(f, ctx) === layers(f, () => ctx).join("") com os mesmos recortes (o quadro
 *     inteiro e o ao vivo são o mesmo desenho).
 *   - Laço: as camadas de q TOTAL são as de q 0, byte a byte.
 *   - Abertura (START_FRAME) e pôster (POSTER) dentro do laço.
 *   - Cada camada é uma árvore SVG que motion-frames.parseTree entende (tags,
 *     atributos entre aspas duplas, sem texto solto): senão o worker troca a
 *     camada inteira a cada mudança (caro).
 *   - Nada de NaN/undefined/Infinity.
 *
 * simulateLive(film, meta)
 *   O player em Node: monta as camadas do quadro de abertura e aplica os remendos de
 *   createPatchSource (o MESMO código do worker) quadro a quadro, a volta inteira,
 *   num modelo de DOM mínimo (tag, atributos em ordem, filhos), com a semântica de
 *   player.ts (setAttribute de nome novo vai para o fim). Depois de cada quadro, cada
 *   camada é comparada com renderLayers daquele quadro. Mede o custo: setAttribute
 *   por quadro, markup novo por quadro (p95, máx), camadas trocadas inteiras.
 *
 * Neutro de ambiente; sem dependências além do motor.
 */
import { createRenderer, createContext, FPS } from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { createPatchSource, parseTree, OP } from "../../../restaurant-os/apps/web/src/auth/brand-motion/motion-frames.js";

const ENTITY = /&(amp|lt|gt|quot|#39);/g;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const decode = (v) => (v.includes("&") ? v.replace(ENTITY, (_, k) => ENTITIES[k]) : v);

/* ------------------------------------------------------------------------ */
/* Contrato                                                                  */
/* ------------------------------------------------------------------------ */

export function checkContract(film, meta) {
  const problems = [];
  const keys = film.LAYER_KEYS;
  if (!Array.isArray(keys) || !keys.length) problems.push("LAYER_KEYS ausente ou vazio");
  else {
    const seen = new Set();
    for (const k of keys) {
      if (typeof k !== "string" || !k) problems.push(`LAYER_KEYS: nome inválido ${JSON.stringify(k)}`);
      else if (seen.has(k)) problems.push(`LAYER_KEYS: "${k}" repetido`);
      seen.add(k);
    }
  }
  if (typeof film.layers !== "function") problems.push("buildFilm() não devolve layers(f, ctxFor)");
  if (typeof film.draw !== "function") problems.push("buildFilm() não devolve draw(f, ctx)");
  if (!(film.duration > 0)) problems.push("buildFilm() não devolve duration (s)");
  const total = Math.round((film.duration || 0) * FPS);
  if (total !== meta.total) problems.push(`duration × ${FPS} = ${total} ≠ TOTAL ${meta.total}`);
  if (film.frames !== undefined && film.frames !== meta.total) problems.push(`frames ${film.frames} ≠ TOTAL ${meta.total}`);
  for (const [nome, q] of [["START_FRAME (abertura)", meta.start], ["POSTER", meta.poster]]) {
    if (!(Number.isInteger(q) && q >= 0 && q < meta.total)) problems.push(`${nome} = ${q}: fora do laço 0..${meta.total - 1}`);
  }
  if (problems.length) return { ok: false, problems, stats: null };

  const R = createRenderer(film);
  const drawMismatch = [];
  const badShape = [];
  const nan = [];
  const unparsable = new Map();
  const errorsAt = [];
  let maxFrameChars = 0;
  let maxLayer = { chars: 0, key: null, q: 0 };
  for (let f = 0; f <= meta.total; f++) {
    let parts;
    try {
      const c1 = createContext();
      const whole = film.draw(f, c1);
      const c2 = createContext();
      parts = film.layers(f, () => c2);
      if (!Array.isArray(parts) || parts.length !== keys.length || parts.some((s) => typeof s !== "string")) {
        badShape.push(f);
        continue;
      }
      if (parts.join("") !== whole || c1.defs.join("") !== c2.defs.join("")) drawMismatch.push(f);
      const live = R.renderLayers(f / FPS);
      let chars = 0;
      live.forEach((s, i) => {
        chars += s.length;
        if (s.length > maxLayer.chars) maxLayer = { chars: s.length, key: keys[i], q: f };
        if (/NaN|undefined|Infinity/.test(s)) nan.push(`q${f}:${keys[i]}`);
        if (s && !parseTree(s)) unparsable.set(keys[i], (unparsable.get(keys[i]) || 0) + 1);
      });
      maxFrameChars = Math.max(maxFrameChars, chars);
    } catch (e) {
      errorsAt.push(`q${f}: ${e.message}`);
    }
  }
  if (errorsAt.length) problems.push(`exceção em ${errorsAt.length} quadro(s): ${errorsAt.slice(0, 3).join("; ")}`);
  if (badShape.length) problems.push(`layers() não devolve ${keys.length} strings em q ${badShape.slice(0, 10).join(", ")}`);
  if (drawMismatch.length) problems.push(`draw() ≠ layers().join("") em ${drawMismatch.length} quadro(s): q ${drawMismatch.slice(0, 10).join(", ")}`);
  if (nan.length) problems.push(`NaN/undefined/Infinity em ${nan.slice(0, 6).join(", ")}`);
  if (unparsable.size) problems.push(`camadas que o worker não analisa (troca inteira): ${[...unparsable].map(([k, c]) => `${k} (${c} q)`).join(", ")}`);
  const a = R.renderLayers(0);
  const b = R.renderLayers(meta.total / FPS);
  const loopDiff = a.map((s, i) => (s === b[i] ? null : keys[i])).filter(Boolean);
  if (loopDiff.length) problems.push(`laço: q ${meta.total} ≠ q 0 nas camadas ${loopDiff.join(", ")}`);
  return {
    ok: problems.length === 0,
    problems,
    stats: { layers: keys.length, frames: meta.total + 1, maxFrameKiB: +(maxFrameChars / 1024).toFixed(1), maxLayer: { ...maxLayer, kib: +(maxLayer.chars / 1024).toFixed(1) } },
  };
}

/* ------------------------------------------------------------------------ */
/* O player em Node                                                           */
/* ------------------------------------------------------------------------ */

const toNode = (t) => ({ tag: t.tag, attrs: t.names.map((nm, i) => [nm, decode(t.vals[i])]), kids: t.kids.map(toNode) });

function fragment(html) {
  const t = parseTree(html);
  if (!t) throw new Error(`markup que o modelo não analisa: ${html.slice(0, 80)}…`);
  return t.kids.map(toNode);
}

const canon = (node) => `<${node.tag}${node.attrs.map(([k, v]) => ` ${k}="${v}"`).join("")}>${node.kids.map(canon).join("")}</${node.tag}>`;
const canonSorted = (node) => `<${node.tag}${[...node.attrs].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([k, v]) => ` ${k}="${v}"`).join("")}>${node.kids.map(canonSorted).join("")}</${node.tag}>`;
const layerCanon = (root, f) => root.kids.map(f).join("");

function locate(root, path) {
  if (!path) return { node: root, parent: null, index: -1 };
  const steps = path.split(".").map(Number);
  let parent = root;
  for (let i = 0; i < steps.length - 1; i++) parent = parent.kids[steps[i]];
  const index = steps[steps.length - 1];
  const node = parent?.kids[index];
  if (!node) throw new Error(`caminho inexistente: "${path}"`);
  return { node, parent, index };
}

/** Aplica as operações de um quadro (formato de motion-frames.js) às camadas. Devolve contagens. */
function applyOps(roots, ops, count) {
  for (let i = 0; i < ops.length; ) {
    const layer = ops[i];
    const code = ops[i + 1];
    const path = ops[i + 2];
    const { node, parent, index } = locate(roots[layer], path);
    switch (code) {
      case OP.SET: {
        const name = ops[i + 3];
        const value = ops[i + 4];
        const at = node.attrs.findIndex(([k]) => k === name);
        if (at >= 0) node.attrs[at][1] = value;
        else node.attrs.push([name, value]);
        count.set++;
        i += 5;
        break;
      }
      case OP.DEL: {
        node.attrs = node.attrs.filter(([k]) => k !== ops[i + 3]);
        count.del++;
        i += 4;
        break;
      }
      case OP.HTML:
        node.kids = fragment(ops[i + 3]);
        count.html++;
        count.markup += ops[i + 3].length;
        i += 4;
        break;
      case OP.REPLACE:
        parent.kids.splice(index, 1, ...fragment(ops[i + 3]));
        count.replace++;
        count.markup += ops[i + 3].length;
        i += 4;
        break;
      case OP.INSERT: {
        const at = Math.min(ops[i + 3], node.kids.length);
        node.kids.splice(at, 0, ...fragment(ops[i + 4]));
        count.insert++;
        count.markup += ops[i + 4].length;
        i += 5;
        break;
      }
      case OP.REMOVE:
        parent.kids.splice(index, ops[i + 3]);
        count.remove++;
        i += 4;
        break;
      case OP.WRAP: {
        const pairs = ops[i + 4];
        const attrs = [];
        for (let k = 0; k < pairs; k++) attrs.push([ops[i + 5 + 2 * k], ops[i + 6 + 2 * k]]);
        parent.kids[index] = { tag: ops[i + 3], attrs, kids: [node] };
        count.wrap++;
        i += 5 + pairs * 2;
        break;
      }
      case OP.UNWRAP:
        parent.kids.splice(index, 1, ...node.kids);
        count.unwrap++;
        i += 3;
        break;
      case OP.WRAPN: {
        const pairs = ops[i + 5];
        const attrs = [];
        for (let k = 0; k < pairs; k++) attrs.push([ops[i + 6 + 2 * k], ops[i + 7 + 2 * k]]);
        const sibs = parent.kids.splice(index, ops[i + 3]);
        parent.kids.splice(index, 0, { tag: ops[i + 4], attrs, kids: sibs });
        count.wrap++;
        i += 6 + pairs * 2;
        break;
      }
      default:
        throw new Error(`operação desconhecida ${code}`);
    }
  }
}

const pct = (xs, p) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

export function simulateLive(film, meta) {
  const R = createRenderer(film);
  const src = createPatchSource(film, { start: meta.start });
  const roots = src.keyframe.map((html) => ({ tag: "svg", attrs: [], kids: html ? fragment(html) : [] }));
  const keyBytes = src.keyframe.reduce((a, s) => a + s.length, 0);
  const wrong = [];
  const orderOnly = [];
  const perFrame = [];
  const total = { set: 0, del: 0, html: 0, replace: 0, insert: 0, remove: 0, wrap: 0, unwrap: 0, markup: 0 };
  let frames = 0;
  for (let next = src.next(); next; next = src.next()) {
    const count = { set: 0, del: 0, html: 0, replace: 0, insert: 0, remove: 0, wrap: 0, unwrap: 0, markup: 0 };
    try {
      applyOps(roots, next.ops, count);
    } catch (e) {
      wrong.push(`q${next.frame}: ${e.message}`);
      break;
    }
    for (const k in total) total[k] += count[k];
    perFrame.push(count);
    frames++;
    const target = R.renderLayers(next.frame / FPS);
    target.forEach((html, i) => {
      const want = { kids: html ? fragment(html) : [] };
      if (layerCanon(roots[i], canon) === layerCanon(want, canon)) return;
      if (layerCanon(roots[i], canonSorted) === layerCanon(want, canonSorted)) orderOnly.push(`q${next.frame}:${film.LAYER_KEYS[i]}`);
      else wrong.push(`q${next.frame}:${film.LAYER_KEYS[i]}`);
    });
  }
  const markup = perFrame.map((c) => c.markup);
  const sets = perFrame.map((c) => c.set);
  return {
    ok: wrong.length === 0 && frames === meta.total,
    frames,
    start: src.start,
    wrong: wrong.slice(0, 20),
    wrongCount: wrong.length,
    attributeOrderOnly: orderOnly.length,
    keyframeKiB: +(keyBytes / 1024).toFixed(1),
    setAttribute: total.set,
    setPerFrameP95: pct(sets, 95),
    markupPerFrameP95KiB: +(pct(markup, 95) / 1024).toFixed(2),
    markupMaxKiB: +(Math.max(0, ...markup) / 1024).toFixed(2),
    markupTotalKiB: +(total.markup / 1024).toFixed(1),
    wholeLayerSwaps: total.html,
    structural: { replace: total.replace, insert: total.insert, remove: total.remove, wrap: total.wrap, unwrap: total.unwrap, del: total.del },
  };
}
