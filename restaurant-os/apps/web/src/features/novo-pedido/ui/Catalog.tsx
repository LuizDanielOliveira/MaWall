import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Product } from "../../../lib/api";
import { roveKeys } from "./rove";
import { roveNearest } from "./rove-nearest";
import { AlertTriangle, ArrowRight, ChevronDown, ChevronRight, Plus, RotateCcw, Search, X, Loader2 } from "lucide-react";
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
  shelfEntries,
  visibleEntries,
  type CatalogEntry,
  type TileMeasure,
} from "../model/catalog-model";
import {
  cardDetail,
  cardName,
  needsFromPrice,
  roundMoney,
  searchHighlight,
  type CardDetail,
} from "../model/catalog-board";
import { glue } from "../model/board-layout";
import { Pager, PopFrame } from "./bits";
import { categoryOf, useRailChips } from "./category-rail-model";
import { sheetFont, tabular, textWidth } from "./text-measure";
import "../novo-pedido-cardapio.css";

/*
 * O CARDAPIO.
 *
 * - De 1280 px para cima (Comanda viva, prototipo aprovado em 13/11/2026): os
 *   CARTOES com foto em secoes por categoria, numa regiao que rola
 *   (`CatalogCards`); a busca mora no cabecalho (`CatalogBar`) e o trilho de
 *   categorias e a 1a coluna do corpo (`CategoryRail`).
 * - Abaixo de 1280 (modo largo, tablet em pe e celular): a grade paginada de
 *   antes (a busca no topo dela), a producao de 11/11/2026.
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
  return np.desenhoNovo ? <CatalogCards /> : <CatalogPages />;
}

/**
 * O detalhe dos produtos com opcoes, para o cartao: o menor preco ("a partir
 * de R$ 47"), quantas opcoes tem o grupo principal e se e meio a meio. Uma
 * consulta so, que le cada detalhe pela chave da montagem (`fetchQuery`
 * divide o cache: abrir a montagem ja nao espera). Sem `useQueries`: ele
 * viraria um pedaco compartilhado com outra tela e o nome desse pedaco
 * entraria na entrada.
 *
 * Quem pede o detalhe: nos cartoes (desenho novo, >= 1280 px), todo produto
 * com opcoes que vende agora; no cardapio paginado (abaixo de 1280, retrato,
 * celular), so a pizza meio a meio, como a producao de 11/11/2026.
 */
const halfAndHalf = (product: Product) => product.builderKind === "HALF_AND_HALF";

function useFromPrices(entries: readonly CatalogEntry[]) {
  const np = useNp();
  const queryClient = useQueryClient();
  const wants = (entry: CatalogEntry) => (np.desenhoNovo ? entry.hasChoices : halfAndHalf(entry.product));
  const ids = entries
    .filter((entry) => !entry.unavailable && wants(entry))
    .map((entry) => entry.product.id);
  const key = [...new Set(ids)].join(",");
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
    const map = new Map<string, CardDetail>();
    for (const detail of details.data ?? []) map.set(detail.id, cardDetail(detail));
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
      const halves = halfAndHalf(entry.product) && !paused;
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
            fromCents={fromPrice.get(entry.product.id)?.from ?? null}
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
  const halves = halfAndHalf(product) && !paused;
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

/* ================================ OS CARTOES ================================ */

/** O que o cabecalho fixo da secao cobre no topo da regiao que rola (px). */
const STICKY = 56;

/** Traz o elemento para dentro da regiao que rola, sem o cabecalho fixo por cima. */
function reveal(container: HTMLElement | null, element: Element | null) {
  if (!container || !element) return;
  const box = container.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  if (rect.top < box.top + STICKY) container.scrollTop = Math.max(0, container.scrollTop - (box.top + STICKY - rect.top));
  else if (rect.bottom > box.bottom - 8) container.scrollTop += rect.bottom - box.bottom + 8;
}

type Section = {
  id: string;
  name: string;
  items: Array<{ entry: CatalogEntry; index: number }>;
};

/**
 * O CARDAPIO EM CARTOES (Comanda viva, >= 1280 px): secoes por categoria com
 * o cabecalho fixo, a grade de cartoes que rola (`.npc-work`, lista branca da
 * decisao 1), as secoes pequenas lado a lado. Na busca: "Resultado para" e,
 * fora da Mesa, "Em outra marca". O trilho e a 1a coluna do corpo (o modal o
 * desenha); aqui o cardapio diz ao trilho qual secao esta no topo (`ui.spy`).
 */
function CatalogCards() {
  const np = useNp();
  const { t, ui, setUi, draft } = np;
  const workRef = useRef<HTMLDivElement | null>(null);
  const [workEl, setWorkEl] = useState<HTMLDivElement | null>(null);
  const brand = draft.channel === "mesa" ? null : draft.brandId;

  // Trocou a marca (o 1o item que trava, os botoes, a Mesa sem marca): o
  // cardapio e outro e volta ao "Tudo" dele, como o `applyBrand` do prototipo.
  const brandSeen = useRef(brand);
  useEffect(() => {
    if (brandSeen.current === brand) return;
    brandSeen.current = brand;
    setUi((current) => (current.category === ALL ? {} : { category: ALL, page: 0, hl: 0 }));
  }, [brand, setUi]);

  // Fora da busca, o pausado so aparece com o "Mostrar pausados" do trilho
  // (decisao 3); o que vendia na abertura e acabou depois fica no lugar (B5).
  const shelf = useMemo(
    () => shelfEntries(np.entries, Boolean(ui.pausedShown), np.soldAtOpen),
    [np.entries, ui.pausedShown, np.soldAtOpen],
  );
  const { chips } = useRailChips();
  const details = useFromPrices(np.entries);
  const category = ui.category === PAUSED || !ui.category ? ALL : ui.category;

  const result = useMemo(() => visibleEntries(np.entries, { category, query: ui.query }), [np.entries, category, ui.query]);
  const searching = Boolean(result.term);
  const view = useMemo(() => visibleEntries(shelf, { category, query: "" }), [shelf, category]);
  const noCategory = t("novoPedido.catalog.noCategory");

  const { sections, other } = useMemo(() => {
    if (searching) {
      const hits: Section["items"] = [];
      const rest: Section["items"] = [];
      result.list.forEach((entry, index) => (entry.otherBrand ? rest : hits).push({ entry, index }));
      return { sections: [{ id: "__hit", name: "", items: hits }], other: rest };
    }
    const byCategory = new Map<string, CatalogEntry[]>();
    for (const entry of view.list) {
      const id = categoryOf(entry);
      const group = byCategory.get(id) ?? [];
      group.push(entry);
      byCategory.set(id, group);
    }
    // A ordem do trilho (na Mesa, por marca); o que nao estiver nele, no fim.
    const order = [...chips.map((chip) => chip.id), ...[...byCategory.keys()].filter((id) => !chips.some((chip) => chip.id === id))];
    const out: Section[] = [];
    let index = 0;
    for (const id of order) {
      const group = byCategory.get(id);
      if (!group?.length) continue;
      out.push({
        id,
        name: chips.find((chip) => chip.id === id)?.name || group[0].product.category?.name || noCategory,
        items: group.map((entry) => ({ entry, index: index++ })),
      });
    }
    return { sections: out, other: [] as Section["items"] };
  }, [searching, result.list, view.list, chips, noCategory]);

  const hl = searching ? searchHighlight(result.list, ui.hl) : -1;
  const best = hl >= 0 && result.list[hl] && !result.list[hl].unavailable ? hl : -1;
  const tabStop = searching ? Math.max(0, hl) : 0;
  const lit = best >= 0 ? result.list[best] : null;
  const enterQty = lit ? qtyForProduct(lit.product.name, ui.query, result.qty) : result.qty;

  const inCart = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of draft.lines) map.set(line.productId, (map.get(line.productId) ?? 0) + line.qty);
    return map;
  }, [draft.lines]);

  const warn = ui.tileWarn;
  const warnProduct = warn ? np.productById.get(warn.productId) : null;
  const ownerOf = (product: CatalogEntry["product"]) =>
    np.brands.find((option) => option.id !== brand && inBrand(product, option.id));
  const ownerBrand = warn?.kind === "brand" && warnProduct ? ownerOf(warnProduct) : undefined;

  const bindWork = (element: HTMLDivElement | null) => {
    workRef.current = element;
    setWorkEl(element);
  };

  // O trilho acompanha a rolagem em "Tudo" sem busca: a secao cujo cabecalho
  // passou do topo (como o prototipo); no topo, a primeira; no fim da regiao,
  // a ultima (as secoes curtas do fim nunca passam do topo: Calzones e
  // Bebidas ficavam sem marca, e a 1920 o trilho parava na 1a).
  const spyOn = !searching && category === ALL;
  // As secoes que estao na tela: mudou (o cardapio chegou, pausados a vista), le de novo.
  const sectionKey = sections.map((section) => section.id).join("|");
  useEffect(() => {
    setUi((current) => (current.spy ? { spy: null } : {}));
    if (!workEl || !spyOn) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const all = [...workEl.querySelectorAll<HTMLElement>("[data-sec]")];
      let current: string | null = all[0]?.dataset.sec ?? null;
      const end = workEl.scrollHeight - workEl.clientHeight;
      if (end > 0 && workEl.scrollTop >= end - 2) {
        current = all[all.length - 1]?.dataset.sec ?? current;
      } else if (workEl.scrollTop >= 8) {
        // Cada secao ganha a vez quando o cabecalho passa do topo (60 px). As
        // do fim, que nunca chegam ao topo, dividem a ultima rolagem que sobra
        // entre a ultima que chega e o fim: uma a uma, na ordem.
        const scroll = workEl.scrollTop;
        const top = workEl.getBoundingClientRect().top;
        const turns = all.map((section) => section.getBoundingClientRect().top - top + scroll - 60);
        const late = end > 0 ? turns.filter((turn) => turn > end).length : 0;
        const reached = turns.filter((turn) => end <= 0 || turn <= end);
        const from = Math.max(8, ...reached);
        all.forEach((section, index) => {
          const turn = index < all.length - late ? turns[index] : from + ((end - from) * (index - (all.length - late) + 1)) / (late + 1);
          if (turn <= scroll) current = section.dataset.sec ?? null;
        });
      }
      setUi((state) => ((state.spy ?? null) === current ? {} : { spy: current }));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    workEl.addEventListener("scroll", onScroll, { passive: true });
    // Ao abrir (e ao voltar para "Tudo") a marca ja nasce na 1a secao.
    if (sectionKey) frame = requestAnimationFrame(read);
    return () => {
      workEl.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [workEl, spyOn, setUi, sectionKey]);

  // A seta da busca troca o destacado: ele vem para dentro da regiao.
  useEffect(() => {
    if (searching && best >= 0) reveal(workRef.current, workRef.current?.querySelector("[data-hl]") ?? null);
  }, [searching, best]);

  // PgUp/PgDn rolam a regiao (decisao 1; R6), uma tela menos o cabecalho fixo.
  const scrollPage = (dir: 1 | -1) => {
    const element = workRef.current;
    if (!element) return;
    element.scrollTop = element.scrollTop + dir * Math.max(STICKY, element.clientHeight - STICKY - 24);
  };

  // Teclado no cardapio: setas pelo vizinho mais perto; digitar vai para a
  // busca; Esc limpa a busca antes de qualquer outra coisa.
  // O foco vai para a busca NA HORA: a 2a letra digitada depressa ja cai no campo.
  const toSearch = () => {
    const field = document.getElementById("np-search");
    if (field) field.focus({ preventScroll: true });
    else np.act.focus("#np-search");
  };
  const onCardsKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && ui.query) {
      event.preventDefault();
      event.stopPropagation();
      setUi({ query: "", page: 0, hl: 0 });
      toSearch();
      return;
    }
    if (roveNearest(event)) {
      reveal(workRef.current, document.activeElement);
      return;
    }
    if (event.key.length === 1 && /[\p{L}\p{N}]/u.test(event.key)) {
      event.preventDefault();
      setUi({ query: ui.query + event.key, page: 0, hl: 0 });
      toSearch();
    }
  };

  const card = ({ entry, index }: { entry: CatalogEntry; index: number }) => (
    <Card
      key={entry.product.id}
      entry={entry}
      detail={details.get(entry.product.id) ?? null}
      count={inCart.get(entry.product.id) ?? 0}
      best={index === best}
      qty={qtyForProduct(entry.product.name, ui.query, result.qty)}
      tab={index === tabStop ? 0 : -1}
      warn={warn && warn.productId === entry.product.id ? warn.kind : null}
      owner={entry.otherBrand ? (ownerOf(entry.product)?.name ?? "") : ""}
    />
  );

  const typed = ui.query.trim().replace(/^\d{1,2}\s*[x*]?\s+/i, "").slice(0, 40);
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
  } else if (searching) {
    const hits = sections[0]?.items ?? [];
    body = (
      <div className="npc-secs" data-search="">
        <section className="npc-sec npc-sec-full" aria-labelledby="npc-sh-hit">
          <h3 className="npc-sec-h" id="npc-sh-hit">
            <span className="npc-sec-nm">{t("novoPedido.catalog.resultFor", { query: typed })}</span>
            {best >= 0 ? (
              <small className="npc-sec-note">
                {enterQty > 1 ? t("novoPedido.catalog.enterAddsQty", { count: enterQty }) : t("novoPedido.catalog.enterFirst")}
              </small>
            ) : null}
          </h3>
          {hits.length ? (
            <div className="npc-grid">{hits.map(card)}</div>
          ) : (
            <p className="npc-nada" role="status">
              {other.length
                ? t("novoPedido.catalog.nothingBrand", { query: typed.slice(0, 24) })
                : t("novoPedido.catalog.nothing", { query: typed.slice(0, 24) })}
            </p>
          )}
        </section>
        {other.length ? (
          <section className="npc-sec npc-sec-full" aria-labelledby="npc-sh-other" data-other-sec="">
            <h3 className="npc-sec-h" id="npc-sh-other">
              <span className="npc-sec-nm">{t("novoPedido.catalog.otherSection")}</span>
              <small className="npc-sec-note">{t("novoPedido.catalog.otherNote")}</small>
            </h3>
            <div className="npc-grid">{other.map(card)}</div>
          </section>
        ) : null}
      </div>
    );
  } else if (!sections.length) {
    body = (
      <div className="np-empty">
        <Search size={28} aria-hidden="true" />
        <span>
          {np.entries.some((entry) => !entry.otherBrand)
            ? t("novoPedido.catalog.emptyCategory")
            : t("novoPedido.catalog.emptyMenu")}
        </span>
      </div>
    );
  } else {
    body = (
      <div className="npc-secs">
        {sections.map((section, at) => (
          <section
            className="npc-sec"
            key={section.id}
            data-sec={section.id}
            aria-labelledby={`npc-sh-${at}`}
            style={{ ["--n" as string]: String(Math.min(section.items.length, 4)) } as CSSProperties}
          >
            <h3 className="npc-sec-h" id={`npc-sh-${at}`}>
              <span className="npc-sec-nm">{section.name}</span>
            </h3>
            <div className="npc-grid">{section.items.map(card)}</div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="np-catalog npc-cat">
      {warn?.kind === "brand" && warnProduct ? (
        <div className="npc-warnbar" role="status" key={`w${warn.at}`}>
          <AlertTriangle size={18} aria-hidden="true" />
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
      <div
        className="npc-work"
        id="np-cards"
        ref={bindWork}
        key={searching ? "busca" : `v${category}|${brand ?? ""}`}
        role="group"
        aria-label={t("novoPedido.catalog.board")}
        data-search={searching ? "" : undefined}
        onKeyDown={onCardsKey}
      >
        {body}
      </div>
      <PageBridge onPage={scrollPage} />
    </div>
  );
}

/** A foto do produto; sem foto (ou a que nao carrega), a inicial do nome. */
function Photo({ src, name }: { src: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <span className="npc-ini">{Array.from(name.trim())[0]?.toLocaleUpperCase() ?? ""}</span>;
  return <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />;
}

/**
 * Um cartao: foto, nome em ate 2 linhas, etiquetas ("56 sabores", "inteira
 * ou meio a meio", a marca na busca de outra marca), o preco grande ("a
 * partir de" em cima quando custa pelas opcoes) e a acao ("Montar" ou "+").
 * O pausado vem riscado com "Pausado"; o toque avisa no lugar (sem toast).
 */
function Card({
  entry,
  detail,
  count,
  best,
  qty,
  tab,
  warn,
  owner,
}: {
  entry: CatalogEntry;
  detail: CardDetail | null;
  count: number;
  best: boolean;
  qty: number;
  tab: number;
  warn: "paused" | "brand" | null;
  owner: string;
}) {
  const np = useNp();
  const { t } = np;
  const product = entry.product;
  const paused = Boolean(entry.unavailable);
  const wantsDetail = entry.hasChoices && !paused;
  const fromNeeded = needsFromPrice(product);
  const cents = fromNeeded ? (detail && !paused ? detail.from : null) : product.priceCents;
  const price = cents === null ? "" : roundMoney(np.money(cents), cents);
  const tags: string[] = [];
  if (detail && wantsDetail && detail.count > 0) {
    tags.push(t(detail.flavors ? "novoPedido.catalog.flavors" : "novoPedido.catalog.choices", { count: detail.count }));
  }
  if (detail && wantsDetail && detail.halves) tags.push(t("novoPedido.catalog.halves"));
  const priceLabel = cents === null ? "" : fromNeeded ? t("novoPedido.catalog.fromPrice", { price: np.money(cents) }) : np.money(cents);
  const label = [
    paused
      ? t("novoPedido.catalog.tilePaused", { name: product.name })
      : priceLabel
        ? t("novoPedido.catalog.tile", { name: product.name, price: priceLabel })
        : product.name,
    ...tags,
    entry.otherBrand ? (owner ? t("novoPedido.catalog.otherBrandRow", { brand: owner }) : t("novoPedido.catalog.otherBrand")) : "",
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
  const src = typeof product.imageUrl === "string" ? product.imageUrl.trim() : "";
  const shown = cardName(product.name);
  const meta = wantsDetail || entry.otherBrand;
  return (
    <button
      type="button"
      className="np-tile npc-card"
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
      <span className="npc-ph" aria-hidden="true">
        <Photo key={src} src={src} name={shown} />
      </span>
      <span className="npc-tx">
        <span className="npc-nm">
          {best && qty > 1 ? <span className="npc-pre">{t("novoPedido.catalog.qtyPrefix", { count: qty })}</span> : null}
          {glue(shown)}
        </span>
        {meta ? (
          <span className="npc-meta">
            {wantsDetail && !detail ? <span className="npc-tag" data-wait="" aria-hidden="true" /> : null}
            {tags.map((tag) => (
              <span className="npc-tag" key={tag}>
                {tag}
              </span>
            ))}
            {entry.otherBrand ? (
              <span className="npc-tag" data-tone="brand">
                {owner || t("novoPedido.catalog.otherBrand")}
              </span>
            ) : null}
          </span>
        ) : null}
        <span className="npc-pr">
          <span className="npc-val">
            {fromNeeded && !paused ? <small>{t("novoPedido.catalog.fromLabel")}</small> : null}
            {price ? <b>{price}</b> : fromNeeded && !paused ? <b className="npc-wait" aria-hidden="true" /> : null}
          </span>
          {paused ? (
            <span className="npc-tag" data-tone="warn">
              {t("novoPedido.catalog.pausedTag")}
            </span>
          ) : entry.otherBrand ? null : entry.hasChoices ? (
            <span className="npc-act" aria-hidden="true">
              <span className="npc-act-tx">{t("novoPedido.catalog.build")}</span>
              <ArrowRight size={16} aria-hidden="true" />
            </span>
          ) : (
            <span className="npc-act npc-plus" aria-hidden="true">
              <Plus size={20} aria-hidden="true" />
            </span>
          )}
        </span>
      </span>
      {count ? (
        <span className={`np-q npc-q${tick ? " tick" : ""}`} key={`q${count}:${tick}`} aria-hidden="true">
          {count}
        </span>
      ) : null}
      {warn ? (
        <span className="npc-warn" role="status">
          {warn === "paused" ? t("novoPedido.catalog.pausedCard") : t("novoPedido.catalog.otherBrandRow", { brand: owner })}
        </span>
      ) : null}
    </button>
  );
}
