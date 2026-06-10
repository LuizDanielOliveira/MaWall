import { useQuery } from "@tanstack/react-query";
import {
  Check,
  ChevronLeft,
  Minus,
  Plus,
  Search,
  Send,
  ShoppingBag,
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
  );
  const validationErrors = modifierGroups
    .map((group) => getModifierSelectionError(group, selections))
    .filter(Boolean);
  const modifiersTotal = getSelectedModifiersTotal(modifierGroups, selections);
  const finalUnitPrice = (selectedProduct?.priceCents ?? 0) + modifiersTotal;
  const estimatedSubtotal = finalUnitPrice * quantity;

  useEffect(() => {
    setQuantity(1);
    setNotes("");
    setSelections([]);
    setTouched(false);
  }, [selectedProductId]);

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
    }
  }

  return (
    <div className="order-composer">
      <section className="order-catalog">
        <header>
          <div>
            <span>Cardápio</span>
            <strong>
              {selectedProduct ? "Personalize o item" : "Escolha um produto"}
            </strong>
          </div>
          {selectedProduct && (
            <button
              type="button"
              onClick={() => setSelectedProductId(null)}
              title="Voltar ao cardápio"
            >
              <ChevronLeft size={17} />
            </button>
          )}
        </header>

        {!selectedProduct ? (
          <>
            <label className="order-product-search">
              <Search size={16} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar no cardápio"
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
              {filteredProducts.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => setSelectedProductId(product.id)}
                >
                  <span>
                    <strong>{product.name}</strong>
                    <small>{product.category?.name ?? "Sem categoria"}</small>
                  </span>
                  <b>{formatMoney(product.priceCents)}</b>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="order-customizer">
            <div className="order-selected-product">
              <div>
                <span>{selectedProduct.category?.name ?? "Produto"}</span>
                <strong>{selectedProduct.name}</strong>
              </div>
              <b>{formatMoney(selectedProduct.priceCents)}</b>
            </div>

            {productQuery.isLoading ? (
              <div className="order-composer-empty">Carregando opções...</div>
            ) : (
              <ModifierSelector
                groups={modifierGroups}
                selections={selections}
                touched={touched}
                onChange={setSelections}
              />
            )}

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

            <button
              type="button"
              className="order-add-button"
              disabled={busy || productQuery.isLoading}
              onClick={() => void addItem()}
            >
              <Check size={17} />
              Adicionar ao pedido
            </button>
          </div>
        )}
      </section>

      <aside className="order-cart">
        <header>
          <div>
            <span>Pedido atual</span>
            <strong>{(order.items ?? []).length} item(ns)</strong>
          </div>
          <ShoppingBag size={20} />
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
          <button
            type="button"
            disabled={busy || (order.items ?? []).length === 0}
            onClick={() => void onSend()}
          >
            <Send size={17} />
            Enviar para preparo
          </button>
        </footer>
      </aside>
    </div>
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
