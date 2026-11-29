import { ArrowLeft, Plus, Search, Undo2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RemoteDataState } from "../../lib/remote-data-state";
import { CatalogIdentityBoundary } from "../../components/menu/CatalogIdentityBoundary";
import { MenuNavigationGuard } from "../../components/menu/MenuNavigationGuard";
import { RemoteDataGroup } from "../../components/remote-data/RemoteDataGroup";
import { requestWorkspaceNavigation } from "../../ui/workspace-navigation";
import { setCardapioExperience } from "./cardapio-preference";
import { useBulkActions } from "./hooks/use-bulk-actions";
import { useCardapioActions } from "./hooks/use-cardapio-actions";
import { useCardapioData } from "./hooks/use-cardapio-data";
import { useCatalogActions } from "./hooks/use-catalog-actions";
import { useHistory } from "./hooks/use-history";
import { useListFlip } from "./hooks/use-list-flip";
import { useUndoKey } from "./hooks/use-undo-key";
import { formatMoney } from "./model/dinheiro";
import { canUndo, labelOf, type HistoryEntry } from "./model/historico";
import { Categoria } from "./pagina/Categoria";
import { pageSections, summaryOf, type PageFilter } from "./pagina/modelo";
import { useJanelaInteira } from "./pagina/use-janela-inteira";
import { usePaginaActions } from "./pagina/use-pagina-actions";
import "./cardapio.css";
import "./pagina/cardapio-pagina.css";

/*
 * O CARDAPIO EM UMA PAGINA (27/11/2026): o cardapio inteiro numa tela so, do
 * jeito que o cliente ve. Cada produto e uma linha; tocar abre o produto ali
 * mesmo e cada mudanca grava sozinha. Sem abas e sem botao de salvar.
 * Mesmas props do `MenuCenter` (o painel troca um pelo outro) e as mesmas
 * consultas e acoes de antes: so a tela mudou.
 * A tela rola por dentro (`.cdp`): o topo gruda e o indice marca a categoria
 * que esta na frente.
 * Comentario sem acento (catraca de i18n).
 */

export type CardapioScreenProps = {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  canViewInventory: boolean;
  canManageInventory: boolean;
  canManageBrands?: boolean;
  realtimeActive: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
};

const DONE_MS = 7000;
const SAVED_MS = 1600;
const SPY_LINE = 200;

export function CardapioScreen(props: CardapioScreenProps) {
  return (
    <CatalogIdentityBoundary>
      <MenuNavigationGuard>
        <CardapioBody {...props} />
      </MenuNavigationGuard>
    </CatalogIdentityBoundary>
  );
}

function CardapioBody({ token, canView, canManage, canManageBrands = false, realtimeActive, onRemoteStateChange }: CardapioScreenProps) {
  const { t } = useTranslation();
  const data = useCardapioData({ token, canView, realtimeActive, onRemoteStateChange });
  const rootRef = useRef<HTMLDivElement | null>(null);
  useJanelaInteira(rootRef);
  const history = useHistory();
  const actions = useCardapioActions({ token, canManage, history: history.store });
  const bulk = useBulkActions({ token, canManage, history: history.store, lock: actions.lock });
  const catalog = useCatalogActions({ token, canManage, history: history.store });
  const pagina = usePaginaActions({ token, canManage, data, catalog });
  const [filter, setFilter] = useState<PageFilter>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [undoBy, setUndoBy] = useState<"one" | "bulk" | "catalog">("one");
  const { lens, products, categories, views, groupsById } = data;

  // Trocou de loja: o produto aberto fecha e a tela volta ao cardapio inteiro.
  const storeId = lens.activeBrandId;
  const storeRef = useRef(storeId);
  useEffect(() => {
    if (storeRef.current === storeId) return;
    storeRef.current = storeId;
    setOpenId(null);
    setFilter("all");
    setQuery("");
  }, [storeId]);

  const summary = useMemo(() => summaryOf(products, views), [products, views]);
  const sections = useMemo(
    () => pageSections({ products, categories, views, groupsById, filter, query }),
    [products, categories, views, groupsById, filter, query],
  );
  const filtering = filter !== "all" || query.trim() !== "";
  const visibleCategories = useMemo(() => sections.flatMap((section) => (section.category ? [section.category] : [])), [sections]);
  const flipKey = `${filter}|${sections.map((section) => `${section.key}:${section.rows.map((row) => row.product.id).join(",")}`).join(";")}`;
  useListFlip(rootRef, flipKey, openId ?? "");

  // O filtro que ficou vazio (o ultimo pausado voltou a vender) volta ao cardapio inteiro.
  useEffect(() => {
    if (filter === "removed" && summary.removed === 0) setFilter("all");
  }, [filter, summary.removed]);

  /* ---------- desfazer ---------- */
  const last = history.last;
  const undoEntry = useCallback(
    (entry: HistoryEntry) => {
      if (entry.kind === "bulk") {
        setUndoBy("bulk");
        void bulk.undo(entry);
      } else if (entry.kind === "catalog") {
        setUndoBy("catalog");
        void catalog.undo(entry);
      } else {
        setUndoBy("one");
        void actions.undo(entry);
      }
    },
    [actions, bulk, catalog],
  );
  const undoLast = () => {
    if (last) undoEntry(last);
  };
  useUndoKey(rootRef, undoLast, bulk.busy !== null);
  const lastLabel = last ? labelOf(last, formatMoney) : null;
  const notice = undoBy === "bulk" ? bulk.undoNotice : undoBy === "catalog" ? catalog.undoNotice : actions.undoNotice;

  /* ---------- "Feito" e "Salvo" ---------- */
  const newest = history.entries[0] ?? null;
  const newestId = newest?.id ?? 0;
  const [doneId, setDoneId] = useState(0);
  const [savedNow, setSavedNow] = useState(false);
  const seenRef = useRef(newestId);
  useEffect(() => {
    if (newestId === seenRef.current) return;
    seenRef.current = newestId;
    if (!newestId) return;
    setDoneId(newestId);
    setSavedNow(true);
    const done = window.setTimeout(() => setDoneId(0), DONE_MS);
    const saved = window.setTimeout(() => setSavedNow(false), SAVED_MS);
    return () => {
      window.clearTimeout(done);
      window.clearTimeout(saved);
    };
  }, [newestId]);
  const doneEntry = newest && newest.id === doneId && newest.status === "open" ? newest : null;
  const doneLabel = doneEntry ? labelOf(doneEntry, formatMoney) : null;
  const saving = actions.saving || catalog.saving || bulk.busy !== null;

  /* ---------- indice: a categoria que esta na frente ---------- */
  const frame = useRef(0);
  const onScroll = () => {
    if (frame.current) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = 0;
      const root = rootRef.current;
      if (!root) return;
      const top = root.getBoundingClientRect().top;
      let found: string | null = null;
      for (const node of root.querySelectorAll<HTMLElement>("[data-category]")) {
        if (node.getBoundingClientRect().top - top < SPY_LINE) found = node.dataset.category ?? null;
      }
      setCurrent(found);
      setScrolled(root.scrollTop > 8);
    });
  };
  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);
  const activeKey = current ?? sections[0]?.key ?? null;
  const goTo = (key: string) => {
    const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const node of rootRef.current?.querySelectorAll<HTMLElement>("[data-category]") ?? [])
      if (node.dataset.category === key) node.scrollIntoView?.({ behavior: calm ? "auto" : "smooth", block: "start" });
  };

  /* ---------- abrir e fechar ---------- */
  const toggleProduct = useCallback((productId: string) => setOpenId((open) => (open === productId ? null : productId)), []);
  const openProduct = useCallback((productId: string) => {
    setFilter("all");
    setQuery("");
    setOpenId(productId);
    setFlashId(productId);
  }, []);
  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), 2000);
    return () => window.clearTimeout(timer);
  }, [flashId]);
  // O produto aberto saiu da lista (tirado do cardapio, outra loja): fecha.
  useEffect(() => {
    if (openId && data.hasData && !products.some((product) => product.id === openId && product.isActive)) setOpenId(null);
  }, [openId, products, data.hasData]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // A barra leva o cursor para a busca, de qualquer lugar que nao seja um campo.
    if (event.key === "/" && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey && !target.closest("input, textarea, select")) {
      event.preventDefault();
      rootRef.current?.querySelector<HTMLInputElement>(".cpg-search")?.focus();
      return;
    }
    if (event.key !== "Escape" || event.defaultPrevented || !openId) return;
    // Esc num campo desiste da digitacao (o campo cuida); fora dele, fecha o produto.
    if (target.closest("input, textarea, select")) return;
    setOpenId(null);
  };

  /* ---------- categoria nova ---------- */
  const newCategoryError = useId();
  const [creating, setCreating] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const creatingBusy = pagina.isBusy("new-category");
  async function createCategory() {
    const name = categoryName.trim();
    if (name.length < 2) {
      setCategoryError(t("cardapio.textShort", { count: 2 }));
      return;
    }
    setCategoryError(null);
    const result = await pagina.addCategory(name);
    if (result.ok) {
      setCategoryName("");
      setCreating(false);
    } else if (result.error) setCategoryError(result.error);
  }

  const stores = lens.enabled ? [{ id: null as string | null, name: t("cardapio.store.all") }, ...lens.brands.map((brand) => ({ id: brand.id as string | null, name: brand.name || t("cardapio.store.main") }))] : [];
  const pile = useMemo(() => products.filter((product) => product.isActive && product.imageUrl).slice(0, 5), [products]);
  const filters: { key: PageFilter; label: string }[] = [
    { key: "all", label: t("cardapio.pagina.filter.all", { count: summary.total }) },
    { key: "paused", label: t("cardapio.pagina.filter.paused", { count: summary.paused }) },
    { key: "missing", label: t("cardapio.pagina.filter.missing", { count: summary.missing }) },
    ...(summary.removed ? [{ key: "removed" as const, label: t("cardapio.pagina.filter.removed", { count: summary.removed }) }] : []),
  ];
  const emptyText = query.trim()
    ? t("cardapio.pagina.empty.query", { query: query.trim() })
    : filter === "paused"
      ? t("cardapio.pagina.empty.paused")
      : filter === "missing"
        ? t("cardapio.pagina.empty.missing")
        : t("cardapio.pagina.empty.all");

  return (
    // tabIndex -1: clicar numa area vazia poe o foco na tela e as teclas de rolagem andam. Fora da ordem do Tab.
    <div className="cdp cpg" ref={rootRef} tabIndex={-1} onScroll={onScroll} onKeyDown={onKeyDown}>
      <header className={`cpg-top${scrolled ? " is-scrolled" : ""}`}>
        {stores.length > 0 && (
          <div className="cpg-stores" role="group" aria-label={t("cardapio.store.label")}>
            {stores.map((store) => (
              <button key={store.id ?? "all"} type="button" aria-pressed={lens.activeBrandId === store.id} onClick={() => lens.selectBrand(store.id)}>
                {store.name}
              </button>
            ))}
          </div>
        )}
        <label className="cpg-search-w">
          <Search aria-hidden="true" />
          <input
            className="cdp-inp cpg-search"
            type="search"
            value={query}
            aria-label={t("cardapio.pagina.search")}
            aria-keyshortcuts="/"
            placeholder={t("cardapio.pagina.search")}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpenId(null);
            }}
          />
        </label>
        {actions.enabled && (
          <div className="cpg-top-end">
            <span className={`cpg-saved${saving ? " is-saving" : savedNow ? " is-now" : ""}`} role="status">
              <i aria-hidden="true" />
              {t(saving ? "cardapio.pagina.saving" : savedNow ? "cardapio.pagina.savedNow" : "cardapio.pagina.allSaved")}
            </span>
            <button
              type="button"
              className="cdp-btn cpg-undo"
              disabled={!last || bulk.busy !== null}
              title={lastLabel ? t("cardapio.undoTitle", { what: t(lastLabel.key, lastLabel.params) }) : t("cardapio.undoNothing")}
              onClick={undoLast}
            >
              <Undo2 aria-hidden="true" />
              {t("cardapio.undo")}
            </button>
          </div>
        )}
        {notice && (
          <small className="cdp-err cpg-top-e" role="alert">
            {t(notice.key, notice.params)}
          </small>
        )}
      </header>

      <RemoteDataGroup sources={data.sources}>
        <div className="cdp-page cpg-page">
          <nav className="cpg-index" aria-label={t("cardapio.pagina.indexLabel")}>
            <span className="cpg-index-t">{t("cardapio.pagina.goTo")}</span>
            {sections.map((section) => (
              <button key={section.key} type="button" aria-current={activeKey === section.key ? "true" : undefined} onClick={() => goTo(section.key)}>
                <span className="cpg-index-n">
                  {section.category?.name ?? t("cardapio.pagina.noCategory")}
                  {section.paused > 0 && <small>{t("cardapio.pagina.sum.paused", { count: section.paused })}</small>}
                </span>
                <b>{section.total}</b>
              </button>
            ))}
          </nav>
          <main className="cpg-main-col">
            <div className="cpg-head">
              <div className="cpg-head-t">
                <h3>{t("cardapio.pagina.title")}</h3>
                <p>{t(actions.enabled ? "cardapio.pagina.lead" : "cardapio.pagina.leadRead")}</p>
                {data.hasData && (
                  <p className="cpg-sum">
                    {t("cardapio.pagina.sum.total", { count: summary.total })} · <b>{t("cardapio.pagina.sum.selling", { count: summary.selling })}</b> ·{" "}
                    {t("cardapio.pagina.sum.paused", { count: summary.paused })}
                  </p>
                )}
              </div>
              {pile.length > 0 && (
                <div className="cpg-pile" aria-hidden="true">
                  {pile.map((product) => (
                    <span key={product.id} className="cpg-ph is-round">
                      <img src={product.imageUrl ?? ""} alt="" loading="lazy" decoding="async" />
                    </span>
                  ))}
                </div>
              )}
              <div className="cpg-filters" role="group" aria-label={t("cardapio.pagina.filter.label")}>
                {filters.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="cpg-pill"
                    aria-pressed={filter === item.key}
                    onClick={() => {
                      setFilter(item.key);
                      setOpenId(null);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {sections.map((section) => (
              <Categoria
                key={section.key}
                section={section}
                index={section.category ? visibleCategories.indexOf(section.category) : -1}
                count={visibleCategories.length}
                visibleCategories={visibleCategories}
                data={data}
                actions={actions.enabled ? actions : null}
                catalog={catalog.enabled ? catalog : null}
                bulk={bulk.enabled ? bulk : null}
                pagina={pagina.enabled ? pagina : null}
                canManageBrands={canManageBrands}
                filtering={filtering}
                query={query}
                openId={openId}
                flashId={flashId}
                onToggleProduct={toggleProduct}
                onOpenProduct={openProduct}
              />
            ))}

            {data.hasData && sections.length === 0 && (
              <div className="cpg-empty">
                <p>{emptyText}</p>
                {filtering && (
                  <button
                    type="button"
                    className="cdp-btn"
                    onClick={() => {
                      setFilter("all");
                      setQuery("");
                    }}
                  >
                    {t("cardapio.pagina.empty.showAll")}
                  </button>
                )}
              </div>
            )}

            {pagina.enabled && !filtering && data.hasData && (
              <div className="cpg-cat">
                {creating ? (
                  <div className="cpg-new">
                    <b className="cpg-wide">{t("cardapio.pagina.newCategory.title")}</b>
                    <input
                      className="cdp-inp"
                      type="text"
                      autoFocus
                      value={categoryName}
                      disabled={creatingBusy}
                      maxLength={80}
                      aria-label={t("cardapio.pagina.newCategory.name")}
                      aria-describedby={categoryError ? newCategoryError : undefined}
                      placeholder={t("cardapio.pagina.newCategory.hint")}
                      onChange={(event) => setCategoryName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void createCategory();
                        if (event.key === "Escape") setCreating(false);
                      }}
                    />
                    <button type="button" className="cdp-btn" disabled={creatingBusy} onClick={() => setCreating(false)}>
                      {t("cardapio.pagina.cancel")}
                    </button>
                    <button type="button" className="cdp-btn is-pri" disabled={creatingBusy} aria-busy={creatingBusy || undefined} onClick={() => void createCategory()}>
                      {t("cardapio.pagina.newCategory.create")}
                    </button>
                    {categoryError && (
                      <small id={newCategoryError} className="cdp-err cpg-wide" role="alert">
                        {categoryError}
                      </small>
                    )}
                  </div>
                ) : (
                  <button type="button" className="cpg-add" onClick={() => setCreating(true)}>
                    <Plus aria-hidden="true" />
                    {t("cardapio.pagina.newCategory.open")}
                  </button>
                )}
              </div>
            )}

            <button type="button" className="cdp-btn is-ghost cpg-old" onClick={() => requestWorkspaceNavigation(() => setCardapioExperience("antigo"))}>
              <ArrowLeft aria-hidden="true" />
              {t("cardapio.backToOld")}
            </button>
          </main>
        </div>
      </RemoteDataGroup>

      {doneEntry && doneLabel && (
        <div className="cpg-done" role="status" key={doneEntry.id}>
          <i className="cpg-done-l" aria-hidden="true" />
          <span>{t("cardapio.pagina.done", { what: t(doneLabel.key, doneLabel.params) })}</span>
          {canUndo(doneEntry) && (
            <button type="button" disabled={bulk.busy !== null} onClick={() => undoEntry(doneEntry)}>
              {t("cardapio.undo")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
