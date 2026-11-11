/*
 * O ENCAIXE DO QUADRO (Quadro do cardapio, prototipo v4 aprovado em 11/11/2026).
 * Funcao pura: nada aqui toca o DOM. Recebe as larguras medidas (canvas, na
 * fonte da tela, pelo `ui/text-measure.ts`) e devolve o desenho: a letra, as
 * colunas, as linhas e o que vai com reticencias. A tela so desenha.
 * Portado de `design-escolha/src/7-a2-encaixe.js`, com os mesmos casos de
 * teste (`src/lib/novo-pedido-quadro-encaixe.test.mjs`).
 * Comentario sem acento (catraca de i18n).
 *
 * ASSINATURA (a interface com o cardapio, Q2)
 *
 *   type BoardItem = { nome: string; preco: string; pausado?: boolean; no?: number | null; cat?: string | null };
 *     `nome` ja passado por `glue` (so exibicao); `preco` = texto curto (`shortPrice`) ou "" (sem preco).
 *   type BoardBox = { w: number; h: number }               // a caixa util do quadro, em px
 *   type BoardMeasure = { nome(t, fs), espaco(fs), preco(t, pf), pausado(pf), no?(fs) }  // px
 *   type BoardConfig = { padX, padY, lh, slot, gap, colGap, rowGap, minRowH, maxColW, minColW,
 *                        no, menos, chevron, maxRowExtra, maisH, fsMax, fsMin,
 *                        maxColWSmall?, orcamento?, headH?, headHs?, recH? }
 *
 *   boardLayoutBudget(itens, caixa, cfg, m): BoardLayout   // montagem: o quadro de um grupo grande
 *     a maior letra (fsMax..fsMin) entre as grades com no maximo `orcamento` (10%) de nomes em 2
 *     linhas; sem candidato, a de menos quebras; nada cabe: `boardFallback` (reticencias/"Mais N").
 *   boardTudo(itens, blocos, caixa, cfg, m): BoardLayout & { recolhidas } | null   // cardapio "Tudo"
 *     blocos = [{ cab, id?, itens: indices em `itens` }]. Recolhe a MAIOR categoria numa linha
 *     ({ cab, rec: true, n, id }) ate caber; null = nem assim (abre na 1a categoria).
 *   boardLayout(itens, caixa, cfg, m): BoardLayout         // uma categoria/recorte, regra simples
 *   boardFrozen(itens, caixa, frozen, cfg, m): BoardLayout // a busca: letra e colunas de `frozen`
 *   faixaLayout(opcoes, w, fs, cfgF, m, umaLinha): FaixaLayout   // a faixa de grupos pequenos
 *   searchBoard(opts, raw, withNo): BoardSearch            // a busca do sabor: nome e descricao
 *   glue, shortPrice, commonPrefix, sentence, fold, wordsOf, lineCount, balance, quebras, priceFs
 *
 *   BoardLayout.colunas: Array<Array<number | BoardHead>>, numero = indice em `itens`;
 *   BoardHead = { cab, cont?, rec?, n?, id? } (cabecalho de bloco, ou a linha recolhida).
 *
 * Exemplo:
 *   const m = { nome: (t, fs) => textWidth(t, `700 ${fs}px Hanken`), ... };
 *   const lay = boardLayoutBudget(opcoes.map((o) => ({ nome: glue(o.name), preco: shortPrice(o.price) })),
 *     { w: 1300, h: 492 }, QUADRO_CFG, m);
 *   lay.fs, lay.cols, lay.rowH, lay.colunas -> desenha.
 */

export type BoardItem = {
  nome: string;
  preco: string;
  pausado?: boolean;
  no?: number | null;
  cat?: string | null;
};
export type BoardBox = { w: number; h: number };
export type BoardMeasure = {
  nome: (text: string, fs: number) => number;
  espaco: (fs: number) => number;
  preco: (text: string, pf: number) => number;
  pausado: (pf: number) => number;
  no?: (fs: number) => number;
};
export type BoardConfig = {
  padX: number;
  padY: number;
  lh: number;
  slot: number;
  gap: number;
  colGap: number;
  rowGap: number;
  minRowH: number;
  maxColW: number;
  minColW: number;
  /** Digitos do numero do sabor (0 = sem numero). */
  no: number;
  menos: number;
  chevron: number;
  maxRowExtra: number;
  maisH: number;
  fsMax: number;
  fsMin: number;
  /** Grupo pequeno: teto de largura da coluna. */
  maxColWSmall?: number;
  /** O orcamento de quebras (fracao dos nomes em 2 linhas), padrao 0,10. */
  orcamento?: number;
  headH?: number;
  /** O cabecalho encolhe antes da letra: [altura, vao entre linhas]. */
  headHs?: Array<[number, number]>;
  /** A altura da linha recolhida do "Tudo" parcial. */
  recH?: number;
};
export type BoardHead = { cab: string; cont?: boolean; rec?: boolean; n?: number; id?: string };
export type BoardCell = number | BoardHead;
export type BoardLayout = {
  fs: number;
  cols: number;
  rows: number;
  rowH: number;
  colW?: number;
  colWs?: number[];
  prW?: number;
  pzW?: number;
  noW?: number;
  pf?: number;
  headH?: number;
  rowGap?: number;
  colunas: BoardCell[][];
  linhas: number[];
  reticencias: number[];
  mais: number;
  ok: boolean;
  blocos?: boolean;
  congelado?: boolean;
  recolhidas?: string[];
};
export type BoardBlock = { cab: string; id?: string; itens: number[]; rec?: boolean; n?: number };

type Geometry = { rowH: number; prW: number; pzW: number; noW: number; fixed: number; pf: number };
type Best = { cols: number; rows: number; colW: number; lines: number[]; packed?: BoardCell[][]; empty?: number };

/** O piso de letra do quadro pela janela (o dono, 11/11): 17 a partir de 1440, 16 a partir de 1366 x 700, senao 15. */
export function floorFor(width: number, height: number) {
  if (width >= 1440) return 17;
  if (width >= 1366 && height >= 700) return 16;
  return 15;
}

export const fold = (value: string) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * O nome como a tela quebra (SO exibicao: busca, dados, comanda e aria usam o
 * nome real): hifen inquebravel nos compostos, numero colado a unidade, o
 * travessao no fim da linha e o numero final nunca orfao.
 */
export function glue(value: string) {
  return String(value)
    .replace(/(\p{L})-(\p{L})/gu, "$1\u2011$2")
    .replace(/(\d) (L|ml|g|kg|un\.?|litros?|peda\u00e7os)(?=[\s),.]|$)/g, "$1\u00a0$2")
    .replace(/ - /g, "\u00a0- ")
    .replace(/ (\d[\d,.]{0,6})$/, "\u00a0$1");
}

export const wordsOf = (value: string) => String(value).split(/ +/).filter(Boolean);

/**
 * Quantas linhas o texto ocupa quebrando so entre palavras. A 1a linha tem
 * `first` de largura, as outras `rest`. Palavra maior que a linha: Infinity.
 * Na duvida (1 px) conta uma linha a mais: sobra respiro, nunca falta.
 */
export function lineCount(
  words: readonly string[],
  wordW: (word: string) => number,
  spaceW: number,
  first: number,
  rest: number,
) {
  let lines = 1;
  let limit = first;
  let used = -1;
  for (const word of words) {
    const ww = wordW(word);
    if (used < 0) {
      if (ww > limit - 1) return Infinity;
      used = ww;
      continue;
    }
    if (used + spaceW + ww <= limit - 1) used += spaceW + ww;
    else {
      lines += 1;
      limit = rest;
      if (ww > limit - 1) return Infinity;
      used = ww;
    }
  }
  return lines;
}

/** Preco curto do quadro: "57"; centavos so quando existem ("29,99"). */
export function shortPrice(cents: number) {
  const r = Math.round(cents);
  const whole = String(Math.floor(Math.abs(r) / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const d = Math.abs(r) % 100;
  return (r < 0 ? "\u2212" : "") + whole + (d ? "," + String(d).padStart(2, "0") : "");
}

/** O prefixo comum das opcoes, cortado em palavra; so quando sobra nome em todas. */
export function commonPrefix(names: readonly string[]) {
  if (names.length < 2) return "";
  const ws = names.map(wordsOf);
  let k = 0;
  while (ws.every((w) => w.length > k + 1 && fold(w[k]) === fold(ws[0][k]))) k += 1;
  if (k < 1) return "";
  return ws[0].slice(0, k).join(" ");
}

export function sentence(value: string) {
  const t = String(value).toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export const priceFs = (fs: number) => Math.max(14, fs - 1);

/* ---------- O QUADRO ---------- */
export function geometry(itens: readonly BoardItem[], fs: number, cfg: BoardConfig, m: BoardMeasure): Geometry {
  const rowH = Math.max(cfg.minRowH, Math.ceil(2 * fs * cfg.lh) + 2 * cfg.padY);
  const pf = priceFs(fs);
  let prW = 0;
  let pzW = 0;
  let any = false;
  for (const it of itens) {
    if (it.pausado) {
      pzW = Math.ceil(m.pausado(pf));
      continue;
    }
    if (it.preco) {
      prW = Math.max(prW, Math.ceil(m.preco(it.preco, pf)));
      any = true;
    }
  }
  const noW = cfg.no && m.no ? Math.ceil(m.no(fs) * cfg.no) : 0;
  const fixed =
    2 * cfg.padX +
    (cfg.slot ? cfg.slot + cfg.gap : 0) +
    (noW ? noW + cfg.gap : 0) +
    (cfg.chevron ? cfg.chevron + cfg.gap : 0) +
    (cfg.menos ? cfg.menos + cfg.gap : 0);
  return { rowH, prW: any ? prW : 0, pzW, noW, fixed, pf };
}

const cellOf = (it: BoardItem, g: Geometry) => (it.pausado ? g.pzW : it.preco ? g.prW : 0);

function linesFor(
  itens: readonly BoardItem[],
  words: readonly string[][],
  fs: number,
  colW: number,
  g: Geometry,
  cfg: BoardConfig,
  m: BoardMeasure,
) {
  const sp = m.espaco(fs);
  return itens.map((it, i) => {
    const cell = cellOf(it, g);
    const room = colW - g.fixed - (cell ? cell + cfg.gap : 0);
    return lineCount(words[i], (w) => m.nome(w, fs), sp, room, room);
  });
}

/* Colunas com cabecalho de categoria: cada categoria comeca no topo de uma coluna. */
function packCats(itens: readonly BoardItem[], rows: number): BoardCell[][] | null {
  if (rows < 2) return null;
  const cols: BoardCell[][] = [];
  let cur: BoardCell[] | null = null;
  let lastCat: string | null | undefined = undefined;
  itens.forEach((it, i) => {
    const c = it.cat ?? null;
    if (c !== lastCat || !cur || cur.length >= rows) {
      cur = [{ cab: String(c) }];
      cols.push(cur);
      lastCat = c;
    }
    cur.push(i);
  });
  return cols;
}

const hasCat = (itens: readonly BoardItem[]) => itens.some((it) => it.cat != null);

export function boardAt(
  itens: readonly BoardItem[],
  caixa: BoardBox,
  fs: number,
  cfg: BoardConfig,
  m: BoardMeasure,
): BoardLayout | null {
  const N = itens.length;
  if (!N) return { fs, cols: 1, rows: 0, rowH: 0, colunas: [[]], linhas: [], reticencias: [], mais: 0, ok: true };
  const g = geometry(itens, fs, cfg, m);
  const rowsFit = Math.floor((caixa.h + cfg.rowGap) / (g.rowH + cfg.rowGap));
  if (rowsFit < 1) return null;
  const words = itens.map((it) => wordsOf(it.nome));
  let best: Best | null = null;
  if (hasCat(itens)) {
    for (let r = rowsFit; r >= 2; r -= 1) {
      const packed = packCats(itens, r);
      if (!packed) break;
      const cols0 = packed.length;
      const colW0 = Math.min(cfg.maxColW, (caixa.w - cfg.colGap * (cols0 - 1)) / cols0);
      if (colW0 < cfg.minColW) break;
      const lines0 = linesFor(itens, words, fs, colW0, g, cfg, m);
      if (lines0.some((x) => x > 2)) continue;
      best = { cols: cols0, rows: r, colW: colW0, lines: lines0, packed };
      break;
    }
  } else {
    let minCols = Math.max(1, Math.ceil(N / rowsFit));
    let maxW = cfg.maxColW;
    let byWidth = Math.ceil((caixa.w + cfg.colGap) / (maxW + cfg.colGap));
    const rowsTall = Math.max(1, Math.floor((caixa.h + cfg.rowGap) / (g.rowH + (cfg.maxRowExtra || 0) + cfg.rowGap)));
    const tall = Math.max(1, Math.ceil(N / rowsTall));
    if (tall < byWidth && cfg.maxColWSmall) {
      byWidth = tall;
      maxW = cfg.maxColWSmall;
    }
    minCols = Math.min(Math.max(minCols, byWidth), Math.max(minCols, N));
    for (let cols = minCols; cols <= minCols + 2 && cols <= N; cols += 1) {
      const colW = Math.min(maxW, (caixa.w - cfg.colGap * (cols - 1)) / cols);
      if (colW < cfg.minColW) break;
      const rows = Math.ceil(N / cols);
      if (rows > rowsFit) continue;
      const lines = linesFor(itens, words, fs, colW, g, cfg, m);
      if (lines.some((x) => x > 2)) continue;
      const empty = rows * cols - N;
      if (!best || empty < (best.empty ?? Infinity)) best = { cols, rows, colW, lines, empty };
      if (empty === 0 || empty < cols) break;
    }
  }
  if (!best) return null;
  return finish(itens, caixa, fs, g, best, cfg, []);
}

/** Colunas equilibradas: n itens em c colunas recebem ceil/floor(n/c), na ordem. */
export function balance(n: number, cols: number): number[][] {
  const out: number[][] = [];
  const base = Math.floor(n / cols);
  const extra = n % cols;
  let k = 0;
  for (let c = 0; c < cols; c += 1) {
    const len = base + (c < extra ? 1 : 0);
    const col: number[] = [];
    for (let j = 0; j < len; j += 1) col.push(k++);
    if (col.length) out.push(col);
  }
  return out;
}

function finish(
  itens: readonly BoardItem[],
  caixa: BoardBox,
  fs: number,
  g: Geometry,
  b: Best,
  cfg: BoardConfig,
  reticencias: number[],
  mais = 0,
): BoardLayout {
  let rows = b.rows;
  let colunas: BoardCell[][];
  if (b.packed) colunas = b.packed;
  else {
    colunas = balance(itens.length - mais, b.cols);
    rows = colunas.length ? colunas[0].length : rows;
  }
  // a sobra de altura vira respiro na linha (alvo maior), ate maxRowExtra
  const room = Math.floor((caixa.h - (mais ? cfg.maisH : 0) + cfg.rowGap) / Math.max(1, rows) - cfg.rowGap);
  const rowH = Math.max(g.rowH, Math.min(g.rowH + (cfg.maxRowExtra || 0), room));
  return {
    fs,
    cols: b.cols,
    rows,
    rowH,
    colW: b.colW,
    prW: g.prW,
    pzW: g.pzW,
    noW: g.noW,
    pf: g.pf,
    colunas,
    linhas: b.lines,
    reticencias,
    mais,
    ok: !reticencias.length && !mais,
  };
}

/*
 * No piso, sem caber em 2 linhas: a 2a linha termina em reticencias, so para
 * POUCOS nomes (ate 4, ou 15%). Passou disso, o cardapio esta acima da
 * capacidade da tela: o quadro mostra os primeiros, na ordem, e "Mais N".
 */
const folga = (n: number) => Math.max(4, Math.ceil(n * 0.15));
const reticOf = (lines: readonly number[]) => lines.flatMap((x, i) => (x > 2 ? [i] : []));

export function boardFallback(
  itens: readonly BoardItem[],
  caixa: BoardBox,
  fs: number,
  cfg: BoardConfig,
  m: BoardMeasure,
): BoardLayout {
  const N = itens.length;
  const g = geometry(itens, fs, cfg, m);
  const words = itens.map((it) => wordsOf(it.nome));
  const rowsFit = Math.floor((caixa.h + cfg.rowGap) / (g.rowH + cfg.rowGap));
  const maxCols = Math.max(1, Math.floor((caixa.w + cfg.colGap) / (cfg.minColW + cfg.colGap)));
  if (rowsFit >= 2 && hasCat(itens)) {
    const pk = packCats(itens, rowsFit);
    if (pk && pk.length <= maxCols) {
      const cwk = Math.min(cfg.maxColW, (caixa.w - cfg.colGap * (pk.length - 1)) / pk.length);
      const lnk = linesFor(itens, words, fs, cwk, g, cfg, m);
      const rtk = reticOf(lnk);
      if (cwk >= cfg.minColW && rtk.length <= folga(N))
        return finish(itens, caixa, fs, g, { cols: pk.length, rows: rowsFit, colW: cwk, lines: lnk, packed: pk }, cfg, rtk);
    }
  }
  if (rowsFit >= 1 && !hasCat(itens)) {
    const cols = Math.max(1, Math.ceil(N / rowsFit));
    if (cols <= maxCols) {
      const colW = Math.min(cfg.maxColW, (caixa.w - cfg.colGap * (cols - 1)) / cols);
      const lines = linesFor(itens, words, fs, colW, g, cfg, m);
      const ret = reticOf(lines);
      if (ret.length <= folga(N))
        return finish(itens, caixa, fs, g, { cols, rows: Math.ceil(N / cols), colW, lines }, cfg, ret);
    }
  }
  // acima da capacidade: as colunas que mostram MAIS nomes legiveis
  const rowsM = Math.max(1, Math.floor((caixa.h - cfg.maisH + cfg.rowGap) / (g.rowH + cfg.rowGap)));
  type Try = Best & { K: number; ret: number[] };
  let best: Try | null = null;
  let last: Try | null = null;
  for (let c = 1; c <= maxCols; c += 1) {
    const cw = Math.min(cfg.maxColW, (caixa.w - cfg.colGap * (c - 1)) / c);
    if (cw < cfg.minColW) break;
    const K = Math.min(N, rowsM * c);
    const ln = linesFor(itens.slice(0, K), words.slice(0, K), fs, cw, g, cfg, m);
    const rt = reticOf(ln);
    last = { cols: c, rows: rowsM, colW: cw, lines: ln, K, ret: rt };
    if (rt.length <= folga(K) && (!best || K > best.K)) best = last;
  }
  const pick = best ?? last ?? { cols: 1, rows: rowsM, colW: caixa.w, lines: [], K: 0, ret: [] };
  return finish(itens, caixa, fs, g, pick, cfg, pick.ret, N - pick.K);
}

/* ---------- A VISAO "TUDO" DO CARDAPIO ----------
 * Cada categoria e um bloco com cabecalho. Os blocos enchem as colunas de cima
 * para baixo; um bloco NAO se parte quando cabe inteiro numa coluna (so o maior
 * que uma coluna se parte, com o cabecalho repetido). Colunas equilibradas; a
 * letra e a maior que couber. Nao coube: null. */
export function packBlocks(
  blocos: readonly BoardBlock[],
  cap: number,
  rowH: number,
  headH: number,
  gap: number,
  maxCols: number,
  recH?: number,
): BoardCell[][] | null {
  let cols: BoardCell[][] = [[]];
  const used = [0];
  const hOf = (n: number) => headH + n * (rowH + gap);
  const filled = () => cols.filter((x) => x.length).length;
  for (const bl of blocos) {
    if (bl.rec) {
      let cr = cols.length - 1;
      let ld = cols[cr].length ? gap : 0;
      const h0 = recH || 44;
      if (used[cr] + ld + h0 > cap + 0.5) {
        cols.push([]);
        used.push(0);
        cr += 1;
        ld = 0;
      }
      cols[cr].push({ cab: bl.cab, rec: true, n: bl.n, id: bl.id });
      used[cr] += ld + h0;
      if (filled() > maxCols) return null;
      continue;
    }
    const rest = bl.itens.slice();
    let first = true;
    let guard = 0;
    while (rest.length) {
      guard += 1;
      if (guard > 400) return null;
      let c = cols.length - 1;
      const lead = cols[c].length ? gap : 0;
      if (used[c] + lead + hOf(rest.length) <= cap + 0.5) {
        cols[c].push({ cab: bl.cab, cont: !first }, ...rest);
        used[c] += lead + hOf(rest.length);
        break;
      }
      if (hOf(rest.length) <= cap + 0.5) {
        if (cols[c].length) {
          cols.push([]);
          used.push(0);
          c += 1;
        }
        cols[c].push({ cab: bl.cab, cont: !first }, ...rest);
        used[c] = hOf(rest.length);
        break;
      }
      const fit = Math.floor((cap - used[c] - lead - headH + 0.5) / (rowH + gap));
      if (fit < 1) {
        if (!cols[c].length) return null;
        cols.push([]);
        used.push(0);
        continue;
      }
      cols[c].push({ cab: bl.cab, cont: !first }, ...rest.splice(0, fit));
      used[c] += lead + hOf(fit);
      first = false;
      cols.push([]);
      used.push(0);
    }
    if (filled() > maxCols) return null;
  }
  cols = cols.filter((x) => x.length);
  return cols.length <= maxCols ? cols : null;
}

function colHeight(col: readonly BoardCell[], rowH: number, headH: number, gap: number, recH?: number) {
  let h = 0;
  col.forEach((x, j) => {
    h += (typeof x === "object" ? (x.rec ? recH || 44 : headH) : rowH) + (j ? gap : 0);
  });
  return h;
}

export function boardBlocks(
  itens: readonly BoardItem[],
  blocos: readonly BoardBlock[],
  caixa: BoardBox,
  cfg: BoardConfig,
  m: BoardMeasure,
): BoardLayout | null {
  const N = itens.length;
  if (!N) return null;
  const words = itens.map((it) => wordsOf(it.nome));
  // o cabecalho encolhe antes da letra: 30 px -> 22 px -> 22 px sem vao entre linhas
  const HH: Array<[number, number]> = cfg.headHs || [[cfg.headH || 30, cfg.rowGap]];
  const maxCols = Math.max(1, Math.floor((caixa.w + cfg.colGap) / (cfg.minColW + cfg.colGap)));
  const roomOf = (i: number, w: number, g: Geometry) => {
    const cell = cellOf(itens[i], g);
    return w - g.fixed - (cell ? cell + cfg.gap : 0);
  };
  // cada coluna tem a largura de que os SEUS nomes precisam (2 linhas no maximo)
  const needW = (col: readonly BoardCell[], fs: number, g: Geometry) => {
    const sp = m.espaco(fs);
    const idx = col.filter((x): x is number => typeof x === "number");
    // a linha recolhida ("Sobremesas \u00b7 10 >", 16 px) tambem precisa caber inteira
    const recMin = col.reduce<number>((a, x) => {
      if (typeof x !== "object" || !x.rec) return a;
      const w = wordsOf(`${x.cab} \u00b7 ${x.n}`).reduce((s, w2) => s + m.nome(w2, 16) + m.espaco(16), 0) + 56;
      return Math.max(a, w);
    }, 0);
    for (let w = Math.max(cfg.minColW, Math.ceil(recMin)); w <= cfg.maxColW; w += 2) {
      const ok = idx.every((i) => lineCount(words[i], (x) => m.nome(x, fs), sp, roomOf(i, w, g), roomOf(i, w, g)) <= 2);
      if (ok) return w;
    }
    return null;
  };
  const widths = (cols: readonly BoardCell[][], fs: number, g: Geometry) => {
    const need = cols.map((c) => needW(c, fs, g));
    if (need.some((w) => w == null)) return null;
    let ws = need as number[];
    const sum = ws.reduce((a, b) => a + b, 0) + cfg.colGap * (cols.length - 1);
    if (sum > caixa.w + 0.5) return null;
    // colunas iguais na largura inteira do quadro, quando cada uma cabe nessa largura
    const eq = Math.floor((caixa.w - cfg.colGap * (cols.length - 1)) / cols.length);
    if (ws.every((w) => w <= eq)) return ws.map(() => eq);
    let spare = caixa.w - sum;
    for (let k = 0; k < 4 && spare > 1; k += 1) {
      const open = ws.filter((w) => w < cfg.maxColW).length;
      if (!open) break;
      const each = spare / open;
      ws = ws.map((w) => {
        if (w >= cfg.maxColW) return w;
        const nw = Math.min(cfg.maxColW, w + each);
        spare -= nw - w;
        return nw;
      });
    }
    return ws.map((w) => Math.floor(w));
  };
  for (let fs = cfg.fsMax; fs >= cfg.fsMin; fs -= 1) {
    const g = geometry(itens, fs, cfg, m);
    for (const [headH, rg] of HH) {
      for (let cols = 1; cols <= maxCols; cols += 1) {
        const packed = packBlocks(blocos, caixa.h, g.rowH, headH, rg, cols, cfg.recH);
        if (!packed) continue;
        // equilibrar: a menor altura de coluna que ainda comporta tudo em `cols` colunas
        let lo = g.rowH + headH;
        let hi = caixa.h;
        let best = packed;
        for (let it = 0; it < 20 && hi - lo > 1; it += 1) {
          const mid = (lo + hi) / 2;
          const p2 = packBlocks(blocos, mid, g.rowH, headH, rg, cols, cfg.recH);
          if (p2) {
            hi = mid;
            best = p2;
          } else lo = mid;
        }
        let ws = widths(best, fs, g);
        if (!ws) {
          best = packed;
          ws = widths(best, fs, g);
        }
        if (!ws) continue;
        const colWs = ws;
        let tallest = 0;
        let nRows = 0;
        for (const c of best) {
          const h = colHeight(c, g.rowH, headH, rg, cfg.recH);
          if (h > tallest) {
            tallest = h;
            nRows = c.filter((x) => typeof x === "number").length;
          }
        }
        if (!nRows) nRows = 1;
        const extra = Math.max(0, Math.min(cfg.maxRowExtra || 0, Math.floor((caixa.h - tallest) / nRows)));
        const lines: number[] = new Array(N);
        const sp = m.espaco(fs);
        best.forEach((c, ci) => {
          for (const i of c) {
            if (typeof i === "object") continue;
            const room = roomOf(i, colWs[ci], g);
            lines[i] = lineCount(words[i], (x) => m.nome(x, fs), sp, room, room);
          }
        });
        return {
          fs,
          cols: best.length,
          rows: Math.max(...best.map((c) => c.length)),
          rowH: g.rowH + extra,
          headH,
          colW: Math.min(...colWs),
          colWs,
          prW: g.prW,
          pzW: g.pzW,
          noW: g.noW,
          pf: g.pf,
          colunas: best,
          linhas: lines,
          reticencias: [],
          mais: 0,
          ok: true,
          blocos: true,
          rowGap: rg,
        };
      }
    }
  }
  return null;
}

/*
 * "TUDO" PARCIAL: o cardapio nunca abre numa categoria so por falta de espaco.
 * Se o Tudo inteiro nao cabe, recolhe a MAIOR categoria numa linha
 * "Sabor que vicia \u00b7 24 >" e tenta de novo, ate caber. A ordem se mantem.
 */
export function boardTudo(
  itens: readonly BoardItem[],
  blocos: readonly BoardBlock[],
  caixa: BoardBox,
  cfg: BoardConfig,
  m: BoardMeasure,
): BoardLayout | null {
  let lay = boardBlocks(itens, blocos, caixa, cfg, m);
  if (lay) return { ...lay, recolhidas: [] };
  const ordem = blocos
    .map((_, i) => i)
    .sort((a, b) => blocos[b].itens.length - blocos[a].itens.length || a - b);
  const rec = new Set<number>();
  for (let k = 0; k < ordem.length - 1; k += 1) {
    rec.add(ordem[k]);
    const bl2: BoardBlock[] = blocos.map((b, i) =>
      rec.has(i) ? { cab: b.cab, id: b.id, rec: true, n: b.itens.length, itens: [] } : b,
    );
    lay = boardBlocks(itens, bl2, caixa, cfg, m);
    if (lay) return { ...lay, recolhidas: bl2.filter((b) => b.rec).map((b) => b.cab) };
  }
  return null;
}

/*
 * ORCAMENTO DE QUEBRAS: nome quebrado em 2 linhas e o que faz o quadro parecer
 * baguncado. boardCandidates: TODAS as grades validas numa letra. pickBudget:
 * a MAIOR letra entre os que tem no maximo `orc` (10%) de nomes em 2 linhas;
 * se nenhum cumpre, o de MENOS quebras (empate: letra maior, menos colunas).
 */
export const quebras = (lay: Pick<BoardLayout, "linhas">) => (lay.linhas || []).filter((x) => x === 2).length;

export function boardCandidates(
  itens: readonly BoardItem[],
  caixa: BoardBox,
  fs: number,
  cfg: BoardConfig,
  m: BoardMeasure,
): BoardLayout[] {
  const N = itens.length;
  if (!N) return [{ fs, cols: 1, rows: 0, rowH: 0, colunas: [[]], linhas: [], reticencias: [], mais: 0, ok: true }];
  if (hasCat(itens)) {
    const one = boardAt(itens, caixa, fs, cfg, m);
    return one ? [one] : [];
  }
  const g = geometry(itens, fs, cfg, m);
  const rowsFit = Math.floor((caixa.h + cfg.rowGap) / (g.rowH + cfg.rowGap));
  if (rowsFit < 1) return [];
  const words = itens.map((it) => wordsOf(it.nome));
  const maxCols = Math.max(1, Math.floor((caixa.w + cfg.colGap) / (cfg.minColW + cfg.colGap)));
  const minCols = Math.max(1, Math.ceil(N / rowsFit));
  // grupo pequeno (enche a altura): teto `maxColWSmall` E nao passa do que o nome mais longo pede
  const rowsTall = Math.max(1, Math.floor((caixa.h + cfg.rowGap) / (g.rowH + (cfg.maxRowExtra || 0) + cfg.rowGap)));
  const small =
    !!cfg.maxColWSmall && Math.ceil(N / rowsTall) < Math.ceil((caixa.w + cfg.colGap) / (cfg.maxColW + cfg.colGap));
  let tight = 0;
  if (small) {
    const sp = m.espaco(fs);
    itens.forEach((it, i) => {
      const w1 = words[i].reduce((a, w) => a + m.nome(w, fs), 0) + sp * Math.max(0, words[i].length - 1);
      const cell = cellOf(it, g);
      tight = Math.max(tight, w1 + g.fixed + (cell ? cell + cfg.gap : 0) + 28);
    });
  }
  const out: BoardLayout[] = [];
  // grupo pequeno: 2 ou 3 colunas com teto de largura, nunca uma coluna unica perdida
  const c0 = small && N >= 4 ? Math.max(minCols, 2) : minCols;
  const c1 = small ? Math.min(3, N, maxCols) : Math.min(N, maxCols);
  for (let cols = c0; cols <= Math.max(c0, c1); cols += 1) {
    const maxW = small ? Math.min(cfg.maxColWSmall as number, Math.max(cfg.minColW, tight)) : cfg.maxColW;
    const colW = Math.min(maxW, (caixa.w - cfg.colGap * (cols - 1)) / cols);
    if (colW < cfg.minColW) break;
    const rows = Math.ceil(N / cols);
    if (rows > rowsFit) continue;
    const lines = linesFor(itens, words, fs, colW, g, cfg, m);
    if (lines.some((x) => x > 2)) continue;
    out.push(finish(itens, caixa, fs, g, { cols, rows, colW, lines }, cfg, []));
  }
  return out;
}

export function pickBudget<T extends Pick<BoardLayout, "fs" | "cols" | "linhas">>(
  cands: readonly T[],
  N: number,
  orc?: number,
): T | null {
  if (!cands.length) return null;
  const lim = Math.floor(N * (orc == null ? 0.1 : orc) + 1e-9);
  const dentro = cands.filter((c) => quebras(c) <= lim);
  const by = dentro.length ? dentro : cands;
  return by.slice().sort((a, b) => {
    if (dentro.length) return b.fs - a.fs || quebras(a) - quebras(b) || a.cols - b.cols;
    return quebras(a) - quebras(b) || b.fs - a.fs || a.cols - b.cols;
  })[0];
}

export function boardLayoutBudget(
  itens: readonly BoardItem[],
  caixa: BoardBox,
  cfg: BoardConfig,
  m: BoardMeasure,
): BoardLayout {
  const all: BoardLayout[] = [];
  for (let fs = cfg.fsMax; fs >= cfg.fsMin; fs -= 1) all.push(...boardCandidates(itens, caixa, fs, cfg, m));
  return pickBudget(all, itens.length, cfg.orcamento) ?? boardFallback(itens, caixa, cfg.fsMin, cfg, m);
}

/** Da maior letra para o piso: a 1a combinacao em que todo nome cabe em 2 linhas. */
export function boardLayout(itens: readonly BoardItem[], caixa: BoardBox, cfg: BoardConfig, m: BoardMeasure): BoardLayout {
  for (let fs = cfg.fsMax; fs >= cfg.fsMin; fs -= 1) {
    const r = boardAt(itens, caixa, fs, cfg, m);
    if (r) return r;
  }
  return boardFallback(itens, caixa, cfg.fsMin, cfg, m);
}

/**
 * A busca: a MESMA letra e as MESMAS colunas da visao de onde o caixa veio;
 * mostra os primeiros que cabem e "Mais N" na ultima linha. Nunca reencaixa.
 */
export function boardFrozen(
  itens: readonly BoardItem[],
  caixa: BoardBox,
  frozen: Pick<BoardLayout, "fs" | "cols" | "rowH" | "colW" | "prW">,
  cfg: BoardConfig,
  m: BoardMeasure,
): BoardLayout {
  const N = itens.length;
  const g = geometry(itens.length ? itens : [{ nome: "x", preco: "0" }], frozen.fs, cfg, m);
  g.prW = Math.max(g.prW, frozen.prW || 0);
  const rowsFit = Math.max(1, Math.floor((caixa.h + cfg.rowGap) / (frozen.rowH + cfg.rowGap)));
  const cap = rowsFit * frozen.cols;
  let mais = 0;
  let K = N;
  if (N > cap) {
    const rowsM = Math.max(1, Math.floor((caixa.h - cfg.maisH + cfg.rowGap) / (frozen.rowH + cfg.rowGap)));
    K = rowsM * frozen.cols;
    mais = N - K;
  }
  const colW = frozen.colW || Math.min(cfg.maxColW, (caixa.w - cfg.colGap * (frozen.cols - 1)) / frozen.cols);
  const sub = itens.slice(0, K);
  const lines = linesFor(sub, sub.map((it) => wordsOf(it.nome)), frozen.fs, colW, g, cfg, m);
  const ret = reticOf(lines);
  const colunas: BoardCell[][] = balance(K, frozen.cols);
  while (colunas.length < frozen.cols) colunas.push([]);
  return {
    fs: frozen.fs,
    cols: frozen.cols,
    rows: colunas[0] ? colunas[0].length : 0,
    rowH: frozen.rowH,
    colW,
    prW: g.prW,
    pzW: g.pzW,
    noW: g.noW,
    pf: g.pf,
    colunas,
    linhas: lines,
    reticencias: ret,
    mais,
    ok: !mais && !ret.length,
    congelado: true,
  };
}

/* ---------- A FAIXA: massa e borda e outros grupos pequenos, embaixo do quadro ----------
 * Colunas iguais, nome em ate 2 linhas, o preco na linha de baixo, a direita.
 * Ate 8 opcoes numa linha; acima disso, 2 linhas. `umaLinha` forca 1 linha. */
export type FaixaOption = { nome: string; preco: string };
export type FaixaConfig = {
  padX: number;
  padY: number;
  lh: number;
  minH: number;
  slot: number;
  slotGap: number;
  gap: number;
  rowGap: number;
  prGap: number;
  minInner: number;
};
export type FaixaMeasure = Pick<BoardMeasure, "nome" | "espaco" | "preco">;
export type FaixaLayout = {
  cols: number;
  rows: number;
  colW: number;
  optH: number;
  h: number;
  fs: number;
  pf: number;
  lines: number[];
  reticencias: number[];
  ok: boolean;
};

export function faixaLayout(
  opcoes: readonly FaixaOption[],
  w: number,
  fs: number,
  cfgF: FaixaConfig,
  m: FaixaMeasure,
  umaLinha: boolean,
): FaixaLayout {
  const n = opcoes.length;
  const pf = Math.max(13, fs - 2);
  if (!n) return { h: 0, rows: 0, cols: 0, colW: 0, optH: 0, fs, pf, lines: [], ok: true, reticencias: [] };
  const optH = Math.max(cfgF.minH, Math.ceil(2 * fs * cfgF.lh) + 2 * cfgF.padY);
  const sp = m.espaco(fs);
  const tries: number[] = [];
  if (n <= 8) tries.push(n);
  const half = Math.ceil(n / 2);
  if ((!umaLinha || n > 8) && !tries.includes(half)) tries.push(half);
  if (!umaLinha && n > 8) tries.push(Math.ceil(n / 3));
  if (!tries.length) tries.push(n);
  let last: FaixaLayout | null = null;
  for (const t of tries) {
    const cols = Math.max(1, t);
    const colW = (w - cfgF.gap * (cols - 1)) / cols;
    const inner = colW - 2 * cfgF.padX - cfgF.slot - cfgF.slotGap;
    const lines = opcoes.map((o) => {
      const pw = o.preco ? m.preco(o.preco, pf) + cfgF.prGap : 0;
      if (pw - cfgF.prGap > inner - 1) return Infinity;
      const ws = wordsOf(o.nome);
      const one = lineCount(ws, (x) => m.nome(x, fs), sp, inner, inner);
      if (one === 1) return 1;
      return lineCount(ws, (x) => m.nome(x, fs), sp, inner, inner - pw);
    });
    const rows = Math.ceil(n / cols);
    const res: FaixaLayout = {
      cols,
      rows,
      colW,
      optH,
      h: rows * optH + (rows - 1) * cfgF.rowGap,
      fs,
      pf,
      lines,
      reticencias: [],
      ok: true,
    };
    if (inner >= cfgF.minInner && lines.every((x) => x <= 2)) return res;
    res.ok = false;
    res.reticencias = reticOf(lines);
    if (!last || res.reticencias.length < last.reticencias.length) last = res;
  }
  return last as FaixaLayout;
}

/** As fichas de categoria: quantas linhas ocupam numa largura. */
export function chipsRows(widths: readonly number[], w: number, gap: number) {
  let rows = 1;
  let used = 0;
  for (const width of widths) {
    if (!used) {
      used = width;
      continue;
    }
    if (used + gap + width <= w) used += gap + width;
    else {
      rows += 1;
      used = width;
    }
  }
  return widths.length ? rows : 0;
}

/* ---------- A BUSCA DO QUADRO: nome (marca forte) e descricao (marca fraca), sem acento;
 * o destaque pula o pausado. Numero so quando existe o "No no cardapio". */
export type SearchOption = { id: string; name: string; desc?: string | null; available: boolean; no?: number | null };
export type BoardSearch = {
  q: string;
  name: string[];
  desc: string[];
  best: string | null;
  bestPaused?: string | null;
  exact: boolean;
  order?: string[];
};

export function searchBoard(opts: readonly SearchOption[], raw: string, withNo: boolean): BoardSearch {
  const q = fold(raw).trim();
  const out: BoardSearch = { q, name: [], desc: [], best: null, exact: false };
  if (!q) return out;
  if (withNo && /^\d+$/.test(q)) {
    for (const o of opts) if (o.no != null && String(o.no).indexOf(q) === 0) out.name.push(o.id);
    const ex = opts.find((o) => o.no != null && String(o.no) === q);
    if (ex) {
      out.exact = true;
      out.best = ex.available ? ex.id : null;
      out.bestPaused = ex.available ? null : ex.id;
    } else {
      const f0 = opts.find((o) => out.name.includes(o.id) && o.available);
      out.best = f0 ? f0.id : null;
    }
    return out;
  }
  const ws = q.split(/\s+/).filter(Boolean);
  for (const o of opts) {
    const n = fold(o.name);
    if (ws.every((w) => n.includes(w))) out.name.push(o.id);
    else if (o.desc && ws.every((w) => fold(o.desc as string).includes(w))) out.desc.push(o.id);
  }
  // nome que COMECA com o termo primeiro ("bacon" -> Bacon antes de Brocolis com bacon)
  const starts = (o: SearchOption) => (fold(o.name).indexOf(ws[0]) === 0 ? 0 : 1);
  const cand = opts.filter((o) => out.name.includes(o.id)).sort((a, b) => starts(a) - starts(b));
  let firstOk = cand.find((o) => o.available);
  if (!firstOk) firstOk = opts.find((o) => out.desc.includes(o.id) && o.available);
  out.best = firstOk ? firstOk.id : null;
  out.order = cand
    .concat(opts.filter((o) => out.desc.includes(o.id)))
    .filter((o) => o.available)
    .map((o) => o.id);
  if (!out.best) out.bestPaused = cand[0] ? cand[0].id : null;
  return out;
}
