import { realBrandId, useBrandLens } from "../../lib/brand-lens";
import { productInBrand } from "../../lib/brand-lens-scope";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { operatorErrorMessage } from "../../lib/operator-error";
import { invalidateDeliveryQueries } from "../../realtime/delivery-query-invalidation";
import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  X,
  Plus,
  Minus,
  Bike,
  Loader2,
  Search,
  AlertTriangle,
} from "lucide-react";
import { api, type Product } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { DialogPresence } from "../../ui/dialog-presence";
import { applyPressOrigin } from "../../ui/press-origin";
import { formatCurrency } from "../../ui/formatters";
import { ProductChoiceDialog } from "../modifiers/ProductChoiceDialog";
import {
  addCartLine,
  cartItemCount,
  cartQuantityOfProduct,
  cartToDirectItems,
  cartTotalCents,
  changeCartQuantity,
  productNeedsChoice,
  removeCartLine,
  type DirectCartEntry,
  type DirectCartLine,
} from "../orders/direct-cart";
import { AddressPicker, type ChosenAddress } from "./AddressPicker";
import "../orders/new-order-intake.css";
import { withOrderEditLocale } from "../orders/order-edit-locale";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import {
  EMPTY_PAYMENT,
  panelChangeLimit,
  paymentBody,
  paymentIssue,
  type PaymentDraft,
} from "../orders/payment-choice";
import "./new-delivery-v2.css";

// Sugestao de cliente salvo SOB DEMANDA: esta rota mora a centimos do teto de
// bytes, e a caixa so precisa existir depois que o operador digita.
const CustomerSuggestBox = lazy(
  withOrderEditLocale(() => import("../orders/CustomerSuggestBox")),
);
// A forma de pagamento, sob demanda com o texto dela (o mesmo do balcao).
const PaymentIntentField = lazy(
  withOrderEditLocale(() => import("../orders/PaymentIntentField")),
);

/**
 * "Nova entrega" (a partir de Pedidos): o cliente quer pedir para entrega. O
 * operador escolhe PRODUTOS REAIS do cardapio (total calculado do preco real),
 * informa nome/telefone e ESCOLHE o endereco numa busca com mapa ao lado
 * (`AddressPicker`) — em vez de digitar um texto e torcer para o geocoder
 * acertar, que e o que fazia o pedido morrer em "fora do raio de entrega".
 * A entrega nasce PENDING e aparece na hora no board de Rotas & Entregas.
 */
export function NewDeliveryModal({
  token,
  onClose,
}: {
  token: string;
  onClose: (created?: boolean) => void;
}) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState<ChosenAddress | null>(null);
  const [search, setSearch] = useState("");
  /**
   * A sacola e uma lista de LINHAS, nao um mapa produto -> quantidade — a
   * mesma sacola da venda de balcao (`NewOrderIntakeModal`). Enquanto era
   * mapa, complemento nao cabia, e o produto com grupo obrigatorio ("Ponto da
   * carne") entrava na entrega e o `POST /delivery` devolvia 400 em toda
   * tentativa, sem lugar nenhum na tela para escolher (achado da simulacao
   * das 3 marcas, 05/11/2026).
   */
  const [lines, setLines] = useState<DirectCartLine[]>([]);
  const [choosing, setChoosing] = useState<Product | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  // Cliente salvo: o campo mexido por ultimo procura; o escolhido semeia a
  // busca de endereco com o ultimo endereco confirmado (a taxa e recalculada).
  const [suggestTerm, setSuggestTerm] = useState("");
  const [addressSeed, setAddressSeed] = useState<{
    key: number;
    query: string;
  } | null>(null);
  useDialogLifecycle(dialogRef, () => onClose());
  // ORIGEM (Movimento Brasa): antes do primeiro quadro, o dialogo descobre
  // onde foi o toque que o abriu e escala a partir dali (a folha le
  // `--ros-origin-x/y`; sem toque recente, nasce do centro).
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);

  const productsQuery = useQuery({
    queryKey: ["products", "delivery-picker"],
    queryFn: () => api.products(token, { isActive: true }),
    enabled: Boolean(token),
  });
  // Dentro de uma marca, o pedido e dela e so oferece o cardapio dela.
  const { activeBrandId } = useBrandLens();
  const products = useMemo(
    () =>
      (productsQuery.data ?? []).filter(
        (p) => p.isActive && productInBrand(p, activeBrandId),
      ),
    [activeBrandId, productsQuery.data],
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? products.filter((p) => p.name.toLowerCase().includes(q))
      : products;
  }, [products, search]);

  const total = cartTotalCents(lines);
  const itemCount = cartItemCount(lines);
  /**
   * COMO O CLIENTE VAI PAGAR NA PORTA (07/11/2026). Obrigatorio na entrega:
   * sem ele a comanda e a via do entregador diziam "Confirmar com a loja", e o
   * entregador saia sem saber se levava troco ou maquininha.
   */
  const [payment, setPayment] = useState<PaymentDraft>(EMPTY_PAYMENT);
  const { settings } = useBranchSettingsContext();
  const maxChangeCents = panelChangeLimit(settings, "delivery");
  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );
  /**
   * Linhas com controle proprio na lista: as configuradas E as de produto com
   * grupo que saiu do seletor sem escolha (grupos opcionais ou inativos). Sem
   * a segunda metade essa linha nascia presa: na grade so existe "Escolher",
   * que soma, e nao havia onde tirar (achado da revisao independente,
   * 05/11/2026).
   */
  const configured = lines.filter(
    (line) =>
      line.modifiers.length > 0 ||
      productNeedsChoice(productById.get(line.productId)),
  );

  /**
   * Passo do produto SEM complemento: a linha dele e identificada pelo proprio
   * id do produto, entao somar e tirar continua sendo um toque.
   */
  const bump = (product: Product, delta: number) =>
    setLines((current) =>
      delta > 0
        ? addCartLine(current, {
            productId: product.id,
            name: product.name,
            unitPriceCents: product.priceCents,
          })
        : changeCartQuantity(current, product.id, delta),
    );

  const addChosen = (entry: DirectCartEntry) => {
    setChoosing(null);
    setLines((current) => addCartLine(current, entry));
  };

  const create = useMutation({
    mutationFn: () =>
      api.deliveryCreate(token, {
        customerName,
        phone: phone || undefined,
        address: address?.label ?? "",
        // O ponto CONFIRMADO na tela viaja com o pedido. Sem isto o servidor
        // re-geocodificaria o texto e poderia discordar do que o operador viu.
        lat: address?.lat,
        lng: address?.lng,
        outOfRangeReason:
          address?.outOfRange && overrideReason.trim().length >= 3
            ? overrideReason.trim()
            : undefined,
        ...(realBrandId(activeBrandId)
          ? { brandId: realBrandId(activeBrandId) as string }
          : {}),
        payment: paymentBody(payment),
        // A mesma linha da venda de balcao, no vocabulario da entrega (`qty`).
        items: cartToDirectItems(lines).map(
          ({ productId, quantity, modifiers }) => ({
            productId,
            qty: quantity,
            ...(modifiers ? { modifiers } : {}),
          }),
        ),
      }),
    onSuccess: () => {
      void invalidateDeliveryQueries(queryClient);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      queryClient.invalidateQueries({ queryKey: ["bar"] });
      onClose(true);
    },
  });

  const needsOverride = Boolean(address?.outOfRange);
  const overrideReady = overrideReason.trim().length >= 3;

  // A taxa entra no total mesmo fora do raio: liberada a excecao, e ela que o
  // servidor cobra. O rodape precisa dizer o mesmo numero que a comanda.
  const feeCents = address?.quoteStatus === "ready" ? address.feeCents : null;
  // O troco e contado sobre o total COM a taxa, como o servidor confere.
  const paymentProblem = paymentIssue(payment, {
    totalCents: total + (feeCents ?? 0),
    maxChangeCents,
    required: true,
  });
  const readyExceptPayment =
    customerName.trim().length >= 2 &&
    address !== null &&
    address.confirmed !== false &&
    address.quoteStatus === "ready" &&
    address.addressComplete === true &&
    itemCount > 0 &&
    (!needsOverride || overrideReady);
  const canSubmit = readyExceptPayment && paymentProblem === null;

  if (!portalTarget) return null;
  return createPortal(
    <div
      className="ndl-overlay rd-new-delivery-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ndl-modal is-wide rd-new-delivery"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="ndl-head">
          <div>
            <h3 id={titleId}>
              <Bike size={17} /> {t("delivery.new.title")}
            </h3>
            <p id={descriptionId} className="sr-only">
              {t("delivery.new.description")}
            </p>
          </div>
          <button
            type="button"
            className="ndl-x"
            onClick={() => onClose()}
            aria-label={t("delivery.new.closeAria")}
          >
            <X size={18} />
          </button>
        </header>

        <div className="ndl-body">
          <div className="ndl-fields">
            <label>
              {t("delivery.new.customer")}
              <input
                data-autofocus
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  setSuggestTerm(e.target.value);
                }}
                placeholder={t("delivery.new.customerPlaceholder")}
              />
            </label>
            <label>
              {t("delivery.new.phone")}
              <input
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setSuggestTerm(e.target.value);
                }}
                placeholder={t("delivery.new.phonePlaceholder")}
              />
            </label>
            {suggestTerm.trim().length >= 2 && (
              <Suspense fallback={null}>
                <CustomerSuggestBox
                  token={token}
                  term={suggestTerm}
                  onPick={(customer) => {
                    setCustomerName(customer.name);
                    setPhone(customer.phone ?? "");
                    setSuggestTerm("");
                    if (customer.lastDelivery && !address) {
                      setAddressSeed({
                        key: Date.now(),
                        query: customer.lastDelivery.label,
                      });
                    }
                  }}
                />
              </Suspense>
            )}
          </div>

          <section className="ndl-section">
            <h4>{t("delivery.new.address")}</h4>
            <AddressPicker
              token={token}
              seed={addressSeed}
              value={address}
              onChange={(next) => {
                setAddress(next);
                if (!next?.outOfRange) setOverrideReason("");
              }}
            />
          </section>

          {needsOverride && (
            <div className="ndl-override" role="group">
              <p>
                <AlertTriangle size={14} />
                {t("delivery.new.overrideTitle", {
                  km: address?.distanceKm ?? "—",
                })}
              </p>
              <input
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder={t("delivery.new.overridePlaceholder")}
                aria-label={t("delivery.new.overridePlaceholder")}
              />
              <small>{t("delivery.new.overrideHelp")}</small>
            </div>
          )}

          <section className="ndl-section">
            <h4>{t("delivery.new.itemsTitle")}</h4>
            <div className="ndl-menu">
              <div className="ndl-menu-search">
                <Search size={14} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("delivery.new.searchPlaceholder")}
                />
              </div>
              <div className="ndl-menu-list">
                {productsQuery.isLoading && (
                  <p className="ndl-muted">{t("delivery.new.loadingMenu")}</p>
                )}
                {/* CARDAPIO QUE NAO CARREGOU NAO E CARDAPIO VAZIO. Sem este
                    ramo, um GET /products rejeitado caia na mesma frase do
                    tenant sem produtos: o operador com o cliente na linha lia
                    "nenhum produto" numa loja que TEM cardapio, sem motivo e
                    sem saida. */}
                {productsQuery.isError && (
                  <div className="ndl-quote is-out" role="alert">
                    <AlertTriangle size={14} />
                    <span>
                      {operatorErrorMessage(
                        productsQuery.error,
                        t,
                        t("delivery.new.menuLoadError"),
                      )}
                    </span>
                    <button
                      type="button"
                      className="ndl-quote-btn"
                      onClick={() => void productsQuery.refetch()}
                    >
                      {t("common.retry")}
                    </button>
                  </div>
                )}
                {filtered.map((p) => {
                  const picked = cartQuantityOfProduct(lines, p.id);
                  const needsChoice = productNeedsChoice(p);
                  return (
                    <div
                      key={p.id}
                      className={`ndl-prod${picked ? " is-picked" : ""}`}
                    >
                      <div className="ndl-prod-info">
                        <strong>{p.name}</strong>
                        <span>{formatCurrency(p.priceCents)}</span>
                      </div>
                      {/* Produto com grupo de complemento NAO tem passo
                          direto: cada escolha e uma linha propria, e o passo
                          dela vive na lista de itens escolhidos abaixo. */}
                      {needsChoice ? (
                        <button
                          type="button"
                          className="ndl-choose"
                          onClick={() => setChoosing(p)}
                        >
                          <Plus size={13} />
                          {t("delivery.new.choose")}
                          {picked > 0 && <b>{picked}</b>}
                        </button>
                      ) : (
                        <div className="ndl-stepper">
                          <button
                            type="button"
                            onClick={() => bump(p, -1)}
                            disabled={picked === 0}
                            aria-label={t("delivery.new.removeItemAria", {
                              name: p.name,
                            })}
                          >
                            <Minus size={13} />
                          </button>
                          <b aria-live="polite">{picked}</b>
                          <button
                            type="button"
                            onClick={() => bump(p, +1)}
                            aria-label={t("delivery.new.addItemAria", {
                              name: p.name,
                            })}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {!productsQuery.isLoading &&
                  !productsQuery.isError &&
                  filtered.length === 0 && (
                    <p className="ndl-muted">
                      {search.trim()
                        ? t("delivery.new.noSearchResults")
                        : t("delivery.new.noProducts")}
                    </p>
                  )}
              </div>

              {configured.length > 0 && (
                <div className="ndl-picked">
                  <strong>{t("delivery.new.chosenTitle")}</strong>
                  {configured.map((line) => (
                    <div key={line.id} className="ndl-picked-line">
                      <div className="ndl-prod-info">
                        <strong>{line.name}</strong>
                        <span>
                          {line.modifierSummary || t("delivery.new.noChoices")}
                        </span>
                      </div>
                      <div className="ndl-stepper">
                        <button
                          type="button"
                          onClick={() =>
                            setLines((current) =>
                              changeCartQuantity(current, line.id, -1),
                            )
                          }
                          aria-label={t("delivery.new.removeItemAria", {
                            name: line.name,
                          })}
                        >
                          <Minus size={13} />
                        </button>
                        <b aria-live="polite">{line.quantity}</b>
                        <button
                          type="button"
                          onClick={() =>
                            setLines((current) =>
                              changeCartQuantity(current, line.id, 1),
                            )
                          }
                          aria-label={t("delivery.new.addItemAria", {
                            name: line.name,
                          })}
                        >
                          <Plus size={13} />
                        </button>
                        <button
                          type="button"
                          className="ndl-drop"
                          onClick={() =>
                            setLines((current) =>
                              removeCartLine(current, line.id),
                            )
                          }
                          aria-label={t("delivery.new.dropLine", {
                            name: line.name,
                          })}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="ndl-section">
            <Suspense fallback={null}>
              <PaymentIntentField
                value={payment}
                onChange={setPayment}
                totalCents={total + (feeCents ?? 0)}
                maxChangeCents={maxChangeCents}
                acceptsVoucher={settings?.publicOrderAcceptsVoucher === true}
                required
                context="delivery"
                // So pede a forma quando ela e a unica coisa que falta.
                showMissing={readyExceptPayment}
              />
            </Suspense>
          </section>
        </div>

        <footer className="ndl-foot">
          <div className="ndl-total">
            <span>
              {t("delivery.new.items", { count: itemCount })}
              {feeCents !== null && feeCents > 0
                ? ` ${t("delivery.new.feePart", {
                    fee: formatCurrency(feeCents),
                  })}`
                : ""}
            </span>
            <strong>{feeCents === null ? t("delivery.new.totalPending") : formatCurrency(total + feeCents)}</strong>
          </div>
          <button
            type="button"
            className="ndl-submit"
            disabled={!canSubmit || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? (
              <Loader2 size={15} className="ndl-spin" />
            ) : (
              <Bike size={15} />
            )}
            {create.isPending
              ? t("delivery.new.creating")
              : t("delivery.new.create")}
          </button>
        </footer>
        {create.isError && (
          <p className="ndl-err" role="alert">
            {/* O motivo REAL do servidor, nao uma frase generica: "fora do raio
                de entrega (10 km)" diz o que fazer; "verifique o endereco" nao. */}
            {operatorErrorMessage(
              create.error,
              t,
              t("delivery.new.createError"),
            )}
          </p>
        )}
      </div>

      <DialogPresence>{choosing && (
        <ProductChoiceDialog
          token={token}
          product={choosing}
          onClose={() => setChoosing(null)}
          onConfirm={addChosen}
        />
      )}</DialogPresence>
    </div>,
    portalTarget,
  );
}
