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
  pageTiles,
  PAUSED,
  visibleEntries,
  type CatalogEntry,
  type TileMeasure,
} from "../model/catalog-model";
import { builderGroups, minPizzaPrice, pizzaGroups } from "../model/builder-model";
import { Pager, PopFrame } from "./bits";
import { sheetFont, tabular, textWidth } from "./text-measure";

/*
 * O CARDAPIO: busca, categorias e a grade paginada (nunca rolagem). Cada
 * linha da grade tem a altura do maior ladrilho dela (o nome em ate 3 linhas,
 * medido pela largura do texto), e as paginas somam as linhas ate a caixa
 * (M9, N7). A divisao so depende da lista, da caixa e da fonte: tocar um
 * produto ou mudar a sacola nunca reorganiza a pagina.
 * Comentario sem acento (catraca de i18n).
 */

/** Folga em volta da grade (px), do tamanho do anel de foco. */
const RING = 4;

/**
 * Pizza meio a meio ainda sem o "a partir de" (o detalhe chega depois): a
 * conta usa um valor de dois algarismos, para a pagina nao mudar quando ele
 * chegar.
 */
const PRICE_RESERVE = 9_999;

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
      const halves = entry.product.builderKind === "HALF_AND_HALF" && !paused;
      return {
        name: entry.product.name,
        amount: rows && paused ? t("novoPedido.catalog.pausedTag") : money(halves ? PRICE_RESERVE : entry.product.priceCents),
        paused,
        meta: paused || entry.otherBrand || entry.hasChoices,
        chevron: entry.hasChoices && !paused,
      };
    });
    return pageTiles(tiles, { cols, width: tileW, height: area.h, gap, rows }, measure);
  }, [measure, result.list, rows, cols, tileW, area.h, gap, money, t]);
  const page = clamp(ui.page, 0, pages.length - 1);
  const current = pages[page];
  const shown = result.list.slice(current.start, current.end);
  const hlOnPage = result.term ? clamp(ui.hl - current.start, 0, shown.length - 1) : 0;
  const pageOf = (index: number) => Math.max(0, pages.findIndex((range) => index >= range.start && index < range.end));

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
