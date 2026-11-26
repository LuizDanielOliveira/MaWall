import { LayoutGrid, List, Plus, Search } from "lucide-react";
import { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useListFlip } from "../../hooks/use-list-flip";
import { useTranslation } from "react-i18next";
import type { Category, Product } from "../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import type { BulkActions, BulkOutcome, Line } from "../../hooks/use-bulk-actions";
import type { CardapioActions } from "../../hooks/use-cardapio-actions";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import { categoryTones, groupByCategory } from "../../model/agrupar";
import { countByStatus, filterProducts, NO_FILTERS, type ProductFilters, type StatusFilter } from "../../model/filtros";
import { storesOfCategory } from "../../model/lojas";
import { splitReajuste } from "../../model/reajuste";
import { joinList } from "../../model/texto";
import { Seg } from "../../ui/Seg";
import { BulkBar } from "./BulkBar";
import { CategoryMenu } from "./CategoryMenu";
import { ProductCard } from "./ProductCard";
import { CheckBox, ProductRow } from "./ProductRow";
import { ReajusteDialogLazy } from "./reajuste-entry";

/*
 * PRODUTOS: a lista agrupada por categoria, na ordem da vitrine, com busca,
 * categoria, situacao (todos, fora de venda, falta completar) e o modo Fotos.
 * Comentario sem acento (catraca de i18n).
 */
type ViewMode = "lista" | "fotos";

export function ProdutosPlace({
  data,
  actions,
  bulk = null,
  hidden = false,
  initialFilters,
  onOpen,
  onNew,
  flashId = null,
}: {
  data: CardapioData;
  actions: CardapioActions | null;
  bulk?: BulkActions | null;
  /** A pagina do produto esta aberta por cima: a lista fica montada (filtros e marcados ficam). */
  hidden?: boolean;
  /** Quem chega de outro lugar (Hoje, Categorias) ja abre filtrado. */
  initialFilters?: Partial<ProductFilters>;
  onOpen?: (product: Product) => void;
  onNew?: (categoryId: string | null) => void;
  /** A linha recem-salva na pagina do produto: pisca ao voltar. */
  flashId?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState<ProductFilters>(() => ({ ...NO_FILTERS, ...initialFilters }));
  const [mode, setMode] = useState<ViewMode>("lista");
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [reajuste, setReajuste] = useState(false);
  const query = useDeferredValue(filters.query);
  const { products, categories, views, stations, lens } = data;
  const factsOf = useMemo(
    () => (product: Product) => {
      const view = views.get(product.id);
      return { off: view?.off ?? true, missing: Boolean(view?.missing.length) };
    },
    [views],
  );
  const visible = useMemo(
    () => filterProducts(products, { ...filters, query }, factsOf),
    [products, filters, query, factsOf],
  );
  const counts = useMemo(() => countByStatus(products, factsOf), [products, factsOf]);
  const groups = useMemo(() => groupByCategory(visible, categories), [visible, categories]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Filtrar ou mudar a ordem: quem fica desliza para o lugar novo; trocar Lista/Fotos so mede.
  useListFlip(
    rootRef,
    groups.map((group) => group.products.map((product) => product.id).join(",")).join("|"),
    `${mode}|${hidden ? "h" : "v"}`,
  );
  const tones = useMemo(() => categoryTones(categories), [categories]);
  const showStores = lens.enabled && !lens.activeBrandId;
  const storeName = (id: string) =>
    id === MAIN_STORE_ID ? t("cardapio.store.main") : (lens.brands.find((brand) => brand.id === id)?.name ?? "");
  const storesText = (category: Category) =>
    joinList(i18n.language, storesOfCategory(category, lens.brands).map(storeName));
  const set = (patch: Partial<ProductFilters>) => setFilters((current) => ({ ...current, ...patch }));
  const canMark = Boolean(bulk?.enabled);
  // So conta quem esta NA TELA: busca, categoria ou situacao que esconde um
  // marcado tira ele da selecao (a barra nunca age sobre o que nao se ve).
  const selected = useMemo(() => visible.filter((product) => marked.has(product.id)), [visible, marked]);
  useEffect(() => {
    const shown = new Set(visible.map((product) => product.id));
    setMarked((current) => {
      if ([...current].every((id) => shown.has(id))) return current;
      return new Set([...current].filter((id) => shown.has(id)));
    });
  }, [visible]);
  const mark = (ids: readonly string[], on: boolean) => {
    setLines([]);
    setMarked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };
  const onOutcome = (outcome: BulkOutcome | null) => {
    if (!outcome) return;
    setMarked(new Set(outcome.keepIds));
    setLines(outcome.keepIds.length ? outcome.lines : []);
  };
  const clear = () => {
    setLines([]);
    setMarked(new Set());
  };
  const reajusteSplit = useMemo(() => splitReajuste(selected), [selected]);

  return (
    <div className={`cdp-place ros-cascade${bulk && selected.length > 0 ? " has-bulk" : ""}`} hidden={hidden} ref={rootRef}>
      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.produtos.title")}</h3>
          <p>{t(actions?.enabled ? "cardapio.produtos.leadManage" : "cardapio.produtos.lead")}</p>
        </div>
        <Seg<ViewMode>
          label={t("cardapio.produtos.viewLabel")}
          value={mode}
          onChange={setMode}
          options={[
            { value: "lista", label: t("cardapio.produtos.viewList"), icon: <List aria-hidden="true" /> },
            { value: "fotos", label: t("cardapio.produtos.viewPhotos"), icon: <LayoutGrid aria-hidden="true" /> },
          ]}
        />
        {onNew && (
          <button type="button" className="cdp-btn is-pri" onClick={() => onNew(filters.categoryId)}>
            <Plus aria-hidden="true" />
            {t("cardapio.produtos.new")}
          </button>
        )}
      </div>
      <div className="cdp-tools">
        <label className="cdp-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            value={filters.query}
            onChange={(event) => set({ query: event.target.value })}
            placeholder={t("cardapio.produtos.searchPlaceholder")}
            aria-label={t("cardapio.produtos.searchLabel")}
          />
        </label>
        <CategoryMenu
          categories={categories}
          products={products}
          value={filters.categoryId}
          tones={tones}
          storesText={showStores ? storesText : null}
          onChange={(categoryId) => set({ categoryId })}
        />
        <Seg<StatusFilter>
          className="is-stat"
          label={t("cardapio.produtos.statusLabel")}
          value={filters.status}
          onChange={(status) => set({ status })}
          options={[
            { value: "all", label: t("cardapio.produtos.statusAll"), count: counts.all },
            { value: "off", label: t("cardapio.produtos.statusOff"), count: counts.off },
            { value: "missing", label: t("cardapio.produtos.statusMissing"), count: counts.missing },
          ]}
        />
      </div>
      {groups.length === 0 ? (
        <div className="cdp-card cdp-empty">
          <p>{t("cardapio.produtos.empty")}</p>
          <button type="button" className="cdp-link" onClick={() => setFilters(NO_FILTERS)}>
            {t("cardapio.produtos.showAll")}
          </button>
        </div>
      ) : (
        groups.map((group) => (
          <section
            key={group.category?.id ?? "loose"}
            className={`cdp-card cdp-grp cdp-tone-${group.category ? (tones.get(group.category.id) ?? 0) : 0}`}
            aria-label={group.category?.name ?? t("cardapio.produtos.noCategory")}
          >
            <div className="cdp-grp-h">
              {canMark && (
                <CheckBox
                  checked={group.products.every((product) => marked.has(product.id))}
                  mixed={
                    group.products.some((product) => marked.has(product.id)) &&
                    !group.products.every((product) => marked.has(product.id))
                  }
                  label={t("cardapio.bulk.markCategory", {
                    name: group.category?.name ?? t("cardapio.produtos.noCategory"),
                  })}
                  onChange={(on) => mark(group.products.map((product) => product.id), on)}
                />
              )}
              <i className="cdp-cbar" aria-hidden="true" />
              <h4>{group.category?.name ?? t("cardapio.produtos.noCategory")}</h4>
              <span>{t("cardapio.produtos.count", { count: group.products.length })}</span>
              {showStores && group.category && <span className="cdp-stl">{storesText(group.category)}</span>}
              {group.category && !group.category.isActive && (
                <span className="cdp-tag is-warn">{t("cardapio.produtos.categoryOff")}</span>
              )}
            </div>
            {mode === "fotos" ? (
              <div className="cdp-pgrid">
                {group.products.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    view={views.get(product.id)}
                    stations={stations}
                    actions={actions}
                    selected={marked.has(product.id)}
                    flash={flashId === product.id}
                    onSelect={canMark ? (on) => mark([product.id], on) : undefined}
                    onOpen={onOpen ? () => onOpen(product) : undefined}
                  />
                ))}
              </div>
            ) : (
              group.products.map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  view={views.get(product.id)}
                  stations={stations}
                  actions={actions}
                  selected={marked.has(product.id)}
                  flash={flashId === product.id}
                  onSelect={canMark ? (on) => mark([product.id], on) : undefined}
                  onOpen={onOpen ? () => onOpen(product) : undefined}
                />
              ))
            )}
          </section>
        ))
      )}
      {bulk && !hidden && selected.length > 0 && (
        <BulkBar
          selected={selected}
          categories={categories}
          stations={stations}
          bulk={bulk}
          lines={lines}
          onOutcome={onOutcome}
          onClear={clear}
          onReajuste={() => setReajuste(true)}
          storesText={showStores ? storesText : null}
        />
      )}
      {bulk && reajuste && (
        <Suspense fallback={null}>
          <ReajusteDialogLazy
            products={reajusteSplit.items}
            skipped={reajusteSplit.skipped.length}
            busy={bulk.busy !== null}
            storeOf={
              showStores
                ? (item) => {
                    const category = products.find((product) => product.id === item.id)?.category ?? null;
                    return category ? storesText(category) : t("cardapio.store.main");
                  }
                : undefined
            }
            onApply={async (rows) => {
              const next = new Map(rows.map((row) => [row.product.id, row.next]));
              const targets = reajusteSplit.items.filter((product) => next.has(product.id));
              const outcome = await bulk.runMany("price", targets, (product) => next.get(product.id) ?? product.priceCents);
              if (outcome && !outcome.keepIds.length) clear();
              return outcome;
            }}
            onClose={() => setReajuste(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
