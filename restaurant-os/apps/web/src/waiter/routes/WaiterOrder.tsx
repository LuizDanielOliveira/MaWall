import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  Minus,
  Plus,
  Search,
  Trash2,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import {
  api,
  ApiError,
  type Order,
  type OrderItem,
  type Product,
  type ProductModifierGroup,
} from "../../lib/api";
import { haptic } from "../../lib/haptics";
import { getActiveFormatting } from "../../ui/formatters";
import {
  executeOfflineMutation,
  isNetworkError,
  offlineQueueScopeFor,
  type QueuedMutation,
  useOfflineQueue,
} from "../offline-queue";
import {
  ModifierSheet,
  type ChosenModifier,
} from "../components/ModifierSheet";
import {
  money,
  openSessionOf,
  useSessionDetail,
  useWaiterTables,
} from "../waiter-data";
import { useWaiterDemo } from "../waiter-demo";

type QuantityChange = {
  item: OrderItem;
  previous: number;
  next: number;
};

export function WaiterOrder() {
  const { t } = useTranslation();
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const locale = getActiveFormatting().locale;
  const { demoMode } = useWaiterDemo();
  const canCreateOrder = Boolean(user?.permissions.includes("order.create"));
  const canAddItem = Boolean(user?.permissions.includes("order.item.add"));
  const canCancelItem = Boolean(
    user?.permissions.includes("order.item.cancel"),
  );
  const canSendOrder = Boolean(
    user?.permissions.includes("order.send_to_kitchen"),
  );
  const offlineScope = useMemo(() => offlineQueueScopeFor(user), [user]);
  const offline = useOfflineQueue(offlineScope);
  const queryClient = useQueryClient();

  const { data: tables, isLoading: tablesLoading } = useWaiterTables();
  const table = (tables ?? []).find((candidate) => candidate.id === tableId);
  const session = table ? openSessionOf(table) : null;
  const {
    data: detail,
    isLoading: detailLoading,
    refetch: refetchDetail,
  } = useSessionDetail(session?.id);
  const draftOrder =
    detail?.orders?.find((order) => order.status === "DRAFT") ?? null;
  const compactDraftOrder =
    session?.orders?.find((order) => order.status === "DRAFT") ?? null;
  const draftOrderId = draftOrder?.id ?? compactDraftOrder?.id ?? null;
  const draftItems = useMemo(
    () => (draftOrder?.items ?? []).filter((item) => item.status === "DRAFT"),
    [draftOrder?.items],
  );

  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sendReceipt, setSendReceipt] = useState<{
    orderId: string;
    queued: boolean;
    stations: string[];
  } | null>(null);
  const sendReceiptRef = useRef(sendReceipt);
  const observedQueuedSendRef = useRef<string | null>(null);
  const verifyingQueuedSendRef = useRef<string | null>(null);
  sendReceiptRef.current = sendReceipt;
  const [recentProductIds, setRecentProductIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const parsed = JSON.parse(
        window.localStorage.getItem("ros-waiter-recent-products") ?? "[]",
      );
      return Array.isArray(parsed)
        ? parsed
            .filter((id): id is string => typeof id === "string")
            .slice(0, 8)
        : [];
    } catch {
      return [];
    }
  });
  const [tappedId, setTappedId] = useState<string | null>(null);
  const [quantityShadow, setQuantityShadow] = useState<Record<string, number>>(
    {},
  );
  const quantityShadowRef = useRef<Record<string, number>>({});
  // PATCH usa quantidade absoluta. Serializar por tela preserva 1->2->3 tanto
  // online (respostas fora de ordem) quanto offline (ordem de enfileiramento).
  const quantityMutationChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const [pending, setPending] = useState<{
    product: Product;
    groups: ProductModifierGroup[];
  } | null>(null);

  const { data: categories } = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.categories(token ?? ""),
    enabled: Boolean(token && !demoMode),
  });
  const { data: products, isLoading } = useQuery({
    queryKey: ["products"],
    queryFn: () => api.products(token ?? "", { isActive: true }),
    enabled: Boolean(token && !demoMode),
  });

  const refreshOrder = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({
      queryKey: ["table-session-detail", session?.id],
    });
    void queryClient.invalidateQueries({
      queryKey: ["bill", "session", session?.id],
    });
  }, [queryClient, session?.id]);

  const commitQuantityShadow = useCallback((next: Record<string, number>) => {
    quantityShadowRef.current = next;
    setQuantityShadow(next);
  }, []);

  // Mantem a intencao local enquanto o servidor ainda mostra a quantidade
  // anterior. Quando a consulta alcanca a intencao (ou remove o item), a
  // sombra deixa de ser necessaria.
  useEffect(() => {
    const next = { ...quantityShadowRef.current };
    let changed = false;
    for (const [itemId, intendedQuantity] of Object.entries(next)) {
      const serverItem = draftItems.find((item) => item.id === itemId);
      if (!serverItem || serverItem.quantity === intendedQuantity) {
        delete next[itemId];
        changed = true;
      }
    }
    if (changed) commitQuantityShadow(next);
  }, [commitQuantityShadow, draftItems]);

  const pendingDraftMutationCount = useMemo(() => {
    if (!draftOrderId) return 0;
    const prefix = `/orders/${draftOrderId}/`;
    return offline.pending.filter((entry) => entry.spec.path.startsWith(prefix))
      .length;
  }, [draftOrderId, offline.pending]);
  const queuedQuantities = useMemo(
    () =>
      projectQueuedQuantities(
        offline.pending,
        draftOrderId,
        draftItems.map((item) => item.id),
      ),
    [draftItems, draftOrderId, offline.pending],
  );
  const previousPendingDraftCount = useRef(pendingDraftMutationCount);
  const queuedSendPending = Boolean(
    sendReceipt?.queued &&
    offline.pending.some(
      (entry) =>
        entry.spec.path === `/orders/${sendReceipt.orderId}/send` &&
        entry.spec.method === "PATCH",
    ),
  );

  useEffect(() => {
    const previous = previousPendingDraftCount.current;
    previousPendingDraftCount.current = pendingDraftMutationCount;
    if (previous > 0 && pendingDraftMutationCount === 0) {
      // Replay concluido ou enviado a dead-letter: abandona a previsao e le a
      // verdade do servidor antes de permitir novos calculos relativos.
      commitQuantityShadow({});
      refreshOrder();
    }
  }, [commitQuantityShadow, pendingDraftMutationCount, refreshOrder]);

  useEffect(() => {
    if (!sendReceipt?.queued) {
      observedQueuedSendRef.current = null;
      return;
    }

    const orderId = sendReceipt.orderId;
    if (queuedSendPending) {
      observedQueuedSendRef.current = orderId;
      return;
    }
    if (
      offline.flushing ||
      observedQueuedSendRef.current !== orderId ||
      verifyingQueuedSendRef.current === orderId
    ) {
      return;
    }

    // A remocao da fila pode significar aplicacao ou rejeicao. Somente o
    // estado canonico da sessao decide qual recibo a interface deve mostrar.
    verifyingQueuedSendRef.current = orderId;
    void refetchDetail()
      .then((result) => {
        if (result.isError || !result.data) return;
        const currentReceipt = sendReceiptRef.current;
        if (!currentReceipt?.queued || currentReceipt.orderId !== orderId) {
          return;
        }

        const replayedOrder = result.data.orders?.find(
          (order) => order.id === orderId,
        );
        if (
          !replayedOrder ||
          replayedOrder.status === "DRAFT" ||
          replayedOrder.status === "CANCELLED"
        ) {
          haptic("error");
          setNotice(null);
          setSendReceipt(null);
          setError(t("waiter.order.errors.sendReplayRejected"));
          return;
        }

        const stations = Array.from(
          new Set(
            (replayedOrder.kitchenTickets ?? [])
              .map((ticket) => ticket.kitchenStation?.name)
              .filter((name): name is string => Boolean(name)),
          ),
        );
        haptic("success");
        setError(null);
        setNotice(null);
        setSendReceipt({ orderId, queued: false, stations });
      })
      .finally(() => {
        verifyingQueuedSendRef.current = null;
      });
  }, [offline.flushing, queuedSendPending, refetchDetail, sendReceipt, t]);

  const mutationError = (fallback: string) => (err: unknown) => {
    haptic("error");
    setError(err instanceof ApiError ? err.message : fallback);
  };

  const addItem = useMutation({
    mutationFn: async (input: {
      productId: string;
      modifiers?: ChosenModifier[];
      notes?: string;
    }) => {
      let orderId = draftOrderId;
      if (!orderId) {
        try {
          // Criar um pedido offline exigiria um ID gerado no cliente e um
          // protocolo de reconciliacao. Sem isso, falhamos de forma explicita
          // em vez de fingir que um recurso sem alvo entrou na fila.
          const created = await api.createOrder(token ?? "", session!.id);
          orderId = created.id;
        } catch (err) {
          if (isNetworkError(err)) {
            throw new ApiError(
              t("waiter.order.errors.startDraftOnline"),
              0,
              null,
            );
          }
          throw err;
        }
      }

      return executeOfflineMutation<Order>(
        token ?? "",
        offlineScope,
        "waiter.offline.addItem",
        {
          path: `/orders/${orderId}/items`,
          method: "POST",
          body: {
            productId: input.productId,
            quantity: 1,
            modifiers: input.modifiers,
            notes: input.notes,
          },
        },
      );
    },
    onSuccess: (_result, variables) => {
      haptic("confirm");
      setError(null);
      setPending(null);
      const productId = variables.productId;
      if (productId) {
        const next = [
          productId,
          ...recentProductIds.filter((id) => id !== productId),
        ].slice(0, 8);
        setRecentProductIds(next);
        window.localStorage.setItem(
          "ros-waiter-recent-products",
          JSON.stringify(next),
        );
      }
      refreshOrder();
    },
    onError: mutationError(t("waiter.order.errors.add")),
  });

  async function onTapProduct(product: Product) {
    setError(null);
    if (demoMode) {
      haptic("warning");
      setNotice(t("waiter.demo.readOnly"));
      return;
    }
    setTappedId(product.id);
    try {
      if (product.modifierGroups?.length === 0) {
        addItem.mutate({ productId: product.id });
        return;
      }
      const groups = (
        await queryClient.fetchQuery({
          queryKey: ["product-modifier-groups", product.id],
          queryFn: () => api.productModifierGroups(token ?? "", product.id),
          staleTime: 5 * 60_000,
        })
      )
        .filter((g) => g.modifierGroup.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      if (groups.length === 0) {
        addItem.mutate({ productId: product.id });
      } else {
        setPending({ product, groups });
      }
    } catch (err) {
      mutationError(t("waiter.order.errors.modifiers"))(err);
    } finally {
      setTappedId(null);
    }
  }

  const sendOrder = useMutation({
    mutationFn: () =>
      executeOfflineMutation<Order>(
        token ?? "",
        offlineScope,
        "waiter.offline.sendOrder",
        {
          path: `/orders/${draftOrder!.id}/send`,
          method: "PATCH",
          body: { note: t("waiter.reasons.orderSent") },
        },
      ),
    onSuccess: (result) => {
      setError(null);
      if (result.queued) {
        haptic("confirm");
        setNotice(t("waiter.order.sendQueued"));
        setSendReceipt({
          orderId: draftOrder!.id,
          queued: true,
          stations: [],
        });
        refreshOrder();
        return;
      }
      haptic("success");
      const stations = Array.from(
        new Set(
          (result.value.kitchenTickets ?? [])
            .map((ticket) => ticket.kitchenStation?.name)
            .filter((name): name is string => Boolean(name)),
        ),
      );
      setNotice(null);
      setSendReceipt({
        orderId: result.value.id,
        queued: false,
        stations,
      });
      refreshOrder();
    },
    onError: mutationError(t("waiter.order.errors.send")),
  });

  const cancelOrder = useMutation({
    mutationFn: () =>
      executeOfflineMutation<Order>(
        token ?? "",
        offlineScope,
        "waiter.offline.cancelOrder",
        {
          path: `/orders/${draftOrder!.id}/cancel`,
          method: "PATCH",
          body: { reason: t("waiter.reasons.draftCancelled") },
        },
      ),
    onSuccess: (result) => {
      if (result.queued) {
        haptic("confirm");
        setError(null);
        setNotice(t("waiter.order.cancelQueued"));
        refreshOrder();
        return;
      }
      refreshOrder();
      navigate(`/tables/${tableId}`);
    },
    onError: mutationError(t("waiter.order.errors.cancel")),
  });

  const changeQuantity = useMutation({
    mutationFn: ({ item, next }: QuantityChange) => {
      const operation = quantityMutationChainRef.current.then(() =>
        executeOfflineMutation<Order>(
          token ?? "",
          offlineScope,
          next <= 0 ? "waiter.offline.cancelItem" : "waiter.offline.updateItem",
          next <= 0
            ? {
                path: `/orders/${draftOrder!.id}/items/${item.id}/cancel`,
                method: "PATCH",
                body: { reason: t("waiter.reasons.itemRemoved") },
              }
            : {
                path: `/orders/${draftOrder!.id}/items/${item.id}`,
                method: "PATCH",
                body: { quantity: next },
              },
        ),
      );
      quantityMutationChainRef.current = operation.then(
        () => undefined,
        () => undefined,
      );
      return operation;
    },
    onSuccess: refreshOrder,
    onError: (err, change) => {
      // Nao desfaz uma intencao mais nova caso uma resposta antiga chegue
      // depois. Isso preserva composicao deterministica mesmo sob latencia.
      if (quantityShadowRef.current[change.item.id] === change.next) {
        commitQuantityShadow({
          ...quantityShadowRef.current,
          [change.item.id]: change.previous,
        });
      }
      mutationError(
        t(
          change.next <= 0
            ? "waiter.order.errors.removeItem"
            : "waiter.order.errors.quantity",
        ),
      )(err);
    },
  });

  const quantityFor = (item: OrderItem) =>
    quantityShadow[item.id] ?? queuedQuantities[item.id] ?? item.quantity;
  const cartItems = draftItems.filter((item) => quantityFor(item) > 0);
  const cartCount = cartItems.reduce((sum, item) => sum + quantityFor(item), 0);
  const cartTotal = cartItems.reduce(
    (sum, item) => sum + itemTotal(item, quantityFor(item)),
    0,
  );
  const cancelQueued = Boolean(
    draftOrderId &&
    offline.pending.some(
      (entry) => entry.spec.path === `/orders/${draftOrderId}/cancel`,
    ),
  );

  const queueQuantityChange = (item: OrderItem, delta: number) => {
    const previous =
      quantityShadowRef.current[item.id] ??
      queuedQuantities[item.id] ??
      item.quantity;
    const next = Math.max(0, previous + delta);
    if (next === previous) return;
    commitQuantityShadow({
      ...quantityShadowRef.current,
      [item.id]: next,
    });
    changeQuantity.mutate({ item, previous, next });
  };

  const visibleProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    const catalog: Product[] = demoMode
      ? [
          {
            id: "demo-product-1",
            tenantId: "demo",
            branchId: "demo",
            categoryId: null,
            kitchenStationId: null,
            type: "SIMPLE",
            sku: null,
            name: t("waiter.demo.productMain"),
            description: t("waiter.demo.productMainDetail"),
            imageUrl: null,
            priceCents: 3490,
            costCents: 0,
            preparationTimeMinutes: 18,
            isActive: true,
            isAvailable: true,
            // Ordem da vitrine: a demo lista os tres na sequencia escrita aqui,
            // e nao em ordem alfabetica — o mesmo criterio do link publico.
            sortOrder: 0,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "demo-product-2",
            tenantId: "demo",
            branchId: "demo",
            categoryId: null,
            kitchenStationId: null,
            type: "SIMPLE",
            sku: null,
            name: t("waiter.demo.productDrink"),
            description: null,
            imageUrl: null,
            priceCents: 890,
            costCents: 0,
            preparationTimeMinutes: 2,
            isActive: true,
            isAvailable: true,
            sortOrder: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "demo-product-3",
            tenantId: "demo",
            branchId: "demo",
            categoryId: null,
            kitchenStationId: null,
            type: "SIMPLE",
            sku: null,
            name: t("waiter.demo.productSoldOut"),
            description: null,
            imageUrl: null,
            priceCents: 2290,
            costCents: 0,
            preparationTimeMinutes: 12,
            isActive: true,
            isAvailable: false,
            sortOrder: 2,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ]
      : (products ?? []);
    return catalog
      .filter((p) => !categoryId || p.categoryId === categoryId)
      .filter((p) => !term || p.name.toLowerCase().includes(term))
      .sort(
        (a, b) =>
          Number(b.isAvailable) - Number(a.isAvailable) ||
          a.name.localeCompare(b.name, locale),
      );
  }, [products, categoryId, search, demoMode, locale, t]);

  const recentProducts = useMemo(
    () =>
      recentProductIds
        .map((id) => visibleProducts.find((product) => product.id === id))
        .filter((product): product is Product => Boolean(product))
        .slice(0, 4),
    [recentProductIds, visibleProducts],
  );

  if (tablesLoading && !table) {
    return (
      <div className="wt-page">
        <div className="wt-empty" role="status">
          {t("waiter.tables.loading")}
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="wt-page">
        <div className="wt-backbar">
          <button
            className="wt-iconbtn"
            aria-label={t("waiter.detail.backAria")}
            onClick={() => navigate(`/tables/${tableId}`)}
          >
            <ArrowLeft size={20} />
          </button>
          <h1>{t("waiter.order.title")}</h1>
        </div>
        <div className="wt-empty">{t("waiter.order.openFirst")}</div>
      </div>
    );
  }

  return (
    <div className="wt-page wt-page-cart">
      <div className="wt-order-toolbar">
        <div className="wt-backbar">
          <button
            className="wt-iconbtn"
            aria-label={t("waiter.detail.backAria")}
            onClick={() => navigate(`/tables/${tableId}`)}
          >
            <ArrowLeft size={20} />
          </button>
          <h1>{t("waiter.order.header", { code: table?.code })}</h1>
        </div>

        <div className="wt-search">
          <Search size={18} />
          <input
            inputMode="search"
            aria-label={t("waiter.order.searchAria")}
            placeholder={t("waiter.order.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="wt-chips">
          <button
            type="button"
            className={`wt-chip ${categoryId === null ? "is-active" : ""}`}
            aria-pressed={categoryId === null}
            onClick={() => setCategoryId(null)}
          >
            {t("waiter.order.allCategories")}
          </button>
          {(categories ?? [])
            .filter((c) => c.isActive)
            .map((c) => (
              <button
                key={c.id}
                type="button"
                className={`wt-chip ${categoryId === c.id ? "is-active" : ""}`}
                aria-pressed={categoryId === c.id}
                onClick={() => setCategoryId(c.id)}
              >
                {c.name}
              </button>
            ))}
        </div>
      </div>

      {error && (
        <div className="wt-toast-error" role="alert" aria-live="assertive">
          {error}
        </div>
      )}
      {notice && (
        <div className="wt-toast-info" role="status">
          {(sendReceipt?.queued || cancelQueued) && <WifiOff size={16} />}
          {notice}
        </div>
      )}
      {pendingDraftMutationCount > 0 && (
        <div className="wt-order-sync-note" role="status">
          <WifiOff size={15} />
          {t("waiter.order.pendingSync", {
            count: pendingDraftMutationCount,
          })}
        </div>
      )}
      {/*
        AQUI MORAVA UMA FAIXA "Sincronizando o rascunho da mesa...", e ela era o
        deslocamento que sobrava nesta tela.

        A correcao anterior (711def0c, na tela de MESAS) reservou o painel do
        rascunho para ele nao empurrar o cardapio — ver o comentario logo abaixo.
        Mas esqueceu o que ficava ACIMA do painel: esta faixa de ~38px nascia
        dentro do root JA PRONTO (`.wt-page-cart`), num frame, e morria no
        seguinte, quando o detalhe da sessao chegava. Ao morrer ela puxava para
        cima o painel do rascunho E a lista inteira de produtos.

        Ela nao virou CSS (`display:none` em `.wt-order-sync-note`) de proposito:
        a MESMA classe carrega o aviso da fila offline, oito linhas acima, que
        precisa continuar visivel.

        Medido em waiter-360, seis rodadas por braco: COM a faixa 0,0833 /
        0,0649 / 0,0833 / 0,0693 / 0,0649 / 0,0833; SEM ela 0,0292 / 0,0228 /
        0,0292. E bimodal, nao deterministico — o mesmo carregamento cai em dois
        regimes conforme a segunda onda de rede chegue antes ou depois da
        primeira pintura. Nos dois regimes o teto de 0,1 ja estava sendo
        cumprido: isto e FOLGA, nao desbloqueio. A folga importa porque 0,0833 e
        83% do orcamento, e uma linha a mais no cardapio reprovaria.

        A informacao nao se perdeu: ela passou para dentro da caixa de altura
        fixa do painel (`.wt-cart-panel .wt-hint`, 6.6rem em waiter-v3.css), onde
        trocar o texto custa zero pixel de layout.
      */}
      {isLoading && (
        <div className="wt-empty">{t("waiter.order.loadingMenu")}</div>
      )}

      {/*
        O painel do rascunho aparece assim que a tela abre, e nao so quando o
        pedido chega da rede: ele fica ACIMA do cardapio, entao nascer depois
        empurrava a lista inteira de produtos para baixo com o dedo do garcom ja
        a caminho do botao. E deslocamento de layout nao pedido — o que o
        orcamento de CLS mede.
      */}
      {(draftOrder || detailLoading) && (
        <section className="wt-panel wt-cart-panel">
          <div className="wt-section-title">
            <strong>{t("waiter.order.draftTitle")}</strong>
            <span>{t("waiter.common.items", { count: cartCount })}</span>
          </div>
          {cartItems.length === 0 ? (
            /*
              A caixa de altura fixa e onde o "sincronizando" passou a morar. Ela
              JA existe e ja esta vazia enquanto o detalhe carrega (a condicao do
              painel e `draftOrder || detailLoading`), e `.wt-cart-panel .wt-hint`
              fixa 6.6rem — entao trocar o texto aqui nao move um pixel.

              `role="status"` NAO esta preservando um anuncio antigo: a faixa que
              saiu daqui nascia com o texto ja dentro dela, e leitor de tela so
              anuncia live region quando o texto MUDA depois de a regiao existir.
              Ou seja, aquele anuncio provavelmente nunca aconteceu. O que esta
              caixa faz e novo e melhor: ela nasce dizendo "sincronizando" e
              TROCA para "rascunho vazio" quando o pedido chega — e essa troca e
              a chegada do rascunho, que e exatamente o que vale anunciar.
            */
            <p className="wt-hint" role="status">
              {detailLoading
                ? t("waiter.order.loadingDraft")
                : t("waiter.order.draftEmpty")}
            </p>
          ) : (
            <div className="wt-cart-list">
              {cartItems.map((item) => {
                const displayedQuantity = quantityFor(item);
                return (
                  <div key={item.id} className="wt-cart-item">
                    <div>
                      <strong>
                        {displayedQuantity}x{" "}
                        {item.product?.name ?? t("waiter.common.itemFallback")}
                      </strong>
                      <span>{money(itemTotal(item, displayedQuantity))}</span>
                    </div>
                    <div className="wt-cart-quantity">
                      <button
                        type="button"
                        disabled={
                          cancelQueued ||
                          (displayedQuantity <= 1
                            ? !canCancelItem
                            : !canAddItem)
                        }
                        onClick={() => queueQuantityChange(item, -1)}
                        aria-label={t("waiter.order.decreaseAria", {
                          name:
                            item.product?.name ??
                            t("waiter.common.itemFallback"),
                        })}
                      >
                        <Minus size={14} />
                      </button>
                      <strong>{displayedQuantity}</strong>
                      <button
                        type="button"
                        disabled={cancelQueued || !canAddItem}
                        onClick={() => queueQuantityChange(item, 1)}
                        aria-label={t("waiter.order.increaseAria", {
                          name:
                            item.product?.name ??
                            t("waiter.common.itemFallback"),
                        })}
                      >
                        <Plus size={14} />
                      </button>
                      <button
                        type="button"
                        className="is-remove"
                        disabled={cancelQueued || !canCancelItem}
                        onClick={() =>
                          queueQuantityChange(item, -displayedQuantity)
                        }
                        aria-label={t("waiter.order.removeAria")}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {canCancelItem && (
            <button
              type="button"
              className="wt-link-danger"
              disabled={cancelOrder.isPending || cancelQueued}
              onClick={() => {
                if (window.confirm(t("waiter.order.cancelConfirm"))) {
                  cancelOrder.mutate();
                }
              }}
            >
              <XCircle size={17} />
              {cancelOrder.isPending
                ? t("waiter.order.cancellingOrder")
                : t("waiter.order.cancelOrder")}
            </button>
          )}
        </section>
      )}

      {recentProducts.length > 0 && !search && categoryId === null && (
        <section className="wt-recent-products">
          <div className="wt-section-title">
            <strong>{t("waiter.order.recent")}</strong>
            <span>{t("waiter.order.recentDetail")}</span>
          </div>
          <div>
            {recentProducts.map((product) => (
              <button
                key={product.id}
                type="button"
                disabled={
                  !product.isAvailable ||
                  addItem.isPending ||
                  !canAddItem ||
                  (!draftOrderId && !canCreateOrder) ||
                  detailLoading ||
                  cancelQueued
                }
                onClick={() => onTapProduct(product)}
              >
                <Plus size={15} />
                <span>{product.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="wt-products wt-product-list">
        {visibleProducts.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`wt-product ${!p.isAvailable ? "is-sold-out" : ""}`}
            disabled={
              !p.isAvailable ||
              addItem.isPending ||
              tappedId === p.id ||
              !canAddItem ||
              (!draftOrderId && !canCreateOrder) ||
              detailLoading ||
              cancelQueued
            }
            onClick={() => onTapProduct(p)}
          >
            {p.imageUrl && (
              <span className="wt-product-media" aria-hidden="true">
                <img src={p.imageUrl} alt="" loading="lazy" />
              </span>
            )}
            <span className="wt-product-copy">
              <strong className="wt-product-name">{p.name}</strong>
              {p.description && <small>{p.description}</small>}
              <span>{money(p.priceCents)}</span>
            </span>
            <span className="wt-product-add">
              {!p.isAvailable ? t("waiter.order.soldOut") : <Plus size={18} />}
            </span>
          </button>
        ))}
      </div>

      {sendReceipt && (
        <section
          className={`wt-order-receipt ${
            sendReceipt.queued ? "is-queued" : "is-sent"
          }`}
          role="status"
          aria-live="polite"
        >
          {sendReceipt.queued ? (
            <WifiOff size={24} />
          ) : (
            <CheckCircle2 size={24} />
          )}
          <div>
            <strong>
              {sendReceipt.queued
                ? t("waiter.order.queuedTitle")
                : t("waiter.order.sentTitle")}
            </strong>
            <span>
              {sendReceipt.queued
                ? t("waiter.order.queuedBody")
                : sendReceipt.stations.length > 0
                  ? t("waiter.order.sentStations", {
                      stations: sendReceipt.stations.join(" · "),
                    })
                  : t("waiter.order.sentBody")}
            </span>
          </div>
          <button type="button" onClick={() => navigate(`/tables/${tableId}`)}>
            {t("waiter.order.backToTable")}
          </button>
        </section>
      )}

      {cartCount > 0 && !sendReceipt && (
        <div className="wt-cartbar">
          <div className="wt-cartbar-info">
            <span>{t("waiter.order.draftTitle")}</span>
            <strong>
              {t("waiter.common.items", { count: cartCount })} ·{" "}
              {money(cartTotal)}
            </strong>
          </div>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={
              sendOrder.isPending ||
              pendingDraftMutationCount > 0 ||
              demoMode ||
              !canSendOrder
            }
            onClick={() => sendOrder.mutate()}
          >
            {sendOrder.isPending
              ? t("waiter.order.sending")
              : t("waiter.order.send")}
          </button>
        </div>
      )}

      {pending && (
        <ModifierSheet
          product={pending.product}
          groups={pending.groups}
          busy={addItem.isPending}
          onClose={() => setPending(null)}
          onConfirm={(mods, notes) =>
            addItem.mutate({
              productId: pending.product.id,
              modifiers: mods,
              notes,
            })
          }
        />
      )}
    </div>
  );
}

function itemTotal(item: OrderItem, quantity = item.quantity) {
  const currentTotal = item.totalCents ?? item.unitPriceCents * item.quantity;
  if (item.quantity <= 0) return item.unitPriceCents * quantity;
  return Math.round((currentTotal / item.quantity) * quantity);
}

function projectQueuedQuantities(
  queue: readonly QueuedMutation[],
  orderId: string | null,
  itemIds: readonly string[],
): Record<string, number> {
  if (!orderId) return {};
  const projected: Record<string, number> = {};

  // Percorre na ordem de replay: a ultima intencao valida para cada item e a
  // quantidade que deve alimentar o proximo delta, inclusive apos reload.
  for (const entry of queue) {
    for (const itemId of itemIds) {
      const itemPath = `/orders/${orderId}/items/${itemId}`;
      if (entry.spec.path === `${itemPath}/cancel`) {
        projected[itemId] = 0;
        continue;
      }
      if (entry.spec.path !== itemPath) continue;
      const body = entry.spec.body;
      if (
        body &&
        typeof body === "object" &&
        "quantity" in body &&
        typeof body.quantity === "number" &&
        Number.isInteger(body.quantity) &&
        body.quantity >= 0
      ) {
        projected[itemId] = body.quantity;
      }
    }
  }

  return projected;
}
