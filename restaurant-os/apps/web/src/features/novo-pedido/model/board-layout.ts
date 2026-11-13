/*
 * O TEXTO E A BUSCA DO SABOR (o que sobrou do encaixe do Quadro de 11/11/2026,
 * que saiu com a Comanda viva em 13/11/2026: o cardapio em cartoes e a
 * montagem em folha nao medem texto no canvas). Funcoes puras: o nome como a
 * tela quebra (`glue`), o preco curto (`shortPrice`), o prefixo comum das
 * opcoes de um grupo (`commonPrefix`) e a busca do sabor pelo nome e pela
 * descricao (`searchBoard`). Testes em `src/lib/novo-pedido-quadro-montando.test.mjs`.
 * Comentario sem acento (catraca de i18n).
 */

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

/** Preco curto: "57"; centavos so quando existem ("29,99"). */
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

/* ---------- A BUSCA DO SABOR: nome (marca forte) e descricao (marca fraca), sem acento;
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
