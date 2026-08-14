import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Minus, Plus, Search, ShoppingBag, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "../../lib/remote-data-state";
import { formatCurrency } from "../../ui/formatters";
import {
  RemoteDataBoundary,
  useOnlineStatus,
} from "../remote-data/RemoteDataBoundary";
import "./sell.css";

/**
 * VENDER — a tela de quem atende em pe, no celular, sem mesa.
 *
 * POR QUE ELA EXISTE. O sistema nasceu dine-in: toda venda comecava por uma
 * mesa. Quem vende na rua, na feira ou num quiosque nao tem mesa nenhuma, e
 * pedir para essa pessoa navegar ate Pedidos, abrir um modal e escolher um
 * canal e pedir tres toques a mais em pe, com o cliente esperando.
 *
 * O backend ja aceitava venda sem mesa (`POST /orders/direct` com canal
 * COUNTER/TAKEAWAY, e `Order.tableSessionId` sempre foi opcional). O que
 * faltava era uma superficie que colocasse isso na frente. Esta tela nao
 * inventa regra de negocio: ela e um caminho curto para o mesmo endpoint.
 *
 * DESENHO PARA A RUA, nao para a mesa:
 * - alvo de toque grande, uma coluna, nada de hover como unica afordancia;
 * - o total fica FIXO na base, sempre visivel — e o numero que importa quando
 *   alguem esta com dinheiro na mao;
 * - nome do cliente e opcional e fica por ultimo: pedir cadastro antes de
 *   cobrar e o jeito mais rapido de perder a venda;
 * - o botao de registrar mostra o valor, para a pessoa conferir sem rolar.
 */
type CartLine = { productId: string; name: string; priceCents: number; quantity: number };

export function SellCenter({
  token,
  onRemoteStateChange,
}: {
  token: string | null;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [lastSale, setLastSale] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ["sell", "products"],
    enabled: Boolean(token),
    // `limit` NAO e aceito por /products (forbidNonWhitelisted devolve 400).
    queryFn: () => api.products(token as string, { isActive: true }),
    // Cadencia garantida < staleAfterMs (5min): W/2 impede o stale-refetch
    // permanente no balcao parado.
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  const products = useMemo(() => {
    const all = productsQuery.data ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return all;
    return all.filter((product) => product.name.toLowerCase().includes(term));
  }, [productsQuery.data, search]);
  const productsState = deriveRemoteDataState({
    signals: [productsQuery],
    hasData: productsQuery.data !== undefined,
    isEmpty:
      productsQuery.data !== undefined && productsQuery.data.length === 0,
    online,
    staleAfterMs: 5 * 60_000,
  });

  useEffect(() => {
    onRemoteStateChange?.(productsState, productsQuery.dataUpdatedAt);
  }, [
    onRemoteStateChange,
    productsQuery.dataUpdatedAt,
    productsState,
  ]);

  const totalCents = useMemo(
    () => lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0),
    [lines],
  );
  const itemCount = useMemo(
    () => lines.reduce((sum, line) => sum + line.quantity, 0),
    [lines],
  );

  const add = (productId: string, name: string, priceCents: number) => {
    setLastSale(null);
    setLines((current) => {
      const existing = current.find((line) => line.productId === productId);
      if (existing) {
        return current.map((line) =>
          line.productId === productId
            ? { ...line, quantity: line.quantity + 1 }
            : line,
        );
      }
      return [...current, { productId, name, priceCents, quantity: 1 }];
    });
  };

  const changeQuantity = (productId: string, delta: number) => {
    setLines((current) =>
      current
        .map((line) =>
          line.productId === productId
            ? { ...line, quantity: line.quantity + delta }
            : line,
        )
        .filter((line) => line.quantity > 0),
    );
  };

  const sale = useMutation({
    mutationFn: () =>
      api.createDirectOrder(token as string, {
        channel: "COUNTER",
        customerName: customerName.trim() || undefined,
        items: lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
        })),
      }),
    onSuccess: (result) => {
      // O comprovante fica na tela ate a proxima venda comecar: quem vende na
      // rua costuma precisar dizer o codigo em voz alta para o cliente.
      setLastSale(result.order.code ?? result.order.id.slice(0, 8));
      setLines([]);
      setCustomerName("");
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const canSell =
    lines.length > 0 &&
    !sale.isPending &&
    isRemoteAuthorityKnown(productsState);

  return (
    <RemoteDataBoundary
      state={productsState}
      updatedAt={productsQuery.dataUpdatedAt}
      surface="sell-products"
      onRetry={() => productsQuery.refetch()}
      blockInteractionWhenStale
    >
      <div className="sell-page">
      <header className="sell-head">
        <div>
          <p className="sell-eyebrow">{t("sell.eyebrow")}</p>
          <h1 className="sell-title">{t("sell.title")}</h1>
        </div>
        {lastSale && (
          <p className="sell-receipt" role="status">
            <Check size={16} aria-hidden="true" />
            {t("sell.registered", { code: lastSale })}
          </p>
        )}
      </header>

      <label className="sell-search">
        <Search size={18} aria-hidden="true" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("sell.searchPlaceholder")}
          aria-label={t("sell.searchPlaceholder")}
          type="search"
        />
      </label>

      {productsQuery.isLoading ? (
        <p className="sell-empty">{t("sell.loading")}</p>
      ) : products.length === 0 ? (
        <p className="sell-empty">{t("sell.noProducts")}</p>
      ) : (
        <ul className="sell-grid">
          {products.map((product) => (
            <li key={product.id}>
              <button
                type="button"
                className="sell-product"
                onClick={() => add(product.id, product.name, product.priceCents)}
              >
                <span className="sell-product-name">{product.name}</span>
                <span className="sell-product-price">
                  {formatCurrency(product.priceCents)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {lines.length > 0 && (
        <section className="sell-cart" aria-label={t("sell.cartAria")}>
          <ul>
            {lines.map((line) => (
              <li key={line.productId}>
                <span className="sell-cart-name">{line.name}</span>
                <span className="sell-cart-controls">
                  <button
                    type="button"
                    onClick={() => changeQuantity(line.productId, -1)}
                    aria-label={t("sell.decrease", { name: line.name })}
                  >
                    {line.quantity === 1 ? <Trash2 size={16} /> : <Minus size={16} />}
                  </button>
                  <b aria-live="polite">{line.quantity}</b>
                  <button
                    type="button"
                    onClick={() => changeQuantity(line.productId, 1)}
                    aria-label={t("sell.increase", { name: line.name })}
                  >
                    <Plus size={16} />
                  </button>
                </span>
                <span className="sell-cart-total">
                  {formatCurrency(line.priceCents * line.quantity)}
                </span>
              </li>
            ))}
          </ul>

          <label className="sell-customer">
            <span>{t("sell.customerOptional")}</span>
            <input
              value={customerName}
              onChange={(event) => setCustomerName(event.target.value)}
              placeholder={t("sell.customerPlaceholder")}
            />
          </label>
        </section>
      )}

      <footer className="sell-bar">
        <div className="sell-bar-total">
          <span>{t("sell.itemCount", { count: itemCount })}</span>
          <b>{formatCurrency(totalCents)}</b>
        </div>
        <button
          type="button"
          className="sell-confirm"
          disabled={!canSell}
          onClick={() => sale.mutate()}
        >
          <ShoppingBag size={18} aria-hidden="true" />
          {sale.isPending ? t("sell.registering") : t("sell.register")}
        </button>
      </footer>

      {sale.isError && (
        <p className="sell-error" role="alert">
          {sale.error instanceof Error ? sale.error.message : t("sell.failed")}
        </p>
      )}
      </div>
    </RemoteDataBoundary>
  );
}
