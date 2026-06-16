import { useQuery } from "@tanstack/react-query";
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
import { api, type Order, type Product } from "../../lib/api";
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
  const [notice, setNotice] = useState<string | null>(null);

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
  const modifiersTotal = getSelectedModifiersTotal(modifierGroups, selections);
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

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function showAddedNotice() {
    setNotice("Item adicionado");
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
            <span>Cardápio</span>
            <strong>
              {isCustomizing ? "Personalize o item" : "Escolha um produto"}
            </strong>
          </div>
          {isCustomizing && (
            <button
              type="button"
              className="order-header-icon-button"
              onClick={() => setSelectedProductId(null)}
              title="Voltar ao cardápio"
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
              Cancelar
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
                placeholder="Buscar item"
              />
            </label>

            <div className="order-category-tabs">
              <button
                type="button"
                className={categoryId === "ALL" ? "is-active" : ""}
                onClick={() => setCategoryId("ALL")}
              >
                Todos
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
                  Nenhum produto encontrado.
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
                            ? "Escolha obrigatória"
                            : product.category?.name ?? "Sem categoria"}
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
                        aria-label={`Personalizar ${product.name}`}
                        title="Personalizar item"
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
          <div className="order-composer-empty">Carregando opções...</div>
        ) : productQuery.isError || !selectedProduct ? (
          <div className="order-product-error" role="alert">
            <strong>Não foi possível carregar este produto.</strong>
            <span>Tente novamente ou volte para escolher outro item.</span>
            <div>
              <button type="button" onClick={() => void productQuery.refetch()}>
                Tentar novamente
              </button>
              <button type="button" onClick={() => setSelectedProductId(null)}>
                Voltar
              </button>
            </div>
          </div>
        ) : (
          <div className="order-customizer">
            <div className="order-selected-product">
              <div>
                <span>{selectedProduct.category?.name ?? "Produto"}</span>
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
                <span>Quantidade</span>
                <div>
                  <button
                    type="button"
                    disabled={quantity <= 1}
                    onClick={() =>
                      setQuantity((current) => Math.max(1, current - 1))
                    }
                    title="Diminuir quantidade"
                  >
                    <Minus size={16} />
                  </button>
                  <strong>{quantity}</strong>
                  <button
                    type="button"
                    onClick={() =>
                      setQuantity((current) => Math.min(99, current + 1))
                    }
                    title="Aumentar quantidade"
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>

              <label>
                Observação
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Ex.: cortar ao meio"
                />
              </label>
            </div>

            <div className="order-price-summary">
              <span>
                Base <b>{formatMoney(selectedProduct.priceCents)}</b>
              </span>
              <span>
                Adicionais <b>{formatMoney(modifiersTotal)}</b>
              </span>
              <span>
                Unitário <b>{formatMoney(finalUnitPrice)}</b>
              </span>
              <strong>
                Subtotal <b>{formatMoney(estimatedSubtotal)}</b>
              </strong>
            </div>

            {validationErrors.length > 0 && (
              <p className="order-required-hint">
                Selecione as opções obrigatórias para adicionar.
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
              Adicionar ao pedido
            </button>

            <div className="order-customizer-mobile-action">
              <div>
                <span>Subtotal</span>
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
                Adicionar
              </button>
            </div>
          </div>
        )}
      </section>

      {cartOpen && (
        <button
          type="button"
          className="order-cart-mobile-backdrop"
          aria-label="Fechar resumo do pedido"
          onClick={() => setCartOpen(false)}
        />
      )}

      <aside className={cartOpen ? "order-cart is-mobile-open" : "order-cart"}>
        <header>
          <div>
            <span>Pedido atual</span>
            <strong>{(order.items ?? []).length} item(ns)</strong>
          </div>
          <ShoppingBag size={20} />
          <button
            type="button"
            className="order-cart-close"
            onClick={() => setCartOpen(false)}
            aria-label="Fechar carrinho"
          >
            <ChevronDown size={19} />
          </button>
        </header>

        <div className="order-cart-items">
          {(order.items ?? []).length === 0 && (
            <div className="order-composer-empty">
              Selecione os produtos para montar o pedido.
            </div>
          )}
          {(order.items ?? []).map((item) => (
            <article key={item.id}>
              <div>
                <strong>
                  {item.quantity}x {item.product?.name ?? "Produto"}
                </strong>
                <b>{formatMoney(item.unitPriceCents * item.quantity)}</b>
              </div>
              <ModifierSummary modifiers={item.modifiers ?? []} showPrices />
              {item.notes && <p>Obs: {item.notes}</p>}
            </article>
          ))}
        </div>

        <footer>
          <div>
            <span>Total do pedido</span>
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
              Cancelar
            </button>
            <button
              type="button"
              disabled={busy || (order.items ?? []).length === 0}
              onClick={() => void sendCurrentOrder()}
            >
              <Send size={17} />
              Enviar preparo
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
                {cartItemCount} {cartItemCount === 1 ? "item" : "itens"}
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
            Enviar
          </button>
        </div>
      )}

      {notice && (
        <div className="order-mobile-toast" role="status">
          <Check size={17} />
          {notice}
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
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value / 100);
}
