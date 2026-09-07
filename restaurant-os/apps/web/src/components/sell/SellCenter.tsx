import { operatorErrorMessage } from "../../lib/operator-error";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Minus, Plus, Search, ShoppingBag, Trash2 } from "lucide-react";
import { api, type Product } from "../../lib/api";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "../../lib/remote-data-state";
import { formatCurrency } from "../../ui/formatters";
import { emberPointerDown } from "../../ui/press-ember";
import { flyTo } from "../../ui/fly-to";
import { Button, type ButtonActionState } from "../../ui/components/Button";
import { RollingNumber } from "../../ui/components/RollingNumber";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  addCartLine,
  cartItemCount,
  cartToDirectItems,
  cartTotalCents,
  changeCartQuantity,
  productIsSellable,
  productNeedsChoice,
  removeCartLine,
  type DirectCartEntry,
  type DirectCartLine,
} from "../orders/direct-cart";
import { ProductChoiceDialog } from "../modifiers/ProductChoiceDialog";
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
 *
 * COMPLEMENTO E PARTE DA VENDA, nao um extra do salao. Produto com grupo
 * obrigatorio ("Ponto da carne") entrava na sacola e o registro devolvia 400 em
 * toda tentativa, porque nao havia onde escolher: o balcao nao vendia o
 * hamburguer da casa por este caminho. O toque agora abre o seletor quando o
 * produto tem grupo vinculado, e a sacola passou a ser uma lista de LINHAS —
 * dois pontos de carne diferentes sao duas linhas com precos diferentes.
 */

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
  const [lines, setLines] = useState<DirectCartLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [lastSale, setLastSale] = useState<string | null>(null);
  /** Produto aguardando escolha de complemento. `null` = nenhum dialogo. */
  const [choosing, setChoosing] = useState<Product | null>(null);
  const submitting = useRef(false);
  // Alvo do voo do item: o total na barra fixa, que e o que rola em seguida.
  const totalRef = useRef<HTMLDivElement | null>(null);
  // "Registrar venda" confirma com o risco verde por 1,4 s (Movimento Brasa).
  const [justRegistered, setJustRegistered] = useState(false);
  useEffect(() => {
    if (!justRegistered) return;
    const timer = window.setTimeout(() => setJustRegistered(false), 1400);
    return () => window.clearTimeout(timer);
  }, [justRegistered]);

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
    const all = (productsQuery.data ?? []).filter(productIsSellable);
    const term = search.trim().toLowerCase();
    if (!term) return all;
    return all.filter((product) => product.name.toLowerCase().includes(term));
  }, [productsQuery.data, search]);
  const sellableProductIds = useMemo(
    () =>
      new Set(
        (productsQuery.data ?? [])
          .filter(productIsSellable)
          .map((product) => product.id),
      ),
    [productsQuery.data],
  );
  const unavailableLines = lines.filter(
    (line) => !sellableProductIds.has(line.productId),
  );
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

  const totalCents = useMemo(() => cartTotalCents(lines), [lines]);
  const itemCount = useMemo(() => cartItemCount(lines), [lines]);
  // Quantidade por produto para o selo no ladrilho (duas linhas do mesmo
  // produto com escolhas diferentes somam no mesmo selo).
  const quantityByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of lines) {
      map.set(line.productId, (map.get(line.productId) ?? 0) + line.quantity);
    }
    return map;
  }, [lines]);

  /**
   * Um toque no produto. Com grupo vinculado, abre o seletor; sem grupo, soma
   * direto — pedir confirmacao para uma agua seria um toque a mais em pe.
   */
  const pick = (product: Product, origin?: HTMLElement) => {
    if (submitting.current || !sellableProductIds.has(product.id)) return;
    setLastSale(null);
    if (productNeedsChoice(product)) {
      setChoosing(product);
      return;
    }
    flyTo(origin ?? null, totalRef.current);
    setLines((current) =>
      addCartLine(current, {
        productId: product.id,
        name: product.name,
        unitPriceCents: product.priceCents,
      }),
    );
  };

  const addChosen = (entry: DirectCartEntry) => {
    if (submitting.current || !sellableProductIds.has(entry.productId)) return;
    setChoosing(null);
    setLines((current) => addCartLine(current, entry));
  };

  const changeQuantity = (lineId: string, delta: number) => {
    if (submitting.current) return;
    const line = lines.find((entry) => entry.id === lineId);
    if (delta > 0 && (!line || !sellableProductIds.has(line.productId))) return;
    setLines((current) => changeCartQuantity(current, lineId, delta));
  };

  const sale = useMutation({
    mutationFn: (draft: { customerName: string; lines: DirectCartLine[] }) =>
      api.createDirectOrder(token as string, {
        channel: "COUNTER",
        customerName: draft.customerName.trim() || undefined,
        items: cartToDirectItems(draft.lines),
      }),
    onSuccess: (result) => {
      // O comprovante fica na tela ate a proxima venda comecar: quem vende na
      // rua costuma precisar dizer o codigo em voz alta para o cliente.
      setLastSale(result.order.code ?? result.order.id.slice(0, 8));
      setJustRegistered(true);
      setLines([]);
      setCustomerName("");
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onSettled: () => {
      submitting.current = false;
    },
  });

  const canSell =
    lines.length > 0 &&
    unavailableLines.length === 0 &&
    choosing === null &&
    Boolean(token) &&
    !sale.isPending &&
    isRemoteAuthorityKnown(productsState);

  const confirmState: ButtonActionState = sale.isPending
    ? "loading"
    : justRegistered
      ? "success"
      : "idle";

  const registerSale = () => {
    if (!canSell || submitting.current) return;
    // Trava tambem os callbacks antes do proximo render. O snapshot enviado
    // continua sendo a unica sacola editavel ate o pedido terminar.
    submitting.current = true;
    sale.mutate({ customerName, lines });
  };

  return (
    <RemoteDataBoundary
      state={productsState}
      updatedAt={productsQuery.dataUpdatedAt}
      surface="sell-products"
      onRetry={() => productsQuery.refetch()}
      blockInteractionWhenStale
    >
      <div className="sell-page ros-cascade" aria-busy={sale.isPending}>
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
        <ul className="sell-grid ros-cascade">
          {products.map((product) => (
            <li key={product.id}>
              <button
                type="button"
                className={`sell-product${quantityByProduct.has(product.id) ? " in-cart" : ""}`}
                disabled={sale.isPending}
                onPointerDown={emberPointerDown}
                onClick={(event) => pick(product, event.currentTarget)}
              >
                {/* Selo de quantidade: salta ao entrar; decorativo, porque a
                    sacola abaixo ja diz a quantidade em texto. */}
                {quantityByProduct.has(product.id) && (
                  <span className="sell-product-qty" aria-hidden="true">
                    {quantityByProduct.get(product.id)}
                  </span>
                )}
                <span className="sell-product-name">{product.name}</span>
                <span className="sell-product-price">
                  {formatCurrency(product.priceCents)}
                </span>
                {/* Avisa ANTES do toque que este item pede escolha: quem esta
                    com o cliente na frente decide por onde comecar. */}
                {productNeedsChoice(product) && (
                  <span className="sell-product-choice">
                    {t("sell.needsChoice")}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {lines.length > 0 && (
        <section className="sell-cart" aria-label={t("sell.cartAria")}>
          <ul>
            {lines.map((line) => (
              <li key={line.id}>
                <span className="sell-cart-name">
                  {line.name}
                  {/* Duas linhas do mesmo produto so se distinguem pela
                      escolha: sem esta frase o operador nao sabe qual e qual. */}
                  {line.modifierSummary && (
                    <small className="sell-cart-choice">
                      {line.modifierSummary}
                    </small>
                  )}
                  {!sellableProductIds.has(line.productId) && (
                    <small className="sell-error" role="alert">
                      {t("sell.unavailableCart", { name: line.name })}
                    </small>
                  )}
                </span>
                <span className="sell-cart-controls">
                  <button
                    type="button"
                    disabled={sale.isPending}
                    onClick={() => {
                      if (submitting.current) return;
                      if (!sellableProductIds.has(line.productId)) {
                        setLines((current) => removeCartLine(current, line.id));
                      } else {
                        changeQuantity(line.id, -1);
                      }
                    }}
                    aria-label={t(
                      sellableProductIds.has(line.productId)
                        ? "sell.decrease"
                        : "sell.remove",
                      { name: line.name },
                    )}
                  >
                    {line.quantity === 1 || !sellableProductIds.has(line.productId) ? <Trash2 size={16} /> : <Minus size={16} />}
                  </button>
                  <b aria-live="polite">{line.quantity}</b>
                  <button
                    type="button"
                    disabled={
                      sale.isPending || !sellableProductIds.has(line.productId)
                    }
                    onClick={() => changeQuantity(line.id, 1)}
                    aria-label={t("sell.increase", { name: line.name })}
                  >
                    <Plus size={16} />
                  </button>
                </span>
                <span className="sell-cart-total">
                  {formatCurrency(line.unitPriceCents * line.quantity)}
                </span>
              </li>
            ))}
          </ul>

          <label className="sell-customer">
            <span>{t("sell.customerOptional")}</span>
            <input
              value={customerName}
              disabled={sale.isPending}
              onChange={(event) => {
                if (!submitting.current) setCustomerName(event.target.value);
              }}
              placeholder={t("sell.customerPlaceholder")}
            />
          </label>
        </section>
      )}

      <footer className="sell-bar">
        <div className="sell-bar-total" ref={totalRef}>
          <span>{t("sell.itemCount", { count: itemCount })}</span>
          <b>
            <RollingNumber value={formatCurrency(totalCents)} />
          </b>
        </div>
        <Button
          variant="primary"
          size="lg"
          className="sell-confirm"
          state={confirmState}
          // Enquanto confirma (success) a sacola ja esvaziou e `canSell` e
          // falso; o botao nao pode apagar no meio do risco verde.
          disabled={!canSell && confirmState === "idle"}
          onClick={registerSale}
          iconLeft={<ShoppingBag size={18} aria-hidden="true" />}
        >
          {sale.isPending ? t("sell.registering") : t("sell.register")}
        </Button>
      </footer>

      {sale.isError && (
        <p className="sell-error" role="alert">
          {operatorErrorMessage(sale.error, t, t("sell.failed"))}
        </p>
      )}

      {choosing && token && !sale.isPending && (
        <ProductChoiceDialog
          token={token}
          product={choosing}
          onClose={() => setChoosing(null)}
          onConfirm={addChosen}
        />
      )}
      </div>
    </RemoteDataBoundary>
  );
}
