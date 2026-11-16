import { Fragment, useRef, type MouseEvent, type ReactNode } from "react";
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
  WifiOff,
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
import {
  ReadyCardActions,
  ReadyDivider,
  ReadyGhostActions,
  ReadySeal,
  ReadyTimeline,
  ReadyUnsnooze,
  Roll,
} from "./TudoReady";
import {
  partnerOfCard,
  readyBeforeLine,
  readyPhaseOf,
  readyWaitText,
  useSeenBefore,
  type CardReady,
  type ReadyHandlers,
  type ReadyLine,
} from "./tudo-ready-view";

/*
 * AS TRES COLUNAS (Novos | Preparando | Prontos) e o cartao do pedido.
 *
 * O cartao e um <article> com DOIS controles de verdade: o nome (abre o
 * pedido) e os botoes do proximo passo. O clique no resto do cartao repete o
 * do nome, mas so por conveniencia de mouse -- teclado e leitor de tela usam
 * os botoes, nunca um "div clicavel". No modo Selecionar, o controle vira uma
 * caixa de marcar real.
 *
 * PRONTO PELO TEMPO (15/11/2026): no relogio, o cartao de Preparando troca o
 * "ha N min" pelo canto do tempo ("pronto em N min", o selo "deve estar
 * pronto", "passou N min do prazo"), a barra de itens pela linha do tempo de
 * 3 px e, no grupo, a linha do endereco pela linha do proximo passo, com
 * Confirmar e +5 (pecas em `TudoReady.tsx`). Fora do relogio, como antes.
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
} & Partial<ReadyHandlers>;

export type CardAbilities = {
  accept: boolean;
  reject: boolean;
  dispatch: boolean;
  handOff: boolean;
  notify: boolean;
  /**
   * Esta pessoa confirma o pronto deste pedido: a permissao de CADA praca viva
   * (cozinha e bar), como o servidor cobra.
   */
  confirm?: boolean;
  /** A praca que falta (`confirmWhyOf`): "Quem cuida da cozinha confirma." */
  confirmWhy?: "kitchen" | "bar" | null;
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

type Translate = (key: string, values?: Record<string, unknown>) => string;

function kindLine(card: TudoCard, t: Translate) {
  if (card.kind === "delivery") {
    return card.place ? `${t("tudo.card.delivery")} · ${card.place}` : t("tudo.card.delivery");
  }
  if (card.kind === "table") {
    return card.tableCode ? t("tudo.card.table", { code: card.tableCode }) : t("tudo.card.salon");
  }
  return t(`tudo.card.${card.kind}`);
}

function payText(card: TudoCard, t: Translate) {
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

/** A linha do proximo passo do cartao no relogio (um lugar so, que rola ao trocar). */
type Slot = {
  key: string;
  tone?: "warn" | "error" | "ok";
  wrap?: boolean;
  role?: "status" | "alert";
  icon: ReactNode;
  body: ReactNode;
  right: string | null;
};

function lineBody(line: ReadyLine): ReactNode {
  if (!line.name) return <span className="tudo-ellipsis">{line.text}</span>;
  return (
    <>
      <span className="tudo-slot-pre">{line.name.pre}</span>
      <span className="tudo-slot-name">{line.name.name}</span>
      <span className="tudo-slot-post">{line.name.post}</span>
    </>
  );
}

/** O conteudo da linha `.tudo-slot` (quem desenha a linha e o cartao). */
function SlotLine({ slot }: { slot: Slot }) {
  return (
    <Roll k={slot.key} className="tudo-slot-roll">
      <span
        className="tudo-slot-in"
        data-tone={slot.tone}
        data-wrap={slot.wrap ? "" : undefined}
        role={slot.role}
      >
        <span className="tudo-slot-main">
          {slot.icon}
          {slot.body}
        </span>
        {slot.right ? (
          <span className="tudo-right" data-cut="">
            {slot.right}
          </span>
        ) : null}
      </span>
    </Roll>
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
  ready = null,
  outline = null,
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
  /** O pronto pelo tempo (gancho do gesto, modo e motoboys). Sem ele, o cartao de antes. */
  ready?: CardReady | null;
  /**
   * O contorno de 2 px por 1,4 s de quem mudou de lugar (o movimento reduzido
   * e o "acende o cartao" do Despachar): ambar ao vencer, verde ao confirmar.
   */
  outline?: "warn" | "ok" | null;
}) {
  const { t } = useTranslation();
  const seen = useSeenBefore();
  const name = card.name || t("tudo.card.noName");
  const partner = partnerOfCard(card);
  const onSurface = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    // O toque num botao troca o rotulo no meio do clique: o alvo sai da arvore
    // e o clique nao pode virar "abrir o pedido" sem querer.
    if (!target.isConnected || !event.currentTarget.contains(target)) return;
    if (target.closest("button, input, a, label")) return;
    if (picking) handlers.toggle(card);
    else handlers.open(card);
  };

  let head: ReactNode;
  let lines: ReactNode[];
  let progress: { value: number; label: string; tone?: string } | null = null;
  let actions: ReactNode = null;
  /** Uma linha de acoes inteira (o pronto pelo tempo desenha a propria). */
  let row: ReactNode = null;
  let tone: string | undefined;
  let phase: string | undefined;
  let flash: string | null = null;
  let nameRight: string | null = null;
  let timeline: ReactNode = null;
  let sr: ReactNode = null;
  let showFeedback = true;
  let fbOk = false;
  /** O indice da linha do proximo passo (a que rola no lugar). */
  let slotAt: number | null = null;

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
    const cancelled = card.cancelledByPartner || card.cancelRequested;
    const mode = ready?.mode ?? "kitchen";
    const view = ready?.view ?? null;
    const wait = view?.waits.get(card.key) ?? null;
    const flashKind = view?.flash.get(card.key) ?? null;
    const offer = view?.unsnoozeOffers.get(card.key) ?? null;
    const snoozing = view?.snoozing.has(card.key) ?? false;
    const online = ready?.online ?? true;
    // `clock` pode faltar no cartao montado a mao (testes antigos): vale nulo.
    const clockOn = !cancelled && card.clock ? card.clock : null;
    const why = abilities.confirmWhy ?? null;
    const may = Boolean(
      ready && handlers.confirm && handlers.undo && handlers.snooze && abilities.confirm && why === null,
    );
    const k3 = mode === "kitchen" && card.due === "overdue" && card.inGroup;
    phase = readyPhaseOf(card, mode);
    flash = flashKind;

    if (clockOn || flashKind === "kitchen") {
      head = (
        <div className="tudo-card-top">
          <OriginTag card={card} />
          <ReadySeal card={card} now={now} kitchenMarked={flashKind === "kitchen"} />
        </div>
      );
    } else {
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
    }

    const itemsText =
      clockOn && card.itemsReady > 0
        ? t("tudo.card.readyOf", { ready: card.itemsReady, total: card.itemsCount })
        : t("tudo.card.items", { count: card.itemsCount });
    if (!clockOn && !wait && flashKind !== "done") {
      lines = [
        <>
          <KindIcon kind={card.kind} />
          <span className="tudo-ellipsis">{kindLine(card, t)}</span>
          <span className="tudo-line-sep" aria-hidden="true">·</span>
          <span>{t("tudo.card.items", { count: card.itemsCount })}</span>
        </>,
      ];
      if (card.itemsCount > 0) {
        progress = {
          value: Math.max(0.04, card.itemsReady / card.itemsCount),
          label: t("tudo.card.readyOf", { ready: card.itemsReady, total: card.itemsCount }),
          tone: card.late ? "warn" : undefined,
        };
      }
    } else {
      const kind = <KindIcon kind={card.kind} />;
      const deadline = clockOn ? clock(clockOn.deadlineAt) : "";
      const until = clockOn
        ? card.due === "due"
          ? t("tudo.ready.line.until", { time: deadline })
          : card.due === "overdue" || card.due === "recheck"
            ? t("tudo.ready.line.deadlineWas", { time: deadline })
            : null
        : null;
      let slot: Slot;
      if (wait || flashKind === "done") {
        const queued = Boolean(wait?.queued);
        slot = {
          key: queued ? "queued" : "wait",
          tone: queued ? "warn" : undefined,
          wrap: queued,
          icon: queued ? <WifiOff size={15} aria-hidden="true" /> : kind,
          body: (
            <span className="tudo-ellipsis">
              {queued ? t("tudo.ready.line.offlineQueued") : readyWaitText(card, ready, t)}
            </span>
          ),
          right: null,
        };
        // O retorno do canal aparece em Prontos, depois do "Pronto" no botao.
        if (flashKind === "done") showFeedback = false;
      } else if (feedback && (card.inGroup || offer || snoozing)) {
        slot = {
          key: `fb:${feedback.at}`,
          tone: feedback.tone,
          wrap: true,
          role: feedback.tone === "ok" ? "status" : "alert",
          icon: feedback.tone === "ok" ? <Check size={15} aria-hidden="true" /> : null,
          body: <span className="tudo-ellipsis">{feedback.text}</span>,
          right: null,
        };
        showFeedback = false;
      } else if (card.inGroup && why !== null) {
        slot = {
          key: "noperm",
          tone: "warn",
          wrap: true,
          icon: null,
          body: (
            <span className="tudo-ellipsis">
              {t(why === "bar" ? "tudo.ready.line.noPermBar" : "tudo.ready.line.noPermKitchen")}
            </span>
          ),
          right: null,
        };
      } else if (card.inGroup && !online) {
        slot = {
          key: "offline",
          tone: "warn",
          wrap: true,
          icon: <WifiOff size={15} aria-hidden="true" />,
          body: <span className="tudo-ellipsis">{t("tudo.ready.line.offline")}</span>,
          right: null,
        };
      } else if (card.inGroup && card.leftEarly) {
        slot = {
          key: "left",
          tone: "warn",
          wrap: true,
          icon: kind,
          body: <span className="tudo-ellipsis">{t("tudo.ready.line.leftEarly")}</span>,
          right: until,
        };
      } else if (k3) {
        slot = {
          key: "k3",
          icon: kind,
          body: <span className="tudo-ellipsis">{t("tudo.ready.line.kitchenPending")}</span>,
          right: until,
        };
      } else if (card.inGroup) {
        const line = readyBeforeLine(card, ready, t);
        slot = { key: "next", tone: line.tone, icon: kind, body: lineBody(line), right: until };
      } else {
        slot = {
          key: "kind",
          icon: kind,
          body: (
            <>
              {card.kind === "delivery" && card.place ? (
                <span className="tudo-ellipsis">
                  <span className="tudo-slot-kind">{t("tudo.card.delivery")} · </span>
                  {card.place}
                </span>
              ) : (
                <span className="tudo-ellipsis">{kindLine(card, t)}</span>
              )}
              <span className="tudo-line-sep" aria-hidden="true">·</span>
              <span className="tudo-slot-items">{itemsText}</span>
            </>
          ),
          right: card.due === "recheck" ? until : null,
        };
      }
      // A mesma hora na linha do nome: so o cartao estreito a mostra (CSS).
      if (slot.right) nameRight = slot.right;
      lines = [<SlotLine slot={slot} />];
      slotAt = 0;
    }
    if (clockOn?.addedAt) {
      lines.push(<span className="tudo-muted-line">{t("tudo.ready.line.added", { time: clock(clockOn.addedAt) })}</span>);
    }
    if (clockOn?.noPrep) {
      lines.push(<span className="tudo-muted-line">{t("tudo.ready.line.noPrep")}</span>);
    }
    if (card.leftEarly && !card.inGroup && !cancelled) {
      lines.push(
        <span className="tudo-tone" data-tone="warn">
          {t("tudo.ready.line.leftEarly")}
        </span>,
      );
    }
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
    if (clockOn) {
      timeline = <ReadyTimeline clock={clockOn} now={now} due={card.due} live={seen} />;
      sr = (
        <>
          <span className="sr-only">
            {t("tudo.ready.sr.clock", { due: clock(clockOn.dueAt), deadline: clock(clockOn.deadlineAt) })}
          </span>
          {ready ? (
            <span className="sr-only" role="status">
              {wait ? t("tudo.ready.sr.waiting") : flashKind === "done" ? t("tudo.ready.sr.saved") : ""}
            </span>
          ) : null}
        </>
      );
    }

    if (ready && !cancelled) {
      const gestures = {
        confirm: handlers.confirm ?? (() => undefined),
        undo: handlers.undo ?? (() => undefined),
        snooze: handlers.snooze ?? (() => undefined),
      };
      const cardActions = (
        <ReadyCardActions card={card} name={name} ready={ready} handlers={gestures} lead={lead} live={seen} />
      );
      if (offer && !wait && !flashKind) {
        row = (
          <ReadyUnsnooze
            name={name}
            armed={Date.now() >= offer.armAt && ready.view.positionArmed(card.key)}
            live={seen}
            onUnsnooze={() => handlers.unsnooze?.(card)}
          />
        );
      } else if (wait || flashKind === "done") {
        row = cardActions;
      } else if (snoozing || flashKind === "kitchen" || (card.inGroup && !card.confirmable)) {
        row = <ReadyGhostActions />;
      } else if (card.inGroup && card.confirmable && may) {
        row = cardActions;
      }
    }
  } else {
    const minutes = minutesSince(card.at, now);
    const waiting = minutes >= 8;
    tone = waiting ? "warn" : undefined;
    fbOk = feedback?.tone === "ok";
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
    } else if (card.next === "notifyIfood" && card.notifyUntil !== null && now < card.notifyUntil) {
      // O sistema ja esta avisando (a varredura ou o confirmar): sem botao.
      actions = (
        <span className="tudo-btn" data-variant="wait" data-grow="" role="status">
          {partner ? t(`tudo.ready.partner.notifying.${partner}`) : t("tudo.card.working")}
        </span>
      );
    } else if (card.next === "notifyIfood" && abilities.notify) {
      if (card.notifyFailed) tone = "warn";
      actions = (
        <button
          type="button"
          className="tudo-btn"
          data-variant="tonal"
          data-grow=""
          disabled={busy}
          onClick={() => handlers.notifyIfood(card)}
        >
          {busy
            ? t("tudo.card.working")
            : partner
              ? t(`tudo.ready.partner.notify.${partner}`)
              : t("tudo.card.notifyIfood")}
        </button>
      );
    } else if (card.next === "awaitIfoodCourier" || card.next === "awaitCustomer") {
      lines = [
        ...lines,
        <span className="tudo-quiet">
          {card.next === "awaitCustomer"
            ? t("tudo.card.awaitCustomer")
            : partner
              ? t(`tudo.ready.partner.courierComing.${partner}`)
              : t("tudo.card.awaitIfoodCourier")}
        </span>,
      ];
    }
  }

  if (card.cancelledByPartner) {
    tone = "warn";
    actions = null;
    row = null;
    lines = [
      ...lines,
      <span className="tudo-tone" data-tone="warn">
        {partner ? t(`tudo.ready.partner.cancelledBy.${partner}`) : t("tudo.card.cancelledByPartner")}
      </span>,
    ];
  } else if (card.cancelRequested) {
    tone = "warn";
    actions = null;
    row = null;
    lines = [
      ...lines,
      <span className="tudo-tone" data-tone="warn">
        {partner ? t(`tudo.ready.partner.cancelRequested.${partner}`) : t("tudo.card.cancelRequested")}
      </span>,
    ];
  }

  const actionRow = row ?? (actions ? <div className="tudo-card-actions">{actions}</div> : null);
  return (
    <article
      className="tudo-card"
      data-tudo-card=""
      data-tudo-flip={card.key}
      data-stage={card.stage}
      data-tone={tone}
      data-phase={phase}
      data-flash={flash ? "" : undefined}
      data-outline={outline ?? undefined}
      data-fb-ok={fbOk ? "" : undefined}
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
        {nameRight ? (
          <span className="tudo-right" aria-hidden="true">
            {nameRight}
          </span>
        ) : null}
      </div>
      {lines.map((line, index) => (
        <div
          className={index === slotAt ? "tudo-card-line tudo-slot" : "tudo-card-line"}
          data-where={card.stage === "ready" && index === 0 ? "" : undefined}
          key={index}
        >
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
      {showFeedback ? <Feedback feedback={feedback} /> : null}
      {actionRow && !picking ? actionRow : null}
      {sr}
      {timeline}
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
  lead,
  leadAt = 0,
  dividerAt = null,
  more,
  fresh,
}: {
  id: ColumnId;
  title: string;
  hint: string;
  hintTone?: "warn" | "ok";
  empty: string;
  cards: readonly TudoCard[];
  revision: string;
  partial: string | null;
  onShowAll: () => void;
  renderCard: (card: TudoCard, index: number) => ReactNode;
  /**
   * O que vem antes dos cartoes, dentro da lista e nunca escondido pela
   * medicao (o cabecalho do grupo). Recebe as chaves que nao couberam.
   */
  lead?: (hidden: ReadonlySet<string>) => ReactNode;
  /** Onde entra o `lead` (o pouso do Novo pedido fica acima do grupo). */
  leadAt?: number;
  /** O divisor "no fogo" entra antes do cartao deste indice (o fim do grupo). */
  dividerAt?: number | null;
  /** O "+ N" proprio da coluna (o ambar de Preparando), no lugar do de sempre. */
  more?: (hidden: ReadonlySet<string>) => ReactNode;
  /**
   * Prontos: os recem-confirmados (`readyTop`, na ordem do toque). Se algum
   * nao coube, a coluna diz quantos acabaram de chegar (verde) e o "+ N" fica
   * verde com o nome do primeiro escondido: nunca escondido sem aviso (espec.
   * 3.5, prototipo aprovado).
   */
  fresh?: readonly string[];
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);
  const hidden = useOverflowCount(listRef, revision);
  const headingId = `tudo-col-${id}`;
  // A medicao esconde sempre um sufixo da lista (`useOverflowCount`).
  const firstHidden = Math.max(0, cards.length - hidden);
  const hiddenKeys: ReadonlySet<string> = new Set(
    hidden > 0 ? cards.slice(firstHidden).map((card) => card.key) : [],
  );
  const freshKeys: ReadonlySet<string> = new Set(fresh ?? []);
  const freshCount = freshKeys.size > 0 ? cards.filter((card) => freshKeys.has(card.key)).length : 0;
  const firstFresh =
    hidden > 0 && freshCount > 0 ? (cards.slice(firstHidden).find((card) => freshKeys.has(card.key)) ?? null) : null;
  const freshName = firstFresh ? firstFresh.name || t("tudo.card.noName") : "";
  const leadNode = lead ? lead(hiddenKeys) : null;
  const leadIndex = Math.min(Math.max(0, leadAt), cards.length);
  const items: ReactNode[] = [];
  cards.forEach((card, index) => {
    if (index === leadIndex && leadNode) items.push(<Fragment key="tudo-lead">{leadNode}</Fragment>);
    if (dividerAt !== null && index === dividerAt && index > 0) {
      items.push(<ReadyDivider key="tudo-divider" hidden={index >= firstHidden && hidden > 0} />);
    }
    items.push(renderCard(card, index));
  });
  if (leadIndex >= cards.length && leadNode) items.push(<Fragment key="tudo-lead">{leadNode}</Fragment>);
  return (
    <section className="tudo-col" data-col={id} aria-labelledby={headingId}>
      <header className="tudo-colhead">
        <h2 id={headingId}>{title}</h2>
        <span className="tudo-count" aria-hidden="true">
          {cards.length}
        </span>
        <span className="tudo-hint" data-tone={firstFresh ? "ok" : hintTone}>
          {firstFresh ? t("tudo.ready.more.freshHint", { count: freshCount }) : hint}
        </span>
      </header>
      <div className="tudo-list" ref={listRef}>
        {items}
        {cards.length === 0 ? (
          <div className="tudo-empty">
            <ClipboardList size={26} strokeWidth={1.6} aria-hidden="true" />
            <span>{empty}</span>
          </div>
        ) : null}
        {/* Dentro da lista, logo depois do ultimo cartao visivel: a medicao
            reserva a linha dele, e a lista nunca muda de altura por causa dele. */}
        {hidden > 0 && more ? (
          more(hiddenKeys)
        ) : hidden > 0 || partial ? (
          <button
            type="button"
            className="tudo-more"
            data-tone={id === "novos" ? "alert" : firstFresh ? "ok" : undefined}
            onClick={onShowAll}
          >
            {firstFresh
              ? t("tudo.ready.more.seeAll", {
                  label:
                    hidden > 1
                      ? t("tudo.ready.more.freshMany", { name: freshName, count: hidden - 1 })
                      : t("tudo.ready.more.fresh", { name: freshName }),
                })
              : hidden > 0
                ? t(id === "novos" ? "tudo.columns.moreNew" : "tudo.columns.more", { count: hidden })
                : partial}
          </button>
        ) : null}
      </div>
    </section>
  );
}
