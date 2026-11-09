import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../lib/api";
import { roveKeys } from "./rove";
import { AlertTriangle, ChevronDown, ChevronRight, RotateCcw, Search, X, Loader2 } from "lucide-react";
import { useNp } from "../np-context";
import { clamp, useBox } from "../hooks/use-box";
import {
  ALL,
  categoryChips,
  inBrand,
  nameParts,
  PAUSED,
  visibleEntries,
  type CatalogEntry,
} from "../model/catalog-model";
import { builderGroups, minPizzaPrice, pizzaGroups } from "../model/builder-model";
import { Pager, PopFrame } from "./bits";

/*
 * O CARDAPIO: busca, categorias e a grade paginada (nunca rolagem). A grade
 * tem ladrilhos de altura fixa por modo, entao a divisao das paginas so muda
 * quando a caixa muda: tocar um produto nunca reorganiza a pagina.
 * Comentario sem acento (catraca de i18n).
 */

/** Altura do ladrilho por modo: o minimo que cabe nome em 2 linhas + detalhe, e o teto. */
const TILE_H = {
  wide: { min: 88, max: 112 },
  portrait: { min: 88, max: 112 },
  phone: { min: 48, max: 56 },
} as const;

/** Folga em volta da grade (px), do tamanho do anel de foco. */
const RING = 4;

export function Catalog() {
  const np = useNp();
  const { t, ui, setUi, mode, draft } = np;
  const gridRef = useRef<HTMLDivElement | null>(null);
  const box = useBox(gridRef);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const chips = useMemo(() => {
    const list = categoryChips(np.entries).map((chip, index) => ({
      ...chip,
      color: (index % 6) + 1,
    }));
    return list;
  }, [np.entries]);
  const colorOf = useMemo(() => new Map(chips.map((chip) => [chip.id, chip.color])), [chips]);
  const pausedCount = np.entries.filter((entry) => entry.unavailable && !entry.otherBrand).length;
  const mine = np.entries.filter((entry) => !entry.otherBrand).length;

  const result = useMemo(
    () => visibleEntries(np.entries, { category: ui.category, query: ui.query }),
    [np.entries, ui.category, ui.query],
  );

  const gap = mode === "phone" ? 6 : 8;
  // A caixa tem uma folga de RING em volta da grade, para o anel de foco do
  // ladrilho da borda nao ser cortado; a grade usa a caixa menos a folga.
  const area = { w: Math.max(0, box.w - RING * 2), h: Math.max(0, box.h - RING * 2) };
  const minW = mode === "phone" ? 9_999 : area.w && area.w < 540 ? 144 : 168;
  const cols = clamp(Math.floor((area.w + gap) / (minW + gap)), 1, 6);
  const rows = Math.max(1, Math.floor((area.h + gap) / (TILE_H[mode].min + gap)));
  // As linhas dividem a altura toda (nunca sobra um buraco embaixo da grade).
  const tileH = Math.max(
    TILE_H[mode].min,
    Math.min(TILE_H[mode].max, Math.floor((area.h - gap * (rows - 1)) / rows)),
  );
  const per = Math.max(1, cols * rows);
  const pages = Math.max(1, Math.ceil(result.list.length / per));
  const page = clamp(ui.page, 0, pages - 1);
  const shown = result.list.slice(page * per, page * per + per);
  const hlOnPage = result.term ? clamp(ui.hl - page * per, 0, shown.length - 1) : 0;

  // Pizza meio a meio custa pelos sabores: o ladrilho mostra o menor preco
  // (o "a partir de" da montagem), nunca o R$ 0,00 do produto. O detalhe vem
  // pela mesma chave da montagem, entao abrir a pizza ja nao espera.
  const pizzaIds = shown
    .filter((entry) => entry.product.builderKind === "HALF_AND_HALF" && !entry.unavailable)
    .map((entry) => entry.product.id);
  // Uma consulta so para a pagina, que le cada pizza pela chave da montagem
  // (`fetchQuery` divide o cache). Sem `useQueries`: ele viraria um pedaco
  // compartilhado com outra tela e o nome desse pedaco entraria na entrada.
  const queryClient = useQueryClient();
  const pizzaKey = pizzaIds.join(",");
  const pizzaDetails = useQuery({
    queryKey: ["novo-pedido", "pizza-from", pizzaKey],
    queryFn: () =>
      Promise.all(
        pizzaKey.split(",").map((id) =>
          queryClient.fetchQuery({
            queryKey: ["product-detail", id],
            queryFn: () => api.product(np.token, id),
            staleTime: 60_000,
          }),
        ),
      ),
    enabled: pizzaKey !== "",
    staleTime: 60_000,
  });
  const fromPrice = new Map<string, number>();
  for (const detail of pizzaDetails.data ?? []) {
    const pizza = pizzaGroups(detail);
    fromPrice.set(detail.id, pizza ? minPizzaPrice(detail, builderGroups(detail), pizza) : detail.priceCents);
  }
  const priceKey = [...fromPrice].join(",");

  // O valor desce para baixo do nome (a pagina inteira, como no prototipo)
  // quando a primeira palavra de algum nome nao cabe ao lado do valor ou o
  // nome lado a lado passaria das linhas que cabem no ladrilho. A conta e
  // pela largura do texto (canvas), nao pelo arranjo da tela: vale nos dois
  // arranjos e acompanha o valor que chega depois (pizza) e a fonte.
  const [below, setBelow] = useState(false);
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFontsTick((tick) => tick + 1));
    return () => {
      alive = false;
    };
  }, []);
  const shownKey = shown.map((entry) => entry.product.id).join(",");
  // Mede de novo quando muda o que esta na pagina, o tamanho, um valor que
  // chegou (pizza) ou a fonte.
  useLayoutEffect(() => {
    const tiles = mode === "phone" ? [] : [...(gridRef.current?.querySelectorAll<HTMLElement>(".np-grid .np-tile") ?? [])];
    const needs = tiles.some(tileNeedsBelow);
    if (needs !== below) setBelow(needs);
  }, [mode, below, shownKey, priceKey, fontsTick, area.w, area.h, tileH, cols]);

  const inCart = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of draft.lines) map.set(line.productId, (map.get(line.productId) ?? 0) + line.qty);
    return map;
  }, [draft.lines]);

  const goPage = (next: number) => {
    const target = clamp(next, 0, pages - 1);
    if (target === page) return;
    setUi({ page: target, pageDir: target > page ? 1 : -1, hl: result.term ? target * per : ui.hl });
  };

  // A grade conhece a paginacao: PgUp/PgDn do teclado chegam por aqui.
  const bridgePage = useRef(goPage);
  bridgePage.current = goPage;

  const brand = draft.channel === "mesa" ? null : draft.brandId;
  const placeholder = brand && np.brandName(brand)
    ? t("novoPedido.catalog.searchBrand", { brand: np.brandName(brand) })
    : t("novoPedido.catalog.search");

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape" && ui.query) {
      event.preventDefault();
      event.stopPropagation();
      setUi({ query: "", page: 0, hl: 0 });
      return;
    }
    if (!result.term || !result.list.length) return;
    if (event.key === "Enter") {
      event.preventDefault();
      const entry = result.list[clamp(ui.hl, 0, result.list.length - 1)];
      const tile = gridRef.current?.querySelector<HTMLElement>(".np-tile[data-hl]") ?? null;
      if (entry) np.act.tapProduct(entry, tile, result.qty);
      requestAnimationFrame(() => {
        const input = event.currentTarget;
        if (document.activeElement === input) input.select();
      });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const hl = clamp(ui.hl + (event.key === "ArrowDown" ? 1 : -1), 0, result.list.length - 1);
      const target = Math.floor(hl / per);
      setUi({ hl, page: target, pageDir: target >= page ? 1 : -1 });
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse") return;
    swipe.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(event.clientY - start.y)) goPage(page + (dx < 0 ? 1 : -1));
  };

  const warn = ui.tileWarn;
  const warnProduct = warn ? np.productById.get(warn.productId) : null;
  const ownerBrand =
    warn?.kind === "brand" && warnProduct
      ? np.brands.find((option) => option.id !== brand && inBrand(warnProduct, option.id))
      : undefined;

  let body;
  if (np.productsState === "error") {
    body = (
      <div className="np-empty" role="alert">
        <AlertTriangle size={28} aria-hidden="true" />
        <span>{t("novoPedido.catalog.error")}</span>
        <button type="button" className="np-btn" data-v="tonal" onClick={np.retryProducts}>
          <RotateCcw size={18} aria-hidden="true" />
          {t("novoPedido.catalog.retry")}
        </button>
      </div>
    );
  } else if (np.productsState === "loading") {
    body = (
      <div className="np-empty" role="status">
        <Loader2 size={18} className="ndl-spin" aria-hidden="true" />
        <span>{t("novoPedido.catalog.loading")}</span>
      </div>
    );
  } else if (!result.list.length) {
    body = (
      <div className="np-empty">
        <Search size={28} aria-hidden="true" />
        <span>
          {result.term
            ? t("novoPedido.catalog.empty", { query: ui.query.trim().slice(0, 24) })
            : mine
              ? t("novoPedido.catalog.emptyCategory")
              : t("novoPedido.catalog.emptyMenu")}
        </span>
      </div>
    );
  } else if (box.w) {
    body = (
      <div
        className="np-grid"
        key={`g${ui.category}|${result.term}|${page}|${brand ?? ""}`}
        data-dir={ui.pageDir > 0 ? "next" : "prev"}
        data-rows={mode === "phone" ? "" : undefined}
        data-below={below ? "" : undefined}
        style={{ ["--np-cols" as string]: String(cols), ["--np-tile-h" as string]: `${tileH}px` }}
        aria-label={t("novoPedido.catalog.grid", { page: page + 1, pages })}
        role="group"
        onKeyDown={(event) => roveKeys(event, cols)}
      >
        {shown.map((entry, index) => (
          <Tile
            key={entry.product.id}
            entry={entry}
            color={colorOf.get(entry.product.category?.id ?? entry.product.categoryId ?? "__none") ?? 1}
            count={inCart.get(entry.product.id) ?? 0}
            highlighted={Boolean(result.term) && page * per + index === ui.hl}
            tab={index === hlOnPage ? 0 : -1}
            qty={result.qty}
            warn={warn && warn.productId === entry.product.id ? warn.kind : null}
            rows={mode === "phone"}
            below={below}
            fromCents={fromPrice.get(entry.product.id) ?? null}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="np-catalog">
      <label className="np-search">
        <Search size={18} aria-hidden="true" />
        <input
          id="np-search"
          data-autofocus={draft.channel === "balcao" || mode !== "wide" ? "" : undefined}
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-label={t("novoPedido.catalog.search")}
          value={ui.query}
          onChange={(event) => setUi({ query: event.target.value, page: 0, hl: 0 })}
          onKeyDown={onSearchKey}
        />
        {ui.query ? (
          <button
            type="button"
            className="np-icon-btn"
            aria-label={t("novoPedido.catalog.clear")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setUi({ query: "", page: 0, hl: 0 });
              np.act.focus("#np-search");
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        ) : mode === "wide" ? (
          <span className="np-kbd" aria-hidden="true">
            /
          </span>
        ) : null}
      </label>
      <Categories chips={chips} total={mine} paused={pausedCount} measureKey={`${box.w}|${fontsTick}`} />
      <div
        className="np-gridwrap"
        ref={gridRef}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        data-bridge-page=""
      >
        {body}
      </div>
      <PageBridge onPage={(dir) => bridgePage.current(page + dir)} />
      {warn && warnProduct ? (
        <div className="np-pager np-tilewarn" role="status" key={`w${warn.at}`}>
          <p className="np-msg" data-tone="warn">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {warn.kind === "paused"
                ? t("novoPedido.catalog.warnPaused", { name: warnProduct.name })
                : t("novoPedido.catalog.warnBrand", { brand: ownerBrand?.name ?? "" })}
            </span>
          </p>
          {warn.kind === "brand" && !draft.lines.length ? (
            <button
              type="button"
              className="np-link"
              onClick={() => np.act.setBrand(ownerBrand?.id ?? null)}
            >
              {t("novoPedido.catalog.switchBrand")}
            </button>
          ) : null}
        </div>
      ) : (
        <Pager
          page={page}
          pages={pages}
          label={t("novoPedido.catalog.page", { page: page + 1, pages })}
          prevLabel={t("novoPedido.catalog.prev")}
          nextLabel={t("novoPedido.catalog.next")}
          onPage={goPage}
        />
      )}
    </div>
  );
}

let measureContext: CanvasRenderingContext2D | null | undefined;

function textWidth(text: string, font: string) {
  if (measureContext === undefined) {
    // Sem `document.fonts` nao ha fonte para medir (jsdom, por exemplo): fica lado a lado.
    measureContext =
      typeof document === "undefined" || !("fonts" in document)
        ? null
        : document.createElement("canvas").getContext("2d");
  }
  if (!measureContext) return 0;
  measureContext.font = font;
  return measureContext.measureText(text).width;
}

const fontOf = (element: Element) => {
  const style = getComputedStyle(element);
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
};

/**
 * O ladrilho pede o valor embaixo do nome? Sim quando a primeira palavra nao
 * cabe ao lado do valor, ou quando o nome ao lado do valor passa das linhas
 * que cabem (a altura do ladrilho menos a linha do "com opcoes").
 */
function tileNeedsBelow(tile: HTMLElement) {
  const name = tile.querySelector<HTMLElement>(".np-nm");
  const amount = tile.querySelector<HTMLElement>(".np-amt");
  const amountText = amount?.textContent ?? "";
  if (!name || !amount || !amountText) return false;
  const style = getComputedStyle(tile);
  const inner = tile.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (!(inner > 0)) return false;
  const font = fontOf(name);
  const beside = inner - textWidth(amountText, fontOf(amount)) - 8;
  const words = (name.textContent ?? "").split(" ").filter(Boolean);
  if (!words.length) return false;
  if (textWidth(words[0], font) > beside) return true;
  const lineHeight = parseFloat(getComputedStyle(name).lineHeight) || 19;
  // A linha do "com opcoes" (ou da etiqueta) e o espaco entre as duas.
  const meta = tile.querySelector(".np-r2 .np-opt, .np-r2 .np-tag, .np-r2-below .np-chev") ? 26 : 0;
  const room = tile.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - meta;
  const allowed = Math.max(1, Math.floor(room / lineHeight));
  let lines = 1;
  let width = beside;
  let used = 0;
  for (const word of words) {
    const add = textWidth(used ? ` ${word}` : word, font);
    if (used && used + add > width) {
      lines += 1;
      width = inner;
      used = textWidth(word, font);
    } else {
      used += add;
    }
  }
  return lines > allowed;
}

/** Liga PgUp/PgDn do teclado a esta grade enquanto ela esta na tela. */
function PageBridge({ onPage }: { onPage: (dir: 1 | -1) => void }) {
  const np = useNp();
  const bridge = np.keys;
  const latest = useRef(onPage);
  latest.current = onPage;
  useLayoutEffect(() => {
    const current = bridge.current;
    if (!current) return;
    current.page = (dir) => latest.current(dir);
    return () => {
      if (current.page) current.page = undefined;
    };
  }, [bridge]);
  return null;
}

function Categories({
  chips,
  total,
  paused,
  measureKey,
}: {
  chips: Array<{ id: string; name: string; count: number; color: number }>;
  total: number;
  paused: number;
  /** Largura e fonte: mudou, mede de novo quais categorias cabem. */
  measureKey: string;
}) {
  const np = useNp();
  const { t, ui, setUi } = np;
  const ref = useRef<HTMLDivElement | null>(null);
  const [over, setOver] = useState<string[]>([]);
  const list = [
    { id: ALL, name: t("novoPedido.catalog.all"), count: total, color: 0 },
    ...chips.map((chip) => ({ ...chip, name: chip.name || t("novoPedido.catalog.noCategory") })),
    ...(paused ? [{ id: PAUSED, name: t("novoPedido.catalog.paused"), count: paused, color: 0 }] : []),
  ];
  const current = ui.query ? "" : ui.category;
  const listKey = list.map((chip) => `${chip.id}:${chip.name}:${chip.count}`).join("|");
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const kids = [...element.querySelectorAll<HTMLElement>("[data-chip]")];
    kids.forEach((kid) => kid.removeAttribute("data-off"));
    const width = element.clientWidth;
    const off: string[] = [];
    const last = kids[kids.length - 1];
    if (last && last.offsetLeft + last.offsetWidth > width + 0.5) {
      const limit = width - 96;
      kids.forEach((kid, index) => {
        if (index > 0 && kid.offsetLeft + kid.offsetWidth > limit) {
          kid.setAttribute("data-off", "");
          off.push(kid.getAttribute("data-chip") ?? "");
        }
      });
    }
    if (off.join("|") !== over.join("|")) setOver(off);
  }, [over, listKey, measureKey]);
  const hiddenSelected = over.includes(current);
  const active = Math.max(0, list.findIndex((chip) => chip.id === current));
  const pick = (id: string) => setUi({ category: id, query: "", page: 0, hl: 0, pop: null, popAnchor: null });
  return (
    <div
      className="np-cats"
      role="radiogroup"
      aria-label={t("novoPedido.catalog.categories")}
      ref={ref}
      onKeyDown={(event) => roveKeys(event, 1)}
    >
      {list.map((chip, index) => (
        <button
          type="button"
          key={chip.id}
          className="np-chip"
          data-chip={chip.id}
          data-rv=""
          tabIndex={index === active ? 0 : -1}
          role="radio"
          aria-checked={current === chip.id}
          onClick={() => pick(chip.id)}
        >
          {chip.color ? <span className="np-sq" style={{ ["--c" as string]: `var(--ros-cat-${chip.color})` }} aria-hidden="true" /> : null}
          {chip.name}
          <span className="np-ct">{chip.count}</span>
        </button>
      ))}
      {over.length ? (
        <button
          type="button"
          className="np-chip"
          id="np-cats-more"
          aria-haspopup="menu"
          aria-checked={hiddenSelected}
          aria-expanded={ui.pop?.id === "cats"}
          onClick={(event) => np.act.openPop({ id: "cats" }, event.currentTarget)}
        >
          {hiddenSelected
            ? list.find((chip) => chip.id === current)?.name
            : t("novoPedido.catalog.more", { count: over.length })}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      ) : null}
      {ui.pop?.id === "cats" ? (
        <CatsMenu items={list.filter((chip) => over.includes(chip.id))} current={current} onPick={pick} />
      ) : null}
    </div>
  );
}

function CatsMenu({
  items,
  current,
  onPick,
}: {
  items: Array<{ id: string; name: string; count: number; color: number }>;
  current: string;
  onPick: (id: string) => void;
}) {
  const np = useNp();
  return (
    <PopFrame label={np.t("novoPedido.catalog.moreLabel")} focusKey="cats">
      {items.map((chip, index) => (
        <button
          type="button"
          key={chip.id}
          className="np-pop-item"
          role="menuitemradio"
          aria-checked={current === chip.id}
          data-autofocus={index === 0 ? "" : undefined}
          onClick={() => onPick(chip.id)}
        >
          <span className="np-mk" style={chip.color ? { ["--mk" as string]: `var(--ros-cat-${chip.color})` } : undefined} aria-hidden="true" />
          <span className="np-tx">
            <b>{chip.name}</b>
          </span>
          <span className="np-end">{chip.count}</span>
        </button>
      ))}
    </PopFrame>
  );
}

function Tile({
  entry,
  color,
  count,
  highlighted,
  tab,
  qty,
  warn,
  rows,
  below,
  fromCents,
}: {
  entry: CatalogEntry;
  color: number;
  count: number;
  highlighted: boolean;
  tab: number;
  qty: number;
  warn: "paused" | "brand" | null;
  rows: boolean;
  below: boolean;
  fromCents: number | null;
}) {
  const np = useNp();
  const { t } = np;
  const product = entry.product;
  const paused = Boolean(entry.unavailable);
  const halves = product.builderKind === "HALF_AND_HALF" && !paused;
  const price = halves ? (fromCents === null ? "" : np.money(fromCents)) : np.money(product.priceCents);
  const tick = np.ui.tick && np.draft.lines.some((line) => line.key === np.ui.tick?.key && line.productId === product.id)
    ? np.ui.tick.n
    : 0;
  const label = [
    paused
      ? t("novoPedido.catalog.tilePaused", { name: product.name })
      : price
        ? t("novoPedido.catalog.tile", { name: product.name, price })
        : product.name,
    entry.otherBrand ? t("novoPedido.catalog.otherBrand") : "",
    entry.hasChoices && !paused ? t("novoPedido.catalog.tileOptions") : "",
    count ? t("novoPedido.catalog.tileInCart", { count }) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const meta = paused ? (
    <span className="np-tag" data-tone="warn">
      {t("novoPedido.catalog.pausedTag")}
    </span>
  ) : entry.otherBrand ? (
    <span className="np-tag">{t("novoPedido.catalog.otherBrand")}</span>
  ) : entry.hasChoices ? (
    <span className="np-opt">{t("novoPedido.catalog.options")}</span>
  ) : null;
  return (
    <button
      type="button"
      className={`np-tile${rows ? " np-row" : ""}`}
      style={{ ["--c" as string]: `var(--ros-cat-${color})` }}
      data-rv=""
      tabIndex={tab}
      data-in={count ? "" : undefined}
      data-hl={highlighted ? "" : undefined}
      data-other={entry.otherBrand ? "" : undefined}
      aria-disabled={paused ? "true" : undefined}
      aria-label={label}
      title={product.name}
      onClick={(event) => np.act.tapProduct(entry, event.currentTarget, qty)}
    >
      <span className="np-tx">
        <span className="np-r1">
          {paused || rows || below ? null : <b className="np-amt">{price}</b>}
          <b className="np-nm">
            {nameParts(product.name).map((part, index) =>
              part.keep ? (
                <span key={index} className="np-nw">
                  {part.text}
                </span>
              ) : (
                part.text
              ),
            )}
          </b>
        </span>
        {below && !paused && !rows ? (
          <span className="np-r2 np-r2-below">
            <b className="np-amt">{price}</b>
            {entry.hasChoices && !entry.otherBrand ? (
              <ChevronRight className="np-chev" size={16} aria-hidden="true" />
            ) : null}
            {entry.otherBrand ? meta : null}
          </span>
        ) : meta && !rows ? (
          <span className="np-r2">{meta}</span>
        ) : null}
      </span>
      {count ? (
        <span className={`np-q${tick ? " tick" : ""}`} key={`q${count}:${tick}`} aria-hidden="true">
          {count}
        </span>
      ) : null}
      {rows ? (paused ? meta : <b className="np-amt">{price}</b>) : null}
      {rows && entry.hasChoices && !paused ? <ChevronRight className="np-chev" size={16} aria-hidden="true" /> : null}
      {warn ? (
        <span className="np-warnin" role="status">
          {warn === "paused" ? t("novoPedido.catalog.pausedNow") : t("novoPedido.catalog.otherBrand")}
        </span>
      ) : null}
    </button>
  );
}
