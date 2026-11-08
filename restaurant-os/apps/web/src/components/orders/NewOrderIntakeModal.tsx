import { DialogPresence } from "../../ui/dialog-presence";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { operatorErrorMessage } from "../../lib/operator-error";
import { lazy, Suspense, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bike,
  Loader2,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShoppingBag,
  Store,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, type OrderChannel, type Product } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useAuth } from "../../auth/use-auth";
import { realBrandId, useBrandLens } from "../../lib/brand-lens";
import { productInBrand } from "../../lib/brand-lens-scope";
import { formatCurrency, getActiveFormatting } from "../../ui/formatters";
import { ProductChoiceDialog } from "../modifiers/ProductChoiceDialog";
import {
  addCartLine,
  cartItemCount,
  cartQuantityOfProduct,
  cartToDirectItems,
  cartTotalCents,
  changeCartQuantity,
  productIsSellable,
  productNeedsChoice,
  removeCartLine,
  type DirectCartEntry,
  type DirectCartLine,
} from "./direct-cart";
import { withOrderEditLocale } from "./order-edit-locale";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import {
  EMPTY_PAYMENT,
  panelChangeLimit,
  paymentBody,
  paymentIssue,
  type PaymentDraft,
} from "./payment-choice";
import "./new-order-intake.css";

// Sugestao de cliente salvo SOB DEMANDA (o mesmo pedaco da Nova entrega).
const CustomerSuggestBox = lazy(
  withOrderEditLocale(() => import("./CustomerSuggestBox")),
);
// A forma de pagamento, sob demanda com o texto dela (o mesmo da Nova entrega).
const PaymentIntentField = lazy(
  withOrderEditLocale(() => import("./PaymentIntentField")),
);

type DirectChannel = Extract<OrderChannel, "COUNTER" | "TAKEAWAY">;

export function NewOrderIntakeModal({
  token,
  onClose,
  onOpenFloor,
  canOpenDelivery,
  onOpenDelivery,
}: {
  token: string;
  onClose: (created?: boolean) => void;
  onOpenFloor: () => void;
  canOpenDelivery: boolean;
  onOpenDelivery: () => void;
}) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const locale = getActiveFormatting().locale;
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [channel, setChannel] = useState<DirectChannel | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  // O campo que o operador mexeu por ultimo e o que procura o cliente salvo.
  const [suggestTerm, setSuggestTerm] = useState("");
  const [search, setSearch] = useState("");
  /**
   * A sacola e uma lista de LINHAS, nao um mapa produto -> quantidade.
   *
   * Enquanto era mapa, complemento nao cabia: dois hamburgueres com pontos
   * diferentes sao duas linhas com precos diferentes. E enquanto nao cabia, o
   * produto com grupo obrigatorio entrava no pedido e o `POST /orders/direct`
   * devolvia 400 em toda tentativa, sem lugar nenhum na tela para escolher.
   */
  const [lines, setLines] = useState<DirectCartLine[]>([]);
  const [choosing, setChoosing] = useState<Product | null>(null);
  /**
   * COMO O CLIENTE VAI PAGAR (07/11/2026). Opcional no balcao e na retirada:
   * sem escolha a comanda sai como antes ("confirmar com o cliente"). Com
   * escolha, sai a forma e, no dinheiro, o troco.
   */
  const [payment, setPayment] = useState<PaymentDraft>(EMPTY_PAYMENT);
  const { settings } = useBranchSettingsContext();
  const maxChangeCents = panelChangeLimit(settings, "counter");
  useDialogLifecycle(dialogRef, () => onClose());

  const productsQuery = useQuery({
    queryKey: ["products", "direct-order-picker"],
    queryFn: () => api.products(token, { isActive: true }),
    enabled: Boolean(channel),
  });
  const { activeBrandId } = useBrandLens();
  const streetSale = useAuth().user?.operationalView === "STREET";
  const products = useMemo(
    () =>
      (productsQuery.data ?? []).filter(
        (product) =>
          productIsSellable(product, { streetSale }) &&
          productInBrand(product, activeBrandId),
      ),
    [activeBrandId, productsQuery.data, streetSale],
  );
  const filtered = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase(locale);
    return normalized
      ? products.filter((product) =>
          product.name.toLocaleLowerCase(locale).includes(normalized),
        )
      : products;
  }, [locale, products, search]);
  const itemCount = cartItemCount(lines);
  const total = cartTotalCents(lines);
  const paymentProblem = paymentIssue(payment, {
    totalCents: total,
    maxChangeCents,
    required: false,
  });
  const productById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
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

  const create = useMutation({
    mutationFn: () =>
      api.createDirectOrder(token, {
        channel: channel as DirectChannel,
        ...(realBrandId(activeBrandId)
          ? { brandId: realBrandId(activeBrandId) as string }
          : {}),
        customerName: customerName.trim() || undefined,
        customerPhone: phone.trim() || undefined,
        fulfillmentNote: note.trim() || undefined,
        payment: paymentBody(payment),
        items: cartToDirectItems(lines),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["kitchen"] }),
        queryClient.invalidateQueries({ queryKey: ["bar"] }),
      ]);
      onClose(true);
    },
  });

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

  const title =
    channel === "COUNTER"
      ? t("orders.intake.counterTitle")
      : t("orders.intake.takeawayTitle");

  if (!portalTarget) return null;
  return createPortal(
    <div
      className="ndl-overlay"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ndl-modal order-intake-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="ndl-head">
          <div className="order-intake-title">
            {channel && (
              <button
                type="button"
                className="ndl-x"
                onClick={() => setChannel(null)}
                aria-label={t("orders.intake.backToChannels")}
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <div>
              <span>{t("orders.intake.kicker")}</span>
              <h3 id={titleId}>
                {channel ? title : t("orders.intake.channelQuestion")}
              </h3>
              <p id={descriptionId} className="sr-only">
                {t("orders.intake.dialogDescription")}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="ndl-x"
            onClick={() => onClose()}
            aria-label={t("orders.intake.closeAria")}
          >
            <X size={18} />
          </button>
        </header>

        {!channel ? (
          <div className="order-channel-body">
            <p>{t("orders.intake.channelIntro")}</p>
            <div className="order-channel-grid">
              <button type="button" data-autofocus onClick={onOpenFloor}>
                <i>
                  <UtensilsCrossed size={20} />
                </i>
                <strong>{t("orders.intake.channelDineIn")}</strong>
                <span>{t("orders.intake.channelDineInDesc")}</span>
              </button>
              <button type="button" onClick={() => setChannel("COUNTER")}>
                <i>
                  <Store size={20} />
                </i>
                <strong>{t("orders.intake.channelCounter")}</strong>
                <span>{t("orders.intake.channelCounterDesc")}</span>
              </button>
              <button type="button" onClick={() => setChannel("TAKEAWAY")}>
                <i>
                  <ShoppingBag size={20} />
                </i>
                <strong>{t("orders.intake.channelTakeaway")}</strong>
                <span>{t("orders.intake.channelTakeawayDesc")}</span>
              </button>
              {canOpenDelivery && (
                <button type="button" onClick={onOpenDelivery}>
                  <i>
                    <Bike size={20} />
                  </i>
                  <strong>{t("orders.intake.channelDelivery")}</strong>
                  <span>{t("orders.intake.channelDeliveryDesc")}</span>
                </button>
              )}
            </div>
            <div className="order-channel-spine">
              <PackageCheck size={17} />
              <span>{t("orders.intake.spine")}</span>
            </div>
          </div>
        ) : (
          <>
            <div className="ndl-body">
              <div className="ndl-fields">
                <label>
                  {t("orders.intake.customer")}{" "}
                  {channel === "TAKEAWAY" && (
                    <em>{t("orders.intake.recommended")}</em>
                  )}
                  <input
                    value={customerName}
                    onChange={(event) => {
                      setCustomerName(event.target.value);
                      setSuggestTerm(event.target.value);
                    }}
                    placeholder={t("orders.intake.customerPlaceholder")}
                    autoFocus
                    data-autofocus
                  />
                </label>
                <label>
                  {t("orders.intake.phone")}
                  <input
                    value={phone}
                    onChange={(event) => {
                      setPhone(event.target.value);
                      setSuggestTerm(event.target.value);
                    }}
                    placeholder={t("orders.intake.phonePlaceholder")}
                    inputMode="tel"
                    autoComplete="tel"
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
                      }}
                    />
                  </Suspense>
                )}
                <label className="ndl-full">
                  {t("orders.intake.note")}
                  <input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={
                      channel === "TAKEAWAY"
                        ? t("orders.intake.notePlaceholderTakeaway")
                        : t("orders.intake.notePlaceholderCounter")
                    }
                  />
                </label>
                <div className="ndl-payment">
                  <Suspense fallback={null}>
                    <PaymentIntentField
                      value={payment}
                      onChange={setPayment}
                      totalCents={total}
                      maxChangeCents={maxChangeCents}
                      acceptsVoucher={settings?.publicOrderAcceptsVoucher === true}
                      required={false}
                      context="counter"
                    />
                  </Suspense>
                </div>
              </div>

              <div className="ndl-menu">
                <label className="ndl-menu-search">
                  <Search size={14} />
                  <span className="sr-only">
                    {t("orders.intake.menuSearchAria")}
                  </span>
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t("orders.intake.menuSearchPlaceholder")}
                  />
                </label>
                <div className="ndl-menu-list">
                  {productsQuery.isLoading && (
                    <p className="ndl-muted">
                      {t("orders.intake.loadingMenu")}
                    </p>
                  )}
                  {filtered.map((product) => {
                    const picked = cartQuantityOfProduct(lines, product.id);
                    const needsChoice = productNeedsChoice(product);
                    return (
                      <div
                        key={product.id}
                        className={`ndl-prod${picked ? " is-picked" : ""}`}
                      >
                        <div className="ndl-prod-info">
                          <strong>{product.name}</strong>
                          <span>{formatCurrency(product.priceCents)}</span>
                        </div>
                        {/* Produto com grupo de complemento NAO tem passo
                            direto: cada escolha e uma linha propria, e o passo
                            dela vive na lista de itens escolhidos abaixo. */}
                        {needsChoice ? (
                          <button
                            type="button"
                            className="ndl-choose"
                            onClick={() => setChoosing(product)}
                          >
                            <Plus size={13} />
                            {t("orders.intake.choose")}
                            {picked > 0 && <b>{picked}</b>}
                          </button>
                        ) : (
                          <div className="ndl-stepper">
                            <button
                              type="button"
                              onClick={() => bump(product, -1)}
                              disabled={picked === 0}
                              aria-label={t("orders.intake.removeProduct", {
                                name: product.name,
                              })}
                            >
                              <Minus size={13} />
                            </button>
                            <b aria-live="polite">{picked}</b>
                            <button
                              type="button"
                              onClick={() => bump(product, 1)}
                              aria-label={t("orders.intake.addProduct", {
                                name: product.name,
                              })}
                            >
                              <Plus size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {!productsQuery.isLoading && filtered.length === 0 && (
                    <p className="ndl-muted">{t("orders.intake.emptyMenu")}</p>
                  )}
                </div>

                {configured.length > 0 && (
                  <div className="ndl-picked">
                    <strong>{t("orders.intake.chosenTitle")}</strong>
                    {configured.map((line) => (
                      <div key={line.id} className="ndl-picked-line">
                        <div className="ndl-prod-info">
                          <strong>{line.name}</strong>
                          <span>
                            {line.modifierSummary ||
                              t("orders.intake.noChoices")}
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
                            aria-label={t("orders.intake.removeProduct", {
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
                            aria-label={t("orders.intake.addProduct", {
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
                            aria-label={t("orders.intake.dropLine", {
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
            </div>

            <footer className="ndl-foot">
              <div className="ndl-total">
                <span>{t("orders.common.items", { count: itemCount })}</span>
                <strong>{formatCurrency(total)}</strong>
              </div>
              <button
                type="button"
                className="ndl-submit"
                disabled={
                  itemCount === 0 || create.isPending || paymentProblem !== null
                }
                onClick={() => create.mutate()}
              >
                {create.isPending ? (
                  <Loader2 size={15} className="ndl-spin" />
                ) : (
                  <PackageCheck size={15} />
                )}
                {create.isPending
                  ? t("orders.intake.sending")
                  : t("orders.intake.submit")}
              </button>
            </footer>
            {create.isError && (
              <p className="ndl-err" role="alert">
                {operatorErrorMessage(
                  create.error,
                  t,
                  t("orders.intake.createError"),
                )}
              </p>
            )}
          </>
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
