import { DialogPresence } from "../../ui/dialog-presence";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  Minus,
  PencilLine,
  Plus,
  Printer,
  Search,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Order,
  type OrderAmendPaperKind,
  type OrderAmendPreview,
  type Product,
} from "../../lib/api";
import { orderAmendApi } from "../../lib/order-amend-client";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useAuth } from "../../auth/use-auth";
import { useBrandLens } from "../../lib/brand-lens";
import { productInBrand } from "../../lib/brand-lens-scope";
import { formatCurrency, getActiveFormatting } from "../../ui/formatters";
import { ProductChoiceDialog } from "../modifiers/ProductChoiceDialog";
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
} from "./direct-cart";
import { cartFromOrder } from "./order-edit";
import "./new-order-intake.css";

/**
 * EDITAR O PEDIDO JA FEITO (06/11/2026).
 *
 * Duas etapas no mesmo modal da venda de balcao (familia `.ndl-*`), porque o
 * operador ja conhece aquela sacola:
 *
 * 1. a SACOLA do pedido, ja preenchida, com o cardapio ao lado — tira, poe,
 *    muda a quantidade;
 * 2. a REVISAO: o servidor diz, praca por praca, que papel vai sair
 *    (ACRESCIMO, PEDIDO ALTERADO, RETIRAR, CANCELADO) e o total novo. Nada e
 *    gravado antes do "Confirmar alteracao".
 *
 * O feedback mora no proprio modal (sem toast): erro em faixa, sucesso e o
 * modal fechando com o pedido ja atualizado na lista.
 */
const PAPER_TONE: Record<OrderAmendPaperKind, string> = {
  ADDITION: "is-add",
  REPLACEMENT: "is-replace",
  REMOVAL: "is-remove",
  CANCELLATION: "is-remove",
};

export function EditOrderModal({
  token,
  order,
  onClose,
}: {
  token: string;
  order: Order;
  onClose: (changed?: boolean) => void;
}) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const locale = getActiveFormatting().locale;
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const initial = useMemo(() => cartFromOrder(order), [order]);
  const [lines, setLines] = useState<DirectCartLine[]>(initial);
  // Os itens de quando a edicao ABRIU: se outro operador mexer no pedido, o
  // servidor recusa em vez de ler o acrescimo dele como retirada desta tela.
  const [baseItemIds] = useState(() =>
    (order.items ?? [])
      .filter((item) => item.status !== "CANCELLED")
      .map((item) => item.id),
  );
  const [search, setSearch] = useState("");
  const [choosing, setChoosing] = useState<Product | null>(null);
  const [review, setReview] = useState<OrderAmendPreview | null>(null);
  const [reason, setReason] = useState("");
  useDialogLifecycle(dialogRef, () => onClose());

  const productsQuery = useQuery({
    queryKey: ["products", "direct-order-picker"],
    queryFn: () => api.products(token, { isActive: true }),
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
  const unchanged =
    JSON.stringify(lines.map((line) => [line.id, line.quantity]).sort()) ===
    JSON.stringify(initial.map((line) => [line.id, line.quantity]).sort());

  const body = () => ({
    items: cartToDirectItems(lines),
    baseItemIds,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  });

  const preview = useMutation({
    mutationFn: () => orderAmendApi.preview(token, order.id, body()),
    onSuccess: (data) => setReview(data),
  });

  const confirm = useMutation({
    mutationFn: () => orderAmendApi.amend(token, order.id, body()),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["kitchen"] }),
        queryClient.invalidateQueries({ queryKey: ["bar"] }),
        queryClient.invalidateQueries({ queryKey: ["delivery"] }),
      ]);
      onClose(true);
    },
  });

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

  const code = order.code ?? `#${order.id.slice(0, 6).toUpperCase()}`;
  const paperLabel = (kind: OrderAmendPaperKind) =>
    t(`orders.edit.paper.${kind}`);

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
        className="ndl-modal order-intake-modal order-edit-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="ndl-head">
          <div className="order-intake-title">
            {review && (
              <button
                type="button"
                className="ndl-x"
                onClick={() => setReview(null)}
                aria-label={t("orders.edit.backToCart")}
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <div>
              <span>{t("orders.edit.kicker")}</span>
              <h3 id={titleId}>
                <PencilLine size={16} />
                {review
                  ? t("orders.edit.reviewTitle", { code })
                  : t("orders.edit.title", { code })}
              </h3>
              <p id={descriptionId} className="sr-only">
                {t("orders.edit.dialogDescription")}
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

        {!review ? (
          <>
            <div className="ndl-body">
              <div className="ndl-picked order-edit-cart">
                <strong>{t("orders.edit.cartTitle")}</strong>
                {lines.length === 0 && (
                  <p className="ndl-muted">{t("orders.edit.emptyCart")}</p>
                )}
                {lines.map((line) => (
                  <div key={line.id} className="ndl-picked-line">
                    <div className="ndl-prod-info">
                      <strong>{line.name}</strong>
                      <span>
                        {line.modifierSummary ||
                          formatCurrency(line.unitPriceCents)}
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

              <div className="ndl-menu">
                <label className="ndl-menu-search">
                  <Search size={14} />
                  <span className="sr-only">
                    {t("orders.intake.menuSearchAria")}
                  </span>
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t("orders.edit.menuSearchPlaceholder")}
                    data-autofocus
                  />
                </label>
                <div className="ndl-menu-list">
                  {productsQuery.isLoading && (
                    <p className="ndl-muted">
                      {t("orders.intake.loadingMenu")}
                    </p>
                  )}
                  {filtered.map((product) => {
                    const needsChoice = productNeedsChoice(product);
                    return (
                      <div key={product.id} className="ndl-prod">
                        <div className="ndl-prod-info">
                          <strong>{product.name}</strong>
                          <span>{formatCurrency(product.priceCents)}</span>
                        </div>
                        {needsChoice ? (
                          <button
                            type="button"
                            className="ndl-choose"
                            onClick={() => setChoosing(product)}
                          >
                            <Plus size={13} />
                            {t("orders.intake.choose")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="ndl-choose"
                            onClick={() => bump(product, 1)}
                            aria-label={t("orders.intake.addProduct", {
                              name: product.name,
                            })}
                          >
                            <Plus size={13} />
                            {t("orders.edit.add")}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <footer className="ndl-foot">
              <div className="ndl-total">
                <span>{t("orders.common.items", { count: itemCount })}</span>
                <strong>{formatCurrency(cartTotalCents(lines))}</strong>
              </div>
              <button
                type="button"
                className="ndl-submit"
                disabled={itemCount === 0 || unchanged || preview.isPending}
                onClick={() => preview.mutate()}
              >
                {preview.isPending ? (
                  <Loader2 size={15} className="ndl-spin" />
                ) : (
                  <ArrowRight size={15} />
                )}
                {t("orders.edit.review")}
              </button>
            </footer>
            {itemCount === 0 && (
              <p className="ndl-err" role="status">
                {t("orders.edit.emptyHint")}
              </p>
            )}
            {preview.isError && (
              <p className="ndl-err" role="alert">
                {operatorErrorMessage(
                  preview.error,
                  t,
                  t("orders.edit.previewError"),
                )}
              </p>
            )}
          </>
        ) : (
          <>
            <div className="ndl-body order-edit-review">
              <div className="order-edit-totals">
                <span>{t("orders.edit.totalBefore")}</span>
                <s>{formatCurrency(review.beforeCents)}</s>
                <ArrowRight size={14} aria-hidden="true" />
                <strong>{formatCurrency(review.afterCents)}</strong>
              </div>

              <section
                className="order-edit-papers"
                aria-label={t("orders.edit.papersAria")}
              >
                <h4>
                  <Printer size={14} />
                  {review.papers.length > 0
                    ? t("orders.edit.papersTitle")
                    : t("orders.edit.noPapers")}
                </h4>
                {review.papers.map((paper, index) => (
                  <article
                    key={`${paper.stationName}-${paper.kind}-${index}`}
                    className={`order-edit-paper ${PAPER_TONE[paper.kind]}`}
                    style={{ animationDelay: `${index * 60}ms` }}
                  >
                    <header>
                      <b>{paperLabel(paper.kind)}</b>
                      <span>{paper.stationName}</span>
                    </header>
                    <p>{t(`orders.edit.paperHint.${paper.kind}`)}</p>
                    <ul>
                      {paper.lines.map((line, lineIndex) => (
                        <li key={lineIndex}>
                          <strong>
                            {line.quantity}x {line.name}
                          </strong>
                          {line.detail && <span>{line.detail}</span>}
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
                {(review.counter.added.length > 0 ||
                  review.counter.removed.length > 0) && (
                  <article className="order-edit-paper is-counter">
                    <header>
                      <b>{t("orders.edit.counterTitle")}</b>
                    </header>
                    <ul>
                      {review.counter.added.map((line, index) => (
                        <li key={`a${index}`}>
                          <strong>
                            + {line.quantity}x {line.name}
                          </strong>
                        </li>
                      ))}
                      {review.counter.removed.map((line, index) => (
                        <li key={`r${index}`}>
                          <strong>
                            − {line.quantity}x {line.name}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  </article>
                )}
              </section>

              <div className="ndl-fields">
                <label className="ndl-full">
                  {t("orders.edit.reason")}
                  <input
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder={t("orders.edit.reasonPlaceholder")}
                    maxLength={200}
                  />
                </label>
              </div>
            </div>

            <footer className="ndl-foot">
              <button
                type="button"
                className="order-edit-back"
                onClick={() => setReview(null)}
              >
                <ArrowLeft size={15} />
                {t("orders.edit.backToCart")}
              </button>
              <button
                type="button"
                className="ndl-submit"
                disabled={confirm.isPending}
                onClick={() => confirm.mutate()}
                data-autofocus
              >
                {confirm.isPending ? (
                  <Loader2 size={15} className="ndl-spin" />
                ) : (
                  <Printer size={15} />
                )}
                {confirm.isPending
                  ? t("orders.edit.confirming")
                  : t("orders.edit.confirm")}
              </button>
            </footer>
            {confirm.isError && (
              <p className="ndl-err" role="alert">
                {operatorErrorMessage(
                  confirm.error,
                  t,
                  t("orders.edit.confirmError"),
                )}
              </p>
            )}
          </>
        )}
      </div>

      <DialogPresence>
        {choosing && (
          <ProductChoiceDialog
            token={token}
            product={choosing}
            onClose={() => setChoosing(null)}
            onConfirm={addChosen}
          />
        )}
      </DialogPresence>
    </div>,
    portalTarget,
  );
}
