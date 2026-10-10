/**
 * Remendos do motion ao vivo do login: transforma o filme (film.js, quadros puros)
 * em "o que mudou de um quadro para o seguinte", camada por camada.
 *
 * Por que remendos e não o quadro inteiro: render(t) + innerHTML do SVG inteiro
 * custam ~5 ms por quadro no thread principal (medido). O worker calcula os 480
 * quadros uma vez; o login monta um <g> por camada (film.LAYER_KEYS) e, a cada
 * quadro, só toca no que mudou dentro das camadas que mudaram. A diferença é uma
 * árvore contra a outra (as camadas são SVG gerado pelo próprio filme: tags,
 * atributos entre aspas duplas, sem texto), e sai como operações de DOM baratas:
 *
 *   SET     [camada, 0, caminho, nome, valor]     setAttribute (o caso comum)
 *   DEL     [camada, 1, caminho, nome]            removeAttribute
 *   HTML    [camada, 2, caminho, html]            innerHTML do nó (camada nova ou toda outra)
 *   REPLACE [camada, 3, caminho, html]            outerHTML: o nó virou outra tag
 *   INSERT  [camada, 4, caminho, índice, html]    nós novos antes do filho `índice`
 *   REMOVE  [camada, 5, caminho, quantos]         o nó do caminho e os irmãos seguintes
 *   WRAP    [camada, 6, caminho, tag, n, ...pares] o nó ganha um pai (a camada que entra
 *                                                  ganha um <g transform>): nada é reanalisado
 *   UNWRAP  [camada, 7, caminho]                  o pai some e os filhos ficam no lugar
 *   WRAPN   [camada, 8, caminho, quantos, tag, n, ...pares]  vários irmãos seguidos
 *                                                  ganham um pai (a dupla que anda
 *                                                  com o canto do Caixa)
 *
 * `caminho` = índices de filhos-elemento a partir do <g> da camada, com ponto
 * ("" é o próprio <g>; "2.0" = 1º filho do 3º filho). As operações de um quadro
 * valem na ordem: cada caminho é o do DOM já com as operações anteriores.
 *
 * Puro e neutro de ambiente (worker, Node, testes). Sem dependências.
 */
import { createRenderer, FPS } from "./engine.js";

/** Quadro de abertura do login: o cacho montado e parado (film.js POSTER_CLIMAX). */
export const START_FRAME = 382;
/** Espaço de nomes dos ids de recorte no documento do login (`lm<camada>-k<n>`). */
export const ID_NAMESPACE = "lm";
export const OP = Object.freeze({ SET: 0, DEL: 1, HTML: 2, REPLACE: 3, INSERT: 4, REMOVE: 5, WRAP: 6, UNWRAP: 7, WRAPN: 8 });

const TOKEN = /<(\/?)([A-Za-z][^\s/>]*)((?:\s+[^\s=/>]+="[^"]*")*)\s*(\/?)>/g;
const ATTR = /([^\s=]+)="([^"]*)"/g;
const ENTITY = /&(amp|lt|gt|quot|#39);/g;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const decode = (v) => (v.includes("&") ? v.replace(ENTITY, (_, k) => ENTITIES[k]) : v);

/**
 * Árvore de uma camada: { tag, names, vals, kids, start, end, src, shape }.
 * `shape` resume tag + nomes dos atributos + formas dos filhos (só orienta o
 * alinhamento; a correção nunca depende dele). null se houver texto solto ou
 * tags desencontradas — a camada então é trocada inteira.
 */
export function parseTree(html) {
  const root = { tag: "", names: [], vals: [], kids: [], start: 0, end: html.length };
  const stack = [root];
  let last = 0;
  TOKEN.lastIndex = 0;
  for (let m; (m = TOKEN.exec(html)); ) {
    if (m.index !== last) return null;
    last = TOKEN.lastIndex;
    if (m[1]) {
      const node = stack.pop();
      if (node === root || node.tag !== m[2]) return null;
      node.end = last;
      continue;
    }
    const node = { tag: m[2], names: [], vals: [], kids: [], start: m.index, end: last };
    for (const a of m[3].matchAll(ATTR)) {
      node.names.push(a[1]);
      node.vals.push(a[2]);
    }
    stack[stack.length - 1].kids.push(node);
    if (!m[4]) stack.push(node);
  }
  if (last !== html.length || stack.length !== 1) return null;
  const finish = (node) => {
    node.src = html.slice(node.start, node.end);
    let shape = `${node.tag}(${node.names.join(" ")})`;
    if (node.kids.length) {
      for (const k of node.kids) finish(k);
      shape += `[${node.kids.map((k) => k.hash).join(",")}]`;
    }
    node.hash = hashString(shape);
  };
  finish(root);
  return root;
}

function hashString(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

const sub = (path, i) => (path ? `${path}.${i}` : String(i));
const pairs = (node) => {
  const out = [];
  node.names.forEach((nm, i) => out.push(nm, decode(node.vals[i])));
  return out;
};

/** Como alinhar a com b (0 = não alinha). Mesma forma vale mais que só mesma tag. */
function pairKind(a, b) {
  if (a.hash === b.hash) return { kind: "match", score: 4 };
  // a camada que entra/sai ganha ou perde até 3 pais de um filho só (recorte e
  // deslocamento: <g clip-path><g transform>…): o conteúdo fica, só os pais mudam
  const wrap = singleChain(b, a.hash);
  if (wrap) return { kind: "wrap", score: 3, depth: wrap };
  const unwrap = singleChain(a, b.hash);
  if (unwrap) return { kind: "unwrap", score: 3, depth: unwrap };
  if (a.tag === b.tag) return { kind: "match", score: 1 };
  return null;
}

/** Profundidade (1–3) em que a cadeia de filhos únicos de `node` chega à forma `hash`. */
function singleChain(node, hash) {
  for (let depth = 1, at = node; depth <= 3 && at.kids.length === 1; depth++) {
    at = at.kids[0];
    if (at.hash === hash) return depth;
  }
  return 0;
}

function diffNode(a, b, layer, path, ops) {
  if (a.src === b.src) return;
  if (a.tag !== b.tag) {
    ops.push(layer, OP.REPLACE, path, b.src);
    return;
  }
  if (a.names.join(" ") === b.names.join(" ")) {
    for (let j = 0; j < b.vals.length; j++) if (a.vals[j] !== b.vals[j]) ops.push(layer, OP.SET, path, b.names[j], decode(b.vals[j]));
  } else if (b.src.length <= 400) {
    // atributos trocados de ordem ou de nome num nó pequeno: reanalisar é barato e
    // mantém o DOM igual ao do quadro
    ops.push(layer, OP.REPLACE, path, b.src);
    return;
  } else {
    // nó grande: mantém os filhos e refaz só a cauda da lista de atributos, na ordem
    // do quadro (setAttribute de um nome novo vai para o fim)
    let k = 0;
    while (k < a.names.length && k < b.names.length && a.names[k] === b.names[k]) k++;
    for (let j = 0; j < k; j++) if (a.vals[j] !== b.vals[j]) ops.push(layer, OP.SET, path, b.names[j], decode(b.vals[j]));
    for (let j = k; j < a.names.length; j++) ops.push(layer, OP.DEL, path, a.names[j]);
    for (let j = k; j < b.names.length; j++) ops.push(layer, OP.SET, path, b.names[j], decode(b.vals[j]));
  }
  diffKids(a.kids, b.kids, layer, path, ops);
}

/** Alinha os filhos (o mais longo encaixe por forma/tag) e emite as operações. */
function diffKids(A, B, layer, path, ops) {
  const n = A.length;
  const m = B.length;
  if (n === m && A.every((a, i) => a.tag === B[i].tag && (a.hash === B[i].hash || a.kids.length === B[i].kids.length))) {
    for (let i = 0; i < n; i++) diffNode(A[i], B[i], layer, sub(path, i), ops);
    return;
  }
  if (n === 0) {
    if (m) ops.push(layer, OP.HTML, path, B.map((b) => b.src).join(""));
    return;
  }
  // pontas iguais saem do alinhamento caro
  let p = 0;
  while (p < n && p < m && A[p].hash === B[p].hash) p++;
  let s = 0;
  while (s < n - p && s < m - p && A[n - 1 - s].hash === B[m - 1 - s].hash) s++;
  const a = A.slice(p, n - s);
  const b = B.slice(p, m - s);
  const steps = [];
  for (let i = 0; i < p; i++) steps.push({ kind: "match", a: A[i], b: B[i] });
  // um pai que some (ou nasce) em volta de vários irmãos: os irmãos ficam
  const sameTags = (xs, ys) => xs.length === ys.length && xs.every((x, i) => x.tag === ys[i].tag);
  if (a.length === 1 && b.length > 1 && sameTags(a[0].kids, b)) steps.push({ kind: "unwrapMany", a: a[0], bs: b });
  else if (b.length === 1 && a.length > 1 && sameTags(a, b[0].kids)) steps.push({ kind: "wrapMany", as: a, b: b[0] });
  else steps.push(...align(a, b));
  for (let i = 0; i < s; i++) steps.push({ kind: "match", a: A[n - s + i], b: B[m - s + i] });
  if (!steps.some((st) => st.kind !== "remove" && st.kind !== "insert")) {
    ops.push(layer, OP.HTML, path, B.map((x) => x.src).join(""));
    return;
  }
  let pos = 0;
  let removing = 0;
  const inserting = [];
  const flush = () => {
    if (removing) ops.push(layer, OP.REMOVE, sub(path, pos), removing);
    removing = 0;
    if (inserting.length) {
      ops.push(layer, OP.INSERT, path, pos, inserting.join(""));
      pos += inserting.length;
      inserting.length = 0;
    }
  };
  for (const st of steps) {
    if (st.kind === "remove") {
      if (inserting.length) flush();
      removing++;
      continue;
    }
    if (st.kind === "insert") {
      if (removing) flush();
      inserting.push(st.b.src);
      continue;
    }
    flush();
    const here = sub(path, pos);
    if (st.kind === "wrap") {
      // de fora para dentro: cada pai novo envolve o nó, que desce um nível
      let inner = st.b;
      let at = here;
      for (let level = 0; level < st.depth; level++) {
        ops.push(layer, OP.WRAP, at, inner.tag, inner.names.length, ...pairs(inner));
        inner = inner.kids[0];
        at = sub(at, 0);
      }
      diffNode(st.a, inner, layer, at, ops);
    } else if (st.kind === "unwrapMany") {
      ops.push(layer, OP.UNWRAP, here);
      st.bs.forEach((child, i) => diffNode(st.a.kids[i], child, layer, sub(path, pos + i), ops));
      pos += st.bs.length - 1;
    } else if (st.kind === "wrapMany") {
      ops.push(layer, OP.WRAPN, here, st.as.length, st.b.tag, st.b.names.length, ...pairs(st.b));
      st.as.forEach((child, i) => diffNode(child, st.b.kids[i], layer, sub(here, i), ops));
    } else if (st.kind === "unwrap") {
      let inner = st.a;
      for (let level = 0; level < st.depth; level++) {
        ops.push(layer, OP.UNWRAP, here);
        inner = inner.kids[0];
      }
      diffNode(inner, st.b, layer, here, ops);
    } else diffNode(st.a, st.b, layer, here, ops);
    pos++;
  }
  flush();
}

/** Alinhamento de maior pontuação (programação dinâmica; listas curtas). */
function align(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n) return b.map((x) => ({ kind: "insert", b: x }));
  if (!m) return a.map((x) => ({ kind: "remove", a: x }));
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      let best = Math.max(score[i + 1][j], score[i][j + 1]);
      const k = pairKind(a[i], b[j]);
      if (k) best = Math.max(best, score[i + 1][j + 1] + k.score);
      score[i][j] = best;
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const k = pairKind(a[i], b[j]);
    if (k && score[i][j] === score[i + 1][j + 1] + k.score) {
      out.push({ kind: k.kind, depth: k.depth, a: a[i], b: b[j] });
      i++;
      j++;
    } else if (score[i][j] === score[i + 1][j]) {
      out.push({ kind: "remove", a: a[i] });
      i++;
    } else {
      out.push({ kind: "insert", b: b[j] });
      j++;
    }
  }
  while (i < n) out.push({ kind: "remove", a: a[i++] });
  while (j < m) out.push({ kind: "insert", b: b[j++] });
  return out;
}

/**
 * Operações que levam a camada `layer` de `before` a `after` (html). As árvores
 * nascem e morrem aqui: guardar a do quadro anterior de quadro a quadro as
 * promovia na heap do worker e o pico dobrava (medido no bench).
 */
export function diffLayer(layer, before, after, ops = []) {
  if (before === after) return ops;
  const a = parseTree(before);
  const b = parseTree(after);
  if (!a || !b) ops.push(layer, OP.HTML, "", after);
  else diffKids(a.kids, b.kids, layer, "", ops);
  return ops;
}

/**
 * Fonte dos remendos. keyframe = as camadas do quadro `start`; next() devolve
 * { frame, ops } do quadro seguinte (o laço fecha: depois de 479 vem 0, e o
 * último remendo devolve o quadro `start`), ou null quando os 480 já saíram.
 */
export function createPatchSource(film, { start = START_FRAME, ns = ID_NAMESPACE } = {}) {
  const renderer = createRenderer(film);
  const total = renderer.frames;
  const render = (f) => renderer.renderLayers(f / FPS, { ns });
  const prev = render(start);
  let emitted = 0;
  return {
    total,
    start,
    keys: film.LAYER_KEYS,
    keyframe: prev.slice(),
    next() {
      if (emitted >= total) return null;
      emitted++;
      const frame = (start + emitted) % total;
      const cur = render(frame);
      const ops = [];
      for (let i = 0; i < cur.length; i++) {
        if (cur[i] === prev[i]) continue;
        diffLayer(i, prev[i], cur[i], ops);
        prev[i] = cur[i];
      }
      return { frame, ops };
    },
  };
}
