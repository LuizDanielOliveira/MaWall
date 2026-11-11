import { useQuery } from "@tanstack/react-query";
import { formatCurrency } from "../../ui/formatters";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Minus,
  Plus,
  Search,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type Order, type Product } from "../../lib/api";
import { useToast } from "../../ui/components";
import { ModifierSelector } from "../modifiers/ModifierSelector";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import type { ModifierSelection } from "../modifiers/modifiers.types";
import {
  getActiveProductModifierGroups,
  getModifierSelectionError,
  getSelectedModifiersTotal,
} from "../modifiers/modifiers.utils";

export function OrderComposer({
  token,
  products,
  order,
  busy,
  onAdd,
  onSend,
  onCancel,
}: {
  token: string;
  products: Product[];
  order: Order;
  busy: boolean;
  onAdd: (input: {
    productId: string;
    quantity: number;
    notes?: string;
    modifiers: ModifierSelection[];
  }) => Promise<boolean>;
  onSend: () => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("ALL");
  const [selectedProductId, setSelectedProductId] = useState<string | null>(
    null,
  );
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState("");
  const [selections, setSelections] = useState<ModifierSelection[]>([]);
  const [touched, setTouched] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [quickAddingId, setQuickAddingId] = useState<string | null>(null);
  const toast = useToast();
  const { t } = useTranslation();

  const categories = useMemo(() => {
    const byId = new Map<string, string>();
    products.forEach((product) => {
      if (product.category?.id && product.category.name) {
        byId.set(product.category.id, product.category.name);
      }
    });
    return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [products]);

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return products.filter((product) => {
      if (categoryId !== "ALL" && product.categoryId !== categoryId)
        return false;
      return (
        !term ||
        product.name.toLocaleLowerCase().includes(term) ||
        product.category?.name.toLocaleLowerCase().includes(term)
      );
    });
  }, [categoryId, products, search]);

  const productQuery = useQuery({
    queryKey: ["product-detail", selectedProductId],
    queryFn: () => api.product(token, selectedProductId as string),
    enabled: Boolean(selectedProductId),
  });

  const selectedProduct = productQuery.data ?? null;
  const modifierGroups = getActiveProductModifierGroups(
    selectedProduct?.modifierGroups,
  ).sort(
    (left, right) =>
      Number(right.isRequired || right.minSelected > 0) -
      Number(left.isRequired || left.minSelected > 0),
  );
  const validationErrors = modifierGroups
    .map((group) => getModifierSelectionError(group, selections))
    .filter(Boolean);
  const modifiersTotal = getSelectedModifiersTotal(
    modifierGroups,
    selections,
    selectedProduct?.builderKind,
  );
  const finalUnitPrice = (selectedProduct?.priceCents ?? 0) + modifiersTotal;
  const estimatedSubtotal = finalUnitPrice * quantity;
  const cartItemCount = (order.items ?? []).reduce(
    (total, item) => total + item.quantity,
    0,
  );
  const cartTotal = getOrderTotal(order);
  const isCustomizing = Boolean(selectedProductId);

  useEffect(() => {
    setQuantity(1);
    setNotes("");
    setSelections([]);
    setTouched(false);
  }, [selectedProductId]);

  function showAddedNotice() {
    toast.success(t("tableOp.composer.itemAdded"));
  }

  async function selectProduct(product: Product) {
    const isMobile = window.matchMedia("(max-width: 768px)").matches;
    const hasRequiredModifiers = productHasRequiredModifiers(product);

    if (!isMobile || hasRequiredModifiers) {
      setSelectedProductId(product.id);
      return;
    }

    setQuickAddingId(product.id);
    const added = await onAdd({
      productId: product.id,
      quantity: 1,
      modifiers: [],
    });
    setQuickAddingId(null);

    if (added) showAddedNotice();
  }

  async function addItem() {
    setTouched(true);
    if (!selectedProduct || validationErrors.length > 0) return;

    const added = await onAdd({
      productId: selectedProduct.id,
      quantity,
      notes: notes.trim() || undefined,
      modifiers: selections,
    });

    if (added) {
      setSelectedProductId(null);
      setSearch("");
      showAddedNotice();
    }
  }

  async function sendCurrentOrder() {
    await onSend();
    setCartOpen(false);
  }

  async function cancelCurrentOrder() {
    await onCancel();
    setCartOpen(false);
    setSelectedProductId(null);
  }

  return (
    <div
      className={[
        "order-composer",
        isCustomizing ? "is-customizing" : "",
        cartItemCount > 0 ? "has-cart" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <section className="order-catalog">
        <header>
          <div>
            <span>{t("tableOp.composer.menu")}</span>
            <strong>
              {isCustomizing
                ? t("tableOp.composer.customizeTitle")
                : t("tableOp.composer.chooseTitle")}
            </strong>
          </div>
          {isCustomizing && (
            <button
              type="button"
              className="order-header-icon-button"
              onClick={() => setSelectedProductId(null)}
              title={t("tableOp.customizer.backToMenu")}
            >
              <ChevronLeft size={17} />
            </button>
          )}
          {!isCustomizing && (
            <button
              type="button"
              className="order-draft-cancel"
              disabled={busy}
              onClick={() => void cancelCurrentOrder()}
            >
              <X size={15} />
              {t("tableOp.actions.cancel")}
            </button>
          )}
        </header>

        {!isCustomizing ? (
          <>
            <label className="order-product-search">
              <Search size={16} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("tableOp.composer.searchPlaceholder")}
              />
            </label>

            <div className="order-category-tabs">
              <button
                type="button"
                className={categoryId === "ALL" ? "is-active" : ""}
                onClick={() => setCategoryId("ALL")}
              >
                {t("tableOp.composer.allCategories")}
              </button>
              {categories.map(([id, name]) => (
                <button
                  key={id}
                  type="button"
                  className={categoryId === id ? "is-active" : ""}
                  onClick={() => setCategoryId(id)}
                >
                  {name}
                </button>
              ))}
            </div>

            <div className="order-product-grid">
              {filteredProducts.length === 0 && (
                <div className="order-composer-empty">
                  {t("tableOp.composer.noProducts")}
                </div>
              )}
              {filteredProducts.map((product) => {
                const hasModifiers = Boolean(product.modifierGroups?.length);
                const hasRequiredModifiers =
                  productHasRequiredModifiers(product);

                return (
                  <article
                    key={product.id}
                    className="order-product-card"
                  >
                    <button
                      type="button"
                      className="order-product-select"
                      disabled={busy || quickAddingId === product.id}
                      onClick={() => void selectProduct(product)}
                    >
                      <span>
                        <strong>{product.name}</strong>
                        <small>
                          {hasRequiredModifiers
                            ? t("tableOp.composer.requiredChoice")
                            : (product.category?.name ??
                              t("tableOp.comanda.noCategory"))}
                        </small>
                      </span>
                      <b>{formatMoney(product.priceCents)}</b>
                      <Plus size={18} />
                    </button>

                    {hasModifiers && !hasRequiredModifiers && (
                      <button
                        type="button"
                        className="order-product-configure"
                        disabled={busy}
                        onClick={() => setSelectedProductId(product.id)}
                        aria-label={t("tableOp.comanda.customizeAria", {
                          name: product.name,
                        })}
                        title={t("tableOp.composer.customizeItem")}
                      >
                        <SlidersHorizontal size={16} />
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        ) : productQuery.isLoading ? (
          <div className="order-composer-empty">
            {t("tableOp.customizer.loadingOptions")}
          </div>
        ) : productQuery.isError || !selectedProduct ? (
          <div className="order-product-error" role="alert">
            <strong>{t("tableOp.customizer.loadError")}</strong>
            <span>{t("tableOp.composer.loadErrorHint")}</span>
            <div>
              <button type="button" onClick={() => void productQuery.refetch()}>
                {t("tableOp.actions.retry")}
              </button>
              <button type="button" onClick={() => setSelectedProductId(null)}>
                {t("tableOp.actions.back")}
              </button>
            </div>
          </div>
        ) : (
          <div className="order-customizer">
            <div className="order-selected-product">
              <div>
                <span>
                  {selectedProduct.category?.name ??
                    t("tableOp.comanda.productFallback")}
                </span>
                <strong>{selectedProduct.name}</strong>
              </div>
              <b>{formatMoney(selectedProduct.priceCents)}</b>
            </div>

            <ModifierSelector
              groups={modifierGroups}
              selections={selections}
              touched={touched}
              onChange={setSelections}
            />

            <div className="order-customizer-controls">
              <div className="order-quantity-control">
                <span>{t("tableOp.composer.quantity")}</span>
                <div>
                  <button
                    type="button"
                    disabled={quantity <= 1}
                    onClick={() =>
                      setQuantity((current) => Math.max(1, current - 1))
                    }
                    title={t("tableOp.customizer.decreaseQty")}
                  >
                    <Minus size={16} />
                  </button>
                  <strong>{quantity}</strong>
                  <button
                    type="button"
                    onClick={() =>
                      setQuantity((current) => Math.min(99, current + 1))
                    }
                    title={t("tableOp.customizer.increaseQty")}
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>

              <label>
                {t("tableOp.customizer.notes")}
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder={t("tableOp.customizer.notesPlaceholder")}
                />
              </label>
            </div>

            <div className="order-price-summary">
              <span>
                {t("tableOp.composer.base")}{" "}
                <b>{formatMoney(selectedProduct.priceCents)}</b>
              </span>
              <span>
                {t("tableOp.composer.addons")}{" "}
                <b>{formatMoney(modifiersTotal)}</b>
              </span>
              <span>
                {t("tableOp.composer.unit")} <b>{formatMoney(finalUnitPrice)}</b>
              </span>
              <strong>
                {t("tableOp.composer.subtotal")}{" "}
                <b>{formatMoney(estimatedSubtotal)}</b>
              </strong>
            </div>

            {validationErrors.length > 0 && (
              <p className="order-required-hint">
                {t("tableOp.customizer.requiredHint")}
              </p>
            )}

            <button
              type="button"
              className="order-add-button"
              disabled={
                busy ||
                productQuery.isLoading ||
                validationErrors.length > 0
              }
              onClick={() => void addItem()}
            >
              <Check size={17} />
              {t("tableOp.composer.addToOrder")}
            </button>

            <div className="order-customizer-mobile-action">
              <div>
                <span>{t("tableOp.composer.subtotal")}</span>
                <strong>{formatMoney(estimatedSubtotal)}</strong>
              </div>
              <button
                type="button"
                disabled={
                  busy ||
                  productQuery.isLoading ||
                  validationErrors.length > 0
                }
                onClick={() => void addItem()}
              >
                <Check size={18} />
                {t("tableOp.composer.add")}
              </button>
            </div>
          </div>
        )}
      </section>

      {cartOpen && (
        <button
          type="button"
          className="order-cart-mobile-backdrop"
          aria-label={t("tableOp.composer.closeSummaryAria")}
          onClick={() => setCartOpen(false)}
        />
      )}

      <aside className={cartOpen ? "order-cart is-mobile-open" : "order-cart"}>
        <header>
          <div>
            <span>{t("tableOp.composer.currentOrder")}</span>
            <strong>
              {t("tableOp.cart.items", { count: (order.items ?? []).length })}
            </strong>
          </div>
          <ShoppingBag size={20} />
          <button
            type="button"
            className="order-cart-close"
            onClick={() => setCartOpen(false)}
            aria-label={t("tableOp.composer.closeCartAria")}
          >
            <ChevronDown size={19} />
          </button>
        </header>

        <div className="order-cart-items">
          {(order.items ?? []).length === 0 && (
            <div className="order-composer-empty">
              {t("tableOp.composer.emptyCart")}
            </div>
          )}
          {(order.items ?? []).map((item) => (
            <article key={item.id}>
              <div>
                <strong>
                  {item.quantity}x{" "}
                  {item.product?.name ?? t("tableOp.comanda.productFallback")}
                </strong>
                <b>{formatMoney(item.unitPriceCents * item.quantity)}</b>
              </div>
              <ModifierSummary modifiers={item.modifiers ?? []} showPrices />
              {item.notes && (
                <p>{t("tableOp.cart.notes", { notes: item.notes })}</p>
              )}
            </article>
          ))}
        </div>

        <footer>
          <div>
            <span>{t("tableOp.cart.total")}</span>
            <strong>{formatMoney(getOrderTotal(order))}</strong>
          </div>
          <div className="order-cart-actions">
            <button
              type="button"
              className="order-cart-cancel"
              disabled={busy}
              onClick={() => void cancelCurrentOrder()}
            >
              <X size={16} />
              {t("tableOp.actions.cancel")}
            </button>
            <button
              type="button"
              disabled={busy || (order.items ?? []).length === 0}
              onClick={() => void sendCurrentOrder()}
            >
              <Send size={17} />
              {t("tableOp.composer.send")}
            </button>
          </div>
        </footer>
      </aside>

      {cartItemCount > 0 && (
        <div className="order-mobile-cart-bar">
          <button
            type="button"
            className="order-mobile-cart-summary"
            aria-expanded={cartOpen}
            onClick={() => setCartOpen(true)}
          >
            <ShoppingBag size={18} />
            <span>
              <strong>
                {t("tableOp.cart.items", { count: cartItemCount })}
              </strong>
              <small>{formatMoney(cartTotal)}</small>
            </span>
          </button>
          <button
            type="button"
            className="order-mobile-send"
            disabled={busy}
            onClick={() => void sendCurrentOrder()}
          >
            <Send size={18} />
            {t("tableOp.composer.sendShort")}
          </button>
        </div>
      )}

    </div>
  );
}

function productHasRequiredModifiers(product: Product) {
  return Boolean(
    product.modifierGroups?.some(
      ({ modifierGroup }) =>
        modifierGroup.isRequired || modifierGroup.minSelected > 0,
    ),
  );
}

function getOrderTotal(order: Order) {
  return (order.items ?? []).reduce(
    (total, item) =>
      total + (item.totalCents ?? item.unitPriceCents * item.quantity),
    0,
  );
}

function formatMoney(value: number) {
  return formatCurrency(value);
}
