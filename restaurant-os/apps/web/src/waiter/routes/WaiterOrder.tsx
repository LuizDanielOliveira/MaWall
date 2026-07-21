import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Minus, Plus, Search, Trash2, XCircle } from "lucide-react";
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
  const offlineScope = useMemo(() => offlineQueueScopeFor(user), [user]);
  const offline = useOfflineQueue(offlineScope);
  const queryClient = useQueryClient();

  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((candidate) => candidate.id === tableId);
  const session = table ? openSessionOf(table) : null;
  const { data: detail } = useSessionDetail(session?.id);
  const draftOrder = detail?.orders?.find((o) => o.status === "DRAFT") ?? null;
  const draftItems = useMemo(
    () => (draftOrder?.items ?? []).filter((item) => item.status === "DRAFT"),
    [draftOrder?.items],
  );

  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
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
    enabled: Boolean(token),
  });
  const { data: products, isLoading } = useQuery({
    queryKey: ["products"],
    queryFn: () =>
      api.products(token ?? "", { isActive: true, isAvailable: true }),
    enabled: Boolean(token),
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
    if (!draftOrder) return 0;
    const prefix = `/orders/${draftOrder.id}/`;
    return offline.pending.filter((entry) => entry.spec.path.startsWith(prefix))
      .length;
  }, [draftOrder, offline.pending]);
  const queuedQuantities = useMemo(
    () =>
      projectQueuedQuantities(
        offline.pending,
        draftOrder?.id ?? null,
        draftItems.map((item) => item.id),
      ),
    [draftItems, draftOrder?.id, offline.pending],
  );
  const previousPendingDraftCount = useRef(pendingDraftMutationCount);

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

  const mutationError = (fallback: string) => (err: unknown) => {
    haptic("error");
    setError(err instanceof ApiError ? err.message : fallback);
  };

  const addItem = useMutation({
    mutationFn: async (input: {
      productId: string;
      modifiers?: ChosenModifier[];
    }) => {
      let orderId = draftOrder?.id;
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
          },
        },
      );
    },
    onSuccess: () => {
      haptic("confirm");
      setError(null);
      setPending(null);
      refreshOrder();
    },
    onError: mutationError(t("waiter.order.errors.add")),
  });

  async function onTapProduct(product: Product) {
    setError(null);
    setTappedId(product.id);
    try {
      const groups = (await api.productModifierGroups(token ?? "", product.id))
        .filter((g) => g.modifierGroup.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      if (groups.length === 0) {
        addItem.mutate({ productId: product.id });
      } else {
        setPending({ product, groups });
      }
    } catch {
      addItem.mutate({ productId: product.id });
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
    onSuccess: () => {
      haptic("success");
      setError(null);
      refreshOrder();
      navigate(`/tables/${tableId}`);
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
    onSuccess: () => {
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
    return (products ?? [])
      .filter((p) => !categoryId || p.categoryId === categoryId)
      .filter((p) => !term || p.name.toLowerCase().includes(term))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [products, categoryId, search]);

  if (!session) {
    return (
      <div className="wt-page">
        <div className="wt-backbar">
          <button
            className="wt-iconbtn"
            onClick={() => navigate(`/tables/${tableId}`)}
          >
            <ArrowLeft size={20} />
          </button>
          <strong>{t("waiter.order.title")}</strong>
        </div>
        <div className="wt-empty">{t("waiter.order.openFirst")}</div>
      </div>
    );
  }

  return (
    <div className="wt-page wt-page-cart">
      <div className="wt-backbar">
        <button
          className="wt-iconbtn"
          onClick={() => navigate(`/tables/${tableId}`)}
        >
          <ArrowLeft size={20} />
        </button>
        <strong>{t("waiter.order.header", { code: table?.code })}</strong>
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
          className={`wt-chip ${categoryId === null ? "is-active" : ""}`}
          onClick={() => setCategoryId(null)}
        >
          {t("waiter.order.allCategories")}
        </button>
        {(categories ?? [])
          .filter((c) => c.isActive)
          .map((c) => (
            <button
              key={c.id}
              className={`wt-chip ${categoryId === c.id ? "is-active" : ""}`}
              onClick={() => setCategoryId(c.id)}
            >
              {c.name}
            </button>
          ))}
      </div>

      {error && <div className="wt-toast-error">{error}</div>}
      {isLoading && (
        <div className="wt-empty">{t("waiter.order.loadingMenu")}</div>
      )}

      {draftOrder && (
        <section className="wt-panel wt-cart-panel">
          <div className="wt-section-title">
            <strong>{t("waiter.order.draftTitle")}</strong>
            <span>{t("waiter.common.items", { count: cartCount })}</span>
          </div>
          {cartItems.length === 0 ? (
            <p className="wt-hint">{t("waiter.order.draftEmpty")}</p>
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
                        disabled={changeQuantity.isPending}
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
                        disabled={changeQuantity.isPending}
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
                        disabled={changeQuantity.isPending}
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
          <button
            type="button"
            className="wt-link-danger"
            disabled={cancelOrder.isPending}
            onClick={() => cancelOrder.mutate()}
          >
            <XCircle size={17} />
            {cancelOrder.isPending
              ? t("waiter.order.cancellingOrder")
              : t("waiter.order.cancelOrder")}
          </button>
        </section>
      )}

      <div className="wt-products">
        {visibleProducts.map((p) => (
          <button
            key={p.id}
            type="button"
            className="wt-product"
            disabled={addItem.isPending || tappedId === p.id}
            onClick={() => onTapProduct(p)}
          >
            <span className="wt-product-name">{p.name}</span>
            <span className="wt-product-foot">
              <span>{money(p.priceCents)}</span>
              <span className="wt-product-add">
                <Plus size={16} />
              </span>
            </span>
          </button>
        ))}
      </div>

      {cartCount > 0 && (
        <div className="wt-cartbar">
          <div className="wt-cartbar-info">
            <strong>{t("waiter.common.items", { count: cartCount })}</strong>
            <span>{money(cartTotal)}</span>
          </div>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={sendOrder.isPending}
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
          onConfirm={(mods) =>
            addItem.mutate({ productId: pending.product.id, modifiers: mods })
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
