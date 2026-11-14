import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Ban, Banknote, Bike, Check, ExternalLink, ShoppingBag, UtensilsCrossed, X } from "lucide-react";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { applyPressOrigin } from "../../ui/press-origin";
import { useSectionPortalTarget } from "../../lib/section-portals";
import type { BatchResult, TudoActions } from "./use-tudo-actions";
import { ticketLane, type TudoCard } from "./tudo-model";
import { clock, money } from "./tudo-view";

/*
 * A FOLHA LATERAL da Tela de Tudo: entra pela direita (no celular, sobe de
 * baixo), prende o foco, fecha com Esc e devolve o foco a quem abriu
 * (`useDialogLifecycle`, o mesmo dos dialogos da casa). A tela por tras
 * continua visivel: a folha e um passo, nao uma troca de tela.
 */

export function TudoSheetFrame({
  title,
  subtitle,
  onClose,
  footer,
  children,
  size,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  size?: "wide";
}) {
  const { t } = useTranslation();
  const portal = useSectionPortalTarget();
  const ref = useRef<HTMLElement | null>(null);
  const titleId = useId();
  useDialogLifecycle(ref, onClose);
  useLayoutEffect(() => {
    if (ref.current) applyPressOrigin(ref.current);
  }, []);
  return createPortal(
    <div
      className="tudo-sheet-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      role="presentation"
      onMouseDown={onClose}
    >
      <aside
        ref={ref}
        className="tudo-sheet"
        data-size={size}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="tudo-sheet-head">
          <div className="tudo-sheet-titles">
            <h2 id={titleId}>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button type="button" className="tudo-icon-btn" aria-label={t("tudo.sheet.close")} onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        <div className="tudo-sheet-body">{children}</div>
        {footer ? <footer className="tudo-sheet-foot">{footer}</footer> : null}
      </aside>
    </div>,
    portal ?? document.body,
  );
}

/** Uma linha "rotulo · valor" da folha. */
export function SheetFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tudo-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

type DetailItem = { id: string; qty: number; name: string; extras: string[]; note: string | null };

function itemsOf(card: TudoCard): DetailItem[] {
  if (card.order) {
    return (card.order.items ?? [])
      .filter((item) => item.status !== "CANCELLED")
      .map((item) => ({
        id: item.id,
        qty: item.quantity,
        name: item.product?.name ?? "",
        extras: (item.modifiers ?? []).map((modifier) =>
          modifier.quantity > 1 ? `${modifier.quantity}× ${modifier.nameSnapshot}` : modifier.nameSnapshot,
        ),
        note: item.notes,
      }));
  }
  if (card.awaiting) {
    return card.awaiting.items.map((item) => ({
      id: item.id,
      qty: item.quantity,
      name: item.product.name,
      extras: [],
      note: item.notes,
    }));
  }
  if (card.ticket) {
    return card.ticket.itemsSnapshot.map((line, index) => ({
      id: `${line.productId}:${index}`,
      qty: line.quantity,
      name: line.name,
      extras: [],
      note: line.note,
    }));
  }
  return [];
}

function noteOf(card: TudoCard): string | null {
  return (
    card.order?.fulfillmentNote ??
    card.awaiting?.orderObservations ??
    card.awaiting?.fulfillmentNote ??
    card.ticket?.customerNote ??
    null
  );
}

export function TudoDetailSheet({
  card,
  courierName,
  abilities,
  actions,
  onClose,
  onAccept,
  onReject,
  onDispatch,
  onHandOff,
  onCancel,
  onOpenOrders,
  onOpenTable,
  onOpenBill = null,
}: {
  card: TudoCard;
  courierName: string | null;
  abilities: {
    accept: boolean;
    reject: boolean;
    dispatch: boolean;
    handOff: boolean;
    cancel: boolean;
    kitchenReady: boolean;
    barReady: boolean;
  };
  actions: TudoActions;
  onClose: () => void;
  onAccept: () => void;
  onReject: () => void;
  onDispatch: () => void;
  onHandOff: () => void;
  onCancel: () => void;
  onOpenOrders: () => void;
  onOpenTable: (() => void) | null;
  /**
   * Balcao e retirada a receber: abre a conta em Contas, onde o pagamento e
   * registrado (#21). So chega com `bill.payment.register`.
   */
  onOpenBill?: (() => void) | null;
}) {
  const { t } = useTranslation();
  const items = itemsOf(card);
  const note = noteOf(card);
  const busy = actions.busy.has(card.key);
  const feedback = actions.feedback.get(card.key);
  const title = card.code
    ? t("tudo.sheet.detail.title", { code: card.code })
    : card.name || t("tudo.sheet.detail.titleNoCode");
  const origin =
    card.source === "ifood"
      ? t("tudo.card.ifood")
      : card.source === "ninetynine"
        ? t("tudo.card.ninetyNineFood")
        : card.source === "link"
          ? t("tudo.card.link")
          : null;
  const kind =
    card.kind === "table" && card.tableCode
      ? t("tudo.card.table", { code: card.tableCode })
      : t(`tudo.card.${card.kind === "table" ? "salon" : card.kind}`);
  const subtitle = [origin, kind, clock(card.at)].filter(Boolean).join(" · ");
  const canCancel = abilities.cancel && card.cancel.kind !== "blocked" && !card.cancelRequested;
  const isNew = card.stage === "new";

  let primary: ReactNode = null;
  if (isNew && abilities.accept) {
    primary = (
      <button type="button" className="tudo-btn" data-variant="primary" data-grow="" disabled={busy} onClick={onAccept}>
        <Check size={17} aria-hidden="true" />
        {busy ? t("tudo.card.working") : t("tudo.card.accept")}
      </button>
    );
  } else if (card.stage === "ready" && card.next === "dispatch" && abilities.dispatch) {
    primary = (
      <button type="button" className="tudo-btn" data-variant="primary" data-grow="" onClick={onDispatch}>
        <Bike size={17} aria-hidden="true" />
        {t("tudo.card.dispatch")}
      </button>
    );
  } else if (card.stage === "ready" && (card.next === "handOff" || card.next === "serve") && abilities.handOff) {
    primary = (
      <button type="button" className="tudo-btn" data-variant="primary" data-grow="" disabled={busy} onClick={onHandOff}>
        {card.next === "serve" ? <UtensilsCrossed size={16} aria-hidden="true" /> : <ShoppingBag size={16} aria-hidden="true" />}
        {card.next === "serve" ? t("tudo.card.serve", { code: card.tableCode ?? "" }) : t("tudo.card.handOff")}
      </button>
    );
  }

  const footer = (
    <>
      {feedback ? (
        <p className="tudo-feedback" data-tone={feedback.tone} role={feedback.tone === "error" ? "alert" : "status"}>
          {feedback.text}
        </p>
      ) : null}
      <div className="tudo-sheet-actions">
        {primary}
        {isNew && abilities.reject ? (
          <button type="button" className="tudo-btn" data-variant="ghost" onClick={onReject}>
            {t("tudo.sheet.detail.reject")}
          </button>
        ) : null}
        {onOpenBill && card.remainingCents !== null && card.remainingCents > 0 && !card.prepaid ? (
          <button type="button" className="tudo-btn" data-variant="ghost" id="tudo-detail-receive" onClick={onOpenBill}>
            <Banknote size={16} aria-hidden="true" />
            {t("tudo.sheet.detail.receive", { amount: money(card.remainingCents) })}
          </button>
        ) : null}
        {!isNew && canCancel ? (
          <button type="button" className="tudo-btn" data-variant="danger-ghost" onClick={onCancel}>
            <Ban size={16} aria-hidden="true" />
            {t("tudo.sheet.detail.cancel")}
          </button>
        ) : null}
      </div>
      <div className="tudo-sheet-links">
        {card.orderId && !isNew ? (
          <button type="button" className="tudo-link" onClick={onOpenOrders}>
            <ExternalLink size={14} aria-hidden="true" />
            {t("tudo.sheet.detail.openOrders")}
          </button>
        ) : null}
        {onOpenTable ? (
          <button type="button" className="tudo-link" onClick={onOpenTable}>
            <ExternalLink size={14} aria-hidden="true" />
            {t("tudo.sheet.detail.openTable")}
          </button>
        ) : null}
      </div>
    </>
  );

  return (
    <TudoSheetFrame title={title} subtitle={subtitle} onClose={onClose} footer={footer}>
      <dl className="tudo-facts">
        {card.name ? <SheetFact label={t("tudo.sheet.detail.customer")}>{card.name}</SheetFact> : null}
        {card.phone ? (
          <SheetFact label={t("tudo.sheet.detail.phone")}>
            <a href={`tel:${card.phone.replace(/[^\d+]/g, "")}`}>{card.phone}</a>
          </SheetFact>
        ) : null}
        {card.place ? <SheetFact label={t("tudo.sheet.detail.address")}>{card.place}</SheetFact> : null}
        {courierName ? <SheetFact label={t("tudo.sheet.detail.courier")}>{courierName}</SheetFact> : null}
        <SheetFact label={t("tudo.sheet.detail.total")}>
          <b>{money(card.totalCents)}</b>
          {card.prepaid && card.paidUnsettled ? (
            <small className="tudo-tone" data-tone="warn"> {t("tudo.card.paidLink")}</small>
          ) : card.prepaid ? (
            <small className="tudo-muted"> {t("tudo.card.paid")}</small>
          ) : card.payPending ? (
            <small className="tudo-tone" data-tone="warn"> {t("tudo.card.payPending")}</small>
          ) : card.paidCents > 0 ? (
            <small className="tudo-muted">
              {" "}
              {t("tudo.sheet.detail.paidOf", { paid: money(card.paidCents), total: money(card.totalCents) })}
            </small>
          ) : null}
        </SheetFact>
      </dl>

      <section className="tudo-sec">
        <h3>{t("tudo.sheet.detail.items")}</h3>
        {items.length === 0 ? (
          <p className="tudo-muted">{t("tudo.sheet.detail.noItems")}</p>
        ) : (
          <ul className="tudo-items">
            {items.map((item) => (
              <li key={item.id}>
                <span className="tudo-qty">{item.qty}×</span>
                <span className="tudo-item-name">
                  {item.name}
                  {item.extras.length > 0 ? <small>{item.extras.join(", ")}</small> : null}
                  {item.note ? <small className="tudo-tone" data-tone="warn">{item.note}</small> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
        {note ? (
          <p className="tudo-note">
            <b>{t("tudo.sheet.detail.note")}</b> {note}
          </p>
        ) : null}
      </section>

      {card.tickets.length > 0 && (card.stage === "prep" || card.stage === "ready") ? (
        <section className="tudo-sec">
          <h3>{t("tudo.sheet.detail.kitchen")}</h3>
          <ul className="tudo-stations">
            {card.tickets.map((ticket) => {
              const lane = ticketLane(ticket);
              const can = lane === "bar" ? abilities.barReady : abilities.kitchenReady;
              const key = `${card.key}:ticket:${ticket.id}`;
              const working = actions.busy.has(key);
              const done = ticket.status === "READY" || ticket.status === "DELIVERED";
              const station = ticket.kitchenStation?.name ?? t("tudo.sheet.detail.kitchen");
              const ticketFeedback = actions.feedback.get(key);
              return (
                <li key={ticket.id} data-done={done ? "" : undefined}>
                  <span className="tudo-station">
                    <b>{station}</b>
                    <small className="tudo-tone" data-tone={ticketFeedback?.tone === "error" ? "danger" : undefined}>
                      {ticketFeedback?.tone === "error"
                        ? ticketFeedback.text
                        : done
                          ? t("tudo.sheet.detail.stationReady")
                          : t("tudo.sheet.detail.stationWorking")}
                    </small>
                  </span>
                  {!done && can ? (
                    <button
                      type="button"
                      className="tudo-btn"
                      data-variant="tonal"
                      data-size="sm"
                      disabled={working}
                      onClick={() => void actions.markTicketReady(card, ticket)}
                    >
                      {working ? t("tudo.card.working") : t("tudo.sheet.detail.ready")}
                    </button>
                  ) : done ? (
                    <Check size={16} aria-label={t("tudo.sheet.detail.readyDone")} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </TudoSheetFrame>
  );
}

/** "Ver todos": a lista inteira de uma coluna (ou dos motoboys) na folha. */
export function TudoListSheet({
  title,
  count,
  onClose,
  children,
}: {
  title: string;
  count: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <TudoSheetFrame
      title={t("tudo.sheet.list.title", { column: title, count })}
      onClose={onClose}
      size="wide"
    >
      <div className="tudo-sheet-list">{children}</div>
    </TudoSheetFrame>
  );
}

export function TudoResultSheet({
  title,
  result,
  onClose,
}: {
  title: string;
  result: BatchResult;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const failed = result.failures.length;
  return (
    <TudoSheetFrame
      title={title}
      onClose={onClose}
      footer={
        <div className="tudo-sheet-actions">
          <button type="button" className="tudo-btn" data-variant="primary" data-grow="" onClick={onClose}>
            {t("tudo.sheet.close")}
          </button>
        </div>
      }
    >
      <p className="tudo-result" data-tone={failed ? "warn" : "ok"} role="status">
        {failed
          ? t("tudo.sheet.result.some", { ok: result.ok, failed })
          : t("tudo.sheet.result.all", { count: result.ok })}
      </p>
      {failed ? (
        <ul className="tudo-failures">
          {result.failures.map((failure) => (
            <li key={failure.key}>
              {t("tudo.sheet.result.failedLine", { name: failure.name, reason: failure.reason })}
            </li>
          ))}
        </ul>
      ) : null}
    </TudoSheetFrame>
  );
}

export function TudoHandOffSheet({
  card,
  actions,
  onClose,
  onOpenBilling,
}: {
  card: TudoCard;
  actions: TudoActions;
  onClose: () => void;
  onOpenBilling: () => void;
}) {
  const { t } = useTranslation();
  const busy = actions.busy.has(card.key);
  const feedback = actions.feedback.get(card.key);
  // Pago no link (mesmo com a conta sem o registro) nao deve nada na entrega.
  const owes = !card.prepaid && card.remainingCents !== null && card.remainingCents > 0;
  return (
    <TudoSheetFrame
      title={card.next === "serve" ? t("tudo.card.serve", { code: card.tableCode ?? "" }) : t("tudo.sheet.handOff.title")}
      subtitle={card.name}
      onClose={onClose}
      footer={
        <>
          {feedback?.tone === "error" ? (
            <p className="tudo-feedback" data-tone="error" role="alert">
              {feedback.text}
            </p>
          ) : null}
          <div className="tudo-sheet-actions">
            <button
              type="button"
              className="tudo-btn"
              data-variant="primary"
              data-grow=""
              disabled={busy}
              onClick={async () => {
                if (await actions.handOff(card)) onClose();
              }}
            >
              <Check size={17} aria-hidden="true" />
              {busy ? t("tudo.card.working") : t("tudo.sheet.handOff.go")}
            </button>
            {owes ? (
              <button type="button" className="tudo-btn" data-variant="ghost" onClick={onOpenBilling}>
                {t("tudo.sheet.cancel.openBilling")}
              </button>
            ) : null}
          </div>
        </>
      }
    >
      <p>{t("tudo.sheet.handOff.body")}</p>
      {owes ? (
        <p className="tudo-callout" data-tone="warn">
          {t("tudo.sheet.handOff.owes", { amount: money(card.remainingCents) })}
        </p>
      ) : null}
    </TudoSheetFrame>
  );
}
