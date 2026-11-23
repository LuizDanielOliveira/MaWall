import { realBrandId, useBrandLens } from "../../lib/brand-lens";
import { categoryInBrand, productInBrand } from "../../lib/brand-lens-scope";
import "./substrate.css";
import {
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  BookOpenText,
  ChefHat,
  ListFilter,
  PackageSearch,
  Pizza,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  X,
} from "lucide-react";
import { api, type Category, type Product, type ProductInput } from "../../lib/api";
import { storefrontAdminApi } from "../../lib/storefront-admin-api";
import {
  deriveRemoteDataState,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";
import {
  indexModifierGroups,
  resolveProductState,
  summarizeCatalog,
  type ProductState,
} from "../../lib/menu-product-state";
import {
  ModifierGroupsCenter,
  type ModifierGroupsCenterActions,
} from "../modifiers/ModifierGroupsCenter";
import { FlavorsCenter } from "./FlavorsCenter";
import { StationsCenter, type StationsCenterActions } from "./StationsCenter";
import { CategoryForm } from "./CategoryForm";
import { CategoryRail } from "./CategoryRail";
import { AvailabilityNow } from "./AvailabilityNow";
import { BulkBar, type BulkAction, type BulkOutcome } from "./BulkBar";
import { MenuFiltersPopover } from "./MenuFiltersPopover";
import { MenuShowcase } from "./MenuShowcase";
import { ProductForm } from "./ProductForm";
import { CatalogIdentityBoundary } from "./CatalogIdentityBoundary";
import {
  catalogFormApi,
  useCatalogFormRequests,
  type CategoryInput,
} from "./catalog-form-request";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import { MenuNavigationGuard } from "./MenuNavigationGuard";
import { useMenuNavigation } from "./menu-navigation";
import { ProductInspector } from "./ProductInspector";
import { ProductRows } from "./ProductCatalogRows";
import type { MenuPanelState, WorkspaceFilters } from "./menu.types";
import {
  duplicateProductPanel,
  editProductPanel,
  newProductPanel,
  productSaveTarget,
} from "./menu.panel";
import { emptyFilters, filterProducts, sortProducts } from "./menu.filters";
import { runCatalogBulk } from "./catalog-bulk";
import { getMenuErrorMessage } from "./menu.utils";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { RemoteDataGroup } from "../remote-data/RemoteDataGroup";
import { useTabList } from "../../ui/use-tab-list";
import { MenuResizeDraftContext } from "../../app/menu-resize-draft";
import "./menu-workspace.css";

type Tab = "products" | "flavors" | "modifiers" | "production";
/**
 * Tres leituras da MESMA lista, e nao tres telas.
 *
 * - `catalog`: o cadastro, ordenado por pendencia (quem abre no meio do servico
 *   quer ver primeiro o que nao esta vendendo).
 * - `now`: disponibilidade, o 86 do salao.
 * - `showcase`: a ordem que o CLIENTE ve no link publico. Ela nasceu junto com
 *   `Product.sortOrder`: antes dela nenhuma tela do sistema mostrava a vitrine,
 *   e o dono nao tinha como descobrir que ela era decidida pelo nome.
 */
type Mode = "catalog" | "now" | "showcase";

export function MenuCenter(props: ComponentProps<typeof MenuWorkspace>) {
  return (
    <CatalogIdentityBoundary>
      <MenuNavigationGuard><MenuWorkspace {...props} /></MenuNavigationGuard>
    </CatalogIdentityBoundary>
  );
}

function MenuWorkspace({
  token,
  canView,
  canManage,
  canViewInventory,
  canManageInventory,
  canManageBrands = false,
  realtimeActive,
  onRemoteStateChange,
}: {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  canViewInventory: boolean;
  canManageInventory: boolean;
  /** Quem gere a filial escolhe a marca da categoria; os outros nem veem o campo. */
  canManageBrands?: boolean;
  realtimeActive: boolean;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const navigate = useMenuNavigation();
  const formRequests = useCatalogFormRequests();
  const draft = useContext(MenuResizeDraftContext);
  const [restoredDraft] = useState(() => (canManage ? draft?.read() : null));

  // `?tab=production`: o aviso da Loja publica leva direto a quem liga a estacao.
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(window.location.search).get("tab") === "production"
      ? "production"
      : "products",
  );
  const [mode, setMode] = useState<Mode>("catalog");
  const workspaceTabs = useTabList<Tab>({
    items: ["products", "flavors", "modifiers", "production"],
    active: tab,
    onChange: next => navigate(() => setTab(next)),
  });
  const modeTabs = useTabList<Mode>({
    items: ["catalog", "now", "showcase"],
    active: mode,
    onChange: next => navigate(() => setMode(next)),
  });
  const [filters, setFilters] = useState<WorkspaceFilters>(emptyFilters);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [panel, updatePanel] = useState<MenuPanelState>(
    () =>
      restoredDraft?.panel ?? {
        mode: "detail",
        productId: null,
      },
  );
  function setPanel(next: MenuPanelState, confirmed = false) {
    const open = () => {
      draft?.panel(next);
      updatePanel(next);
      if (next.mode !== "detail") { setTab("products"); setMode("catalog"); }
    };
    if (confirmed) open(); else navigate(open);
  }
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkFailures, setBulkFailures] = useState<BulkOutcome[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const filtersButton = useRef<HTMLButtonElement>(null);
  const modifierCreateAction = useRef<ModifierGroupsCenterActions>(null);
  const stationCreateAction = useRef<StationsCenterActions>(null);

  const search = useDeferredValue(filters.search.trim());

  // UMA consulta de produtos, sem filtro no servidor. O estado de venda é
  // calculado no cliente e não existe como coluna, então filtrar por ele no
  // servidor é impossível — e manter duas listas (uma "todos" e uma filtrada)
  // era o que fazia a contagem da coluna de categorias discordar da lista.
  const productsQuery = useQuery({
    queryKey: ["products", "menu", "all"],
    queryFn: () => api.products(token as string),
    enabled: Boolean(token && canView),
    refetchOnMount:
      restoredDraft?.panel.mode === "product-form" &&
      restoredDraft.panel.productId
        ? "always"
        : undefined,
    refetchInterval: realtimeActive ? false : 30_000,
  });

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.categories(token as string),
    enabled: Boolean(token && canView),
    refetchOnMount:
      restoredDraft?.panel.mode === "category-form" &&
      restoredDraft.panel.category
        ? "always"
        : undefined,
  });

  const brandsQuery = useQuery({
    queryKey: ["storefront-brands"],
    queryFn: () => storefrontAdminApi.brands(token as string),
    enabled: Boolean(token && canManage && canManageBrands),
  });
  const ownStoreOf = (category: Category) => {
    if (!category.mainStoreHidden) return null;
    const owner = brandsQuery.data?.find(
      (brand) =>
        brand.ownMenuAt &&
        category.brands?.some((link) => link.brandId === brand.id),
    );
    return owner?.name ?? null;
  };

  const stationsQuery = useQuery({
    queryKey: ["kitchen-stations"],
    queryFn: () => api.kitchenStations(token as string),
    enabled: Boolean(token && canView),
  });

  // As opções dos grupos NÃO vêm no endpoint da lista de produtos — só id, nome
  // e min/max. Sem esta consulta, "grupo obrigatório sem opção ativa" seria um
  // palpite, e é justamente o bloqueio mais difícil de descobrir sozinho.
  const groupsQuery = useQuery({
    queryKey: ["modifier-groups"],
    queryFn: () => api.modifierGroups(token as string),
    enabled: Boolean(token && canView),
  });

  // Dentro de uma marca, o cardapio e so o dela; o item novo ja nasce nela.
  const { activeBrandId, switchCount } = useBrandLens();
  // Filtro, selecao e editor aberto da marca anterior nao valem nesta: o
  // provedor de navegacao ja perguntou pelo rascunho antes de a troca acontecer.
  const seenSwitch = useRef(switchCount);
  useEffect(() => {
    if (seenSwitch.current === switchCount) return;
    seenSwitch.current = switchCount;
    setFilters((current) => ({ ...current, categoryId: "ALL" }));
    setSelection(new Set());
    draft?.clear();
    updatePanel((current) =>
      current.mode === "detail" ? current : { mode: "detail", productId: null },
    );
  }, [draft, switchCount]);
  const inBrand = Boolean(realBrandId(activeBrandId));
  const products = useMemo(
    () =>
      (productsQuery.data ?? []).filter((product) =>
        productInBrand(product, activeBrandId),
      ),
    [activeBrandId, productsQuery.data],
  );
  const categories = useMemo(
    () =>
      (categoriesQuery.data ?? []).filter((category) =>
        categoryInBrand(category, activeBrandId),
      ),
    [activeBrandId, categoriesQuery.data],
  );
  const stations = useMemo(
    () => stationsQuery.data ?? [],
    [stationsQuery.data],
  );
  const productsState = deriveRemoteDataState({
    signals: [productsQuery],
    hasData: productsQuery.data !== undefined,
    isEmpty:
      productsQuery.data !== undefined && productsQuery.data.length === 0,
    online,
    unavailable: !canView,
  });
  const categoriesState = deriveRemoteDataState({
    signals: [categoriesQuery],
    hasData: categoriesQuery.data !== undefined,
    isEmpty:
      categoriesQuery.data !== undefined && categoriesQuery.data.length === 0,
    online,
    unavailable: !canView,
  });
  const stationsState = deriveRemoteDataState({
    signals: [stationsQuery],
    hasData: stationsQuery.data !== undefined,
    isEmpty:
      stationsQuery.data !== undefined && stationsQuery.data.length === 0,
    online,
    unavailable: !canView,
  });
  const groupsState = deriveRemoteDataState({
    signals: [groupsQuery],
    hasData: groupsQuery.data !== undefined,
    isEmpty: groupsQuery.data !== undefined && groupsQuery.data.length === 0,
    online,
    unavailable: !canView,
  });
  const menuSignals = [
    productsQuery,
    categoriesQuery,
    stationsQuery,
    groupsQuery,
  ];
  const menuHasData = menuSignals.every((query) => query.data !== undefined);
  const menuState = deriveRemoteDataState({
    signals: menuSignals,
    hasData: menuHasData,
    isEmpty: menuHasData && products.length === 0,
    online,
    unavailable: !canView,
  });
  const menuUpdatedAt = oldestRemoteUpdate(menuSignals);

  useEffect(() => {
    onRemoteStateChange?.(menuState, menuUpdatedAt);
  }, [menuState, menuUpdatedAt, onRemoteStateChange]);

  const stationById = useMemo(
    () => new Map(stations.map((station) => [station.id, station])),
    [stations],
  );

  const states = useMemo(() => {
    const index = indexModifierGroups(groupsQuery.data ?? []);
    const map = new Map<string, ProductState>();
    for (const product of products) {
      map.set(
        product.id,
        resolveProductState(
          product,
          index,
          product.kitchenStationId
            ? (stationById.get(product.kitchenStationId) ?? null)
            : null,
        ),
      );
    }
    return map;
  }, [products, groupsQuery.data, stationById]);

  const health = useMemo(() => summarizeCatalog(states), [states]);

  const visible = useMemo(() => {
    const filtered = filterProducts(products, states, { ...filters, search });
    return sortProducts(filtered, states, filters.sort);
  }, [products, states, filters, search]);

  const selectedId = panel.mode === "detail" ? panel.productId : null;
  const selected = products.find((item) => item.id === selectedId) ?? null;
  const restoring = restoredDraft?.panel === panel;
  const restoredQuery =
    panel.mode === "category-form" ? categoriesQuery : productsQuery;
  const restoredOriginal =
    panel.mode === "product-form" && panel.productId
      ? panel.values
      : panel.mode === "category-form"
        ? panel.category
        : null;
  const restoredCurrent =
    panel.mode === "product-form"
      ? products.find((item) => item.id === panel.productId)
      : panel.mode === "category-form"
        ? categories.find((item) => item.id === panel.category?.id)
        : null;
  // Cached success alone cannot authorize an edit resumed after the shell was gone.
  const restoreBlockedReason =
    restoring && restoredOriginal
      ? !online ||
        !restoredQuery.isFetchedAfterMount ||
        restoredQuery.isFetching ||
        restoredQuery.isError
        ? t("menu.draftResume.confirming")
        : !restoredCurrent ||
            !restoredOriginal.updatedAt ||
            restoredCurrent.updatedAt !== restoredOriginal.updatedAt
          ? t("menu.draftResume.changed")
          : undefined
      : undefined;

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  // Seleção que sobrevive a um filtro passa a agir sobre itens que ninguém está
  // vendo — e uma ação em massa cega é como se apaga o cardápio errado.
  useEffect(() => {
    setSelection((current) => {
      if (current.size === 0) return current;
      const alive = new Set(visible.map((item) => item.id));
      const next = new Set([...current].filter((id) => alive.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visible]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["categories"] }),
      queryClient.invalidateQueries({ queryKey: ["kitchen-stations"] }),
      queryClient.invalidateQueries({ queryKey: ["modifier-groups"] }),
      queryClient.invalidateQueries({ queryKey: ["product-recipe"] }),
      queryClient.invalidateQueries({ queryKey: ["operational-alerts"] }),
    ]);
  }

  async function saveProduct(input: ProductInput) {
    const signal = formRequests.current.signal;
    if (
      !token ||
      !canManage ||
      restoreBlockedReason ||
      signal.aborted ||
      authenticationTransitionPending()
    )
      return false;
    // A request interrupted by resize may already have committed. Never resume it.
    draft?.clear();
    setSaving(true);
    setMessage(null);
    try {
      // A decisao criar/atualizar sai de `productSaveTarget`, que le a
      // IDENTIDADE do painel. Decidir pela existencia de valores no formulario
      // era o que transformava toda duplicacao em PATCH sem id (404).
      const target = productSaveTarget(panel);
      const product = await catalogFormApi.product(
        token,
        target.action === "update" ? target.productId : null,
        input,
        signal,
      );
      if (signal.aborted) return false;
      await refresh();
      if (signal.aborted) return false;
      setPanel({ mode: "detail", productId: product.id }, true);
      setMessage(
        target.action === "update"
          ? t("menu.center.toasts.productUpdated")
          : t("menu.center.toasts.productCreated"),
      );
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveCategory(input: CategoryInput) {
    const signal = formRequests.current.signal;
    if (
      !token ||
      !canManage ||
      restoreBlockedReason ||
      signal.aborted ||
      authenticationTransitionPending()
    )
      return false;
    draft?.clear();
    setSaving(true);
    setMessage(null);
    try {
      const current = panel.mode === "category-form" ? panel.category : null;
      await catalogFormApi.category(token, current?.id ?? null, input, signal);
      if (signal.aborted) return false;
      await refresh();
      if (signal.aborted) return false;
      setPanel({ mode: "detail", productId: selectedId }, true);
      setMessage(
        current
          ? t("menu.center.toasts.categoryUpdated")
          : t("menu.center.toasts.categoryCreated"),
      );
      return true;
    } catch (error) {
      // A recusa ("so quem gerencia a filial...", "escolha ao menos uma loja")
      // aparece no formulario, ao lado do que precisa mudar, nunca na faixa.
      return { error: getMenuErrorMessage(error) };
    } finally {
      setSaving(false);
    }
  }

  async function setAvailability(product: Product, available: boolean) {
    if (!token || !canManage || busyId || authenticationTransitionPending()) return;
    setBusyId(product.id);
    try {
      await api.updateProductAvailability(token, product.id, available);
      await refresh();
      setMessage(
        available
          ? t("menu.workspace.now.resumed", { name: product.name })
          : t("menu.workspace.now.paused", { name: product.name }),
      );
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  async function toggleActive(product: Product) {
    if (!token || !canManage || busyId || authenticationTransitionPending()) return;
    setBusyId(product.id);
    try {
      await api.updateProduct(token, product.id, {
        isActive: !product.isActive,
        isAvailable: product.isActive ? false : product.isAvailable,
      });
      await refresh();
      setMessage(
        product.isActive
          ? t("menu.center.toasts.deactivated")
          : t("menu.center.toasts.reactivated"),
      );
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Ação em massa.
   *
   * `allSettled` e NÃO `all`: com `all`, a primeira recusa do servidor aborta o
   * resto e deixa o lote pela metade sem ninguém saber onde parou. Aqui todos
   * são tentados e o que falhou volta NOMEADO — um "Operação concluída" sobre
   * 40 itens esconderia os 3 que não passaram.
   */
  async function runBulk(action: BulkAction, priceCents?: number) {
    const signal = formRequests.current.signal;
    if (
      !token ||
      !canManage ||
      bulkRunning ||
      restoreBlockedReason ||
      signal.aborted ||
      authenticationTransitionPending()
    )
      return;
    const targets = products.filter((item) => selection.has(item.id));
    setBulkRunning(true);
    setBulkFailures(null);
    try {
      const results = await runCatalogBulk(
        token,
        targets,
        action,
        signal,
        priceCents,
      );
      if (signal.aborted) return;
      const failed: BulkOutcome[] = [];
      results.forEach((result, index) => {
        if (result.status === "rejected")
          failed.push({
            productId: targets[index].id,
            name: targets[index].name,
            reason: getMenuErrorMessage(result.reason),
          });
      });
      setBulkFailures(failed.length ? failed : null);
      setSelection(new Set(failed.map((failure) => failure.productId)));
      setMessage(
        t("menu.workspace.bulk.partial", {
          done: targets.length - failed.length,
          total: targets.length,
        }),
      );
      await refresh();
    } catch (error) {
      if (!signal.aborted) setMessage(getMenuErrorMessage(error));
    } finally {
      if (!signal.aborted) setBulkRunning(false);
    }
  }

  function duplicate(product: Product) {
    // Abre o editor pre-preenchido em vez de gravar uma copia silenciosa: um
    // "Bife ancho (copia)" criado sem ninguem ver e lixo no catalogo alheio.
    // O nome da copia sai do catalogo de traducao, e a identidade fica de fora
    // — e o que faz o Salvar CRIAR em vez de tentar um PATCH sem id.
    setPanel(
      duplicateProductPanel(
        product,
        t("menu.center.duplicateName", { name: product.name }),
      ),
    );
  }

  if (!canView) {
    return (
      <section className="menu-access-state">
        <BookOpenText size={28} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("menu.center.accessHint")}</span>
      </section>
    );
  }

  const activeChips = describeFilters(filters, categories, stations, t);
  const pendingTotal = health.blocked + health.attention;

  const primaryAction =
    tab === "products"
      ? {
          label: t("menu.workspace.create.product"),
          run: () => setPanel(newProductPanel()),
        }
      : tab === "modifiers"
        ? {
            label: t("menu.workspace.create.group"),
            run: () => modifierCreateAction.current?.openCreate(),
          }
        : {
            label: t("menu.workspace.create.station"),
            run: () => stationCreateAction.current?.openCreate(),
          };

  return (
    <RemoteDataGroup
      sources={[
        {
          state: productsState,
          updatedAt: productsQuery.dataUpdatedAt,
          surface: "menu-products",
          onRetry: () => productsQuery.refetch(),
          blockInteractionWhenStale: true,
        },
        {
          state: categoriesState,
          updatedAt: categoriesQuery.dataUpdatedAt,
          surface: "menu-categories",
          onRetry: () => categoriesQuery.refetch(),
          blockInteractionWhenStale: true,
        },
        {
          state: stationsState,
          updatedAt: stationsQuery.dataUpdatedAt,
          surface: "menu-stations",
          onRetry: () => stationsQuery.refetch(),
          blockInteractionWhenStale: true,
        },
        {
          state: groupsState,
          updatedAt: groupsQuery.dataUpdatedAt,
          surface: "menu-modifier-groups",
          onRetry: () => groupsQuery.refetch(),
          blockInteractionWhenStale: true,
        },
      ]}
    >
      <section className="mw">
        {/* Cabeçalho compacto: título, o que a tela faz, e o resumo em UMA linha.
          O banner de 160px que só repetia o nome do módulo saiu — ele empurrava
          o catálogo para baixo da dobra, que é o oposto do que esta tela é. */}
        <header className="mw-head">
          <div className="mw-head__id">
            {/* A barra do topo ja mostra o nome da rota: o h2 fica so para o
                esboco da pagina, sem repetir o titulo na tela. */}
            <h2 className="ros-sr-only">{t("menu.center.title")}</h2>
            <p>{t("menu.workspace.subtitle")}</p>
          </div>
          <p className="mw-head__summary">
            {t("menu.workspace.summary", {
              total: health.total,
              paused: health.paused,
              pending: pendingTotal,
            })}
          </p>
          {inBrand ? (
            <p className="mw-head__summary">{t("shell.brand.menuShared")}</p>
          ) : null}
          <div className="mw-head__actions">
            <button
              type="button"
              className="mw-icon-btn"
              onClick={() => void refresh()}
              aria-label={t("menu.workspace.moreActions")}
            >
              <RefreshCw
                size={15}
                className={productsQuery.isFetching ? "is-spinning" : ""}
              />
            </button>
            {canManage && tab === "products" && (
              <button type="button" className="mw-btn" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setPanel({ mode: "category-form", category: null }); }}>
                <Plus size={15} />{t("menu.workspace.create.category")}
              </button>
            )}
            {canManage && (
              <button
                type="button"
                className="mw-btn is-primary"
                onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); primaryAction.run(); }}
              >
                <Plus size={15} />
                {primaryAction.label}
              </button>
            )}
          </div>
        </header>

        <div
          className="mw-tabs"
          {...workspaceTabs.listProps}
          aria-label={t("menu.center.title")}
        >
          {(
            [
              ["products", PackageSearch, health.total],
              ["flavors", Pizza, null],
              ["modifiers", Settings2, null],
              ["production", ChefHat, stations.length],
            ] as const
          ).map(([key, Icon, count]) => (
            <button
              key={key}
              type="button"
              {...workspaceTabs.tabProps(key)}
              className={tab === key ? "is-active" : ""}
            >
              <Icon size={15} />
              {t(`menu.workspace.tabs.${key}`)}
              {count !== null && <em>{count}</em>}
            </button>
          ))}
        </div>

        <div className="mw-panel" {...workspaceTabs.panelProps}>
          {tab === "production" ? (
            token && (
              <StationsCenter
                token={token}
                canManage={canManage}
                createActionRef={stationCreateAction}
              />
            )
          ) : tab === "flavors" ? (
            token && (
              <FlavorsCenter
                token={token}
                canManage={canManage}
                realtimeActive={realtimeActive}
              />
            )
          ) : tab === "modifiers" ? (
            token && (
              <ModifierGroupsCenter
                token={token}
                canManage={canManage}
                realtimeActive={realtimeActive}
                createActionRef={modifierCreateAction}
              />
            )
          ) : (
            <>
              {/* Faixa de saúde: uma linha, três pesos distintos, números que
              filtram. Substitui os cinco KPIs e as seis caixas verdes. */}
              <div
                className="mw-health"
                aria-label={t("menu.workspace.health.aria")}
              >
                <span
                  className={
                    health.blocked === 0 && health.total > 0
                      ? "mw-health__ok"
                      : "mw-health__ok is-quiet"
                  }
                >
                  {t(
                    health.total > 0
                      ? "menu.workspace.health.ready"
                      : "menu.workspace.health.empty",
                  )}
                </span>
                <button
                  type="button"
                  className="mw-health__stat is-block"
                  onClick={() =>
                    setFilters((f) => ({ ...f, pending: "BLOCK" }))
                  }
                >
                  {t("menu.workspace.health.blocked", {
                    count: health.blocked,
                  })}
                </button>
                <button
                  type="button"
                  className="mw-health__stat is-attention"
                  onClick={() =>
                    setFilters((f) => ({ ...f, pending: "ATTENTION" }))
                  }
                >
                  {t("menu.workspace.health.attention", {
                    count: health.attention,
                  })}
                </button>
                <button
                  type="button"
                  className="mw-health__stat is-polish"
                  onClick={() =>
                    setFilters((f) => ({ ...f, pending: "POLISH" }))
                  }
                >
                  {t("menu.workspace.health.polish", { count: health.polish })}
                </button>
                <button
                  type="button"
                  className="mw-health__stat is-paused"
                  onClick={() =>
                    setFilters((f) => ({ ...f, availability: "UNAVAILABLE" }))
                  }
                >
                  {t("menu.workspace.health.paused", { count: health.paused })}
                </button>

                <div
                  className="mw-health__modes"
                  {...modeTabs.listProps}
                  aria-label={t("menu.workspace.modes.aria")}
                >
                  {(["catalog", "now", "showcase"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      {...modeTabs.tabProps(value)}
                      className={mode === value ? "is-active" : ""}
                    >
                      {t(`menu.workspace.modes.${value}`)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mw-panel" {...modeTabs.panelProps}>
                {mode === "showcase" ? (
                  <MenuShowcase
                    token={token}
                    products={products}
                    categories={categories}
                    canManage={canManage}
                    onRefresh={refresh}
                  />
                ) : mode === "now" ? (
                  <AvailabilityNow
                    products={products}
                    states={states}
                    stations={stations}
                    categories={categories}
                    canManage={canManage}
                    busyId={busyId}
                    onToggle={(product, available) =>
                      void setAvailability(product, available)
                    }
                  />
                ) : (
                  <div className="mw-workspace">
                    <CategoryRail
                      markBrandless={canManageBrands && (brandsQuery.data?.length ?? 0) > 0}
                      ownStoreOf={activeBrandId === null ? ownStoreOf : undefined}
                      categories={categories}
                      products={products}
                      selectedId={filters.categoryId}
                      collapsed={railCollapsed}
                      canManage={canManage}
                      onSelect={(categoryId) =>
                        setFilters((current) => ({ ...current, categoryId }))
                      }
                      onEdit={(category) =>
                        setPanel({ mode: "category-form", category })
                      }
                      onCreate={() =>
                        setPanel({ mode: "category-form", category: null })
                      }
                      onToggleCollapsed={() =>
                        setRailCollapsed((value) => !value)
                      }
                    />

                    <section
                      className="mw-list"
                      aria-label={t("menu.workspace.list.aria")}
                    >
                      {selection.size > 0 ? (
                        <BulkBar
                          selected={products.filter((item) =>
                            selection.has(item.id),
                          )}
                          states={states}
                          running={bulkRunning}
                          failures={bulkFailures}
                          onRun={(action, priceCents) =>
                            void runBulk(action, priceCents)
                          }
                          onClear={() => setSelection(new Set())}
                          onDismissFailures={() => setBulkFailures(null)}
                        />
                      ) : null}

                      <div className="mw-toolbar" hidden={selection.size > 0}>
                        <label className="mw-search">
                          <Search size={15} aria-hidden="true" />
                          <input
                            type="search"
                            value={filters.search}
                            placeholder={t(
                              "menu.workspace.list.searchPlaceholder",
                            )}
                            aria-label={t("menu.workspace.list.searchAria")}
                            onChange={(event) =>
                              setFilters((current) => ({
                                ...current,
                                search: event.target.value,
                              }))
                            }
                          />
                        </label>

                        <select
                          className="mw-select"
                          value={filters.sort}
                          aria-label={t("menu.workspace.list.sortAria")}
                          onChange={(event) =>
                            setFilters((current) => ({
                              ...current,
                              sort: event.target
                                .value as WorkspaceFilters["sort"],
                            }))
                          }
                        >
                          {(
                            [
                              "state",
                              "name",
                              "priceDesc",
                              "priceAsc",
                              "marginDesc",
                            ] as const
                          ).map((value) => (
                            <option key={value} value={value}>
                              {t(`menu.workspace.list.sort.${value}`)}
                            </option>
                          ))}
                        </select>

                        <button
                          ref={filtersButton}
                          type="button"
                          className={`mw-btn ${activeChips.length > 0 ? "is-on" : ""}`}
                          aria-expanded={filtersOpen}
                          onClick={() => setFiltersOpen((open) => !open)}
                        >
                          <ListFilter size={15} />
                          {activeChips.length > 0
                            ? t("menu.workspace.list.filtersActive", {
                                count: activeChips.length,
                              })
                            : t("menu.workspace.list.filters")}
                        </button>

                        <span className="mw-toolbar__count">
                          {t("menu.workspace.list.count", {
                            count: visible.length,
                          })}
                        </span>
                      </div>

                      {activeChips.length > 0 && (
                        <div className="mw-chips is-removable">
                          {activeChips.map((chip) => (
                            <button
                              key={chip.key}
                              type="button"
                              onClick={() =>
                                setFilters((current) => ({
                                  ...current,
                                  ...chip.reset,
                                }))
                              }
                              aria-label={t(
                                "menu.workspace.list.removeFilter",
                                {
                                  label: chip.label,
                                },
                              )}
                            >
                              {chip.label}
                              <X size={12} />
                            </button>
                          ))}
                          <button
                            type="button"
                            className="mw-chips__clear"
                            onClick={() => setFilters(emptyFilters)}
                          >
                            {t("menu.workspace.list.clearAll")}
                          </button>
                        </div>
                      )}

                      <ProductRows
                        pageResetKey={JSON.stringify({ ...filters, search })}
                        onPageChange={() => setSelection(new Set())}
                        products={visible}
                        states={states}
                        stationById={stationById}
                        loading={productsQuery.isLoading}
                        hasProducts={products.length > 0}
                        filtered={activeChips.length > 0 || search.length > 0}
                        canManage={canManage}
                        selectedId={selectedId}
                        selection={selection}
                        onSelect={(product) =>
                          setPanel({ mode: "detail", productId: product.id })
                        }
                        onToggleCheck={(product) =>
                          setSelection((current) => {
                            const next = new Set(current);
                            if (next.has(product.id)) next.delete(product.id);
                            else next.add(product.id);
                            return next;
                          })
                        }
                        onOpenActions={(product) =>
                          canManage && setPanel(editProductPanel(product))
                        }
                      />
                    </section>

                    {panel.mode === "product-form" ? (
                      <ProductForm
                        key={panel.productId ?? "new-product"}
                        responsiveDialog
                        draft={
                          restoredDraft?.panel === panel
                            ? restoredDraft.product
                            : undefined
                        }
                        onDraftChange={(fields) =>
                          draft?.product(panel, fields)
                        }
                        saveBlockedReason={restoreBlockedReason}
                        values={panel.values}
                        requireCategory={inBrand}
                        initialCategoryId={["ALL", "none"].includes(filters.categoryId) ? (inBrand ? (categories[0]?.id ?? "") : "") : filters.categoryId}
                        persistedProduct={products.find(product => product.id === panel.productId) ?? null}
                        token={token}
                        canViewInventory={canViewInventory}
                        canManageInventory={canManageInventory}
                        editing={panel.productId !== null}
                        categories={categories}
                        stations={stations}
                        saving={saving}
                        onSave={saveProduct}
                        onCancel={() =>
                          setPanel({ mode: "detail", productId: panel.mode === "product-form" ? panel.productId : null }, true)
                        }
                      />
                    ) : panel.mode === "category-form" ? (
                      <CategoryForm
                        key={panel.category?.id ?? "new-category"}
                        responsiveDialog
                        draft={
                          restoredDraft?.panel === panel
                            ? restoredDraft.category
                            : undefined
                        }
                        onDraftChange={(fields) =>
                          draft?.category(panel, fields)
                        }
                        saveBlockedReason={restoreBlockedReason}
                        category={panel.category}
                        activeBrandId={activeBrandId}
                        brands={brandsQuery.data}
                        canChooseStores={canManageBrands}
                        saving={saving}
                        onSave={saveCategory}
                        onCancel={() =>
                          setPanel({ mode: "detail", productId: null }, true)
                        }
                      />
                    ) : (
                      <ProductInspector
                        key={selected?.id ?? "empty"}
                        token={token}
                        canViewInventory={canViewInventory}
                        canManageInventory={canManageInventory}
                        product={selected}
                        state={
                          selected ? (states.get(selected.id) ?? null) : null
                        }
                        station={
                          selected?.kitchenStationId
                            ? (stationById.get(selected.kitchenStationId) ??
                              null)
                            : null
                        }
                        canManage={canManage}
                        busy={busyId === selected?.id}
                        onEdit={() =>
                          selected && setPanel(editProductPanel(selected))
                        }
                        onToggleAvailability={() =>
                          selected &&
                          void setAvailability(selected, !selected.isAvailable)
                        }
                        onToggleActive={() =>
                          selected && void toggleActive(selected)
                        }
                        onDuplicate={() => selected && duplicate(selected)}
                        onClose={() =>
                          setPanel({ mode: "detail", productId: null })
                        }
                      />
                    )}
                  </div>
                )}
              </div>
              <MenuFiltersPopover
                open={filtersOpen}
                filters={filters}
                categories={categories}
                stations={stations}
                onChange={(next) =>
                  setFilters((current) => ({ ...current, ...next }))
                }
                onClose={() => {
                  setFiltersOpen(false);
                  filtersButton.current?.focus();
                }}
              />
            </>
          )}
        </div>
        {message && (
          <div className="mw-message" role="status">
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage(null)}
              aria-label={t("menu.center.closeMessage")}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </section>
    </RemoteDataGroup>
  );
}

type Chip = { key: string; label: string; reset: Partial<WorkspaceFilters> };

function describeFilters(
  filters: WorkspaceFilters,
  categories: { id: string; name: string }[],
  stations: { id: string; name: string }[],
  t: (key: string, params?: Record<string, unknown>) => string,
): Chip[] {
  const chips: Chip[] = [];

  if (filters.categoryId !== "ALL") {
    const name =
      filters.categoryId === "none"
        ? t("menu.workspace.categories.none")
        : (categories.find((item) => item.id === filters.categoryId)?.name ??
          filters.categoryId);
    chips.push({ key: "category", label: name, reset: { categoryId: "ALL" } });
  }

  if (filters.stationId !== "ALL") {
    const name =
      filters.stationId === "none"
        ? t("menu.workspace.list.noStation")
        : (stations.find((item) => item.id === filters.stationId)?.name ??
          filters.stationId);
    chips.push({ key: "station", label: name, reset: { stationId: "ALL" } });
  }

  if (filters.availability !== "ALL") {
    chips.push({
      key: "availability",
      label: t(
        filters.availability === "AVAILABLE"
          ? "menu.state.badge.selling"
          : "menu.state.badge.paused",
      ),
      reset: { availability: "ALL" },
    });
  }

  if (filters.status !== "ALL") {
    chips.push({
      key: "status",
      label: t(
        filters.status === "ACTIVE"
          ? "menu.workspace.filters.status"
          : "menu.state.issue.inactive.label",
      ),
      reset: { status: "ALL" },
    });
  }

  if (filters.type !== "ALL") {
    chips.push({
      key: "type",
      label: t(`menu.productType.${filters.type.toLowerCase()}`),
      reset: { type: "ALL" },
    });
  }

  if (filters.pending !== "ALL") {
    chips.push({
      key: "pending",
      label: t(`menu.state.kind.${filters.pending.toLowerCase()}`),
      reset: { pending: "ALL" },
    });
  }

  if (filters.image !== "ALL") {
    chips.push({
      key: "image",
      label: t(
        filters.image === "WITH"
          ? "menu.workspace.filters.withImage"
          : "menu.workspace.filters.withoutImage",
      ),
      reset: { image: "ALL" },
    });
  }

  if (filters.route !== "ALL") {
    chips.push({
      key: "route",
      label: t(
        filters.route === "WITH"
          ? "menu.workspace.filters.withRoute"
          : "menu.workspace.filters.withoutRoute",
      ),
      reset: { route: "ALL" },
    });
  }

  return chips;
}
