import { useRef, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Bike,
  CalendarClock,
  Check,
  ClipboardList,
  Clock,
  ShoppingBag,
  Store,
  UtensilsCrossed,
} from "lucide-react";
import type { TudoFeedback } from "./use-tudo-actions";
import {
  minutesSince,
  counterOwes,
  minutesUntil,
  type TudoCard,
  type TudoKind,
} from "./tudo-model";
import { clock, money, useOverflowCount } from "./tudo-view";

/*
 * AS TRES COLUNAS (Novos | Preparando | Prontos) e o cartao do pedido.
 *
 * O cartao e um <article> com DOIS controles de verdade: o nome (abre o
 * pedido) e os botoes do proximo passo. O clique no resto do cartao repete o
 * do nome, mas so por conveniencia de mouse -- teclado e leitor de tela usam
 * os botoes, nunca um "div clicavel". No modo Selecionar, o controle vira uma
 * caixa de marcar real.
 */

export type ColumnId = "novos" | "prep" | "ready";

export type CardHandlers = {
  open: (card: TudoCard) => void;
  toggle: (card: TudoCard) => void;
  accept: (card: TudoCard) => void;
  reject: (card: TudoCard) => void;
  dispatch: (card: TudoCard) => void;
  handOff: (card: TudoCard) => void;
  notifyIfood: (card: TudoCard) => void;
};

export type CardAbilities = {
  accept: boolean;
  reject: boolean;
  dispatch: boolean;
  handOff: boolean;
  notify: boolean;
};

/** Pedido do link esperando aceite ha mais que isto acende o aviso. */
const NEW_WAIT_WARN_MIN = 5;

const KIND_ICON: Record<TudoKind, typeof Bike> = {
  delivery: Bike,
  takeaway: ShoppingBag,
  counter: Store,
  table: UtensilsCrossed,
};

export function KindIcon({ kind, size = 15 }: { kind: TudoKind; size?: number }) {
  const Icon = KIND_ICON[kind];
  return <Icon size={size} strokeWidth={2.1} aria-hidden="true" />;
}

function OriginTag({ card }: { card: TudoCard }) {
  const { t } = useTranslation();
  if (card.source === "ifood") {
    return <span className="tudo-src" data-origin="ifood">{t("tudo.card.ifood")}</span>;
  }
  if (card.source === "ninetynine") {
    return <span className="tudo-src" data-origin="ninetynine">{t("tudo.card.ninetyNineFood")}</span>;
  }
  if (card.source === "link") {
    return <span className="tudo-src" data-origin="link">{t("tudo.card.link")}</span>;
  }
  return (
    <span className="tudo-kind">
      <KindIcon kind={card.kind} />
      {card.kind === "table" && card.tableCode
        ? t("tudo.card.table", { code: card.tableCode })
        : t(`tudo.card.${card.kind === "table" ? "salon" : card.kind}`)}
    </span>
  );
}

function kindLine(card: TudoCard, t: (key: string, values?: Record<string, unknown>) => string) {
  if (card.kind === "delivery") {
    return card.place ? `${t("tudo.card.delivery")} · ${card.place}` : t("tudo.card.delivery");
  }
  if (card.kind === "table") {
    return card.tableCode ? t("tudo.card.table", { code: card.tableCode }) : t("tudo.card.salon");
  }
  return t(`tudo.card.${card.kind}`);
}

function payText(card: TudoCard, t: (key: string, values?: Record<string, unknown>) => string) {
  // Pago no link com a conta ainda sem o registro: pago, mas diz de onde.
  if (card.prepaid) return card.paidUnsettled ? t("tudo.card.paidLink") : t("tudo.card.paid");
  // Pix ou cartao do link sem o dinheiro: nem "ja pago" nem "cobrar".
  if (card.payPending) return t("tudo.card.payPending");
  if (card.remainingCents !== null && card.remainingCents > 0 && (card.paidCents > 0 || counterOwes(card))) {
    return t("tudo.card.toReceive", { amount: money(card.remainingCents) });
  }
  return card.kind === "delivery" ? t("tudo.card.payOnDelivery") : t("tudo.card.payOnPickup");
}

function Feedback({ feedback }: { feedback: TudoFeedback | undefined }) {
  if (!feedback) return null;
  return (
    <p
      className="tudo-feedback"
      data-tone={feedback.tone}
      role={feedback.tone === "ok" ? "status" : "alert"}
    >
      {feedback.tone === "ok" ? <Check size={14} aria-hidden="true" /> : null}
      <span>{feedback.text}</span>
    </p>
  );
}

export function TudoCardView({
  card,
  now,
  lead,
  picking,
  picked,
  busy,
  feedback,
  dimmed,
  abilities,
  handlers,
}: {
  card: TudoCard;
  now: number;
  lead: boolean;
  picking: boolean;
  picked: boolean;
  busy: boolean;
  feedback: TudoFeedback | undefined;
  dimmed: boolean;
  abilities: CardAbilities;
  handlers: CardHandlers;
}) {
  const { t } = useTranslation();
  const name = card.name || t("tudo.card.noName");
  const onSurface = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("button, input, a")) return;
    if (picking) handlers.toggle(card);
    else handlers.open(card);
  };

  let head: ReactNode;
  let lines: ReactNode[];
  let progress: { value: number; label: string; tone?: string } | null = null;
  let actions: ReactNode = null;
  let tone: string | undefined;

  if (card.stage === "new") {
    const left = card.deadlineAt !== null ? minutesUntil(card.deadlineAt, now) : null;
    const waited = minutesSince(card.at, now);
    const urgent = left !== null ? left <= 3 : waited >= NEW_WAIT_WARN_MIN;
    tone = urgent ? "warn" : undefined;
    head = (
      <div className="tudo-card-top">
        <OriginTag card={card} />
        {card.scheduledFor ? (
          <span className="tudo-when">
            <CalendarClock size={14} aria-hidden="true" />
            {t("tudo.card.scheduled", { time: clock(card.scheduledFor) })}
          </span>
        ) : left !== null ? (
          <span className="tudo-when" data-tone={urgent ? "warn" : undefined}>
            <Clock size={14} aria-hidden="true" />
            {left <= 0 ? t("tudo.card.acceptNow") : t("tudo.card.acceptIn", { minutes: left })}
          </span>
        ) : (
          <span className="tudo-when" data-tone={urgent ? "warn" : undefined}>
            <Clock size={14} aria-hidden="true" />
            {waited < 1 ? t("tudo.card.justNow") : t("tudo.card.since", { minutes: waited })}
          </span>
        )}
      </div>
    );
    lines = [
      <>
        <KindIcon kind={card.kind} />
        <span className="tudo-ellipsis">{kindLine(card, t)}</span>
      </>,
      <>
        <span
          className="tudo-ellipsis tudo-tone"
          data-tone={card.prepaid ? (card.paidUnsettled ? "warn" : "ok") : counterOwes(card) || card.payPending ? "warn" : undefined}
        >
          {payText(card, t)}
        </span>
        <span className="tudo-line-sep" aria-hidden="true">·</span>
        <span>{t("tudo.card.items", { count: card.itemsCount })}</span>
      </>,
    ];
    if (card.deadlineAt !== null && !card.scheduledFor) {
      const span = Math.max(1, card.deadlineAt - card.at);
      const value = Math.max(0.02, Math.min(1, (card.deadlineAt - now) / span));
      progress = { value, label: "", tone: urgent ? "warn" : undefined };
    }
    actions = (
      <>
        {abilities.accept ? (
          <button
            type="button"
            className="tudo-btn"
            data-variant="primary"
            data-grow=""
            disabled={busy}
            onClick={() => handlers.accept(card)}
          >
            {busy ? t("tudo.card.working") : t("tudo.card.accept")}
          </button>
        ) : null}
        {abilities.reject ? (
          <button
            type="button"
            className="tudo-btn"
            data-variant="ghost"
            disabled={busy}
            onClick={() => handlers.reject(card)}
          >
            {t("tudo.card.reject")}
          </button>
        ) : null}
      </>
    );
  } else if (card.stage === "prep") {
    const minutes = minutesSince(card.at, now);
    tone = card.late ? "warn" : undefined;
    head = (
      <div className="tudo-card-top">
        <OriginTag card={card} />
        <span className="tudo-when" data-tone={card.late ? "warn" : undefined}>
          {card.scheduledFor ? (
            <>
              <CalendarClock size={14} aria-hidden="true" />
              {t("tudo.card.scheduled", { time: clock(card.scheduledFor) })}
            </>
          ) : card.late ? (
            t("tudo.card.late", { minutes })
          ) : minutes < 1 ? (
            t("tudo.card.justNow")
          ) : (
            t("tudo.card.since", { minutes })
          )}
        </span>
      </div>
    );
    lines = [
      <>
        <KindIcon kind={card.kind} />
        <span className="tudo-ellipsis">{kindLine(card, t)}</span>
        <span className="tudo-line-sep" aria-hidden="true">·</span>
        <span>{t("tudo.card.items", { count: card.itemsCount })}</span>
      </>,
    ];
    // Pix ou cartao do link sem o dinheiro: o cartao diz, em vez de "falta".
    if (card.payPending) {
      lines.push(
        <span className="tudo-tone" data-tone="warn">
          {t("tudo.card.payPending")}
        </span>,
      );
    } else if (counterOwes(card)) {
      // Balcao e retirada que ficaram a receber: o cartao diz enquanto deve (#21).
      lines.push(
        <span className="tudo-tone" data-tone="warn">
          {t("tudo.card.toReceive", { amount: money(card.remainingCents ?? 0) })}
        </span>,
      );
    }
    if (card.itemsCount > 0) {
      progress = {
        value: Math.max(0.04, card.itemsReady / card.itemsCount),
        label: t("tudo.card.readyOf", { ready: card.itemsReady, total: card.itemsCount }),
        tone: card.late ? "warn" : undefined,
      };
    }
  } else {
    const minutes = minutesSince(card.at, now);
    const waiting = minutes >= 8;
    tone = waiting ? "warn" : undefined;
    head = (
      <div className="tudo-card-top">
        <OriginTag card={card} />
        <span className="tudo-when" data-tone={waiting ? "warn" : undefined}>
          {minutes < 1 ? t("tudo.card.readyNow") : t("tudo.card.readySince", { minutes })}
        </span>
      </div>
    );
    if (card.kind === "table") {
      lines = [
        <>
          <KindIcon kind={card.kind} />
          <span>{t("tudo.card.items", { count: card.itemsCount })}</span>
        </>,
      ];
    } else {
      lines = [
        card.kind === "delivery" && card.place ? (
          <>
            <KindIcon kind={card.kind} />
            <span className="tudo-ellipsis">{card.place}</span>
          </>
        ) : (
          <>
            <KindIcon kind={card.kind} />
            <span>{kindLine(card, t)}</span>
          </>
        ),
        <>
          <b className="tudo-amount">{money(card.totalCents)}</b>
          <span className="tudo-line-sep" aria-hidden="true">·</span>
          <span
            className="tudo-tone"
            data-tone={
              card.paidUnsettled || (!card.prepaid && (card.paidCents > 0 || counterOwes(card) || card.payPending))
                ? "warn"
                : undefined
            }
          >
            {payText(card, t)}
          </span>
        </>,
      ];
    }
    const variant = lead ? "primary" : "tonal";
    if (card.next === "dispatch" && abilities.dispatch) {
      actions = (
        <button
          type="button"
          className="tudo-btn"
          data-variant={variant}
          data-grow=""
          disabled={busy}
          onClick={() => handlers.dispatch(card)}
        >
          <Bike size={17} aria-hidden="true" />
          {t("tudo.card.dispatch")}
        </button>
      );
    } else if ((card.next === "handOff" || card.next === "serve") && abilities.handOff) {
      actions = (
        <button
          type="button"
          className="tudo-btn"
          data-variant={variant}
          data-grow=""
          disabled={busy}
          onClick={() => handlers.handOff(card)}
        >
          {card.next === "serve" ? (
            <>
              <UtensilsCrossed size={16} aria-hidden="true" />
              {t("tudo.card.serve", { code: card.tableCode ?? "" })}
            </>
          ) : (
            <>
              <ShoppingBag size={16} aria-hidden="true" />
              {busy ? t("tudo.card.working") : t("tudo.card.handOff")}
            </>
          )}
        </button>
      );
    } else if (card.next === "notifyIfood" && abilities.notify) {
      actions = (
        <button
          type="button"
          className="tudo-btn"
          data-variant="tonal"
          data-grow=""
          disabled={busy}
          onClick={() => handlers.notifyIfood(card)}
        >
          {busy ? t("tudo.card.working") : t("tudo.card.notifyIfood")}
        </button>
      );
    } else if (card.next === "awaitIfoodCourier" || card.next === "awaitCustomer") {
      lines = [
        ...lines,
        <span className="tudo-quiet">
          {t(card.next === "awaitIfoodCourier" ? "tudo.card.awaitIfoodCourier" : "tudo.card.awaitCustomer")}
        </span>,
      ];
    }
  }

  if (card.cancelledByPartner) {
    tone = "warn";
    actions = null;
    lines = [...lines, <span className="tudo-tone" data-tone="warn">{t("tudo.card.cancelledByPartner")}</span>];
  } else if (card.cancelRequested) {
    tone = "warn";
    actions = null;
    lines = [...lines, <span className="tudo-tone" data-tone="warn">{t("tudo.card.cancelRequested")}</span>];
  }

  return (
    <article
      className="tudo-card"
      data-tudo-card=""
      data-tudo-flip={card.key}
      data-stage={card.stage}
      data-tone={tone}
      data-lead={lead ? "" : undefined}
      data-picked={picked ? "" : undefined}
      data-dim={dimmed ? "" : undefined}
      data-busy={busy ? "" : undefined}
      onClick={onSurface}
    >
      {picking ? (
        <label className="tudo-pick">
          <input
            type="checkbox"
            checked={picked}
            onChange={() => handlers.toggle(card)}
            aria-label={t("tudo.card.pick", { name })}
          />
          <span className="tudo-pick-box" aria-hidden="true">
            {picked ? <Check size={14} strokeWidth={3} /> : null}
          </span>
        </label>
      ) : null}
      {head}
      <div className="tudo-card-row">
        <button
          type="button"
          className="tudo-card-name"
          onClick={() => (picking ? handlers.toggle(card) : handlers.open(card))}
          aria-label={picking ? t("tudo.card.pick", { name }) : t("tudo.card.open", { name })}
          tabIndex={picking ? -1 : 0}
        >
          {name}
          {card.brand ? <small className="tudo-brand">{card.brand}</small> : null}
        </button>
        {card.stage === "new" ? <b className="tudo-amount">{money(card.totalCents)}</b> : null}
      </div>
      {lines.map((line, index) => (
        <div className="tudo-card-line" key={index}>
          {line}
        </div>
      ))}
      {progress ? (
        <div className="tudo-progress-wrap">
          <span
            className="tudo-progress"
            data-tone={progress.tone}
            role={progress.label ? "img" : undefined}
            aria-label={progress.label || undefined}
            aria-hidden={progress.label ? undefined : true}
          >
            <i style={{ transform: `scaleX(${progress.value.toFixed(3)})` }} />
          </span>
          {progress.label ? <small className="tudo-progress-label">{progress.label}</small> : null}
        </div>
      ) : null}
      <Feedback feedback={feedback} />
      {actions && !picking ? <div className="tudo-card-actions">{actions}</div> : null}
    </article>
  );
}

export function TudoColumn({
  id,
  title,
  hint,
  hintTone,
  empty,
  cards,
  revision,
  partial,
  onShowAll,
  renderCard,
}: {
  id: ColumnId;
  title: string;
  hint: string;
  hintTone?: "warn";
  empty: string;
  cards: readonly TudoCard[];
  revision: string;
  partial: string | null;
  onShowAll: () => void;
  renderCard: (card: TudoCard, index: number) => ReactNode;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);
  const hidden = useOverflowCount(listRef, revision);
  const headingId = `tudo-col-${id}`;
  return (
    <section className="tudo-col" data-col={id} aria-labelledby={headingId}>
      <header className="tudo-colhead">
        <h2 id={headingId}>{title}</h2>
        <span className="tudo-count" aria-hidden="true">
          {cards.length}
        </span>
        <span className="tudo-hint" data-tone={hintTone}>
          {hint}
        </span>
      </header>
      <div className="tudo-list" ref={listRef}>
        {cards.length > 0 ? (
          cards.map((card, index) => renderCard(card, index))
        ) : (
          <div className="tudo-empty">
            <ClipboardList size={26} strokeWidth={1.6} aria-hidden="true" />
            <span>{empty}</span>
          </div>
        )}
        {/* Dentro da lista, logo depois do ultimo cartao visivel: a medicao
            reserva a linha dele, e a lista nunca muda de altura por causa dele. */}
        {hidden > 0 || partial ? (
          <button
            type="button"
            className="tudo-more"
            data-tone={id === "novos" ? "alert" : undefined}
            onClick={onShowAll}
          >
            {hidden > 0
              ? t(id === "novos" ? "tudo.columns.moreNew" : "tudo.columns.more", { count: hidden })
              : partial}
          </button>
        ) : null}
      </div>
    </section>
  );
}
