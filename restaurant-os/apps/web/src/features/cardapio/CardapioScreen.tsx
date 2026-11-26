import { ArrowLeft, Flame, Layers, Package, Pizza, Search, SlidersHorizontal, Sparkles, Store, Undo2 } from "lucide-react";
import { Suspense, useCallback, useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import type { Product } from "../../lib/api";
import { useTranslation } from "react-i18next";
import { MAIN_STORE_ID } from "../../lib/brand-lens";
import type { RemoteDataState } from "../../lib/remote-data-state";
import { CatalogIdentityBoundary } from "../../components/menu/CatalogIdentityBoundary";
import { MenuNavigationGuard } from "../../components/menu/MenuNavigationGuard";
import { useMenuNavigation } from "../../components/menu/menu-navigation";
import { RemoteDataGroup } from "../../components/remote-data/RemoteDataGroup";
import { requestWorkspaceNavigation } from "../../ui/workspace-navigation";
import { CommandPaletteLazy } from "./busca/busca-entry";
import { setCardapioExperience } from "./cardapio-preference";
import { isMacPlatform, useCommandKeys } from "./hooks/use-command-keys";
import type { PaletteCommand } from "./model/busca";
import { ProductPageLazy } from "./editor/editor-entry";
import { useBulkActions } from "./hooks/use-bulk-actions";
import type { EditorTarget } from "./hooks/use-product-editor";
import { useCardapioActions } from "./hooks/use-cardapio-actions";
import { useCardapioData } from "./hooks/use-cardapio-data";
import { useCatalogActions } from "./hooks/use-catalog-actions";
import { useHistory } from "./hooks/use-history";
import { useUndoKey } from "./hooks/use-undo-key";
import { formatMoney } from "./model/dinheiro";
import { labelOf, undoesInMany, type HistoryEntry } from "./model/historico";
import { useNavIndicator } from "./hooks/use-nav-indicator";
import { usePlace } from "./hooks/use-place";
import { PLACES, placeByKey, type Place } from "./model/lugares";
import { CategoriasPlaceLazy } from "./places/categorias/categorias-entry";
import { ComplementosPlaceLazy } from "./places/complementos/complementos-entry";
import { HojePlace, type GoOptions } from "./places/hoje/HojePlace";
import { PizzaPlaceLazy } from "./places/pizza/pizza-entry";
import { ProducaoPlaceLazy } from "./places/producao/producao-entry";
import { ProdutosPlace } from "./places/produtos/ProdutosPlace";
import "./cardapio.css";

/*
 * O CARDAPIO NOVO: topo com o resumo, seis lugares com indicador e o lugar
 * aberto. Mesmas props do `MenuCenter` (o painel troca um pelo outro).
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

/** Para onde a tela leva (Hoje, Categorias, a busca); `seq` refaz o lugar com os filtros novos. */
type ScreenGo = GoOptions & { categoryId?: string; familyKey?: string; flavorQuery?: string; seq?: number };

const FLASH_MS = 2000;

const ICONS: Record<Place, ComponentType<{ "aria-hidden"?: boolean | "true" }>> = {
  hoje: Sparkles,
  produtos: Package,
  categorias: Layers,
  complementos: SlidersHorizontal,
  pizza: Pizza,
  producao: Flame,
};

export function CardapioScreen(props: CardapioScreenProps) {
  return (
    <CatalogIdentityBoundary>
      <MenuNavigationGuard>
        <CardapioBody {...props} />
      </MenuNavigationGuard>
    </CatalogIdentityBoundary>
  );
}

function CardapioBody({
  token,
  canView,
  canManage,
  canViewInventory,
  canManageInventory,
  canManageBrands = false,
  realtimeActive,
  onRemoteStateChange,
}: CardapioScreenProps) {
  const { t } = useTranslation();
  const data = useCardapioData({ token, canView, realtimeActive, onRemoteStateChange });
  const [place, setPlace] = usePlace();
  const navigate = useMenuNavigation();
  const navRef = useRef<HTMLElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const history = useHistory();
  const actions = useCardapioActions({ token, canManage, history: history.store });
  const bulk = useBulkActions({ token, canManage, history: history.store, lock: actions.lock });
  const catalog = useCatalogActions({ token, canManage, history: history.store });
  const [undoBy, setUndoBy] = useState<"one" | "bulk" | "catalog">("one");
  const [editor, setEditor] = useState<(EditorTarget & { categoryId: string }) | null>(null);
  const [goOptions, setGoOptions] = useState<ScreenGo>({});
  const [palette, setPalette] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  // A linha salva pisca uma vez (1,8 s, o mesmo da animacao) e o destaque some.
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);
  // Trocou de loja (a guarda de rascunho ja perguntou e o operador descartou):
  // a pagina do produto fecha junto, sem levar o rascunho para a loja nova.
  const storeId = data.lens.activeBrandId;
  const storeRef = useRef(storeId);
  useEffect(() => {
    if (storeRef.current === storeId) return;
    storeRef.current = storeId;
    setEditor(null);
  }, [storeId]);
  const togglePalette = useCallback(() => setPalette((open) => !open), []);
  useCommandKeys(rootRef, togglePalette);
  const leaveRef = useRef<((go: () => void) => void) | null>(null);
  const last = history.last;
  const undoEntry = (entry: HistoryEntry) => {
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
  };
  const undoLast = () => {
    if (last) undoEntry(last);
  };
  // Ctrl Z so com a tela livre: sem pagina do produto, paleta, lote rodando ou dialogo aberto.
  useUndoKey(rootRef, undoLast, editor !== null || palette || bulk.busy !== null);
  const lastLabel = last ? labelOf(last, formatMoney) : null;
  const undoMany = Boolean(last && undoesInMany(last));
  const notice = undoBy === "bulk" ? bulk.undoNotice : undoBy === "catalog" ? catalog.undoNotice : actions.undoNotice;
  const { counts, lens, products, views } = data;
  const mac = isMacPlatform(typeof navigator === "undefined" ? undefined : navigator);
  const indicatorRef = useNavIndicator(navRef, `${place}|${PLACES.map((key) => counts[key]).join(",")}`);

  const go = (next: Place, options: ScreenGo = {}) => {
    if (next === place && !editor) return;
    const move = () => {
      setEditor(null);
      setGoOptions(options);
      setPlace(next);
    };
    if (editor && leaveRef.current) leaveRef.current(move);
    else navigate(move);
  };
  const inBrand = Boolean(lens.activeBrandId && lens.activeBrandId !== MAIN_STORE_ID);
  const openProduct = (product: Product) => {
    const open = () => {
      setGoOptions({});
      setPlace("produtos");
      setEditor({ productId: product.id, values: product, categoryId: "" });
    };
    if (place === "produtos") open();
    else navigate(open);
  };
  const newProduct = (categoryId: string | null) =>
    setEditor({ productId: null, values: null, categoryId: categoryId ?? (inBrand ? (data.categories[0]?.id ?? "") : "") });
  // Navegar pela busca respeita o aviso de rascunho (pagina do produto ou o guarda do Cardapio).
  const guarded = (move: () => void) => {
    if (editor && leaveRef.current) leaveRef.current(move);
    else navigate(move);
  };
  const runCommand = (command: PaletteCommand) => {
    const seq = Date.now();
    const find = (id: string) => products.find((product) => product.id === id) ?? null;
    if (command.kind === "go") go(command.place);
    else if (command.kind === "undo") undoLast();
    else if (command.kind === "new-product")
      guarded(() => {
        setGoOptions({ seq });
        setPlace("produtos");
        setEditor({ productId: null, values: null, categoryId: inBrand ? (data.categories[0]?.id ?? "") : "" });
      });
    else if (command.kind === "product") {
      const product = find(command.productId);
      // A pagina do produto e de quem gerencia (a lista tambem so abre com a permissao).
      if (product && actions.enabled)
        guarded(() => {
          setGoOptions({ seq });
          setPlace("produtos");
          setEditor({ productId: product.id, values: product, categoryId: "" });
        });
    } else if (command.kind === "pause" || command.kind === "resume") {
      const product = find(command.productId);
      if (product) void actions.setAvailability(product, command.kind === "resume");
    } else if (command.kind === "category")
      guarded(() => {
        setEditor(null);
        setGoOptions({ categoryId: command.categoryId, seq });
        setPlace("produtos");
      });
    else
      guarded(() => {
        setEditor(null);
        setGoOptions({ familyKey: command.familyKey, flavorQuery: command.name, seq });
        setPlace("pizza");
      });
  };
  const onNavKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = placeByKey(place, event.key);
    if (!next) return;
    event.preventDefault();
    go(next);
    navRef.current?.querySelector<HTMLElement>(`[data-place="${next}"]`)?.focus();
  };

  let selling = 0;
  for (const product of products) if (views.get(product.id)?.off === false) selling += 1;
  const off = products.length - selling;
  const storeLabel = !lens.activeBrandId
    ? t("cardapio.store.all")
    : lens.activeBrandId === MAIN_STORE_ID
      ? t("cardapio.store.main")
      : (lens.activeBrand?.name ?? t("cardapio.store.main"));

  return (
    // tabIndex -1: clicar numa area vazia da tela poe o foco NELA (nao no painel), e ai
    // PageDown, espaco e setas rolam a tela. Fora da ordem do Tab.
    <div className="cdp" ref={rootRef} tabIndex={-1}>
      <header className="cdp-top">
        <div className="cdp-top-a">
          <div className="cdp-ttl">
            <h2>{t("cardapio.title")}</h2>
            {data.hasData && (
              <p>
                <b>{t("cardapio.sum.selling", { count: selling })}</b>
                {off > 0 && <span className="cdp-sum-off">{t("cardapio.sum.off", { count: off })}</span>}
              </p>
            )}
          </div>
          <button
            type="button"
            className="cdp-btn cdp-kbtn"
            aria-haspopup="dialog"
            aria-expanded={palette}
            aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
            onClick={() => setPalette(true)}
          >
            <Search aria-hidden="true" />
            {t("cardapio.busca.button")}
            <kbd className="cdp-kbd" aria-hidden="true">
              {t(mac ? "cardapio.busca.keyMac" : "cardapio.busca.keyCtrl")}
            </kbd>
          </button>
          {actions.enabled && (
            <div className="cdp-undo">
              <button
                type="button"
                className="cdp-btn"
                disabled={!last || bulk.busy !== null}
                title={
                  lastLabel
                    ? `${t("cardapio.undoTitle", { what: t(lastLabel.key, lastLabel.params) })}${undoMany ? ` ${t("cardapio.undoManyNote")}` : ""}`
                    : t("cardapio.undoNothing")
                }
                onClick={undoLast}
              >
                <Undo2 aria-hidden="true" />
                {t("cardapio.undo")}
              </button>
              {notice ? (
                <small className="cdp-err" role="alert">
                  {t(notice.key, notice.params)}
                </small>
              ) : (
                undoMany && <small className="cdp-undo-note">{t("cardapio.undoManyNote")}</small>
              )}
            </div>
          )}
          {lens.enabled && (
            <button
              type="button"
              className="cdp-btn cdp-lens"
              aria-haspopup="menu"
              aria-expanded={lens.menuOpen}
              onClick={(event) => lens.toggleMenu(event.currentTarget)}
            >
              <Store aria-hidden="true" />
              <span>{t("cardapio.store.label")}</span>
              <b>{storeLabel}</b>
            </button>
          )}
          <button type="button" className="cdp-btn is-ghost" onClick={() => requestWorkspaceNavigation(() => setCardapioExperience("antigo"))}>
            <ArrowLeft aria-hidden="true" />
            {t("cardapio.backToOld")}
          </button>
        </div>
        <nav className="cdp-nav" aria-label={t("cardapio.navLabel")} ref={navRef}>
          {PLACES.map((key) => {
            const Icon = ICONS[key];
            // Zero nao e noticia: a parte sem nada (e Hoje sem pendencia) fica so com o nome.
            const hideCount = !counts[key];
            return (
              <button
                key={key}
                type="button"
                data-place={key}
                aria-current={place === key ? "page" : undefined}
                tabIndex={place === key ? 0 : -1}
                onClick={() => go(key)}
                onKeyDown={onNavKey}
              >
                <Icon aria-hidden="true" />
                {t(`cardapio.place.${key}`)}
                {data.hasData && !hideCount && (
                  <span className={key === "hoje" ? "cdp-count is-todo" : "cdp-count"}>{counts[key]}</span>
                )}
              </button>
            );
          })}
          <i className="cdp-ind" aria-hidden="true" ref={indicatorRef} />
        </nav>
      </header>
      <RemoteDataGroup sources={data.sources}>
        <div className="cdp-page">
          {place === "hoje" ? (
            <HojePlace
              token={token}
              data={data}
              actions={actions.enabled ? actions : null}
              entries={history.entries}
              undoNotice={notice}
              undoBusy={bulk.busy !== null}
              onUndo={undoEntry}
              onGo={go}
              onOpen={actions.enabled ? openProduct : undefined}
            />
          ) : place === "categorias" ? (
            <Suspense fallback={null}>
              <CategoriasPlaceLazy
                token={token}
                data={data}
                catalog={catalog.enabled ? catalog : null}
                canManageBrands={canManageBrands}
                onShowProducts={(categoryId) => go("produtos", { categoryId })}
              />
            </Suspense>
          ) : place === "complementos" ? (
            <Suspense fallback={null}>
              <ComplementosPlaceLazy
                token={token}
                data={data}
                catalog={catalog.enabled ? catalog : null}
                initialGroupId={goOptions.groupId ?? null}
                onOpenProduct={actions.enabled ? openProduct : undefined}
                onGoPizza={() => go("pizza")}
              />
            </Suspense>
          ) : place === "pizza" ? (
            <Suspense fallback={null}>
              <PizzaPlaceLazy
                key={goOptions.seq ?? 0}
                initialFamilyKey={goOptions.familyKey ?? null}
                initialQuery={goOptions.flavorQuery ?? ""}
                token={token}
                data={data}
                actions={actions.enabled ? actions : null}
                catalog={catalog.enabled ? catalog : null}
                onOpenProduct={actions.enabled ? openProduct : undefined}
                onGoComplementos={(groupId) => go("complementos", { groupId })}
              />
            </Suspense>
          ) : place === "producao" ? (
            <Suspense fallback={null}>
              <ProducaoPlaceLazy
                token={token}
                data={data}
                catalog={catalog.enabled ? catalog : null}
                bulk={bulk.enabled ? bulk : null}
              />
            </Suspense>
          ) : place === "produtos" ? (
            <>
              <ProdutosPlace
                key={goOptions.seq ?? 0}
                data={data}
                actions={actions.enabled ? actions : null}
                bulk={bulk.enabled ? bulk : null}
                hidden={editor !== null}
                initialFilters={{
                  ...(goOptions.status ? { status: goOptions.status } : {}),
                  ...(goOptions.categoryId ? { categoryId: goOptions.categoryId } : {}),
                }}
                onOpen={actions.enabled ? openProduct : undefined}
                onNew={actions.enabled ? newProduct : undefined}
                flashId={editor ? null : flash}
              />
              {editor && (
                <Suspense fallback={null}>
                  <ProductPageLazy
                    key={editor.productId ?? "novo"}
                    target={editor}
                    data={data}
                    token={token}
                    canManage={canManage}
                    canViewInventory={canViewInventory}
                    canManageInventory={canManageInventory}
                    initialCategoryId={editor.categoryId}
                    requireCategory={inBrand}
                    leaveRef={leaveRef}
                    onClose={() => setEditor(null)}
                    onSaved={() => {
                      if (editor.productId) setFlash(editor.productId);
                      setEditor(null);
                    }}
                    onEditGroup={(groupId) => go("complementos", { groupId })}
                  />
                </Suspense>
              )}
            </>
          ) : null}
        </div>
      </RemoteDataGroup>
      {palette && (
        <Suspense fallback={null}>
          <CommandPaletteLazy
            data={data}
            canManage={actions.enabled}
            undoTitle={last && lastLabel && bulk.busy === null ? t(lastLabel.key, lastLabel.params) : null}
            onRun={runCommand}
            onClose={() => setPalette(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
