import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Product } from "../../../lib/api";
import { roveKeys } from "./rove";
import { roveNearest } from "./rove-nearest";
import { AlertTriangle, ChevronDown, ChevronRight, RotateCcw, Search, X, Loader2 } from "lucide-react";
import { useNp } from "../np-context";
import { clamp, useBox } from "../hooks/use-box";
import {
  ALL,
  categoryChips,
  inBrand,
  nameParts,
  pageTiles,
  PAUSED,
  qtyForProduct,
  visibleEntries,
  type CatalogEntry,
  type TileMeasure,
} from "../model/catalog-model";
import {
  boardItems,
  catalogConfig,
  categoryLayout,
  fallbackCategory,
  fromPrice as fromPriceOf,
  needsFromPrice,
  PAUSED_FS,
  searchFrame,
  searchHighlight,
  searchLayout,
  tudoBlocks,
  tudoLayout,
  withCents,
} from "../model/catalog-board";
import { glue, shortPrice, type BoardLayout, type BoardMeasure } from "../model/board-layout";
import { Pager, PopFrame } from "./bits";
import { sheetFont, tabular, textWidth } from "./text-measure";
import "../novo-pedido-cardapio.css";

/*
 * O CARDAPIO.
 *
 * - Na tela larga (o modal de hoje), o QUADRO (prototipo v4 aprovado em
 *   11/11/2026): sem pagina e sem rolagem, abre em "Tudo" em blocos por
 *   categoria; quando nao cabe, recolhe a maior categoria numa linha que abre
 *   a categoria inteira. A busca mora na barra de cima (`CatalogBar`) e tem
 *   UM encaixe, o da visao em que o caixa estava. O encaixe e o do
 *   `model/board-layout.ts`; o que e do cardapio, `model/catalog-board.ts`.
 * - Tablet em pe e celular: a grade paginada de antes (a busca no topo dela).
 *
 * Comentario sem acento (catraca de i18n).
 */

/** Folga em volta da grade (px), do tamanho do anel de foco. */
const RING = 4;

/**
 * Produto de preco "a partir de" ainda sem o detalhe: a conta usa um valor de
 * dois algarismos, para a pagina nao mudar quando ele chegar.
 */
const PRICE_RESERVE = 9_999;

export function Catalog() {
  const np = useNp();
  return np.desenhoNovo ? <CatalogBoard /> : <CatalogPages />;
}

/**
 * O menor preco ("de R$ 47") dos produtos que custam pelas opcoes. Uma
 * consulta so, que le cada detalhe pela chave da montagem (`fetchQuery`
 * divide o cache: abrir a montagem ja nao espera). Sem `useQueries`: ele
 * viraria um pedaco compartilhado com outra tela e o nome desse pedaco
 * entraria na entrada.
 */
/**
 * Quem mostra o "a partir de" no ladrilho. No quadro (desenho novo, >= 1280
 * px): pizza meio a meio e todo produto de base zero com grupo obrigatorio.
 * No cardapio paginado (abaixo de 1280, retrato, celular): so a pizza meio a
 * meio, como a producao de 11/11/2026.
 */
const halfAndHalf = (product: Product) => product.builderKind === "HALF_AND_HALF";
const priceFromFor = (desenhoNovo: boolean) => (desenhoNovo ? needsFromPrice : halfAndHalf);

function useFromPrices(entries: readonly CatalogEntry[]) {
  const np = useNp();
  const queryClient = useQueryClient();
  const wants = priceFromFor(np.desenhoNovo);
  const ids = entries
    .filter((entry) => !entry.unavailable && wants(entry.product))
    .map((entry) => entry.product.id);
  const key = ids.join(",");
  const details = useQuery({
    queryKey: ["novo-pedido", "price-from", key],
    queryFn: () =>
      Promise.all(
        key.split(",").map((id) =>
          queryClient.fetchQuery({
            queryKey: ["product-detail", id],
            queryFn: () => api.product(np.token, id),
            staleTime: 60_000,
          }),
        ),
      ),
    enabled: key !== "",
    staleTime: 60_000,
  });
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const detail of details.data ?? []) map.set(detail.id, fromPriceOf(detail));
    return map;
  }, [details.data]);
}

function CatalogPages() {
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

  const rows = mode === "phone";
  const gap = rows ? 6 : 8;
  // A caixa tem uma folga de RING em volta da grade, para o anel de foco do
  // ladrilho da borda nao ser cortado; a grade usa a caixa menos a folga.
  const area = { w: Math.max(0, box.w - RING * 2), h: Math.max(0, box.h - RING * 2) };
  const minW = rows ? 9_999 : area.w && area.w < 540 ? 144 : 168;
  const cols = clamp(Math.floor((area.w + gap) / (minW + gap)), 1, 6);
  const tileW = Math.floor((area.w - gap * (cols - 1)) / cols);

  // A fonte da folha, lida da caixa: muda com a largura (modo) e quando as
  // fontes chegam (a mesma fonte mede outra largura).
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFontsTick((tick) => tick + 1));
    return () => {
      alive = false;
    };
  }, []);
  const [measure, setMeasure] = useState<TileMeasure | null>(null);
  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element || !tileW) return;
    const nameFont = sheetFont(element, 750, rows ? "0.9375rem" : "1rem", "--ros-font-display");
    const amountFont = sheetFont(element, 700, "--ros-text-sm", "--ros-font-ui");
    setMeasure({
      name: (text) => textWidth(text, nameFont),
      amount: (text) => textWidth(tabular(text), amountFont),
    });
  }, [rows, tileW, fontsTick]);
  const money = np.money;
  const pages = useMemo(() => {
    if (!measure) return [{ start: 0, end: result.list.length, below: false }];
    const tiles = result.list.map((entry) => {
      const paused = Boolean(entry.unavailable);
      const halves = priceFromFor(np.desenhoNovo)(entry.product) && !paused;
      return {
        name: entry.product.name,
        amount: rows && paused ? t("novoPedido.catalog.pausedTag") : money(halves ? PRICE_RESERVE : entry.product.priceCents),
        paused,
        meta: paused || entry.otherBrand || entry.hasChoices,
        chevron: entry.hasChoices && !paused,
      };
    });
    return pageTiles(tiles, { cols, width: tileW, height: area.h, gap, rows }, measure);
  }, [measure, result.list, rows, cols, tileW, area.h, gap, money, t, np.desenhoNovo]);
  const page = clamp(ui.page, 0, pages.length - 1);
  const current = pages[page];
  const shown = result.list.slice(current.start, current.end);
  const hlOnPage = result.term ? clamp(ui.hl - current.start, 0, shown.length - 1) : 0;
  const pageOf = (index: number) => Math.max(0, pages.findIndex((range) => index >= range.start && index < range.end));

  // Pizza meio a meio (e todo produto de base zero com grupo obrigatorio)
  // custa pelas opcoes: o ladrilho mostra o menor preco (o "a partir de" da
  // montagem), nunca o R$ 0,00 do produto.
  const fromPrice = useFromPrices(shown);
  // O valor desce para baixo do nome na pagina inteira (N7), decidido junto
  // com a divisao das paginas.
  const below = current.below;

  const inCart = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of draft.lines) map.set(line.productId, (map.get(line.productId) ?? 0) + line.qty);
    return map;
  }, [draft.lines]);

  const goPage = (next: number) => {
    const target = clamp(next, 0, pages.length - 1);
    if (target === page) return;
    setUi({ page: target, pageDir: target > page ? 1 : -1, hl: result.term ? pages[target].start : ui.hl });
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
      // O campo e lido AGORA: depois do evento o React zera `currentTarget`, e
      // o `select()` dentro do quadro nunca rodava (o proximo nome grudava no
      // anterior: "coca lataguarana"). Selecionado, o proximo nome substitui.
      const input = event.currentTarget;
      requestAnimationFrame(() => {
        if (document.activeElement === input) input.select();
      });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const hl = clamp(ui.hl + (event.key === "ArrowDown" ? 1 : -1), 0, result.list.length - 1);
      const target = pageOf(hl);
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
  } else if (box.w && measure) {
    body = (
      <div
        className="np-grid"
        key={`g${ui.category}|${result.term}|${page}|${brand ?? ""}`}
        data-dir={ui.pageDir > 0 ? "next" : "prev"}
        data-rows={rows ? "" : undefined}
        data-below={below ? "" : undefined}
        data-full={page < pages.length - 1 ? "" : undefined}
        style={{ ["--np-cols" as string]: String(cols) }}
        aria-label={t("novoPedido.catalog.grid", { page: page + 1, pages: pages.length })}
        role="group"
        onKeyDown={(event) => roveKeys(event, cols)}
      >
        {shown.map((entry, index) => (
          <Tile
            key={entry.product.id}
            entry={entry}
            color={colorOf.get(entry.product.category?.id ?? entry.product.categoryId ?? "__none") ?? 1}
            count={inCart.get(entry.product.id) ?? 0}
            highlighted={Boolean(result.term) && current.start + index === ui.hl}
            tab={index === hlOnPage ? 0 : -1}
            qty={result.qty}
            warn={warn && warn.productId === entry.product.id ? warn.kind : null}
            rows={rows}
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
          pages={pages.length}
          label={t("novoPedido.catalog.page", { page: page + 1, pages: pages.length })}
          prevLabel={t("novoPedido.catalog.prev")}
          nextLabel={t("novoPedido.catalog.next")}
          onPage={goPage}
        />
      )}
    </div>
  );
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
  // O grupo de radios tem so os radios (66): o "+N" e o menu ficam ao lado,
  // na mesma linha medida (`.np-cats-in` nao desenha caixa).
  return (
    <div className="np-cats" ref={ref} onKeyDown={(event) => roveKeys(event, 1)}>
      <div className="np-cats-in" role="radiogroup" aria-label={t("novoPedido.catalog.categories")}>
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
      </div>
      {over.length ? (
        <button
          type="button"
          className="np-chip"
          id="np-cats-more"
          aria-haspopup="menu"
          data-on={hiddenSelected ? "" : undefined}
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
  const halves = priceFromFor(np.desenhoNovo)(product) && !paused;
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

/* ================================ O QUADRO ================================ */

/**
 * Larguras de texto na fonte da tela, guardadas (o encaixe mede muito). Com
 * `cents`, todo preco leva a largura de ",00" (a coluna dos centavos e a mesma
 * regua para todos, como o `measureFor(1)` do prototipo): o recorte com algum
 * preco quebrado e a busca medem assim.
 */
function useBoardMeasure(
  element: HTMLElement | null,
  labels: string[],
  fontsTick: number,
): { plain: BoardMeasure; cents: BoardMeasure } | null {
  const labelKey = labels.join("|");
  return useMemo(() => {
    void fontsTick;
    if (!element) return null;
    const family = getComputedStyle(element).getPropertyValue("--ros-font-ui").trim() || "sans-serif";
    const cache = new Map<string, number>();
    const width = (text: string, weight: number, px: number) => {
      const key = `${weight}|${px}|${text}`;
      let value = cache.get(key);
      if (value === undefined) {
        value = textWidth(text, `${weight} ${px}px ${family}`);
        cache.set(key, value);
      }
      return value;
    };
    const tags = labelKey.split("|");
    const make = (cents: boolean): BoardMeasure => ({
      nome: (text: string, fs: number) => width(text, 700, fs),
      espaco: (fs: number) => width(" ", 700, fs),
      // Algarismos de largura fixa; os centavos na mesma regua (",00").
      preco: (text: string, pf: number) => {
        const match = /^(.*?)(,\d\d)?$/.exec(String(text));
        return width(tabular(match?.[1] ?? String(text)), 700, pf) + (cents ? width(",00", 700, pf) : 0);
      },
      pausado: () => Math.max(0, ...tags.map((tag) => width(tag, 750, PAUSED_FS))),
    });
    return { plain: make(false), cents: make(true) };
  }, [element, labelKey, fontsTick]);
}

/** Tick quando as fontes chegam (a mesma fonte mede outra largura). */
function useFontsTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setTick((value) => value + 1));
    return () => {
      alive = false;
    };
  }, []);
  return tick;
}

function CatalogBoard() {
  const np = useNp();
  const { t, ui, setUi, draft } = np;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null);
  const box = useBox(wrapRef);
  const fontsTick = useFontsTick();
  const brand = draft.channel === "mesa" ? null : draft.brandId;

  // Trocou a marca (o 1o item que trava, o seletor, a Mesa sem marca): o
  // cardapio e outro e volta ao "Tudo" dele, como o `applyBrand` do prototipo.
  // Sem isto, quem abriu "Sabor que vicia" pela linha recolhida e tocou o
  // X-Burguer ficava na categoria, sem o cabecalho e com a letra dela.
  const brandSeen = useRef(brand);
  useEffect(() => {
    if (brandSeen.current === brand) return;
    brandSeen.current = brand;
    setUi((current) => (current.category === ALL ? {} : { category: ALL, page: 0, hl: 0 }));
  }, [brand, setUi]);

  const chips = useMemo(() => categoryChips(np.entries), [np.entries]);
  const mine = useMemo(() => np.entries.filter((entry) => !entry.otherBrand), [np.entries]);
  const pausedCount = mine.filter((entry) => entry.unavailable).length;
  const fromCents = useFromPrices(mine);

  // O preco curto do quadro ("57", "29,99", "de 47"). Ainda sem o detalhe, o
  // encaixe reserva "de 00" (algarismos de largura fixa) e a linha fica sem valor.
  const priceText = (entry: CatalogEntry, reserve: boolean) => {
    if (!needsFromPrice(entry.product)) return shortPrice(entry.product.priceCents);
    const cents = fromCents.get(entry.product.id);
    if (cents === undefined) return reserve ? t("novoPedido.catalog.from", { price: "00" }) : "";
    return t("novoPedido.catalog.from", { price: shortPrice(cents) });
  };
  const priceKey = `${mine.map((entry) => `${entry.product.id}:${fromCents.get(entry.product.id) ?? ""}`).join("|")}|${t("novoPedido.catalog.from", { price: "0" })}`;
  const layoutPrice = (entry: CatalogEntry) => priceText(entry, true);

  const measures = useBoardMeasure(wrapEl, [t("novoPedido.catalog.pausedTag"), t("novoPedido.catalog.otherBrand")], fontsTick);
  const area = useMemo(() => ({ w: Math.max(0, box.w - RING * 2), h: Math.max(0, box.h - RING * 2) }), [box.w, box.h]);
  // O piso de letra e o da JANELA (regra da casa); muda com ela (a caixa muda junto).
  const cfg = useMemo(() => {
    void area;
    return catalogConfig(window.innerWidth, window.innerHeight);
  }, [area]);

  // "Tudo": o cardapio inteiro em blocos (ou parcial, com a maior recolhida).
  const allItems = useMemo(() => {
    void priceKey;
    return boardItems(mine, layoutPrice);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `priceKey` resume o preco de cada um
  }, [mine, priceKey]);
  // Marca de uma categoria so (Sabor que Vicia) tambem abre em "Tudo": um
  // bloco com o cabecalho dela, como no prototipo (sem os chips).
  const single = chips.length < 2;
  const tudo = useMemo(() => {
    if (!measures || !area.w || !chips.length) return null;
    const measure = withCents(allItems) ? measures.cents : measures.plain;
    return tudoLayout(allItems, tudoBlocks(mine, chips, t("novoPedido.catalog.noCategory")), area, cfg, measure);
  }, [allItems, mine, chips, area, cfg, measures, t]);
  // Sem "Tudo" que caiba (nem recolhendo): uma categoria, nunca a de 1 produto.
  const category =
    ui.category === ALL && !tudo && chips.length && measures && area.w
      ? (fallbackCategory(chips) ?? ALL)
      : ui.category === PAUSED && !pausedCount
        ? ALL
        : ui.category;

  const view = useMemo(() => visibleEntries(np.entries, { category, query: "" }), [np.entries, category]);
  const viewItems = useMemo(() => {
    void priceKey;
    return boardItems(view.list, layoutPrice);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `priceKey` resume o preco de cada um
  }, [view.list, priceKey]);
  const viewLay = useMemo<BoardLayout | null>(() => {
    if (!measures || !area.w || !viewItems.length) return null;
    if (category === ALL && tudo) return tudo;
    return categoryLayout(viewItems, area, cfg, withCents(viewItems) ? measures.cents : measures.plain);
  }, [category, tudo, viewItems, area, cfg, measures]);

  // A busca: o encaixe e calculado quando ela comeca (a letra e as colunas
  // da visao de agora) e fica ate ela acabar; digitar nunca reencaixa.
  const result = useMemo(() => visibleEntries(np.entries, { category, query: ui.query }), [np.entries, category, ui.query]);
  const searching = Boolean(result.term);
  // So a caixa, a fonte e o comeco da busca mexem no encaixe dela: o preco que
  // chega, a marca que trava ou o cardapio que muda no meio da busca nao
  // reencaixam (a letra nunca muda enquanto o caixa digita).
  const frame = useMemo(() => {
    if (!searching || !measures || !area.w) return null;
    return searchFrame(allItems, area, cfg, measures.cents, viewLay, tudo);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- UMA vez quando a busca comeca (ou a caixa/fonte muda)
  }, [searching, area, cfg, measures]);
  const foundItems = useMemo(() => {
    void priceKey;
    return boardItems(result.list, layoutPrice);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `priceKey` resume o preco de cada um
  }, [result.list, priceKey]);
  const found = useMemo(
    () => (frame && measures ? searchLayout(foundItems, area, frame, cfg, measures.cents) : null),
    [frame, measures, foundItems, area, cfg],
  );

  const lay = searching ? found : viewLay;
  const list = searching ? result.list : view.list;
  const items = searching ? foundItems : viewItems;
  // O destaque so anda pelo que esta a vista (o resto mora no "Mais N").
  const hl = searching ? searchHighlight(result.list.slice(0, Math.max(1, result.list.length - (lay?.mais ?? 0))), ui.hl) : -1;
  const best = hl >= 0 && list[hl] && !list[hl].unavailable ? hl : -1;

  const inCart = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of draft.lines) map.set(line.productId, (map.get(line.productId) ?? 0) + line.qty);
    return map;
  }, [draft.lines]);

  const warn = ui.tileWarn;
  const warnProduct = warn ? np.productById.get(warn.productId) : null;
  const ownerBrand =
    warn?.kind === "brand" && warnProduct
      ? np.brands.find((option) => option.id !== brand && inBrand(warnProduct, option.id))
      : undefined;

  const openCategory = (id: string) => {
    setUi({ category: id, query: "", page: 0, hl: 0, pop: null, popAnchor: null });
  };

  // Teclado no quadro: setas pelo vizinho mais perto; digitar vai para a
  // busca; Esc limpa a busca antes de qualquer outra coisa.
  // O foco vai para a busca NA HORA: a 2a letra digitada depressa ja cai no campo.
  const toSearch = () => {
    const field = document.getElementById("np-search");
    if (field) field.focus({ preventScroll: true });
    else np.act.focus("#np-search");
  };
  const onBoardKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && ui.query) {
      event.preventDefault();
      event.stopPropagation();
      setUi({ query: "", page: 0, hl: 0 });
      toSearch();
      return;
    }
    if (roveNearest(event)) return;
    if (event.key.length === 1 && /[\p{L}\p{N}]/u.test(event.key)) {
      event.preventDefault();
      setUi({ query: ui.query + event.key, page: 0, hl: 0 });
      toSearch();
    }
  };

  const tabStop = searching ? Math.max(0, hl) : firstIndex(lay);
  const pf = lay ? (lay.pf ?? Math.max(14, lay.fs - 1)) : 0;
  const style = lay
    ? ({
        "--colw": `${lay.colW ?? 0}px`,
        "--fs": `${lay.fs}px`,
        "--pf": `${pf}px`,
        "--rowh": `${lay.rowH}px`,
        "--cg": `${cfg.colGap}px`,
        "--rg": `${lay.rowGap ?? cfg.rowGap}px`,
        "--prw": `${lay.prW ?? 0}px`,
        "--pzw": `${lay.pzW || 48}px`,
        "--hh": `${lay.headH ?? 30}px`,
        "--pzf": `${PAUSED_FS}px`,
        "--cw": `${searching || withCents(items) ? (measures?.plain.nome(",00", pf) ?? 0) : 0}px`,
      } as CSSProperties)
    : undefined;
  const fit = lay
    ? `${lay.fs}px \u00b7 ${lay.cols} col \u00b7 ${lay.rows} lin \u00b7 linha ${lay.rowH}` +
      (lay.blocos && !searching ? " \u00b7 blocos" : "") +
      (searching ? " \u00b7 busca fixa" : "") +
      (lay.recolhidas?.length && !searching ? ` \u00b7 recolhidas ${lay.recolhidas.length}` : "") +
      (lay.reticencias.length ? ` \u00b7 ${lay.reticencias.length} com reticencias` : "") +
      (lay.mais ? ` \u00b7 mais ${lay.mais}` : "")
    : "";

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
  } else if (searching && !list.length) {
    body = (
      <p className="np-qnada" role="status">
        {t("novoPedido.catalog.nothing", { query: ui.query.trim().slice(0, 24) })}
      </p>
    );
  } else if (!list.length) {
    body = (
      <div className="np-empty">
        <Search size={28} aria-hidden="true" />
        <span>{mine.length ? t("novoPedido.catalog.emptyCategory") : t("novoPedido.catalog.emptyMenu")}</span>
      </div>
    );
  } else if (lay) {
    const blocks = Boolean(lay.blocos) && !searching;
    body = (
      <>
        {lay.colunas.map((column, ci) => (
          <div
            className="np-qcol"
            key={`c${ci}`}
            style={blocks && lay.colWs ? ({ "--colw": `${lay.colWs[ci]}px` } as CSSProperties) : undefined}
          >
            {column.map((cell) =>
              typeof cell === "number" ? (
                list[cell] ? (
                  <BoardRow
                    key={list[cell].product.id}
                    entry={list[cell]}
                    price={priceText(list[cell], false)}
                    count={inCart.get(list[cell].product.id) ?? 0}
                    best={cell === best}
                    qty={qtyForProduct(list[cell].product.name, ui.query, result.qty)}
                    tab={cell === tabStop ? 0 : -1}
                    warn={warn && warn.productId === list[cell].product.id ? warn.kind : null}
                    owner={ownerBrand?.name ?? ""}
                    cut={lay.reticencias.includes(cell)}
                  />
                ) : null
              ) : cell.rec ? (
                <button
                  type="button"
                  className="np-qrec"
                  key={`r${cell.id ?? cell.cab}`}
                  data-rv=""
                  data-recolhida={cell.id ?? cell.cab}
                  tabIndex={-1}
                  aria-label={t("novoPedido.catalog.openCategory", { name: cell.cab, count: cell.n ?? 0 })}
                  onClick={() => openCategory(cell.id ?? ALL)}
                >
                  <b>{cell.cab}</b>
                  <span>{`\u00b7 ${cell.n ?? 0}`}</span>
                  <ChevronRight className="np-qchev" size={16} aria-hidden="true" />
                </button>
              ) : (
                <div className="np-qhead" key={`h${cell.cab}${cell.cont ? "+" : ""}`} data-cont={cell.cont ? "" : undefined}>
                  <b>{cell.cont ? t("novoPedido.catalog.cont", { name: cell.cab }) : cell.cab}</b>
                </div>
              ),
            )}
          </div>
        ))}
        {Array.from({ length: Math.max(0, lay.cols - lay.colunas.length) }, (_, index) => (
          <div className="np-qcol" key={`e${index}`} />
        ))}
        {lay.mais ? (
          <p className="np-qmais">
            {searching
              ? t("novoPedido.catalog.moreSearch", { count: lay.mais, term: result.term })
              : t("novoPedido.catalog.moreCategory", { count: lay.mais })}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <div className="np-catalog np-qcat">
      <BoardChips
        chips={chips}
        current={searching ? "" : category}
        tudo={Boolean(tudo)}
        paused={pausedCount}
        measureKey={`${box.w}|${fontsTick}`}
        onPick={openCategory}
        hidden={single && !pausedCount}
      />
      <div
        className="np-qwrap"
        ref={(element) => {
          wrapRef.current = element;
          if (element && element !== wrapEl) setWrapEl(element);
        }}
      >
        <div
          className="np-qboard"
          id="np-qboard"
          role="group"
          aria-label={t("novoPedido.catalog.board")}
          data-fit={fit}
          data-blocos={lay?.blocos && !searching ? "" : undefined}
          data-search={searching ? "" : undefined}
          data-hh-curto={lay && (lay.headH ?? 30) < 28 ? "" : undefined}
          key={searching ? "busca" : `v${category}|${brand ?? ""}`}
          style={style}
          onKeyDown={onBoardKey}
        >
          {body}
        </div>
      </div>
      {warn?.kind === "brand" && warnProduct ? (
        <div className="np-qbwarn" role="status" key={`w${warn.at}`}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.catalog.warnBrand", { brand: ownerBrand?.name ?? "" })}</span>
          {!draft.lines.length ? (
            <button
              type="button"
              className="np-btn"
              data-v="ghost"
              id="np-brandswitch"
              onClick={() => np.act.setBrand(ownerBrand?.id ?? null)}
            >
              {t("novoPedido.catalog.switchBrand")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** O 1o item do quadro (a parada de Tab), pulando cabecalhos. */
function firstIndex(lay: BoardLayout | null) {
  for (const column of lay?.colunas ?? []) for (const cell of column) if (typeof cell === "number") return cell;
  return 0;
}

/** Uma linha do quadro: nome (ate 2 linhas), preco curto ou "Pausado", e o fim (selo ou seta). */
function BoardRow({
  entry,
  price,
  count,
  best,
  qty,
  tab,
  warn,
  owner,
  cut,
}: {
  entry: CatalogEntry;
  price: string;
  count: number;
  best: boolean;
  qty: number;
  tab: number;
  warn: "paused" | "brand" | null;
  owner: string;
  /** O encaixe nao coube e o nome ganhou reticencias (a bancada conta e reprova). */
  cut: boolean;
}) {
  const np = useNp();
  const { t } = np;
  const product = entry.product;
  const paused = Boolean(entry.unavailable);
  const fullPrice = needsFromPrice(product) ? "" : np.money(product.priceCents);
  const label = [
    paused
      ? t("novoPedido.catalog.tilePaused", { name: product.name })
      : fullPrice
        ? t("novoPedido.catalog.tile", { name: product.name, price: fullPrice })
        : price
          ? t("novoPedido.catalog.tile", { name: product.name, price })
          : product.name,
    entry.otherBrand ? t("novoPedido.catalog.otherBrand") : "",
    entry.hasChoices && !paused ? t("novoPedido.catalog.tileOptions") : "",
    count ? t("novoPedido.catalog.tileInCart", { count }) : "",
    best ? t("novoPedido.catalog.enterAdds", { count: qty }) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const tick =
    np.ui.tick && np.draft.lines.some((line) => line.key === np.ui.tick?.key && line.productId === product.id)
      ? np.ui.tick.n
      : 0;
  const match = /^(.*?)(,\d\d)?$/.exec(price);
  const off = paused || entry.otherBrand;
  return (
    <button
      type="button"
      className="np-tile np-qr"
      data-rv=""
      data-prod={product.id}
      tabIndex={tab}
      data-in={count ? "" : undefined}
      data-hl={best ? "" : undefined}
      data-other={entry.otherBrand ? "" : undefined}
      aria-disabled={paused ? "true" : undefined}
      aria-label={label}
      title={product.name}
      onClick={(event) => np.act.tapProduct(entry, event.currentTarget, qty)}
    >
      <span className="np-qnm" data-nome="" data-cortado={cut ? "" : undefined}>
        {best && qty > 1 ? <span className="np-qpre">{t("novoPedido.catalog.qtyPrefix", { count: qty })}</span> : null}
        {glue(product.name)}
      </span>
      {off ? (
        <span className="np-qpz" data-tone={entry.otherBrand ? "other" : undefined}>
          {entry.otherBrand ? t("novoPedido.catalog.otherBrand") : t("novoPedido.catalog.pausedTag")}
        </span>
      ) : (
        <span className="np-qpr">
          <span className="np-qi">{match?.[1] ?? price}</span>
          <span className="np-qc">{match?.[2] ?? ""}</span>
        </span>
      )}
      {count ? (
        <span className={`np-q${tick ? " tick" : ""}`} key={`q${count}:${tick}`} aria-hidden="true">
          {count}
        </span>
      ) : entry.hasChoices && !off ? (
        <ChevronRight className="np-qchev" size={12} aria-hidden="true" />
      ) : (
        <span aria-hidden="true" />
      )}
      {warn ? (
        <span className="np-qwarn" role="status">
          {warn === "paused" ? t("novoPedido.catalog.pausedRow") : t("novoPedido.catalog.otherBrandRow", { brand: owner })}
        </span>
      ) : null}
    </button>
  );
}

/**
 * Os chips do quadro: "Tudo" (quando cabe), as categorias e "Pausados (N)".
 * Ate 2 linhas: primeiro saem as contagens, depois apertam um pouco; o que
 * passaria de 2 linhas vai para o "+N" (o menu do real).
 */
function BoardChips({
  chips,
  current,
  tudo,
  paused,
  measureKey,
  onPick,
  hidden,
}: {
  chips: Array<{ id: string; name: string; count: number }>;
  current: string;
  tudo: boolean;
  paused: number;
  measureKey: string;
  onPick: (id: string) => void;
  hidden: boolean;
}) {
  const np = useNp();
  const { t, ui } = np;
  const ref = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ counts: boolean; tight: boolean; over: string[] }>({
    counts: true,
    tight: false,
    over: [],
  });
  const list = [
    ...(tudo ? [{ id: ALL, name: t("novoPedido.catalog.all"), count: 0 }] : []),
    ...chips.map((chip) => ({ ...chip, name: chip.name || t("novoPedido.catalog.noCategory") })),
    ...(paused ? [{ id: PAUSED, name: t("novoPedido.catalog.paused"), count: paused }] : []),
  ];
  const listKey = list.map((chip) => `${chip.id}:${chip.name}:${chip.count}`).join("|");
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const kids = () => [...element.querySelectorAll<HTMLElement>("[data-chip]")];
    const tops = () => [...new Set(kids().map((kid) => Math.round(kid.offsetTop)))].sort((a, b) => a - b);
    const apply = (counts: boolean, tight: boolean) => {
      element.toggleAttribute("data-nocount", !counts);
      element.toggleAttribute("data-tight", tight);
      kids().forEach((kid) => kid.removeAttribute("data-off"));
    };
    let counts = true;
    let tight = false;
    apply(counts, tight);
    if (tops().length > 1) {
      counts = false;
      apply(counts, tight);
    }
    if (tops().length > 1) {
      tight = true;
      apply(counts, tight);
      if (tops().length > 1) {
        tight = false;
        apply(counts, tight);
      }
    }
    const rows = tops();
    const over =
      rows.length > 2
        ? kids()
            .filter((kid) => Math.round(kid.offsetTop) > rows[1])
            .map((kid) => kid.getAttribute("data-chip") ?? "")
        : [];
    if (counts !== fit.counts || tight !== fit.tight || over.join("|") !== fit.over.join("|")) {
      setFit({ counts, tight, over });
    } else {
      apply(fit.counts, fit.tight);
      for (const kid of kids()) if (fit.over.includes(kid.getAttribute("data-chip") ?? "")) kid.setAttribute("data-off", "");
    }
  }, [listKey, measureKey, fit]);
  if (hidden) return null;
  const visible = list.filter((chip) => !fit.over.includes(chip.id));
  const hiddenSelected = fit.over.includes(current);
  const active = Math.max(0, visible.findIndex((chip) => chip.id === current));
  return (
    <div
      className="np-qchips"
      ref={ref}
      data-nocount={fit.counts ? undefined : ""}
      data-tight={fit.tight ? "" : undefined}
      onKeyDown={(event) => roveKeys(event, 1)}
    >
      <div className="np-cats-in" role="radiogroup" aria-label={t("novoPedido.catalog.categories")}>
        {list.map((chip) => (
          <button
            type="button"
            key={chip.id}
            className="np-chip np-qchip"
            data-chip={chip.id}
            data-off={fit.over.includes(chip.id) ? "" : undefined}
            data-rv=""
            tabIndex={visible[active]?.id === chip.id ? 0 : -1}
            role="radio"
            aria-checked={current === chip.id}
            onClick={() => onPick(chip.id)}
          >
            {chip.name}
            {chip.count ? <span className="np-ct">{chip.count}</span> : null}
          </button>
        ))}
      </div>
      {fit.over.length ? (
        <button
          type="button"
          className="np-chip np-qchip"
          id="np-cats-more"
          aria-haspopup="menu"
          data-on={hiddenSelected ? "" : undefined}
          aria-expanded={ui.pop?.id === "cats"}
          onClick={(event) => np.act.openPop({ id: "cats" }, event.currentTarget)}
        >
          {hiddenSelected
            ? list.find((chip) => chip.id === current)?.name
            : t("novoPedido.catalog.more", { count: fit.over.length })}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      ) : null}
      {ui.pop?.id === "cats" ? (
        <CatsMenu
          items={list.filter((chip) => fit.over.includes(chip.id)).map((chip) => ({ ...chip, color: 0 }))}
          current={current}
          onPick={onPick}
        />
      ) : null}
    </div>
  );
}
