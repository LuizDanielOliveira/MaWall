import { ArrowLeft, Flame, Layers, Package, Pizza, SlidersHorizontal, Sparkles, Store, Undo2 } from "lucide-react";
import { Suspense, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import type { Product } from "../../lib/api";
import { useTranslation } from "react-i18next";
import { MAIN_STORE_ID } from "../../lib/brand-lens";
import type { RemoteDataState } from "../../lib/remote-data-state";
import { CatalogIdentityBoundary } from "../../components/menu/CatalogIdentityBoundary";
import { MenuNavigationGuard } from "../../components/menu/MenuNavigationGuard";
import { useMenuNavigation } from "../../components/menu/menu-navigation";
import { RemoteDataGroup } from "../../components/remote-data/RemoteDataGroup";
import { requestWorkspaceNavigation } from "../../ui/workspace-navigation";
import { setCardapioExperience } from "./cardapio-preference";
import { ProductPageLazy } from "./editor/editor-entry";
import { useBulkActions } from "./hooks/use-bulk-actions";
import type { EditorTarget } from "./hooks/use-product-editor";
import { useCardapioActions } from "./hooks/use-cardapio-actions";
import { useCardapioData } from "./hooks/use-cardapio-data";
import { useHistory } from "./hooks/use-history";
import { useUndoKey } from "./hooks/use-undo-key";
import { formatMoney } from "./model/dinheiro";
import { labelOf } from "./model/historico";
import { isAtomicUndo } from "./model/lote";
import { useNavIndicator } from "./hooks/use-nav-indicator";
import { usePlace } from "./hooks/use-place";
import { PLACES, placeByKey, type Place } from "./model/lugares";
import { PlaceSoon } from "./places/PlaceSoon";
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
  const bulk = useBulkActions({ token, canManage, history: history.store });
  const [undoBy, setUndoBy] = useState<"one" | "bulk">("one");
  const [editor, setEditor] = useState<(EditorTarget & { categoryId: string }) | null>(null);
  const leaveRef = useRef<((go: () => void) => void) | null>(null);
  const last = history.last;
  const undoLast = () => {
    if (!last) return;
    if (last.kind === "bulk") {
      setUndoBy("bulk");
      void bulk.undo(last);
    } else {
      setUndoBy("one");
      void actions.undo(last);
    }
  };
  useUndoKey(rootRef, undoLast);
  const lastLabel = last ? labelOf(last, formatMoney) : null;
  const undoMany = Boolean(last?.bulk && !isAtomicUndo(last.bulk.action));
  const notice = undoBy === "bulk" ? bulk.undoNotice : actions.undoNotice;
  const { counts, lens, products, views } = data;
  const indicatorRef = useNavIndicator(navRef, `${place}|${PLACES.map((key) => counts[key]).join(",")}`);

  const go = (next: Place) => {
    if (next === place && !editor) return;
    const move = () => {
      setEditor(null);
      setPlace(next);
    };
    if (editor && leaveRef.current) leaveRef.current(move);
    else navigate(move);
  };
  const inBrand = Boolean(lens.activeBrandId && lens.activeBrandId !== MAIN_STORE_ID);
  const openProduct = (product: Product) => setEditor({ productId: product.id, values: product, categoryId: "" });
  const newProduct = (categoryId: string | null) =>
    setEditor({ productId: null, values: null, categoryId: categoryId ?? (inBrand ? (data.categories[0]?.id ?? "") : "") });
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
    <div className="cdp" ref={rootRef}>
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
            const hideCount = key === "hoje" && !counts.hoje;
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
                {data.hasData && !hideCount && <span className="cdp-count">{counts[key]}</span>}
              </button>
            );
          })}
          <i className="cdp-ind" aria-hidden="true" ref={indicatorRef} />
        </nav>
      </header>
      <RemoteDataGroup sources={data.sources}>
        <div className="cdp-page">
          {place === "produtos" ? <>
              <ProdutosPlace
                data={data}
                actions={actions.enabled ? actions : null}
                bulk={bulk.enabled ? bulk : null}
                hidden={editor !== null}
                onOpen={actions.enabled ? openProduct : undefined}
                onNew={actions.enabled ? newProduct : undefined}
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
                    onSaved={() => setEditor(null)}
                  />
                </Suspense>
              )}
            </> : <PlaceSoon place={place} count={counts[place]} />}
        </div>
      </RemoteDataGroup>
    </div>
  );
}
