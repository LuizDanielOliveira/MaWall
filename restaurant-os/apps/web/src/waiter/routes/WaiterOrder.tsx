import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Minus, Plus, Search, Trash2, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import {
  api,
  ApiError,
  type OrderItem,
  type Product,
  type ProductModifierGroup,
} from "../../lib/api";
import { haptic } from "../../lib/haptics";
import { enqueueOfflineMutation, isNetworkError } from "../offline-queue";
import { ModifierSheet, type ChosenModifier } from "../components/ModifierSheet";
import { money, openSessionOf, useSessionDetail, useWaiterTables } from "../waiter-data";

export function WaiterOrder() {
  const { t } = useTranslation();
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const queryClient = useQueryClient();

  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((candidate) => candidate.id === tableId);
  const session = table ? openSessionOf(table) : null;
  const { data: detail } = useSessionDetail(session?.id);
  const draftOrder = detail?.orders?.find((o) => o.status === "DRAFT") ?? null;

  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tappedId, setTappedId] = useState<string | null>(null);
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
    queryFn: () => api.products(token ?? "", { isActive: true, isAvailable: true }),
    enabled: Boolean(token),
  });

  const refreshOrder = () => {
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({ queryKey: ["table-session-detail", session?.id] });
    void queryClient.invalidateQueries({ queryKey: ["bill", "session", session?.id] });
  };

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
        const created = await api.createOrder(token ?? "", session!.id);
        orderId = created.id;
      }
      return api.addOrderItem(token ?? "", orderId, {
        productId: input.productId,
        quantity: 1,
        modifiers: input.modifiers,
      });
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
    mutationFn: async () => {
      try {
        return await api.sendOrder(
          token ?? "",
          draftOrder!.id,
          t("waiter.reasons.orderSent"),
        );
      } catch (err) {
        // M4: sem rede, o envio fica na fila e sai sozinho quando voltar.
        if (isNetworkError(err)) {
          enqueueOfflineMutation("waiter.offline.sendOrder", {
            path: `/orders/${draftOrder!.id}/send`,
            method: "PATCH",
            body: { note: t("waiter.reasons.orderSent") },
          });
          return null;
        }
        throw err;
      }
    },
    onSuccess: (result) => {
      haptic("success");
      if (result === null) {
        setError(null);
      }
      refreshOrder();
      navigate(`/tables/${tableId}`);
    },
    onError: mutationError(t("waiter.order.errors.send")),
  });

  const cancelOrder = useMutation({
    mutationFn: () =>
      api.cancelOrder(token ?? "", draftOrder!.id, {
        reason: t("waiter.reasons.draftCancelled"),
      }),
    onSuccess: () => {
      refreshOrder();
      navigate(`/tables/${tableId}`);
    },
    onError: mutationError(t("waiter.order.errors.cancel")),
  });

  const cancelItem = useMutation({
    mutationFn: (itemId: string) =>
      api.cancelOrderItem(token ?? "", draftOrder!.id, itemId, {
        reason: t("waiter.reasons.itemRemoved"),
      }),
    onSuccess: refreshOrder,
    onError: mutationError(t("waiter.order.errors.removeItem")),
  });

  const changeQuantity = useMutation({
    mutationFn: ({ item, delta }: { item: OrderItem; delta: number }) => {
      const next = item.quantity + delta;
      return next <= 0
        ? api.cancelOrderItem(token ?? "", draftOrder!.id, item.id, { reason: t("waiter.reasons.itemRemoved") })
        : api.updateOrderItem(token ?? "", draftOrder!.id, item.id, { quantity: next });
    },
    onSuccess: refreshOrder,
    onError: mutationError(t("waiter.order.errors.quantity")),
  });

  const cartItems = (draftOrder?.items ?? []).filter((item) => item.status === "DRAFT");
  const cartCount = cartItems.reduce((s, i) => s + i.quantity, 0);
  const cartTotal = cartItems.reduce((s, i) => s + itemTotal(i), 0);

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
          <button className="wt-iconbtn" onClick={() => navigate(`/tables/${tableId}`)}>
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
        <button className="wt-iconbtn" onClick={() => navigate(`/tables/${tableId}`)}>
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
      {isLoading && <div className="wt-empty">{t("waiter.order.loadingMenu")}</div>}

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
              {cartItems.map((item) => (
                <div key={item.id} className="wt-cart-item">
                  <div>
                    <strong>{item.quantity}x {item.product?.name ?? t("waiter.common.itemFallback")}</strong>
                    <span>{money(itemTotal(item))}</span>
                  </div>
                  <div className="wt-cart-quantity">
                    <button type="button" disabled={changeQuantity.isPending || cancelItem.isPending} onClick={() => changeQuantity.mutate({ item, delta: -1 })} aria-label={t("waiter.order.decreaseAria", { name: item.product?.name ?? t("waiter.common.itemFallback") })}><Minus size={14} /></button>
                    <strong>{item.quantity}</strong>
                    <button type="button" disabled={changeQuantity.isPending} onClick={() => changeQuantity.mutate({ item, delta: 1 })} aria-label={t("waiter.order.increaseAria", { name: item.product?.name ?? t("waiter.common.itemFallback") })}><Plus size={14} /></button>
                    <button type="button" className="is-remove" disabled={cancelItem.isPending} onClick={() => cancelItem.mutate(item.id)} aria-label={t("waiter.order.removeAria")}><Trash2 size={15} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            className="wt-link-danger"
            disabled={cancelOrder.isPending}
            onClick={() => cancelOrder.mutate()}
          >
            <XCircle size={17} />
            {cancelOrder.isPending ? t("waiter.order.cancellingOrder") : t("waiter.order.cancelOrder")}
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
            {sendOrder.isPending ? t("waiter.order.sending") : t("waiter.order.send")}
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

function itemTotal(item: OrderItem) {
  return item.totalCents ?? item.unitPriceCents * item.quantity;
}
