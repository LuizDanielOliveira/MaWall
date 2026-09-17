import { operatorErrorMessage } from "../../lib/operator-error";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Minus, Plus, Search, ShoppingBag, Trash2 } from "lucide-react";
import { api, type Category, type Product } from "../../lib/api";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "../../lib/remote-data-state";
import { formatCurrency } from "../../ui/formatters";
import { emberPointerDown } from "../../ui/press-ember";
import { flyTo } from "../../ui/fly-to";
import { Button, type ButtonActionState } from "../../ui/components/Button";
import { RollingNumber } from "../../ui/components/RollingNumber";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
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
import {
  clearSellDraftIdempotencyKey,
  newSellDraftId,
  sellDraftIdempotencyKey,
} from "./sell-draft.js";
import "./sell.css";

/** Chave do chip "Sem categoria": produto sem categoryId agrupa aqui. */
const UNCATEGORIZED = "__uncategorized__";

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
  /*
   * A identidade do rascunho em curso. Ela so roda quando a venda CONFIRMA
   * (ver `onSuccess`): se rodasse ao falhar, a retentativa criaria um pedido
   * novo em vez de receber o anterior — que e exatamente o defeito que este
   * campo existe para fechar.
   */
  const draftIdRef = useRef(newSellDraftId());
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

  /*
   * CATEGORIAS COMO FILTRO DE UM TOQUE. Quem atende em pe nao digita: com
   * quarenta produtos a busca por texto era o unico caminho. As categorias
   * vem do mesmo cadastro do cardapio; sem categoria cadastrada, nenhum chip
   * aparece e a tela fica como era. A consulta e a mesma chave do cardapio
   * (["categories"]), entao o cache e compartilhado.
   */
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    enabled: Boolean(token),
    queryFn: () => api.categories(token as string),
    staleTime: 5 * 60_000,
  });
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const sellable = useMemo(
    () => (productsQuery.data ?? []).filter(productIsSellable),
    [productsQuery.data],
  );
  const categoryChips = useMemo(() => {
    const counts = new Map<string | null, number>();
    for (const product of sellable) {
      const key = product.categoryId ?? null;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const named = (categoriesQuery.data ?? [])
      .filter((category: Category) => counts.has(category.id))
      .sort((a: Category, b: Category) => a.sortOrder - b.sortOrder)
      .map((category: Category) => ({
        id: category.id as string | null,
        name: category.name,
        count: counts.get(category.id) ?? 0,
      }));
    if (counts.has(null) && named.length > 0) {
      named.push({ id: UNCATEGORIZED, name: "", count: counts.get(null) ?? 0 });
    }
    return named;
  }, [sellable, categoriesQuery.data]);
  const categoryNames = useMemo(
    () =>
      new Map(
        (categoriesQuery.data ?? []).map((category: Category) => [
          category.id,
          category.name,
        ]),
      ),
    [categoriesQuery.data],
  );
  // "Todos" e o estado inicial; um chip selecionado que sumiu do cardapio
  // volta para "Todos" em vez de deixar a grade vazia sem explicacao.
  const activeCategory =
    categoryId !== null && !categoryChips.some((chip) => chip.id === categoryId)
      ? null
      : categoryId;

  const products = useMemo(() => {
    const scoped =
      activeCategory === null
        ? sellable
        : sellable.filter(
            (product) =>
              (product.categoryId ?? UNCATEGORIZED) === activeCategory,
          );
    const term = search.trim().toLowerCase();
    if (!term) return scoped;
    return scoped.filter((product) =>
      product.name.toLowerCase().includes(term),
    );
  }, [sellable, activeCategory, search]);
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
  }, [onRemoteStateChange, productsQuery.dataUpdatedAt, productsState]);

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

  const clearCart = () => {
    if (submitting.current) return;
    setLines([]);
  };

  const changeQuantity = (lineId: string, delta: number) => {
    if (submitting.current) return;
    const line = lines.find((entry) => entry.id === lineId);
    if (delta > 0 && (!line || !sellableProductIds.has(line.productId))) return;
    setLines((current) => changeCartQuantity(current, lineId, delta));
  };

  const sale = useMutation({
    mutationFn: async (draft: {
      customerName: string;
      lines: DirectCartLine[];
    }) => {
      /*
       * A CHAVE E DO RASCUNHO, NAO DA TENTATIVA.
       *
       * Antes disto, `api.createDirectOrder` nao mandava chave e `apiFetch`
       * carimbava um UUID novo a cada chamada. O servidor exige idempotencia
       * nesta rota e deduplica por (escopo, chave) mais a impressao digital do
       * corpo — mas com chave nova nao ha o que deduplicar. O toque duplo ja
       * estava coberto pela trava sincrona abaixo; o furo era a RESPOSTA
       * PERDIDA: o tempo limite de comando e 25 s, o pedido pode ter sido
       * gravado, o botao reabre e o operador toca de novo. Duas contas, com o
       * cliente na frente.
       *
       * `draftIdRef` roda so quando a venda CONFIRMA, entao "mais um cafe" e
       * uma venda nova, e nao um replay silencioso da anterior.
       */
      const items = cartToDirectItems(draft.lines);
      const identity = {
        draftId: draftIdRef.current,
        customerName: draft.customerName,
        items,
      };
      const idempotencyKey = await sellDraftIdempotencyKey(identity);
      const result = await api.createDirectOrder(
        token as string,
        {
          channel: "COUNTER",
          customerName: draft.customerName.trim() || undefined,
          items,
        },
        { idempotencyKey },
      );
      return { result, identity, idempotencyKey };
    },
    onSuccess: async ({ result, identity, idempotencyKey }) => {
      /*
       * So aqui a chave pode sair: enquanto a resposta nao voltou, e ela que
       * faz a retentativa receber o pedido anterior em vez de criar outro.
       */
      await clearSellDraftIdempotencyKey(identity, idempotencyKey);
      draftIdRef.current = newSellDraftId();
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
      {/*
        BALCAO DE DUAS METADES (07/09/2026). A tela nasceu para o celular na
        rua e estava sendo usada num monitor: uma fileira de ladrilhos pequenos
        e 80 % de vazio, com a sacola invisivel ate o primeiro toque. A partir
        de 1024px o catalogo fica a esquerda e a sacola a direita, fixa, com o
        total e o botao no proprio rodape dela; abaixo disso a coluna e uma so,
        a sacola volta para baixo da grade e a barra fixa do total continua
        (com a regra dos 760px que impede a navegacao de cobrir o botao).
        A barra de cima do aplicativo e dona do H1, entao esta tela nao repete
        titulo nenhum.
      */}
      <div className="sell-page ros-cascade" aria-busy={sale.isPending}>
        <div className="sell-catalog">
          <div className="sell-toolbar">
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
            {lastSale && (
              <p className="sell-receipt" role="status">
                <Check size={16} aria-hidden="true" />
                {t("sell.registered", { code: lastSale })}
              </p>
            )}
          </div>

          {categoryChips.length > 0 && (
            <div
              className="sell-categories"
              role="group"
              aria-label={t("sell.categoriesAria")}
            >
              <button
                type="button"
                aria-pressed={activeCategory === null}
                onClick={() => setCategoryId(null)}
              >
                {t("sell.allCategories")}
                <span>{sellable.length}</span>
              </button>
              {categoryChips.map((chip) => (
                <button
                  key={chip.id ?? UNCATEGORIZED}
                  type="button"
                  aria-pressed={activeCategory === chip.id}
                  onClick={() => setCategoryId(chip.id)}
                >
                  {chip.id === UNCATEGORIZED
                    ? t("sell.uncategorized")
                    : chip.name}
                  <span>{chip.count}</span>
                </button>
              ))}
            </div>
          )}

          {productsQuery.isLoading ? (
            <p className="sell-empty">{t("sell.loading")}</p>
          ) : sellable.length === 0 ? (
            <p className="sell-empty">{t("sell.noProducts")}</p>
          ) : products.length === 0 ? (
            <p className="sell-empty">{t("sell.noProductsInCategory")}</p>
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
                        sacola ao lado ja diz a quantidade em texto. */}
                    {quantityByProduct.has(product.id) && (
                      <span className="sell-product-qty" aria-hidden="true">
                        {quantityByProduct.get(product.id)}
                      </span>
                    )}
                    <span className="sell-product-name">{product.name}</span>
                    <span className="sell-product-foot">
                      <span className="sell-product-price">
                        {formatCurrency(product.priceCents)}
                      </span>
                      {/* Avisa ANTES do toque que este item pede escolha: quem
                          esta com o cliente na frente decide por onde comecar.
                          Sem escolha, a categoria vira a legenda do ladrilho. */}
                      {productNeedsChoice(product) ? (
                        <span className="sell-product-choice">
                          {t("sell.needsChoice")}
                        </span>
                      ) : product.categoryId &&
                        categoryNames.has(product.categoryId) ? (
                        <span className="sell-product-cat">
                          {categoryNames.get(product.categoryId)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside className="sell-cart-panel" aria-label={t("sell.cart")}>
          <header className="sell-cart-head">
            <strong>{t("sell.cart")}</strong>
            <span>{t("sell.itemCount", { count: itemCount })}</span>
            {lines.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={sale.isPending}
                onClick={clearCart}
              >
                {t("sell.clearCart")}
              </Button>
            )}
          </header>

          {/* A sacola vazia nao e uma sacola: o bloco `.sell-cart` so existe
              com linhas dentro, e o teste de comportamento se apoia nisso para
              saber que a venda terminou. */}
          {lines.length === 0 ? (
            <p className="sell-cart-empty">
              <ShoppingBag size={22} aria-hidden="true" />
              {t("sell.cartEmpty")}
            </p>
          ) : (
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
                      <small className="sell-cart-each">
                        {t("sell.each", {
                          price: formatCurrency(line.unitPriceCents),
                        })}
                      </small>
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
                            setLines((current) =>
                              removeCartLine(current, line.id),
                            );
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
                        {line.quantity === 1 ||
                        !sellableProductIds.has(line.productId) ? (
                          <Trash2 size={16} />
                        ) : (
                          <Minus size={16} />
                        )}
                      </button>
                      <b aria-live="polite">{line.quantity}</b>
                      <button
                        type="button"
                        disabled={
                          sale.isPending ||
                          !sellableProductIds.has(line.productId)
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
                    if (!submitting.current)
                      setCustomerName(event.target.value);
                  }}
                  placeholder={t("sell.customerPlaceholder")}
                />
              </label>
            </section>
          )}

          <footer className="sell-bar">
            <div className="sell-bar-total" ref={totalRef}>
              <span>{t("sell.total")}</span>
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
        </aside>

        {sale.isError && (
          <p className="sell-error sell-error-global" role="alert">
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
