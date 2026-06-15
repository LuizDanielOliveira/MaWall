import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { api, ApiError, type Product, type ProductModifierGroup } from "../../lib/api";
import { ModifierSheet, type ChosenModifier } from "../components/ModifierSheet";
import { money, openSessionOf, useSessionDetail, useWaiterTables } from "../waiter-data";

export function WaiterOrder() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const queryClient = useQueryClient();

  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((t) => t.id === tableId);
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

  const refreshOrder = () =>
    queryClient.invalidateQueries({ queryKey: ["table-session-detail"] });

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
      setError(null);
      setPending(null);
      void refreshOrder();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError ? err.message : "Não foi possível adicionar.",
      ),
  });

  // Toca no produto: se tiver grupos de modificador, abre o seletor; senão, 1 toque.
  async function onTapProduct(product: Product) {
    setError(null);
    setTappedId(product.id);
    try {
      const groups = (
        await api.productModifierGroups(token ?? "", product.id)
      )
        .filter((g) => g.modifierGroup.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      if (groups.length === 0) {
        addItem.mutate({ productId: product.id });
      } else {
        setPending({ product, groups });
      }
    } catch {
      // sem grupos acessíveis → tenta adicionar direto
      addItem.mutate({ productId: product.id });
    } finally {
      setTappedId(null);
    }
  }

  const sendOrder = useMutation({
    mutationFn: () => api.sendOrder(token ?? "", draftOrder!.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
      void refreshOrder();
      navigate(`/tables/${tableId}`);
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.message : "Falha ao enviar."),
  });

  const items = draftOrder?.items ?? [];
  const cartCount = items.reduce((s, i) => s + i.quantity, 0);
  const cartTotal = items.reduce(
    (s, i) => s + (i.totalCents ?? i.unitPriceCents * i.quantity),
    0,
  );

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
          <strong>Novo pedido</strong>
        </div>
        <div className="wt-empty">Abra a mesa antes de lançar pedidos.</div>
      </div>
    );
  }

  return (
    <div className="wt-page wt-page-cart">
      <div className="wt-backbar">
        <button className="wt-iconbtn" onClick={() => navigate(`/tables/${tableId}`)}>
          <ArrowLeft size={20} />
        </button>
        <strong>Mesa {table?.code} · Pedido</strong>
      </div>

      <div className="wt-search">
        <Search size={18} />
        <input
          inputMode="search"
          placeholder="Buscar produto..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="wt-chips">
        <button
          className={`wt-chip ${categoryId === null ? "is-active" : ""}`}
          onClick={() => setCategoryId(null)}
        >
          Todas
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
      {isLoading && <div className="wt-empty">Carregando cardápio...</div>}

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
            <strong>
              {cartCount} {cartCount === 1 ? "item" : "itens"}
            </strong>
            <span>{money(cartTotal)}</span>
          </div>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={sendOrder.isPending}
            onClick={() => sendOrder.mutate()}
          >
            {sendOrder.isPending ? "Enviando..." : "Enviar para preparo"}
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
