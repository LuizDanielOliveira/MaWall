import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  CornerDownLeft,
  FileText,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import { api, type Modifier, type ModifierGroup, type Product } from "../../../lib/api";
import { useNp, type BuildState } from "../np-context";
import { useBox } from "../hooks/use-box";
import {
  activeOptions,
  blockedGroups,
  buildMissing,
  builderGroups,
  choicesOf,
  groupMax,
  groupMin,
  groupStyle,
  newPizza,
  pickFlavor,
  pickOption,
  picksFromChoices,
  pizzaFromChoices,
  pizzaGroups,
  setHalf,
  unitPrice,
  type BuildMissing,
} from "../model/builder-model";
import {
  boardCandidates,
  boardFallback,
  commonPrefix,
  faixaLayout,
  floorFor,
  fold,
  glue,
  lineCount,
  pickBudget,
  quebras,
  searchBoard,
  shortPrice,
  wordsOf,
  type BoardConfig,
  type BoardItem,
  type BoardLayout,
  type BoardMeasure,
  type FaixaConfig,
  type FaixaLayout,
  type FaixaOption,
} from "../model/board-layout";
import { itemCount, itemsTotal } from "../model/rules";
import { fromPrice as fromPriceOf } from "../model/catalog-board";
import { textWidth } from "./text-measure";
import { Money } from "./bits";
import { Sacola } from "./Sacola";
import { MAX_LINES } from "../model/draft";
import { eventTime } from "../hooks/gesture-time";

/*
 * A MONTAGEM EM QUADRO (prototipo v4 aprovado pelo dono em 11/11/2026; modo
 * largo). O maior grupo do produto vira um quadro sem pagina (todo sabor a
 * vista, preco na linha, colunas equilibradas, a maior letra do teto ao piso
 * com no maximo 10% dos nomes em 2 linhas); os grupos pequenos (massa e
 * borda) ficam numa faixa embaixo; o rodape tem as metades, o status em ate 2
 * linhas, a observacao, a quantidade e o Adicionar. A sacola vira um botao no
 * topo que abre a MESMA sacola como gaveta por cima do quadro.
 *
 * O encaixe e funcao pura (`model/board-layout.ts`); aqui so se mede (a caixa
 * e o texto pelo canvas, na fonte da tela) e se desenha. A trava de 350 ms
 * contra o toque duplo e a regra das metades sao as do Builder de hoje.
 * Comentario sem acento (catraca de i18n).
 */

const OPEN_GUARD_MS = 350;
/** A legenda do quadro, o rodape, a linha de cima do nivel 2 e o vao entre eles (px, como a folha). */
const CAP_H = 18;
const FOOT_H = 58;
const TK_H = 46;
const GAP = 6;
/** O respiro da caixa do quadro (4 de cada lado). */
const BOARD_PAD = 8;
/** `.npq-main`: 16 dos lados e 12 embaixo. */
const MAIN_PAD_X = 32;
const MAIN_PAD_B = 12;

const CFG_FLV: BoardConfig = {
  padX: 7,
  padY: 4,
  lh: 1.15,
  slot: 16,
  gap: 5,
  colGap: 14,
  rowGap: 2,
  minRowH: 44,
  maxColW: 360,
  maxColWSmall: 420,
  orcamento: 0.1,
  minColW: 118,
  no: 0,
  menos: 0,
  chevron: 0,
  maxRowExtra: 14,
  maisH: 30,
  fsMax: 22,
  fsMin: 15,
};
const CFG_FX: FaixaConfig = { padX: 8, padY: 7, lh: 1.15, minH: 52, slot: 0, slotGap: 0, gap: 8, rowGap: 6, prGap: 6, minInner: 56 };
const PAUSED_FS = 13;

function nudge(target: HTMLElement) {
  target.classList.remove("np-nudge");
  void target.offsetWidth;
  target.classList.add("np-nudge");
  window.setTimeout(() => target.classList.remove("np-nudge"), 260);
}

/**
 * O que a trava protege: so o que ESCOLHE ou ADICIONA (as linhas do quadro, a
 * faixa, Inteira/Meio a meio, as metades, a quantidade e o Adicionar). Voltar,
 * X, "Tentar de novo", a sacola e a Observacao nunca ficam atras dela (revisao
 * independente, R1: com a rede caida nada mais respondia).
 */
const GUARDED = "[data-flv], [data-opt], .npq-segs, .npq-hf, .npq-qty, #np-build-add";

/**
 * O 2o toque do toque duplo no produto nao ESCOLHE nem ADICIONA nada da
 * montagem ate ela ficar clicavel (opcoes pintadas, ou o erro do detalhe a
 * vista) e mais 350 ms; o teclado passa sempre. `paintedAt` e desta montagem.
 */
function guardEarly(event: MouseEvent<HTMLElement>, paintedAt: number) {
  if (event.detail === 0) return;
  // Hora do EVENTO contra a da pintura (sem limite inferior: o toque feito
  // antes da pintura e tratado depois e o 2o do toque duplo).
  if (eventTime(event.nativeEvent) - paintedAt >= OPEN_GUARD_MS) return;
  const button = (event.target as HTMLElement).closest("button");
  if (!button || !event.currentTarget.contains(button) || !button.closest(GUARDED)) return;
  event.preventDefault();
  event.stopPropagation();
  nudge(button);
}

/** A fonte da tela chegou (o canvas mede com ela): a medida refaz uma vez. */
function useFontsVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const fonts = typeof document !== "undefined" ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
    if (!fonts) return;
    let alive = true;
    const bump = () => alive && setVersion((value) => value + 1);
    void fonts.ready?.then(bump);
    fonts.addEventListener?.("loadingdone", bump);
    return () => {
      alive = false;
      fonts.removeEventListener?.("loadingdone", bump);
    };
  }, []);
  return version;
}

function makeMeasure(family: string, cents: boolean, pausedText: string) {
  const cache = new Map<string, number>();
  const tw = (text: string, weight: number, px: number) => {
    const key = `${weight}|${px}|${text}`;
    let value = cache.get(key);
    if (value === undefined) {
      value = textWidth(text, `${weight} ${px}px ${family}`);
      cache.set(key, value);
    }
    return value;
  };
  const board: BoardMeasure = {
    nome: (word, fs) => tw(word, 700, fs),
    espaco: (fs) => tw(" ", 700, fs),
    preco: (text, pf) => {
      const match = String(text).match(/^(.*?)(,\d\d)?$/);
      return tw((match?.[1] ?? "").replace(/\d/g, "0"), 700, pf) + (cents ? tw(",00", 700, pf) : 0);
    },
    pausado: () => tw(pausedText, 750, PAUSED_FS),
    no: (fs) => tw("0", 750, fs),
  };
  const faixa = {
    nome: (word: string, fs: number) => tw(word, 700, fs),
    espaco: (fs: number) => tw(" ", 700, fs),
    preco: (text: string, pf: number) => tw(text.replace(/\d/g, "0"), 650, pf),
  };
  return { tw, board, faixa };
}

/** A coluna do titulo da faixa: a menor largura em que o titulo cabe em 2 linhas (15 px). */
function titleWidth(spec: Pick<FaixaSpec, "title" | "small" | "pre">, tw: (text: string, weight: number, px: number) => number) {
  const ws = wordsOf(spec.title);
  let w = 104;
  while (w < 200 && lineCount(ws, (x) => tw(x, 750, 15), tw(" ", 750, 15), w, w) > 2) w += 4;
  w = Math.max(w, Math.ceil(tw(spec.small, 650, 13)) + 10);
  if (spec.pre) w = Math.max(w, Math.ceil(tw(spec.pre, 700, 13)) + 10);
  return Math.min(220, w + 8);
}

type FaixaSpec = {
  group: ModifierGroup;
  /** Tamanho da pizza: escolher muda `sizeId`, nao `picks`. */
  size: boolean;
  title: string;
  pre: string;
  small: string;
  options: Array<FaixaOption & { id: string; full: string; cents: number }>;
  titleW: number;
};

type Layout = {
  titleWs: number[];
  /** A largura de ",00" na letra do preco (a virgula fica na mesma regua). */
  cw: number;
  nivel: 0 | 2;
  fs: number;
  board: BoardLayout | null;
  faixas: FaixaLayout[];
  floor: number;
  fallback: boolean;
  cents: boolean;
};

export function Quadro() {
  const np = useNp();
  const { t, ui, setUi, draft } = np;
  // O pedaco chegou pela rede (1a abertura, ou o "Tentar de novo" da barreira):
  // o foco que esperava por ele e cumprido agora (C3b), nunca cai no body.
  const { flushFocus } = np.act;
  useLayoutEffect(() => {
    flushFocus();
  }, [flushFocus]);
  const build = ui.build as BuildState;
  const listed = np.productById.get(build.productId);
  const detailQuery = useQuery({
    queryKey: ["product-detail", build.productId],
    queryFn: () => api.product(np.token, build.productId),
  });
  const detail = detailQuery.data ?? null;
  // Carregando: o encaixe sai do produto da lista (os mesmos grupos), entao o
  // quadro nao pula quando o detalhe chega.
  const source: Product | null = detail ?? (listed?.modifierGroups?.length ? listed : null);
  const groups = useMemo(() => builderGroups(source), [source]);
  const pizza = useMemo(() => pizzaGroups(source), [source]);

  // As escolhas da linha (editar) ou o tamanho-base da pizza entram uma vez.
  useEffect(() => {
    if (!detail || build.seeded) return;
    const line = build.editKey ? np.draft.lines.find((item) => item.key === build.editKey) : null;
    const choices = line?.modifiers ?? [];
    if (pizza) {
      const seeded = line ? pizzaFromChoices(pizza, choices) : newPizza(pizza);
      setUi({
        build: { ...build, seeded: true, pizza: seeded.state, sizeId: seeded.sizeId, picks: line ? picksFromChoices(pizza.others, choices) : {} },
      });
      return;
    }
    if (!groups.length && !build.editKey) {
      setUi({ build: { ...build, seeded: true } });
      // Produto so com grupos INATIVOS: entra direto, como o ladrilho simples.
      // Decisao (12/11, C12): o duplo clique no ladrilho poe 2 unidades, igual
      // ao ladrilho simples na producao (cada toque poe um).
      np.act.confirmBuild([], detail, null);
      return;
    }
    setUi({ build: { ...build, seeded: true, picks: line ? picksFromChoices(groups, choices) : {} } });
  }, [build, detail, groups, np.act, np.draft.lines, pizza, setUi]);

  // A trava conta da pintura das opcoes (dois quadros depois do commit), por
  // montagem aberta: carregando, nada da montagem e clicavel ainda.
  // Clicavel = as opcoes pintadas, ou o erro do detalhe a vista (R1). Cada
  // troca (erro -> opcoes depois do "Tentar de novo") arma de novo (B8): o 2o
  // toque do toque duplo no "Tentar de novo" nunca escolhe um sabor.
  const shown = detail ? "opcoes" : detailQuery.isError ? "erro" : "";
  const paintedAt = useRef(Number.POSITIVE_INFINITY);
  const opening = build.holdKey ?? `${build.productId}|${build.editKey ?? ""}|${build.openedAt}`;
  useLayoutEffect(() => {
    paintedAt.current = Number.POSITIVE_INFINITY;
    if (!shown) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        paintedAt.current = performance.now();
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [shown, opening]);

  /* ------------------------------ os grupos ------------------------------ */
  const boardGroup: ModifierGroup | null = pizza
    ? pizza.halves
    : groups.reduce<ModifierGroup | null>(
        (best, group) => (!best || activeOptions(group).length > activeOptions(best).length ? group : best),
        null,
      );
  const halves = Boolean(pizza);
  const faixaGroups = groups.filter((group) => group !== boardGroup);
  const style = boardGroup && !halves ? groupStyle(boardGroup) : "radio";
  const baseZero = Boolean(source && source.priceCents === 0 && groups.some((group) => groupMin(group) > 0));
  const boardOptions: Modifier[] = useMemo(
    () => (boardGroup ? (halves ? boardGroup.modifiers : activeOptions(boardGroup)) : []),
    [boardGroup, halves],
  );
  // Preco cheio na linha: metades, "o mais caro" ou o grupo obrigatorio do
  // produto de base zero; senao e acrescimo ("+5"), mesmo com a base zero.
  const fullPrice = halves || boardGroup?.pricingMode === "MAX_OF_SELECTED" || (baseZero && Boolean(boardGroup) && groupMin(boardGroup as ModifierGroup) > 0);
  const money = np.money;
  const flavorCents = (option: Modifier) =>
    halves && source
      ? unitPrice(source, groups, [
          { modifierId: option.id, quantity: 1 },
          ...(build.sizeId ? [{ modifierId: build.sizeId, quantity: 1 }] : []),
        ]) - source.priceCents
      : option.priceCents;
  const items: BoardItem[] = boardOptions.map((option) => ({
    nome: glue(option.name),
    preco: option.isActive ? (fullPrice ? shortPrice(flavorCents(option)) : `+${shortPrice(option.priceCents)}`) : "",
    pausado: !option.isActive,
  }));
  const itemsKey = items.map((item) => `${item.nome}|${item.preco}|${item.pausado ? 1 : 0}`).join("\n");

  const specs: FaixaSpec[] = useMemo(() => {
    void itemsKey;
    return faixaGroups.map((group) => {
      const isSize = Boolean(pizza?.size && group.id === pizza.size.id);
      const options = activeOptions(group);
      let pre = commonPrefix(options.map((option) => option.name));
      const words = pre ? pre.split(" ") : [];
      const plus = words.indexOf("+");
      if (plus > 0) pre = words.slice(0, plus + 1).join(" ");
      const small = [
        groupMin(group) > 0 ? t("novoPedido.quadro.req") : t("novoPedido.quadro.opt"),
        groupStyle(group) === "radio"
          ? t("novoPedido.quadro.one")
          : groupMax(group) < Number.MAX_SAFE_INTEGER
            ? t("novoPedido.quadro.upTo", { count: groupMax(group) })
            : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return {
        group,
        size: isSize,
        title: group.name,
        pre,
        small,
        titleW: 0,
        options: options.map((option) => {
          const rest = pre ? option.name.slice(pre.length).trim() : option.name;
          return {
            id: option.id,
            full: option.name,
            cents: option.priceCents,
            nome: glue(rest || option.name),
            preco: isSize ? "" : option.priceCents ? `+R$ ${shortPrice(option.priceCents)}` : t("novoPedido.quadro.noExtra"),
          };
        }),
      };
    });
    // `faixaGroups` muda de identidade a cada pintura; os ids e nomes bastam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faixaGroups.map((group) => `${group.id}:${group.modifiers.length}`).join("|"), pizza, t]);

  /* ------------------------------- o encaixe ------------------------------ */
  const mainRef = useRef<HTMLDivElement | null>(null);
  const box = useBox(mainRef);
  const fonts = useFontsVersion();
  const W = Math.max(0, box.w - MAIN_PAD_X);
  const H = Math.max(0, box.h - MAIN_PAD_B);
  const layout: Layout | null = useMemo(() => {
    void fonts;
    const element = mainRef.current;
    if (!element || !W || !H) return null;
    const family = getComputedStyle(element).getPropertyValue("--ros-font-ui").trim() || "sans-serif";
    const cents = items.some((item) => /,\d\d$/.test(item.preco));
    const m = makeMeasure(family, cents, t("novoPedido.quadro.paused"));
    const floor = floorFor(window.innerWidth, window.innerHeight);
    const cfg: BoardConfig = { ...CFG_FLV };
    if (style === "stepper" || style === "toggle") {
      cfg.slot = 26;
      cfg.menos = style === "stepper" ? 44 : 0;
    }
    const sized = specs.map((spec) => titleWidth(spec, m.tw));
    const faixasFor = (fs: number) => {
      const top = Math.min(fs, 20);
      const low = Math.max(Math.min(16, floor), fs - 2);
      for (let ff = top; ff >= Math.min(top, low); ff -= 1) {
        const fls = specs.map((spec, i) => faixaLayout(spec.options, W - sized[i] - 12, ff, CFG_FX, m.faixa, true));
        if (fls.every((f) => f.ok && f.rows === 1)) return fls;
      }
      const fls = specs.map((spec, i) => faixaLayout(spec.options, W - sized[i] - 12, top, CFG_FX, m.faixa, false));
      return fls.some((f) => !f.ok) ? null : fls;
    };
    const faixasH = (fls: FaixaLayout[]) => fls.reduce((sum, f, i) => sum + f.h + (i ? GAP : 0), 0);
    // A altura do quadro + faixas: nivel 0 (legenda em cima, rodape embaixo) e 2 (o rodape sobe).
    const avail = (nivel: 0 | 2) => (nivel === 0 ? H - CAP_H - FOOT_H - 3 * GAP : H - TK_H - 2 * GAP);
    type Cand = { nivel: 0 | 2; fs: number; cols: number; linhas: number[]; board: BoardLayout; faixas: FaixaLayout[] };
    const lim = Math.floor(items.length * 0.1);
    const tryLevel = (nivel: 0 | 2): Cand | null => {
      const cands: Cand[] = [];
      for (let fs = cfg.fsMax; fs >= floor; fs -= 1) {
        const fx = faixasFor(fs);
        if (!fx) continue;
        // Largura: a do conteudo do main (o quadro tem margem de -4 px e respiro de 4 px, como o prototipo).
        const caixa = { w: W, h: avail(nivel) - faixasH(fx) - BOARD_PAD };
        if (!items.length) {
          cands.push({ nivel, fs, cols: 0, linhas: [], faixas: fx, board: { fs, cols: 0, rows: 0, rowH: 0, colunas: [], linhas: [], reticencias: [], mais: 0, ok: true } });
          break;
        }
        for (const board of boardCandidates(items, caixa, fs, cfg, m.board)) cands.push({ nivel, fs, cols: board.cols, linhas: board.linhas, board, faixas: fx });
      }
      const one = cands.filter((cand) => cand.faixas.every((f) => f.rows <= 1));
      let pick = pickBudget(one.length ? one : cands, items.length, 0.1);
      const inside = cands.filter((cand) => quebras(cand.board) <= lim).length;
      if (pick && quebras(pick.board) > lim && inside) {
        pick = pickBudget(cands, items.length, 0.1);
      }
      return pick;
    };
    let res = tryLevel(0);
    if (!res || quebras(res.board) > lim) {
      const alt = [res, tryLevel(2)].filter((x): x is Cand => Boolean(x));
      alt.sort((a, b) => quebras(a.board) - quebras(b.board) || a.nivel - b.nivel || b.fs - a.fs);
      res = alt[0] ?? null;
    }
    const pfOf = (fs: number) => Math.max(14, fs - 1);
    if (res) {
      const cw = cents ? Math.ceil(m.tw(",00", 700, res.board.pf ?? pfOf(res.fs))) : 0;
      return { titleWs: sized, cw, nivel: res.nivel, fs: res.fs, board: res.board, faixas: res.faixas, floor, fallback: false, cents };
    }
    // Ultimo recurso, no piso: poucas reticencias; acima disso, "Mais N".
    const fls = specs.map((spec, i) => faixaLayout(spec.options, W - sized[i] - 12, floor, CFG_FX, m.faixa, true));
    const caixa = { w: W, h: avail(2) - faixasH(fls) - BOARD_PAD };
    const board = items.length ? boardFallback(items, caixa, floor, cfg, m.board) : null;
    const cw = cents ? Math.ceil(m.tw(",00", 700, pfOf(floor))) : 0;
    return { titleWs: sized, cw, nivel: 2, fs: floor, board, faixas: fls, floor, fallback: true, cents };
    // `itemsKey` resume os itens; `specs` ja depende deles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H, itemsKey, specs, style, fonts, t]);
  const titleWs = layout?.titleWs ?? specs.map(() => 150);

  /* ------------------------------ as regras ------------------------------ */
  const state = build.pizza;
  const lack = source ? buildMissing(groups, build.picks, state, build.sizeId) : null;
  const choices = choicesOf(build.picks, state, build.sizeId);
  const price = source ? unitPrice(source, groups, choices) * build.qty : 0;
  const optionById = useMemo(() => new Map(boardOptions.map((option) => [option.id, option])), [boardOptions]);
  const nameOf = (id: string | null | undefined) => (id ? optionById.get(id)?.name ?? "" : "");
  const query = build.flavorQuery;
  const pair = halves && query.includes("/");
  const search = useMemo(
    () =>
      !boardGroup || !query.trim() || pair
        ? null
        : searchBoard(
            boardOptions.map((option) => ({ id: option.id, name: option.name, desc: option.description ?? "", available: option.isActive })),
            query,
            false,
          ),
    [boardGroup, boardOptions, pair, query],
  );
  const best = search ? (search.order?.length ? search.order[Math.max(0, Math.min(build.fsel ?? 0, search.order.length - 1))] : search.best) : null;

  const setBuild = (patch: Partial<BuildState>) => setUi({ build: { ...build, ...patch } });

  const splitPair = () => {
    const parts = query.split("/").map((part) => part.trim());
    const opts = boardOptions.map((option) => ({ id: option.id, name: option.name, desc: option.description ?? "", available: option.isActive }));
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false as const, msg: t("novoPedido.quadro.pairHow") };
    const s1 = searchBoard(opts, parts[0], false);
    const s2 = searchBoard(opts, parts[1], false);
    if (!s1.best) return { ok: false as const, msg: s1.bestPaused ? t("novoPedido.quadro.pausedName", { name: nameOf(s1.bestPaused) }) : t("novoPedido.quadro.noneFound", { q: parts[0] }) };
    if (!s2.best) return { ok: false as const, msg: s2.bestPaused ? t("novoPedido.quadro.pausedName", { name: nameOf(s2.bestPaused) }) : t("novoPedido.quadro.noneFound", { q: parts[1] }) };
    if (s1.best === s2.best) return { ok: false as const, msg: t("novoPedido.quadro.same", { name: nameOf(s1.best), n: 1 }) };
    return { ok: true as const, a: s1.best, b: s2.best };
  };

  const focusAfterPick = (next: BuildState, from: string | null) => {
    const after = source ? buildMissing(groups, next.picks, next.pizza, next.sizeId) : null;
    if (!after) {
      np.act.focus("#np-build-add");
      return;
    }
    if (after.kind === "group" && after.group !== boardGroup) {
      const chosen = Object.keys(next.picks[after.group.id] ?? {})[0];
      const first = chosen ?? activeOptions(after.group)[0]?.id;
      if (first) np.act.focus(`#npq-o-${first}`);
      return;
    }
    if (from) np.act.focus(from);
  };

  const chooseFlavor = (option: Modifier, from: string | null) => {
    if (!state) return;
    const result = pickFlavor(state, option);
    if (result.hint) {
      setBuild({ hint: { kind: result.hint, name: option.name, half: result.hint === "same" ? (state.active === 0 ? 2 : 1) : undefined } });
      return;
    }
    const next = { ...build, pizza: result.state, hint: null, flavorQuery: "", fsel: 0 };
    setUi({ build: next });
    focusAfterPick(next, from);
  };
  // `keep`: escolhido pela seta num grupo de radio (o foco fica no grupo; so o
  // clique e o Enter levam ao proximo que falta).
  const chooseOption = (group: ModifierGroup, option: Modifier, delta: number, from: string | null, keep = false) => {
    if (!option.isActive) {
      setBuild({ hint: { kind: "paused", name: option.name } });
      return;
    }
    const result = pickOption(build.picks, group, option.id, delta);
    if (result.hint) {
      setBuild({ hint: { kind: "max", groupId: group.id } });
      return;
    }
    const next = { ...build, picks: result.picks, hint: null, ...(group === boardGroup ? { flavorQuery: "", fsel: 0 } : {}) };
    setUi({ build: next });
    if (keep) return;
    if (group !== boardGroup && groupStyle(group) === "radio") focusAfterPick(next, `#npq-o-${option.id}`);
    else if (from) np.act.focus(from);
  };
  const pickSize = (id: string, keep = false) => {
    const next = { ...build, sizeId: id, hint: null };
    setUi({ build: next });
    if (!keep) focusAfterPick(next, `#npq-o-${id}`);
  };

  const focusMissing = (miss: BuildMissing | null) => {
    if (!miss) return;
    if (miss.kind === "flavor") {
      if (state && state.half === "meio" && miss.half != null) setUi({ build: { ...build, tried: true, hint: null, pizza: { ...state, active: miss.half } } });
      np.act.focus("#np-flv-q");
      return;
    }
    if (miss.kind === "group" && miss.group === boardGroup) {
      np.act.focus("#np-flv-q");
      return;
    }
    const group = miss.kind === "size" ? pizza?.size : miss.group;
    const first = group ? activeOptions(group)[0] : null;
    if (first) np.act.focus(`#npq-o-${first.id}`);
  };
  const confirmRef = useRef<() => void>(() => undefined);
  const addRef = useRef<HTMLButtonElement | null>(null);
  confirmRef.current = () => {
    if (!detail) return;
    if (lack) {
      setUi({ build: { ...build, tried: true, hint: null } });
      focusMissing(lack);
      if (addRef.current) nudge(addRef.current);
      return;
    }
    np.act.confirmBuild(groups, detail, addRef.current);
  };

  const fromField = () => {
    const raw = query.trim();
    if (!boardGroup) return;
    if (pair && state) {
      const found = splitPair();
      if (!found.ok) {
        setBuild({ hint: { kind: "text", text: found.msg } });
        return;
      }
      const next = { ...build, pizza: { ...setHalf(state, "meio"), flavors: [found.a, found.b] as [string, string], active: null }, flavorQuery: "", fsel: 0, hint: null };
      setUi({ build: next });
      focusAfterPick(next, "#np-flv-q");
      return;
    }
    if (!best) {
      const paused = search?.bestPaused;
      setBuild({ hint: paused ? { kind: "paused", name: nameOf(paused) } : { kind: "text", text: t("novoPedido.quadro.noneFound", { q: raw }) } });
      return;
    }
    const option = optionById.get(best);
    if (!option) return;
    if (halves) chooseFlavor(option, "#np-flv-q");
    else chooseOption(boardGroup, option, 1, "#np-flv-q");
  };

  // O teclado do modal (Ctrl+Enter, Enter fora de botao, 1-9) chega por aqui.
  const digitRef = useRef<(n: number) => void>(() => undefined);
  digitRef.current = (n) => {
    const active = document.activeElement as HTMLElement | null;
    const strip = active?.closest<HTMLElement>(".npq-opts");
    if (strip) {
      strip.querySelectorAll<HTMLButtonElement>(".npq-o")[n - 1]?.click();
      return;
    }
    if (boardGroup) {
      setBuild({ flavorQuery: query + String(n), fsel: 0, hint: null });
      np.act.focus("#np-flv-q");
    }
  };
  useLayoutEffect(() => {
    const bridge = np.keys.current;
    if (!bridge) return;
    bridge.confirmBuild = () => confirmRef.current();
    bridge.digit = (n) => digitRef.current(n);
    bridge.page = undefined;
    return () => {
      bridge.confirmBuild = undefined;
      bridge.digit = undefined;
    };
  }, [np.keys]);

  /* ------------------------------- status ------------------------------- */
  const statusRef = useRef<HTMLDivElement | null>(null);
  // A largura do bloco do status (muda com a fonte e com a observacao campo/botao).
  // O bloco do status muda de pai entre o nivel 0 (rodape) e o 2 (linha de cima):
  // a medida segue o elemento da vez (o useBox observa so o primeiro).
  const [statusEl, setStatusEl] = useState<HTMLDivElement | null>(null);
  const statusRefCb = useCallback((element: HTMLDivElement | null) => {
    statusRef.current = element;
    setStatusEl(element);
  }, []);
  const [statusSize, setStatusSize] = useState({ w: 0 });
  useLayoutEffect(() => {
    if (!statusEl) return;
    const measure = () => setStatusSize((current) => (Math.abs(current.w - statusEl.clientWidth) < 1 ? current : { w: statusEl.clientWidth }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(statusEl);
    return () => observer.disconnect();
  }, [statusEl]);
  const [focused, setFocused] = useState<string | null>(null);
  const status = (() => {
    let tone: "warn" | "erro" | "ok" | "info" = "warn";
    let icon: "warn" | "enter" | "check" = "warn";
    let l1: string;
    let l1short = "";
    let l2: ReactNode = null;
    /** O texto de l2, para medir (o no pode ter negrito). */
    let l2text = "";
    // O aviso da sacola cheia so enquanto ela estiver cheia (C6).
    const hint = build.hint?.kind === "full" && np.draft.lines.length < MAX_LINES ? null : build.hint;
    // "Falta: sabor." para o grupo de sabores (como o prototipo); senao o nome do
    // grupo em minusculas, sem o "(grande)" do fim.
    const groupLabel = (name: string) =>
      /^sabores/i.test(name.trim()) ? t("novoPedido.quadro.flavor").toLocaleLowerCase() : name.toLocaleLowerCase().replace(/\s*\(.*\)$/, "");
    const maxHint = (groupId: string) => {
      const group = groups.find((item) => item.id === groupId);
      return t("novoPedido.quadro.maxGroup", {
        max: group ? groupMax(group) : 0,
        group: (group?.name ?? "").toLocaleLowerCase(),
      });
    };
    const lackText = (item: BuildMissing) =>
      item.kind === "size"
        ? t("novoPedido.build.missSize")
        : item.kind === "flavor"
          ? item.half === null
            ? t("novoPedido.build.missFlavor")
            : t("novoPedido.build.missHalf", { n: item.half + 1 })
          : groupLabel(item.group.name);
    if (hint) {
      l1 =
        hint.kind === "text"
          ? hint.text
          : hint.kind === "full"
            ? t("novoPedido.catalog.warnFull")
            : hint.kind === "max"
            ? maxHint(hint.groupId)
            : hint.kind === "same"
              ? t("novoPedido.quadro.same", { name: hint.name ?? "", n: hint.half ?? 1 })
              : hint.kind === "max2"
                ? t("novoPedido.quadro.max2")
                : t("novoPedido.quadro.pausedName", { name: hint.name ?? "" });
    } else if (pair && state) {
      const found = splitPair();
      if (found.ok) {
        l1 = t("novoPedido.quadro.pair", { a: nameOf(found.a), b: nameOf(found.b) });
        tone = "info";
        icon = "enter";
      } else l1 = found.msg;
    } else if (search) {
      if (best) {
        l1 =
          halves && state?.half === "meio" && state.active !== null
            ? t("novoPedido.quadro.enterHalf", { name: nameOf(best), n: state.active + 1 })
            : t("novoPedido.quadro.enter", { name: nameOf(best) });
        tone = "info";
        icon = "enter";
      } else if (search.bestPaused) l1 = t("novoPedido.quadro.pausedName", { name: nameOf(search.bestPaused) });
      else l1 = t("novoPedido.quadro.noneFound", { q: query.trim() });
    } else if (lack) {
      l1 = t("novoPedido.build.missing", { what: lackText(lack) });
      tone = build.tried ? "erro" : "warn";
    } else if (state && state.half === "meio" && state.flavors[0] && state.flavors[1]) {
      const a = optionById.get(state.flavors[0]);
      const b = optionById.get(state.flavors[1]);
      const max = a && b ? (flavorCents(a) >= flavorCents(b) ? a : b) : (a ?? b);
      l1 = t("novoPedido.quadro.readyMax", { name: max?.name ?? "", price: money(max ? flavorCents(max) : 0) });
      l1short = t("novoPedido.quadro.readyMaxShort", { name: max?.name ?? "", price: money(max ? flavorCents(max) : 0) });
      tone = "ok";
      icon = "check";
    } else {
      l1 = build.editKey ? t("novoPedido.build.readyEdit") : t("novoPedido.quadro.ready");
      tone = "ok";
      icon = "check";
    }
    const describedId = best ?? (focused && optionById.has(focused) ? focused : null);
    const described = describedId ? optionById.get(describedId) : null;
    if (described?.description) {
      l2 = (
        <>
          <b>{described.name}:</b> {described.description}
        </>
      );
      l2text = `${described.name}: ${described.description}`;
    } else if (halves && state?.half === "inteira" && state.flavors[0]) {
      const flavor = optionById.get(state.flavors[0]);
      if (flavor) l2 = l2text = t("novoPedido.quadro.wholePrice", { name: flavor.name, price: money(flavorCents(flavor)) });
    } else if (halves && state?.half === "inteira" && !query && !state.flavors[0]) {
      l2 = (
        <>
          {t("novoPedido.quadro.tipA")} <b>{t("novoPedido.quadro.tipB")}</b> {t("novoPedido.quadro.tipC")}
        </>
      );
      l2text = `${t("novoPedido.quadro.tipA")} ${t("novoPedido.quadro.tipB")} ${t("novoPedido.quadro.tipC")}`;
    }
    return { tone, icon, l1, l1short, l2, l2text };
  })();
  // O status e UM bloco de ate 2 linhas (prototipo v4): a 1a frase encurta se
  // precisar; a 2a so entra se couber inteira numa linha. Conta pela largura
  // medida do bloco e pela fonte da tela (sem medir no DOM e sem laco).
  const fit = (() => {
    const w = statusSize.w;
    const element = mainRef.current;
    if (!w || !element) return { short: false, two: true };
    void fonts;
    const family = getComputedStyle(element).getPropertyValue("--ros-font-ui").trim() || "sans-serif";
    const tw = (text: string, weight: number, px: number) => textWidth(text, `${weight} ${px}px ${family}`);
    const lines = (text: string, weight: number, px: number, first: number) =>
      lineCount(wordsOf(text), (word) => tw(word, weight, px), tw(" ", weight, px), first, w);
    // O icone (16 px) e o vao (5 px) ocupam o comeco da 1a linha.
    let n1 = lines(status.l1, 700, 15, w - 21);
    let short = false;
    if (((status.l2 && n1 >= 2) || n1 > 2) && status.l1short) {
      short = true;
      n1 = lines(status.l1short, 700, 15, w - 21);
    }
    const two = !status.l2 || (n1 < 2 && lines(status.l2text, 700, 13, w) <= 1);
    return { short, two };
  })();

  /* ---------------------------- a observacao ---------------------------- */
  const [noteNarrow, setNoteNarrow] = useState<{ key: string; narrow: boolean }>({ key: "", narrow: false });
  // Decidido pelo tamanho (e pela edicao), como as fotos do prototipo: trocar
  // Inteira/Meio a meio nao vira o campo em botao no meio do trabalho.
  const noteKey = `${W}|${build.editKey ? 1 : 0}|${layout?.nivel ?? 0}`;
  useLayoutEffect(() => {
    if (!np.itemNotes || noteNarrow.key === noteKey) return;
    const box = statusRef.current;
    if (!box) return;
    if (noteNarrow.narrow) {
      setNoteNarrow({ key: "", narrow: false });
      return;
    }
    setNoteNarrow({ key: noteKey, narrow: box.clientWidth < 250 && box.clientWidth > 0 });
  }, [np.itemNotes, noteNarrow, noteKey]);
  const narrow = noteNarrow.key === noteKey && noteNarrow.narrow;
  const noteOpen = Boolean(narrow && build.noteOpen);

  /* ------------------------------ desenho ------------------------------ */
  const nivel = layout?.nivel ?? 0;
  const board = layout?.board ?? null;
  const loading = !detail;
  const blocked = detail ? blockedGroups(groups) : [];
  const count = itemCount(draft.lines);
  const cartTotal = itemsTotal(draft.lines);
  const name = detail?.name ?? listed?.name ?? "";

  // As iniciais (A, B, C...) so quando o cadastro esta em ordem alfabetica.
  const initials = useMemo(() => {
    const out = new Map<string, string>();
    const names = boardOptions.map((option) => fold(option.name));
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    if (names.join("|") !== sorted.join("|")) return out;
    let last = "";
    boardOptions.forEach((option) => {
      const letter = fold(option.name).charAt(0).toUpperCase();
      if (letter !== last) {
        out.set(option.id, letter);
        last = letter;
      }
    });
    return out;
  }, [boardOptions]);

  const rovingId = (() => {
    if (best) return best;
    if (halves && state) {
      const id = state.half === "meio" ? (state.active !== null ? state.flavors[state.active] : state.flavors[0]) : state.flavors[0];
      if (id) return id;
    } else if (boardGroup) {
      const id = Object.keys(build.picks[boardGroup.id] ?? {})[0];
      if (id) return id;
    }
    return boardOptions.find((option) => option.isActive)?.id ?? null;
  })();

  const ctx = (() => {
    const channel = draft.channel;
    const head =
      channel === "mesa" && draft.table
        ? t("novoPedido.mesa.code", { code: draft.table.code })
        : [t(`novoPedido.channel.${channel}`), channel !== "balcao" ? draft.customer.name.trim().split(/\s+/)[0] ?? "" : ""]
            .filter(Boolean)
            .join(" · ");
    const brand = channel !== "mesa" && draft.brandId ? np.brandName(draft.brandId) : "";
    return [head, brand].filter(Boolean).join(" · ");
  })();
  // "a partir de": o MESMO calculo do ladrilho do cardapio (`fromPrice`).
  const from = source && (pizza || baseZero) ? t("novoPedido.quadro.from", { price: money(fromPriceOf(source)) }) : "";

  // A linha do contexto nunca corta: sem espaco, o "a partir de" sai (como o prototipo).
  const ctxRef = useRef<HTMLParagraphElement | null>(null);
  const ctxKey = `${ctx}|${from}|${W}|${nivel}|${fonts}`;
  const [frState, setFrState] = useState<{ key: string; off: boolean }>({ key: "", off: false });
  useLayoutEffect(() => {
    const element = ctxRef.current;
    if (!element || frState.key === ctxKey) return;
    setFrState({ key: ctxKey, off: element.scrollWidth > element.clientWidth + 1 });
  }, [ctxKey, frState.key]);
  const frOff = frState.key === ctxKey && frState.off;

  const pill = (compact: boolean) => (
    <button
      type="button"
      className="npq-pill"
      id="np-pill"
      aria-expanded={ui.drawer}
      aria-controls="npq-drawer"
      aria-label={t(ui.drawer ? "novoPedido.quadro.pillClose" : "novoPedido.quadro.pillOpen", {
        count: t("novoPedido.cart.count", { count }),
        total: money(cartTotal),
      })}
      onClick={() => np.act.setDrawer(!ui.drawer)}
      key={`p${count}`}
    >
      <ShoppingBag size={20} aria-hidden="true" />
      <span>{t("novoPedido.quadro.pill")}</span>
      {compact ? null : <span className="npq-mu">{` · ${t("novoPedido.cart.count", { count })} ·`}</span>}
      <b>
        <Money text={money(cartTotal)} />
      </b>
      <ChevronDown size={16} className="npq-dn" aria-hidden="true" />
    </button>
  );

  const placeholder = !boardGroup
    ? ""
    : halves && state
      ? state.half === "meio"
        ? state.active === null
          ? t("novoPedido.quadro.phPick")
          : t("novoPedido.quadro.phHalf", { n: state.active + 1 })
        : t("novoPedido.quadro.phFlavor")
      : style === "radio"
        ? t("novoPedido.quadro.phOption", { group: boardGroup.name.toLocaleLowerCase() })
        : t("novoPedido.quadro.phExtra");

  const field = boardGroup ? (
    <label className="np-search npq-fq">
      <Search size={18} aria-hidden="true" />
      <input
        id="np-flv-q"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-label={t("novoPedido.quadro.fieldAria")}
        aria-describedby="npq-st1"
        value={query}
        onChange={(event) => setBuild({ flavorQuery: event.target.value, fsel: 0, hint: null })}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            if (query.trim()) fromField();
            else confirmRef.current();
          } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && query.trim() && search?.order?.length) {
            event.preventDefault();
            const n = search.order.length;
            setBuild({ fsel: ((build.fsel ?? 0) + (event.key === "ArrowDown" ? 1 : -1) + n) % n });
          } else if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setBuild({ flavorQuery: "", fsel: 0, hint: null });
          }
        }}
      />
      {query ? (
        <button
          type="button"
          className="np-clear"
          id="npq-fq-clear"
          aria-label={t("novoPedido.quadro.clear")}
          onClick={() => {
            setBuild({ flavorQuery: "", fsel: 0, hint: null });
            np.act.focus("#np-flv-q");
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      ) : (
        <span className="np-kbd npq-slash" aria-hidden="true">
          /
        </span>
      )}
    </label>
  ) : null;

  const seg =
    halves && state ? (
      <div className="np-segs npq-segs" role="radiogroup" aria-label={t("novoPedido.build.halfGroup")} onKeyDown={(event) => arrowMove(event)}>
        {(["inteira", "meio"] as const).map((half) => (
          <button
            type="button"
            key={half}
            role="radio"
            data-rv=""
            id={`npq-hf-${half}`}
            aria-checked={state.half === half}
            tabIndex={state.half === half ? 0 : -1}
            onClick={() => setBuild({ pizza: setHalf(state, half), hint: null })}
          >
            {half === "meio" ? t("novoPedido.build.halfHalf") : t("novoPedido.build.whole")}
          </button>
        ))}
      </div>
    ) : null;

  const addButton = (compact: boolean) => (
    <button
      type="button"
      id="np-build-add"
      className={`np-btn npq-add${compact ? " npq-add2" : ""}`}
      data-v="primary"
      ref={addRef}
      aria-disabled={lack || loading ? "true" : undefined}
      onClick={() => confirmRef.current()}
    >
      {build.editKey ? t("novoPedido.build.save") : t("novoPedido.build.add")}
      {" · "}
      <Money text={money(price)} />
    </button>
  );

  const top = (
    <header className="npq-top" data-nivel={nivel}>
      <div className="npq-id">
        <button
          type="button"
          className="npq-back"
          id="np-build-back"
          title={name}
          aria-label={build.fromConferir ? t("novoPedido.build.backConferir") : t("novoPedido.quadro.backAria", { name })}
          onClick={np.act.cancelBuild}
        >
          <ChevronLeft size={18} className="npq-ic" aria-hidden="true" />
          <span className="npq-pn">
            {build.editKey ? <span className="npq-ed">{t("novoPedido.quadro.editing")} </span> : null}
            {glue(name)}
          </span>
        </button>
        <p className="npq-ctx" id="npq-ctx" ref={ctxRef}>
          <b>{ctx}</b>
          {from && !frOff ? <span className="npq-fr">{` · ${from}`}</span> : null}
        </p>
      </div>
      <span className="np-sp" />
      {seg}
      {field}
      {nivel === 2 ? addButton(true) : null}
      {pill(nivel === 2)}
      <button
        type="button"
        className="np-x npq-x"
        id="np-close"
        aria-label={t("novoPedido.quadro.close")}
        title={t("novoPedido.quadro.close")}
        onClick={np.act.cancelBuild}
      >
        <X size={20} aria-hidden="true" />
      </button>
    </header>
  );

  const capRule = !boardGroup
    ? ""
    : halves
      ? t("novoPedido.quadro.ruleHalves")
      : style === "radio"
        ? groupMin(boardGroup) > 0
          ? t("novoPedido.quadro.ruleRadioReq")
          : t("novoPedido.quadro.ruleRadio")
        : groupMin(boardGroup) > 0
          ? t("novoPedido.quadro.ruleManyReq")
          : t("novoPedido.quadro.ruleMany");
  const missBoard = build.tried && lack && (lack.kind === "flavor" || (lack.kind === "group" && lack.group === boardGroup));
  const cap = boardGroup ? (
    <div className="npq-cap" data-miss={missBoard ? "" : undefined}>
      <b>{boardGroup.name}</b>
      <span>{`· ${boardOptions.length}`}</span>
      <span className="npq-st0">{`· ${capRule}`}</span>
      <span className="np-sp" />
      <span className="npq-rs">{fullPrice ? t("novoPedido.quadro.pricesIn") : t("novoPedido.quadro.extraIn")}</span>
    </div>
  ) : (
    <div className="npq-cap" />
  );

  const fieldBox = (label: string, id: string | null, on: boolean, half: 0 | 1 | null, empty: string) => (
    <div className="npq-hf" data-on={on ? "" : undefined} key={`hf${half ?? "w"}`}>
      <button
        type="button"
        id={half !== null ? `npq-half-${half}` : "npq-sabor"}
        aria-pressed={half !== null ? on : undefined}
        title={nameOf(id)}
        aria-label={`${label}: ${id ? nameOf(id) : t("novoPedido.build.noFlavor")}`}
        onClick={() => {
          if (half !== null && state) setBuild({ pizza: { ...state, active: half }, hint: null });
          np.act.focus("#np-flv-q");
        }}
      >
        <span className="npq-t">
          <small>{label}:</small> {id ? glue(nameOf(id)) : <span className="npq-none">{empty}</span>}
        </span>
      </button>
      <button
        type="button"
        className="npq-clr"
        hidden={!id}
        tabIndex={id ? 0 : -1}
        aria-label={half !== null ? t("novoPedido.quadro.clearHalf", { n: half + 1 }) : t("novoPedido.quadro.clearFlavor")}
        onClick={() => {
          if (state) {
            const flavors = [...state.flavors] as [string | null, string | null];
            flavors[half ?? 0] = null;
            setBuild({ pizza: { ...state, flavors, active: state.half === "meio" ? (half ?? 0) : 0 }, hint: null });
          } else if (boardGroup) setBuild({ picks: { ...build.picks, [boardGroup.id]: {} }, hint: null });
          np.act.focus("#np-flv-q");
        }}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
  const ticket = (() => {
    if (!boardGroup) return null;
    if (halves && state) {
      if (state.half === "meio") {
        return ([0, 1] as const).map((half) =>
          fieldBox(
            t("novoPedido.build.half", { n: half + 1 }),
            state.flavors[half],
            state.active === half,
            half,
            state.active === half ? t("novoPedido.quadro.halfEmpty") : "—",
          ),
        );
      }
      return fieldBox(t("novoPedido.quadro.flavor"), state.flavors[0], false, null, "—");
    }
    if (style === "radio") {
      return fieldBox(boardGroup.name, Object.keys(build.picks[boardGroup.id] ?? {})[0] ?? null, false, null, "—");
    }
    const sum = boardOptions
      .filter((option) => build.picks[boardGroup.id]?.[option.id])
      .map((option) => {
        const q = build.picks[boardGroup.id]?.[option.id] ?? 0;
        return q > 1 ? `${q}× ${option.name}` : option.name;
      })
      .join(" · ");
    return (
      <div className="npq-hf npq-hf-wide">
        <button type="button" id="npq-sabor" title={sum} onClick={() => np.act.focus("#np-flv-q")}>
          <span className="npq-t">
            <small>{boardGroup.name}:</small> {sum || <span className="npq-none">{t("novoPedido.quadro.nothing")}</span>}
          </span>
        </button>
        <span />
      </div>
    );
  })();
  const disc =
    halves && state?.half === "meio" ? (
      <svg className="npq-disc" viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
        {([0, 1] as const).map((half) => (
          <path
            key={half}
            d={half === 0 ? "M24 2 A22 22 0 0 0 24 46 Z" : "M24 2 A22 22 0 0 1 24 46 Z"}
            fill={state.flavors[half] ? "var(--ros-brand-soft)" : "var(--ros-surface-raised)"}
            stroke={state.active === half ? "var(--ros-brand)" : "var(--ros-border-strong)"}
            strokeWidth={state.active === half ? 3 : 2}
            strokeLinejoin="round"
          />
        ))}
        <line x1="24" y1="2" x2="24" y2="46" stroke="var(--ros-text)" strokeWidth="1.5" />
      </svg>
    ) : null;

  const statusBox = (
    <div className="npq-st" data-status="" ref={statusRefCb} data-linhas={fit.two && status.l2 ? 2 : 1}>
      {/* O status aparece SEMPRE (a regra do mais caro, o que falta): a observacao
          aberta em tela estreita fica no lugar do botao, nunca no lugar do status. */}
      {
        <>
          <p className="npq-l1" id="npq-st1" role="status" data-tone={status.tone}>
            {status.icon === "check" ? (
              <Check size={16} aria-hidden="true" />
            ) : status.icon === "enter" ? (
              <CornerDownLeft size={16} aria-hidden="true" />
            ) : (
              <AlertTriangle size={16} aria-hidden="true" />
            )}
            {fit.short && status.l1short ? status.l1short : status.l1}
          </p>
          {status.l2 && fit.two ? <p className="npq-l2">{status.l2}</p> : null}
        </>
      }
    </div>
  );
  function noteInput(open: boolean) {
    return (
      <label className={`npq-note${open ? " npq-note-open" : ""}`} id="npq-note">
        <span className="npq-lb" aria-hidden="true">
          <FileText size={16} />
          {t("novoPedido.quadro.noteLabel")}
        </span>
        <input
          id="np-inote"
          maxLength={140}
          autoComplete="off"
          spellCheck={false}
          placeholder={t("novoPedido.quadro.notePh")}
          aria-label={t("novoPedido.quadro.noteAria")}
          value={build.note}
          onChange={(event) => setBuild({ note: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              if (narrow) setBuild({ noteOpen: false });
              np.act.focus("#np-build-add");
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (narrow) {
                setBuild({ noteOpen: false });
                np.act.focus("#npq-note-btn");
              } else np.act.focus(["#np-flv-q", "#np-build-add"]);
            }
          }}
        />
      </label>
    );
  }
  const note = !np.itemNotes ? null : !narrow ? (
    noteInput(false)
  ) : noteOpen ? (
    noteInput(true)
  ) : (
    <button
      type="button"
      className="npq-notebtn"
      id="npq-note-btn"
      aria-expanded={false}
      title={build.note}
      aria-label={build.note ? t("novoPedido.quadro.noteBtnAria", { note: build.note }) : t("novoPedido.quadro.noteBtnEmpty")}
      onClick={() => {
        setBuild({ noteOpen: true });
        np.act.focus("#np-inote");
      }}
    >
      <FileText size={16} aria-hidden="true" />
      <span>{build.note ? t("novoPedido.quadro.noteBtnFull", { note: build.note }) : t("novoPedido.quadro.noteBtn")}</span>
    </button>
  );
  const qty = (
    <span className="np-step npq-qty" role="group" aria-label={t("novoPedido.build.qty")}>
      <button
        type="button"
        id="npq-qty-less"
        aria-label={t("novoPedido.build.qtyLess")}
        aria-disabled={build.qty > 1 ? undefined : "true"}
        onClick={() => build.qty > 1 && setBuild({ qty: build.qty - 1 })}
      >
        <Minus size={16} aria-hidden="true" />
      </button>
      <span className="np-n">
        <span key={build.qty}>{build.qty}</span>
      </span>
      <button type="button" id="npq-qty-more" aria-label={t("novoPedido.build.qtyMore")} onClick={() => setBuild({ qty: Math.min(99, build.qty + 1) })}>
        <Plus size={16} aria-hidden="true" />
      </button>
    </span>
  );
  const drop = build.editKey ? (
    <button
      type="button"
      className="np-x npq-tirar"
      id="np-build-drop"
      aria-label={t("novoPedido.quadro.drop")}
      title={t("novoPedido.quadro.drop")}
      onClick={np.act.dropEdited}
    >
      <Trash2 size={20} aria-hidden="true" />
    </button>
  ) : null;

  const foot =
    nivel === 2 ? (
      <div className="npq-tk">
        {ticket}
        {statusBox}
        {note}
        {qty}
        {drop}
        <span className="npq-rs">{t("novoPedido.quadro.pricesIn")}</span>
      </div>
    ) : (
      <footer className="npq-foot" data-rodape="">
        {disc}
        {ticket}
        {statusBox}
        {note}
        {qty}
        {drop}
        {addButton(false)}
      </footer>
    );

  const searchHit = (id: string) => (search ? (search.name.includes(id) ? "nome" : search.desc.includes(id) ? "desc" : "") : null);
  const row = (index: number) => {
    const option = boardOptions[index];
    if (!option || !boardGroup) return null;
    const item = items[index];
    if (loading) {
      return (
        <div className="npq-r npq-skel" key={option.id} aria-hidden="true">
          <span className="npq-sl" />
          <span className="npq-nm">
            <i style={{ width: `${40 + ((index * 37) % 50)}%` }} />
          </span>
          <span className="npq-pr">
            <i />
          </span>
        </div>
      );
    }
    let on: boolean;
    let tag = "";
    if (halves && state) {
      const at = state.half === "meio" ? state.flavors.indexOf(option.id) : state.flavors[0] === option.id ? 0 : -1;
      on = at >= 0;
      if (on && state.half === "meio") tag = t("novoPedido.quadro.halfTag", { n: at + 1 });
    } else on = Boolean(build.picks[boardGroup.id]?.[option.id]);
    const q = style === "stepper" || style === "toggle" ? build.picks[boardGroup.id]?.[option.id] ?? 0 : 0;
    const hit = searchHit(option.id);
    const slot = tag ? (
      tag
    ) : q && style === "stepper" ? (
      `${q}×`
    ) : on ? (
      <Check size={15} strokeWidth={3} />
    ) : (
      initials.get(option.id) ?? ""
    );
    const cents = flavorCents(option);
    const label = [
      option.name,
      option.isActive ? (fullPrice ? money(cents) : t("novoPedido.quadro.plus", { price: money(option.priceCents) })) : t("novoPedido.quadro.paused"),
      tag ? t("novoPedido.build.half", { n: tag.charAt(0) }) : on ? t("novoPedido.quadro.chosen") : "",
    ]
      .filter(Boolean)
      .join(", ");
    const cut = board?.reticencias.includes(index);
    const priceText = item.preco;
    const match = priceText.match(/^(.*?)(,\d\d)?$/);
    const button = (
      <button
        type="button"
        className={`npq-r${cut ? " npq-ret" : ""}`}
        key={option.id}
        id={`npq-f-${option.id}`}
        data-rv=""
        data-flv={option.id}
        tabIndex={rovingId === option.id ? 0 : -1}
        aria-pressed={on}
        aria-disabled={option.isActive ? undefined : "true"}
        data-hit={hit || undefined}
        data-dim={hit === "" ? "" : undefined}
        data-best={best === option.id ? "" : undefined}
        title={option.name}
        aria-label={label}
        aria-describedby={option.description ? `npq-d-${option.id}` : undefined}
        onFocus={() => setFocused(option.id)}
        onBlur={() => setFocused((current) => (current === option.id ? null : current))}
        onClick={() => (halves ? chooseFlavor(option, `#npq-f-${option.id}`) : chooseOption(boardGroup, option, 1, `#npq-f-${option.id}`))}
      >
        <span className="npq-sl" aria-hidden="true">
          {slot}
        </span>
        <span className="npq-nm" data-nome="">
          {item.nome}
        </span>
        {option.isActive ? (
          <span className="npq-pr" aria-hidden="true">
            <span>{match?.[1] ?? priceText}</span>
            <span className="npq-c">{match?.[2] ?? ""}</span>
          </span>
        ) : (
          <span className="npq-pz" aria-hidden="true">
            {t("novoPedido.quadro.paused")}
          </span>
        )}
        {option.description ? (
          <span className="np-sr" id={`npq-d-${option.id}`}>
            {option.description}
          </span>
        ) : null}
      </button>
    );
    if (style !== "stepper") return button;
    return (
      <div className="npq-rw" key={option.id}>
        {button}
        <button
          type="button"
          className="npq-minus"
          id={`npq-m-${option.id}`}
          hidden={!q}
          tabIndex={q ? 0 : -1}
          aria-label={t("novoPedido.build.less", { name: option.name })}
          onClick={() => chooseOption(boardGroup, option, -1, q > 1 ? `#npq-m-${option.id}` : `#npq-f-${option.id}`)}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
      </div>
    );
  };

  const boardVars = board
    ? ({
        ["--fs" as string]: `${board.fs}px`,
        ["--pf" as string]: `${board.pf ?? Math.max(14, board.fs - 1)}px`,
        ["--rowh" as string]: `${board.rowH}px`,
        ["--colw" as string]: `${board.colW ?? 200}px`,
        ["--prw" as string]: `${Math.ceil(board.prW ?? 24)}px`,
        ["--pzw" as string]: `${Math.ceil(board.pzW ?? 56)}px`,
        ["--slot" as string]: `${style === "stepper" || style === "toggle" ? 26 : 16}px`,
        ["--cw" as string]: `${layout?.cw ?? 0}px`,
      } as CSSProperties)
    : undefined;
  const fitText = board && layout ? `${layout.fs}px · ${board.cols} col · ${board.rows} lin · linha ${board.rowH} · nivel ${nivel}${board.reticencias.length ? ` · ${board.reticencias.length} ret` : ""}${board.mais ? ` · mais ${board.mais}` : ""} · piso ${layout.floor}` : "";

  const boardNode = boardGroup ? (
    <div
      className="npq-board"
      role="group"
      aria-label={boardGroup.name}
      data-fit={fitText || undefined}
      data-quebras={board ? quebras(board) : undefined}
      style={boardVars}
      onKeyDown={(event) => {
        if (event.key.startsWith("Arrow")) arrowMove(event);
      }}
    >
      {detailQuery.isError && !detail ? (
        <div className="npq-err" role="alert">
          <AlertTriangle size={20} aria-hidden="true" />
          <span>{t("novoPedido.quadro.loadError")}</span>
          <button type="button" className="np-btn" data-v="ghost" id="npq-retry" onClick={() => void detailQuery.refetch()}>
            <RotateCcw size={16} aria-hidden="true" />
            {t("novoPedido.quadro.retry")}
          </button>
        </div>
      ) : board ? (
        <>
          {board.colunas.map((col, ci) => (
            <div className="npq-col" key={ci}>
              {col.map((cell) => (typeof cell === "number" ? row(cell) : null))}
            </div>
          ))}
          {board.mais ? (
            <p className="npq-mais">
              {halves ? t("novoPedido.quadro.moreFlavors", { count: board.mais }) : t("novoPedido.quadro.moreOptions", { count: board.mais })}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  ) : null;

  const faixas = specs.map((spec, index) => {
    const fl = layout?.faixas[index];
    const group = spec.group;
    const radio = spec.size || groupStyle(group) === "radio";
    const chosenIds = spec.size ? (build.sizeId ? [build.sizeId] : []) : Object.keys(build.picks[group.id] ?? {});
    const miss = build.tried && lack && ((lack.kind === "group" && lack.group === group) || (lack.kind === "size" && spec.size));
    const vars = {
      ["--ftw" as string]: `${titleWs[index] ?? 150}px`,
      ["--fcols" as string]: String(fl?.cols ?? 4),
      ["--foh" as string]: `${fl?.optH ?? 52}px`,
      ["--ffs" as string]: `${fl?.fs ?? 16}px`,
      ["--fpf" as string]: `${fl?.pf ?? 14}px`,
    } as CSSProperties;
    return (
      <section className="npq-faixa" data-faixa="" key={group.id} style={vars} role="group" aria-labelledby={`npq-fx-${group.id}`} data-miss={miss ? "" : undefined}>
        <div className="npq-ft">
          <b id={`npq-fx-${group.id}`}>{spec.title}</b>
          {spec.pre ? <small className="npq-fpre">{spec.pre}</small> : null}
          <small className={groupMin(group) > 0 ? "npq-req" : undefined}>{spec.small}</small>
        </div>
        <div className="npq-opts" role={radio ? "radiogroup" : undefined} aria-labelledby={`npq-fx-${group.id}`} onKeyDown={(event) => {
          if (event.key.startsWith("Arrow")) arrowMove(event);
        }}>
          {spec.options.map((option, i) => {
            const on = chosenIds.includes(option.id);
            const tab = (chosenIds.length ? chosenIds[0] === option.id : i === 0) ? 0 : -1;
            const modifier = group.modifiers.find((item) => item.id === option.id);
            return (
              <button
                type="button"
                key={option.id}
                className="npq-o"
                id={`npq-o-${option.id}`}
                data-opt={option.id}
                data-rv=""
                role={radio ? "radio" : undefined}
                aria-checked={radio ? on : undefined}
                aria-pressed={radio ? undefined : on}
                tabIndex={tab}
                title={option.full}
                aria-label={`${option.full}, ${option.cents ? t("novoPedido.quadro.plus", { price: money(option.cents) }) : spec.size ? "" : t("novoPedido.quadro.noExtra")}`}
                onClick={(event) => {
                  const keep = event.currentTarget.hasAttribute("data-arrow");
                  if (spec.size) pickSize(option.id, keep);
                  else if (modifier) chooseOption(group, modifier, 1, `#npq-o-${option.id}`, keep);
                }}
              >
                <span className="npq-ck" aria-hidden="true">
                  {on ? <Check size={13} strokeWidth={3} /> : <span className="npq-kn">{i < 9 ? i + 1 : ""}</span>}
                </span>
                <span className="npq-tx" data-nome="">
                  {option.preco ? <span className="npq-fprc">{option.preco}</span> : null}
                  {option.nome}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    );
  });

  // A gaveta: Tab e Shift+Tab circulam so dentro dela; Esc fecha (camada do modal).
  const drawerRef = useRef<HTMLElement | null>(null);
  const onDrawerKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab") return;
    const root = drawerRef.current;
    if (!root) return;
    const list = [...root.querySelectorAll<HTMLElement>("button, input, textarea, select, [tabindex='0']")].filter(
      (element) =>
        element.tabIndex >= 0 &&
        !(element as HTMLButtonElement).disabled &&
        !element.closest("[hidden]") &&
        element.getClientRects().length > 0,
    );
    event.preventDefault();
    event.stopPropagation();
    if (!list.length) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? (event.shiftKey ? list.length - 1 : 0) : (at + (event.shiftKey ? -1 : 1) + list.length) % list.length;
    list[next].focus({ preventScroll: true });
  };

  // Digitar em qualquer lugar da montagem (fora de campo) vai para o campo do sabor.
  const onRootKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (ui.drawer || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (!boardGroup || event.key.length !== 1) return;
    if (event.key === " " && target.tagName === "BUTTON") return;
    if (/^[1-9]$/.test(event.key) && target.closest(".npq-opts")) return;
    if (!/[\p{L}\p{N}]/u.test(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    setBuild({ flavorQuery: query + event.key, fsel: 0, hint: null });
    np.act.focus("#np-flv-q");
  };

  return (
    <div
      className="npq"
      data-nivel={nivel}
      data-drawer={ui.drawer ? "" : undefined}
      onKeyDown={onRootKey}
      onClickCapture={(event) => guardEarly(event, paintedAt.current)}
    >
      <div className="npq-under" inert={ui.drawer || undefined}>
        {top}
        <div className="npq-main" ref={mainRef} role="region" aria-label={t("novoPedido.build.region", { name })}>
          {nivel === 2 ? foot : cap}
          {blocked.length ? (
            <p className="npq-blocked" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{t("novoPedido.quadro.blocked", { group: blocked[0].name })}</span>
            </p>
          ) : null}
          <div className="npq-area">
            {boardNode}
            {faixas}
          </div>
          {nivel === 2 ? null : foot}
        </div>
      </div>
      <div className="npq-veil" data-open={ui.drawer ? "" : undefined} onMouseDown={() => np.act.setDrawer(false)} />
      <aside
        className="np-cart npq-drawer"
        id="npq-drawer"
        data-gaveta=""
        ref={drawerRef}
        role="dialog"
        aria-modal="false"
        aria-label={t("novoPedido.quadro.pill")}
        data-open={ui.drawer ? "" : undefined}
        onKeyDown={onDrawerKey}
      >
        {/* A MESMA sacola: "Sacola" + contagem + X na 1a linha, "+N acima" e "..." na 2a (prototipo v4). */}
        {ui.drawer ? (
          <Sacola
            drawer
            close={
              <button type="button" className="np-x npq-dx" id="np-drawer-x" aria-label={t("novoPedido.quadro.drawerClose")} onClick={() => np.act.setDrawer(false)}>
                <X size={20} aria-hidden="true" />
              </button>
            }
          />
        ) : null}
      </aside>
    </div>
  );
}

/** As setas: o vizinho mais perto na direcao; nos radios da faixa e do Inteira/Meio, a seta tambem marca. */
function arrowMove(event: KeyboardEvent<HTMLElement>) {
  const step = ({ ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] } as Record<string, [number, number]>)[event.key];
  if (!step) return;
  const element = (event.target as HTMLElement).closest<HTMLElement>("[data-rv]");
  if (!element || !event.currentTarget.contains(element)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-rv]")].filter(
    (item) => item.getClientRects().length > 0 && item.getAttribute("aria-disabled") !== "true",
  );
  const r0 = element.getBoundingClientRect();
  const cx = r0.left + r0.width / 2;
  const cy = r0.top + r0.height / 2;
  let best: HTMLElement | null = null;
  let score = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (item === element) continue;
    const r = item.getBoundingClientRect();
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    const along = dx * step[0] + dy * step[1];
    if (along <= 2) continue;
    const across = Math.abs(dx * step[1]) + Math.abs(dy * step[0]);
    const value = along + across * 3;
    if (value < score) {
      score = value;
      best = item;
    }
  }
  if (!best) {
    const at = items.indexOf(element);
    best = (event.key === "ArrowDown" || event.key === "ArrowRight" ? items[at + 1] : items[at - 1]) ?? null;
  }
  event.preventDefault();
  if (!best) return;
  element.tabIndex = -1;
  best.tabIndex = 0;
  best.focus({ preventScroll: true });
  if (best.getAttribute("role") === "radio") {
    // A seta marca o radio e o foco FICA no grupo (o clique sabe pela marca).
    best.setAttribute("data-arrow", "");
    best.click();
    best.removeAttribute("data-arrow");
  }
}
