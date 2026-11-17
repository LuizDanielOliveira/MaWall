import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Ban, Banknote, Bike, Check, ExternalLink, ShoppingBag, UtensilsCrossed, X } from "lucide-react";
import type { KitchenTicket } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { applyPressOrigin } from "../../ui/press-origin";
import { useSectionPortalTarget } from "../../lib/section-portals";
import type { BatchResult, TudoActions } from "./use-tudo-actions";
import { ticketLane, type TudoCard } from "./tudo-model";
import { clock, money } from "./tudo-view";
import { ReadyConfirm, ReadySeq, ReadySnooze, ReadyUndo } from "./TudoReady";
import {
  readyWaitText,
  useReadyTexts,
  useSeenBefore,
  type CardReady,
  type ConfirmState,
  type ReadyHandlers,
  type ReadySheetSeq,
} from "./tudo-ready-view";

/*
 * A FOLHA LATERAL da Tela de Tudo: entra pela direita (no celular, sobe de
 * baixo), prende o foco, fecha com Esc e devolve o foco a quem abriu
 * (`useDialogLifecycle`, o mesmo dos dialogos da casa). A tela por tras
 * continua visivel: a folha e um passo, nao uma troca de tela.
 *
 * PRONTO PELO TEMPO (15/11/2026): a folha do pedido em Preparando ganha o
 * "Deve estar pronto · 1 de 3" (a sequencia do pico), o fato "Tempo", a linha
 * "Ao confirmar:" e o rodape Confirmar e +5 (ou "Marcar tudo pronto" no
 * fogo), com a mesma espera de 5 s do cartao. Fechar a folha no meio NAO
 * cancela: a espera continua no cartao.
 */

export function TudoSheetFrame({
  title,
  subtitle,
  onClose,
  footer,
  children,
  size,
  seq,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  size?: "wide";
  /** Acima do titulo: "Deve estar pronto · 1 de 3", com o anterior e o proximo. */
  seq?: ReactNode;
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
            {seq ?? null}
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
export function SheetFact({ label, tone, children }: { label: string; tone?: "warn"; children: ReactNode }) {
  return (
    <div className="tudo-fact" data-tone={tone}>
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

const LIVE_TICKET: ReadonlySet<string> = new Set(["OPEN", "IN_PREPARATION"]);
/** A guarda do novo Confirmar na folha em sequencia (`--ros-duration-arm`). */
const SHEET_ARM_MS = 300;
/** A comanda que nasceu um minuto depois da primeira e um acrescimo. */
const ADDED_AFTER_MS = 60_000;

function instantOf(value: string | null | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** O estado de cada comanda no relogio ("Cozinha · deve estar pronta"). */
function stationStateOf(
  ticket: KitchenTicket,
  bar: boolean,
  now: number,
  t: Translate,
): { text: string; warn: boolean } | null {
  const due = instantOf(ticket.readyDueAt);
  const deadline = instantOf(ticket.readyDeadlineAt);
  if (due === null || deadline === null) return null;
  const minutes = Math.max(1, Math.ceil((due - now) / 60_000));
  if (bar) {
    return now >= due
      ? { text: t("tudoReady.sheet.stationBarTime"), warn: false }
      : { text: t("tudoReady.sheet.stationIn", { minutes }), warn: false };
  }
  if (now >= deadline) return { text: t("tudoReady.sheet.stationOverdue"), warn: true };
  if (now >= due) return { text: t("tudoReady.sheet.stationDue"), warn: true };
  return { text: t("tudoReady.sheet.stationIn", { minutes }), warn: false };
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
  ready = null,
  readyHandlers = null,
  seq = null,
  now: nowProp,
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
    /** Confirma o pronto do pedido inteiro (todas as pracas vivas). */
    confirm?: boolean;
    /** A praca que falta para confirmar. */
    confirmWhy?: "kitchen" | "bar" | null;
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
  /** O pronto pelo tempo (o mesmo do cartao). Sem ele, a folha de antes. */
  ready?: CardReady | null;
  readyHandlers?: ReadyHandlers | null;
  /** A folha em sequencia do grupo ("Deve estar pronto · 1 de 3"). */
  seq?: ReadySheetSeq | null;
  /** A hora da tela (a mesma do quadro). */
  now?: number;
}) {
  const { t } = useTranslation();
  const seen = useSeenBefore();
  const now = nowProp ?? Date.now();
  // A folha em sequencia passou para o proximo pedido: o novo Confirmar so
  // aceita toque depois de 300 ms (o mesmo dedo nao confirma dois sem querer).
  const lastKey = useRef(card.key);
  const [armAt, setArmAt] = useState(0);
  useEffect(() => {
    if (lastKey.current === card.key) return;
    lastKey.current = card.key;
    setArmAt(Date.now() + SHEET_ARM_MS);
  }, [card.key]);
  const items = itemsOf(card);
  const note = noteOf(card);
  const busy = actions.busy.has(card.key);
  const feedback = actions.feedback.get(card.key);
  const view = ready?.view ?? null;
  const wait = view?.waits.get(card.key) ?? null;
  const flashKind = view?.flash.get(card.key) ?? null;
  const cancelledAny = card.cancelledByPartner || card.cancelRequested;
  // `clock` pode faltar no cartao montado a mao (testes antigos): vale nulo.
  const clockOn = card.stage === "prep" && !cancelledAny && card.clock ? card.clock : null;
  const readyMark = typeof card.readyAt === "number" && card.readyHow ? card.readyAt : null;
  const texts = useReadyTexts(Boolean(ready) && (Boolean(clockOn) || Boolean(wait) || readyMark !== null));
  const live = Boolean(ready) && texts;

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
  let word: string | null = null;
  if (live && clockOn) {
    const minutes = Math.max(1, Math.ceil((clockOn.dueAt - now) / 60_000));
    word =
      card.due === "due"
        ? t("tudo.ready.seal.due")
        : card.due === "overdue"
          ? t("tudo.ready.seal.overdueNow")
          : card.due === "recheck"
            ? t("tudo.ready.seal.recheck", { minutes })
            : t("tudo.ready.seal.fire", { minutes });
  } else if (live && (card.stage === "ready" || card.stage === "courier")) {
    word = t("tudoReady.sheet.stateReady");
  }
  const subtitle = [origin, kind, clock(card.at), word].filter(Boolean).join(" · ");
  const canCancel = abilities.cancel && card.cancel.kind !== "blocked" && !card.cancelRequested;
  const isNew = card.stage === "new";

  // O fato "Tempo": a faixa inteira no relogio; depois do pronto, quem e como.
  let timeFact: string | null = null;
  if (live && clockOn) {
    timeFact = t("tudoReady.sheet.timeFact", {
      start: clock(clockOn.startAt),
      due: clock(clockOn.dueAt),
      deadline: clock(clockOn.deadlineAt),
    });
  } else if (live && readyMark !== null) {
    const time = clock(readyMark);
    const by = card.readyByName;
    timeFact =
      card.readyHow === "KITCHEN"
        ? t("tudoReady.sheet.byKitchen", { time })
        : card.readyHow === "EARLY"
          ? by
            ? t("tudoReady.sheet.early", { name: by, time })
            : t("tudoReady.sheet.earlyNoName", { time })
          : by
            ? t("tudoReady.sheet.byTime", { name: by, time })
            : t("tudoReady.sheet.byTimeNoName", { time });
  }

  /*
   * O rodape do pronto (so em Preparando, no relogio, com o gancho): no grupo,
   * Confirmar e +5; no fogo, "Marcar tudo pronto", com a mesma espera. Quem
   * nao pode confirmar ve a frase de quem confirma, sem botao.
   */
  const why = abilities.confirmWhy ?? null;
  const canAct = Boolean(abilities.confirm) && why === null;
  const done = flashKind === "done";
  const online = ready?.online ?? true;
  const group = card.inGroup;
  const readyFoot =
    live && ready && readyHandlers && card.stage === "prep" && !cancelledAny
      ? canAct && (card.confirmable || Boolean(wait) || done)
      : false;
  let after: ReactNode = null;
  let readyButtons: ReactNode = null;
  if (live && ready && readyHandlers && card.stage === "prep" && !cancelledAny) {
    if (clockOn && !canAct && why !== null) {
      after = (
        <p className="tudo-after" data-tone="warn">
          {t(why === "bar" ? "tudo.ready.line.noPermBar" : "tudo.ready.line.noPermKitchen")}
        </p>
      );
    } else if (readyFoot && (wait || done)) {
      after = (
        <p className="tudo-after" role="status">
          {wait?.queued ? t("tudo.ready.line.offlineQueued") : readyWaitText(card, ready, t)}
        </p>
      );
    } else if (readyFoot && !online) {
      after = (
        <p className="tudo-after" data-tone="warn">
          {t("tudo.ready.line.offline")}
        </p>
      );
    } else if (readyFoot && card.flow !== "table") {
      after = <p className="tudo-after">{t(`tudoReady.after.${card.flow}`)}</p>;
    }
    if (readyFoot) {
      const name = card.name || t("tudo.card.noName");
      const k3 = ready.mode === "kitchen" && card.due === "overdue";
      const state: ConfirmState = done ? "done" : wait ? "wait" : online ? "idle" : "off";
      const progress = () => view?.progress(card.key) ?? null;
      readyButtons = (
        <div className="tudo-sheet-actions">
          <ReadyConfirm
            name={name}
            state={state}
            variant={k3 ? "tonal" : "primary"}
            all={!group}
            // No fogo o "Marcar tudo pronto" nao cresce: o Desfazer nasce no
            // espaco livre a direita dele, nunca por cima.
            grow={group}
            fraction={wait && !wait.sending && !wait.queued ? (progress()?.fraction ?? 1) : null}
            onPress={() => {
              if (Date.now() < armAt) return;
              if (group) readyHandlers.confirm(card, "sheet");
              else readyHandlers.markAll(card);
            }}
          />
          {wait ? (
            <ReadyUndo
              key="undo"
              name={name}
              wait={wait}
              progress={progress}
              live={seen}
              onUndo={() => readyHandlers.undo(card)}
            />
          ) : done ? (
            group ? <span key="keep" className="tudo-btn tudo-slot-keep" aria-hidden="true" /> : null
          ) : group ? (
            <ReadySnooze
              key="snooze"
              disabled={!online || Boolean(view?.snoozing.has(card.key))}
              onSnooze={() => readyHandlers.snooze(card, "sheet")}
            />
          ) : null}
        </div>
      );
    }
  }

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

  const receive = onOpenBill && card.remainingCents !== null && card.remainingCents > 0 && !card.prepaid;
  const footer = (
    <>
      {feedback ? (
        <p className="tudo-feedback" data-tone={feedback.tone} role={feedback.tone === "error" ? "alert" : "status"}>
          {feedback.text}
        </p>
      ) : null}
      {after}
      {readyButtons}
      {primary || (isNew && abilities.reject) || receive || (!isNew && canCancel) ? (
        <div className="tudo-sheet-actions">
          {primary}
          {isNew && abilities.reject ? (
            <button type="button" className="tudo-btn" data-variant="ghost" onClick={onReject}>
              {t("tudo.sheet.detail.reject")}
            </button>
          ) : null}
          {receive ? (
            <button
              type="button"
              className="tudo-btn"
              data-variant="ghost"
              id="tudo-detail-receive"
              onClick={onOpenBill ?? undefined}
            >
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
      ) : null}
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

  // A praca: com o pronto do pedido inteiro no rodape, o "Marcar pronto" de
  // cada praca vira "So esta comanda" (fantasma) e some quando so resta uma.
  const liveTickets = card.tickets.filter((ticket) => LIVE_TICKET.has(ticket.status)).length;
  let firstTicketAt: number | null = null;
  for (const ticket of card.tickets) {
    const at = instantOf(ticket.createdAt);
    if (at !== null && (firstTicketAt === null || at < firstTicketAt)) firstTicketAt = at;
  }

  return (
    <TudoSheetFrame
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={footer}
      seq={seq && ready && live ? <ReadySeq seq={seq} mode={ready.mode} /> : null}
    >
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
        {timeFact ? (
          <SheetFact
            label={t("tudoReady.sheet.time")}
            tone={clockOn && (card.due === "due" || card.due === "overdue") ? "warn" : undefined}
          >
            {timeFact}
          </SheetFact>
        ) : null}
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
              const isDone = ticket.status === "READY" || ticket.status === "DELIVERED";
              const baseStation = ticket.kitchenStation?.name ?? t("tudo.sheet.detail.kitchen");
              const createdAt = instantOf(ticket.createdAt);
              const added =
                live && firstTicketAt !== null && createdAt !== null && createdAt - firstTicketAt >= ADDED_AFTER_MS;
              const station = added ? t("tudoReady.sheet.stationAdded", { station: baseStation }) : baseStation;
              const timed = live && clockOn && !isDone ? stationStateOf(ticket, lane === "bar", now, t) : null;
              const ticketFeedback = actions.feedback.get(key);
              const showButton = !isDone && can && !(readyFoot && liveTickets <= 1);
              return (
                <li key={ticket.id} data-done={isDone ? "" : undefined}>
                  <span className="tudo-station">
                    <b>{station}</b>
                    <small
                      className="tudo-tone"
                      data-tone={ticketFeedback?.tone === "error" ? "danger" : timed?.warn ? "warn" : undefined}
                    >
                      {ticketFeedback?.tone === "error"
                        ? ticketFeedback.text
                        : isDone
                          ? t("tudo.sheet.detail.stationReady")
                          : timed
                            ? timed.text
                            : t("tudo.sheet.detail.stationWorking")}
                    </small>
                  </span>
                  {showButton ? (
                    <button
                      type="button"
                      className="tudo-btn"
                      data-variant={readyFoot ? "ghost" : "tonal"}
                      data-size="sm"
                      disabled={working}
                      onClick={() => void actions.markTicketReady(card, ticket)}
                    >
                      {working
                        ? t("tudo.card.working")
                        : readyFoot
                          ? t("tudoReady.sheet.stationOnly")
                          : t("tudo.sheet.detail.ready")}
                    </button>
                  ) : isDone ? (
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

/**
 * "Ver todos": a lista inteira de uma coluna (ou dos motoboys) na folha. Com o
 * Selecionar ligado, quem chama passa o subtitulo ("Selecionar: toque nos
 * pedidos") e a barra das acoes no pe (prototipo aprovado, H5a-2).
 */
export function TudoListSheet({
  title,
  count,
  onClose,
  subtitle,
  footer,
  children,
}: {
  title: string;
  count: number;
  onClose: () => void;
  subtitle?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <TudoSheetFrame
      title={t("tudo.sheet.list.title", { column: title, count })}
      subtitle={subtitle}
      onClose={onClose}
      footer={footer}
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
