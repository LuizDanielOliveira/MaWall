import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCcw, Bike, Check, Undo2 } from "lucide-react";
import type { DeliveryDto } from "../../lib/api";
import { moneyInputErrorKey, parseMoneyInput } from "../../ui/formatters";
import { tudoCollectBody, tudoCollectCta, tudoCollectFailure } from "./tudo-collect";
import type { BatchResult, TudoActions } from "./use-tudo-actions";
import {
  CHANGE_FUND_CHOICES,
  type CourierBlock,
  type CourierChoice,
  type CourierPanel,
  type CourierStop,
  type TudoCard,
  settleStartMethod,
} from "./tudo-model";
import { clock, firstName, initialOf, money } from "./tudo-view";
import { TudoSheetFrame } from "./TudoSheet";
import { ReadyAwaitNothing, ReadyAwaitSection } from "./TudoReady";

/*
 * AS FOLHAS DE ENTREGA. Cada uma faz o que a tela de Entregas ja faz, na
 * mesma ordem de chamadas; a diferenca e que aqui tudo fica a um toque do
 * pedido, sem trocar de tela.
 *
 * PRONTO PELO TEMPO (15/11/2026): o Despachar ganha "Falta confirmar o pronto
 * (N)", so informativo -- "esta pronto" e "pode sair" nunca viram um gesto
 * so. Tocar numa linha fecha a folha e leva ao cartao em Preparando.
 */

/**
 * A parada da fila sai no "Saiu"? So a pronta sai (o servidor deixa a que
 * esta na cozinha). `unknown` quando a tela nao tem o pedido nem o estado da
 * cozinha da entrega -- ai a composicao esperada nao e mandada.
 */
function stopReadiness(stop: CourierStop): "ready" | "cooking" | "unknown" {
  if (stop.card?.order) return stop.card.order.status === "READY" ? "ready" : "cooking";
  const kitchen = (stop.delivery as DeliveryDto & { kitchenState?: string | null }).kitchenState;
  if (kitchen === "READY") return "ready";
  return typeof kitchen === "string" ? "cooking" : "unknown";
}

function nameOf(delivery: DeliveryDto, cards: ReadonlyMap<string, TudoCard>): string {
  return cards.get(delivery.id)?.name || delivery.customerName;
}

function ChoiceRow({
  choice,
  checked,
  onPick,
  group,
}: {
  choice: CourierChoice;
  checked: boolean;
  onPick: () => void;
  group: string;
}) {
  const { t } = useTranslation();
  const state = choice.leavesNow
    ? t("tudo.sheet.dispatch.leavesNow")
    : choice.phase === "onRoute"
      ? choice.backAt
        ? t("tudo.sheet.dispatch.onRoad", { time: clock(choice.backAt) })
        : t("tudo.sheet.dispatch.onRoadNoTime")
      : choice.phase === "offline"
        ? t("tudo.sheet.dispatch.offline")
        : t("tudo.sheet.dispatch.returning");
  return (
    <label className="tudo-choice" data-checked={checked ? "" : undefined} data-tone={choice.leavesNow ? "ok" : undefined}>
      <input type="radio" name={group} checked={checked} onChange={onPick} />
      <span className="tudo-avatar" aria-hidden="true">
        {initialOf(choice.courier.name)}
      </span>
      <span className="tudo-choice-text">
        <b>{choice.courier.name}</b>
        <small>{state}</small>
      </span>
      {checked ? <Check size={17} aria-hidden="true" className="tudo-choice-check" /> : null}
    </label>
  );
}

function ChangeFund({
  value,
  other,
  onValue,
  onOther,
  error,
}: {
  value: number | "other";
  other: string;
  onValue: (value: number | "other") => void;
  onOther: (text: string) => void;
  error: string | null;
}) {
  const { t } = useTranslation();
  return (
    <section className="tudo-sec">
      <h3>
        <span className="tudo-step" aria-hidden="true">3</span>
        {t("tudo.sheet.dispatch.change")}
      </h3>
      <div className="tudo-chips" role="radiogroup" aria-label={t("tudo.sheet.dispatch.change")}>
        {CHANGE_FUND_CHOICES.map((cents) => (
          <button
            key={cents}
            type="button"
            role="radio"
            aria-checked={value === cents}
            className="tudo-chip"
            onClick={() => onValue(cents)}
          >
            {cents === 0 ? t("tudo.sheet.dispatch.changeNone") : money(cents)}
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={value === "other"}
          className="tudo-chip"
          onClick={() => onValue("other")}
        >
          {t("tudo.sheet.dispatch.changeOther")}
        </button>
      </div>
      {value === "other" ? (
        <input
          className="tudo-input"
          inputMode="decimal"
          autoFocus
          value={other}
          onChange={(event) => onOther(event.target.value)}
          aria-label={t("tudo.sheet.dispatch.change")}
          aria-invalid={error ? true : undefined}
        />
      ) : null}
      <p className="tudo-muted" data-tone={error ? "danger" : undefined}>
        {error ?? t("tudo.sheet.dispatch.changeHint")}
      </p>
    </section>
  );
}

export function TudoDispatchSheet({
  panel,
  choices,
  cardsByDelivery,
  initialCourierId,
  initialDeliveryIds,
  actions,
  onDone,
  onClose,
  awaiting = [],
  onShowAwaiting,
}: {
  panel: CourierPanel;
  choices: readonly CourierChoice[];
  cardsByDelivery: ReadonlyMap<string, TudoCard>;
  initialCourierId: string | null;
  initialDeliveryIds: readonly string[];
  actions: TudoActions;
  onDone: (courierId: string, text: string, tone?: "ok" | "warn") => void;
  onClose: () => void;
  /** As entregas da loja que ainda esperam a confirmacao do pronto (`awaitingOwnDelivery`). */
  awaiting?: readonly TudoCard[];
  /** Tocar numa delas: a tela fecha a folha e leva ao cartao. */
  onShowAwaiting?: (card: TudoCard) => void;
}) {
  const { t } = useTranslation();
  const preferred =
    initialCourierId ?? choices.find((choice) => choice.leavesNow)?.courier.id ?? null;
  const [courierId, setCourierId] = useState<string | null>(preferred);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => {
    const initial = initialDeliveryIds.filter((id) => panel.pending.some((delivery) => delivery.id === id));
    if (initial.length > 0) return new Set(initial);
    // "Escolher pedidos" do motoboy LIVRE e sem fila: sugere a mais antiga,
    // nunca todas. Vindo do "Despachar N" da fila, nada a mais vem marcado:
    // o botao diz exatamente o que esta na fila dele.
    const start = panel.blocks.find((block) => block.courier.id === initialCourierId);
    return new Set(start?.phase === "free" && panel.pending[0] ? [panel.pending[0].id] : []);
  });
  const [fund, setFund] = useState<number | "other">(0);
  const [other, setOther] = useState("");
  /** Ja atribuido; falta so o "Saiu" com a confirmacao de que ele esta aqui. */
  const [presence, setPresence] = useState<{
    courierId: string;
    name: string;
    anchorDeliveryId: string;
    changeFundCents: number;
  } | null>(null);
  /** Depois de um "a saida mudou", o proximo toque despacha o que esta pronto agora. */
  const [acceptCurrent, setAcceptCurrent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const choice = choices.find((entry) => entry.courier.id === courierId) ?? null;
  const block = panel.blocks.find((entry) => entry.courier.id === courierId) ?? null;
  const queued = block && block.phase === "queue" ? block.queue : [];
  const chosen = panel.pending.filter((delivery) => picked.has(delivery.id));
  const queuedReady = queued.filter((stop) => stopReadiness(stop) === "ready");
  const total = chosen.length + (choice?.leavesNow ? queuedReady.length : 0);
  const expectedStopIds =
    acceptCurrent || queued.some((stop) => stopReadiness(stop) === "unknown")
      ? null
      : [...chosen.map((delivery) => delivery.id), ...queuedReady.map((stop) => stop.delivery.id)];
  const fundResult =
    fund === "other" ? parseMoneyInput(other, { minCents: 0, maxCents: 100_000_00 }) : null;
  const fundCents = fund === "other" ? (fundResult?.ok ? fundResult.cents : null) : fund;
  const fundError =
    fund === "other" && other.trim() && fundResult && !fundResult.ok
      ? t(moneyInputErrorKey(fundResult.code))
      : null;
  const name = choice ? firstName(choice.courier.name) || choice.courier.name : "";
  const ready = Boolean(choice) && total > 0 && (!choice?.leavesNow || fundCents !== null);

  type Outcome = Awaited<ReturnType<TudoActions["dispatch"]>>;
  const settle = (outcome: Outcome, target: { courierId: string; name: string; fund: number }) => {
    if (outcome.kind === "out") {
      onDone(target.courierId, t("tudo.sheet.dispatch.doneOut", { name: target.name }));
    } else if (outcome.kind === "queued") {
      onDone(target.courierId, t("tudo.sheet.dispatch.doneQueue", { name: target.name }));
    } else if (outcome.kind === "presence") {
      // O motoboy JA ficou com os pedidos; a fase dele no painel vira
      // "voltando", entao a confirmacao guarda o alvo e manda o "Saiu" direto.
      setPresence({
        courierId: target.courierId,
        name: target.name,
        anchorDeliveryId: outcome.anchorDeliveryId,
        changeFundCents: target.fund,
      });
    } else if (outcome.kind === "runActive") {
      onDone(target.courierId, t("tudo.sheet.dispatch.runActive"), "warn");
    } else if (outcome.kind === "changed") {
      setAcceptCurrent(true);
      setError(t("tudo.sheet.dispatch.changed"));
    } else {
      setError(outcome.reason);
    }
  };

  const send = async () => {
    if (!choice || sending) return;
    setSending(true);
    setError(null);
    const target = { courierId: choice.courier.id, name, fund: fundCents ?? 0 };
    const outcome = await actions.dispatch({
      courierId: choice.courier.id,
      deliveries: chosen,
      leavesNow: choice.leavesNow,
      changeFundCents: target.fund,
      anchorDeliveryId: queued[0]?.delivery.id ?? null,
      expectedStopIds,
    });
    setSending(false);
    settle(outcome, target);
  };

  const confirmPresence = async () => {
    if (!presence || sending) return;
    setSending(true);
    setError(null);
    const outcome = await actions.dispatch({
      courierId: presence.courierId,
      deliveries: [],
      leavesNow: true,
      changeFundCents: presence.changeFundCents,
      courierPresent: true,
      anchorDeliveryId: presence.anchorDeliveryId,
    });
    setSending(false);
    settle(outcome, { courierId: presence.courierId, name: presence.name, fund: presence.changeFundCents });
  };

  if (presence) {
    return (
      <TudoSheetFrame
        title={t("tudo.sheet.dispatch.presence", { name: presence.name })}
        onClose={onClose}
        footer={
          <div className="tudo-sheet-actions">
            <button
              type="button"
              className="tudo-btn"
              data-variant="primary"
              data-grow=""
              disabled={sending}
              onClick={() => void confirmPresence()}
            >
              {sending ? t("tudo.card.working") : t("tudo.sheet.dispatch.presenceYes")}
            </button>
            <button type="button" className="tudo-btn" data-variant="ghost" onClick={onClose}>
              {t("tudo.sheet.keep")}
            </button>
          </div>
        }
      >
        <p>{t("tudo.sheet.dispatch.presenceHint")}</p>
        {error ? (
          <p className="tudo-feedback" data-tone="error" role="alert">
            {error}
          </p>
        ) : null}
      </TudoSheetFrame>
    );
  }

  const footer = (
    <>
      {error ? (
        <p className="tudo-feedback" data-tone="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="tudo-sheet-actions">
        <button
          type="button"
          className="tudo-btn"
          data-variant="primary"
          data-grow=""
          disabled={!ready || sending}
          onClick={() => void send()}
        >
          <Bike size={18} aria-hidden="true" />
          {sending
            ? t("tudo.card.working")
            : !choice
              ? t("tudo.sheet.dispatch.pickCourier")
              : total === 0
                ? t("tudo.sheet.dispatch.pickStops")
                : choice.leavesNow
                  ? t("tudo.sheet.dispatch.go", { count: total, name })
                  : t("tudo.sheet.dispatch.queue", { count: chosen.length, name })}
        </button>
      </div>
    </>
  );

  return (
    <TudoSheetFrame title={t("tudo.sheet.dispatch.title")} onClose={onClose} footer={footer}>
      <section className="tudo-sec">
        <h3>
          <span className="tudo-step" aria-hidden="true">1</span>
          {t("tudo.sheet.dispatch.who")}
        </h3>
        {choices.length === 0 ? (
          <p className="tudo-muted">{t("tudo.sheet.dispatch.noCourier")}</p>
        ) : (
          <div className="tudo-choices" role="radiogroup" aria-label={t("tudo.sheet.dispatch.who")}>
            {choices.map((entry) => (
              <ChoiceRow
                key={entry.courier.id}
                group="tudo-dispatch-courier"
                choice={entry}
                checked={entry.courier.id === courierId}
                onPick={() => setCourierId(entry.courier.id)}
              />
            ))}
          </div>
        )}
        {choice && !choice.leavesNow ? <p className="tudo-callout">{t("tudo.sheet.dispatch.queueNote")}</p> : null}
      </section>

      <section className="tudo-sec">
        <h3>
          <span className="tudo-step" aria-hidden="true">2</span>
          {t("tudo.sheet.dispatch.what")}
        </h3>
        {panel.pending.length === 0 && queued.length === 0 ? (
          <ReadyAwaitNothing count={awaiting.length} fallback={t("tudo.sheet.dispatch.nothing")} />
        ) : (
          <ul className="tudo-checklist">
            {panel.pending.map((delivery) => {
              const on = picked.has(delivery.id);
              const card = cardsByDelivery.get(delivery.id);
              return (
                <li key={delivery.id}>
                  <label className="tudo-check" data-checked={on ? "" : undefined}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        setPicked((current) => {
                          const next = new Set(current);
                          if (next.has(delivery.id)) next.delete(delivery.id);
                          else next.add(delivery.id);
                          return next;
                        })
                      }
                    />
                    <span className="tudo-check-text">
                      <b>{nameOf(delivery, cardsByDelivery)}</b>
                      <small>
                        {[delivery.neighborhood || delivery.addressLine, money(card?.totalCents ?? delivery.totalCents)]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {choice?.leavesNow && queuedReady.length > 0 ? (
          <p className="tudo-callout">{t("tudo.sheet.dispatch.alsoInQueue", { count: queuedReady.length })}</p>
        ) : null}
      </section>

      {onShowAwaiting ? <ReadyAwaitSection cards={awaiting} onShow={onShowAwaiting} /> : null}

      {choice?.leavesNow ? (
        <ChangeFund
          value={fund}
          other={other}
          onValue={(value) => {
            setFund(value);
            if (value !== "other") setOther("");
          }}
          onOther={setOther}
          error={fundError}
        />
      ) : null}
    </TudoSheetFrame>
  );
}

const SWAP_REASONS = ["bike", "shift", "route", "customer"] as const;

function ReasonPicker({
  reasons,
  base,
  value,
  onValue,
  other,
  onOther,
  optional,
}: {
  reasons: readonly string[];
  base: string;
  value: string | null;
  onValue: (value: string | null) => void;
  other: string;
  onOther: (text: string) => void;
  optional?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="tudo-chips" role="radiogroup" aria-label={t(`${base}.reason`)}>
        {reasons.map((reason) => (
          <button
            key={reason}
            type="button"
            role="radio"
            aria-checked={value === reason}
            className="tudo-chip"
            onClick={() => onValue(optional && value === reason ? null : reason)}
          >
            {t(`${base}.reasons.${reason}`)}
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={value === "other"}
          className="tudo-chip"
          onClick={() => onValue(optional && value === "other" ? null : "other")}
        >
          {t("tudo.sheet.other")}
        </button>
      </div>
      {value === "other" ? (
        <textarea
          className="tudo-input"
          rows={2}
          maxLength={200}
          autoFocus
          value={other}
          placeholder={t("tudo.sheet.otherPlaceholder")}
          aria-label={t("tudo.sheet.other")}
          onChange={(event) => onOther(event.target.value)}
        />
      ) : null}
    </>
  );
}

export function TudoSwapSheet({
  deliveries,
  choices,
  cardsByDelivery,
  actions,
  onDone,
  onResult,
  onClose,
  courierNames,
}: {
  deliveries: readonly DeliveryDto[];
  choices: readonly CourierChoice[];
  cardsByDelivery: ReadonlyMap<string, TudoCard>;
  actions: TudoActions;
  onDone: (courierId: string, text: string) => void;
  onResult: (result: BatchResult) => void;
  onClose: () => void;
  /** Nome de cada motoboy (para "saiu de X, mas nao entrou na fila de Y"). */
  courierNames: ReadonlyMap<string, string>;
}) {
  const { t } = useTranslation();
  const [to, setTo] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [sending, setSending] = useState(false);
  const out = deliveries.some((delivery) => delivery.status === "DISPATCHED");
  const target = choices.find((choice) => choice.courier.id === to) ?? null;
  const reasonText =
    reason === "other" ? other.trim() : reason ? t(`tudo.sheet.swap.reasons.${reason}`) : "";
  const ready = Boolean(target) && reasonText.length >= 3 && deliveries.length > 0;
  const name = target ? firstName(target.courier.name) || target.courier.name : "";
  const names = useMemo(
    () => new Map(deliveries.map((delivery) => [delivery.id, nameOf(delivery, cardsByDelivery)])),
    [cardsByDelivery, deliveries],
  );
  const title =
    deliveries.length > 1
      ? t("tudo.sheet.swap.titleMany", { count: deliveries.length })
      : t("tudo.sheet.swap.title");
  return (
    <TudoSheetFrame
      title={title}
      subtitle={deliveries.length === 1 ? names.get(deliveries[0].id) : undefined}
      onClose={onClose}
      footer={
        <div className="tudo-sheet-actions">
          <button
            type="button"
            className="tudo-btn"
            data-variant="primary"
            data-grow=""
            disabled={!ready || sending}
            onClick={async () => {
              if (!target) return;
              setSending(true);
              const result = await actions.swap({
                deliveries,
                toCourierId: target.courier.id,
                toName: name,
                fromNames: courierNames,
                reason: reasonText,
                names,
              });
              setSending(false);
              if (result.failures.length === 0) {
                onDone(target.courier.id, t("tudo.sheet.swap.done", { name }));
              } else {
                onResult(result);
              }
            }}
          >
            <RefreshCcw size={17} aria-hidden="true" />
            {sending
              ? t("tudo.card.working")
              : target
                ? t("tudo.sheet.swap.go", { count: deliveries.length, name })
                : t("tudo.sheet.swap.pickCourier")}
          </button>
          <button type="button" className="tudo-btn" data-variant="ghost" onClick={onClose}>
            {t("tudo.sheet.keep")}
          </button>
        </div>
      }
    >
      <section className="tudo-sec">
        <h3>{t("tudo.sheet.swap.to")}</h3>
        <div className="tudo-choices" role="radiogroup" aria-label={t("tudo.sheet.swap.to")}>
          {choices.map((choice) => (
            <ChoiceRow
              key={choice.courier.id}
              group="tudo-swap-courier"
              choice={choice}
              checked={choice.courier.id === to}
              onPick={() => setTo(choice.courier.id)}
            />
          ))}
        </div>
        {out && target ? <p className="tudo-callout">{t("tudo.sheet.swap.outNote", { name })}</p> : null}
      </section>
      <section className="tudo-sec">
        <h3>{t("tudo.sheet.swap.reason")}</h3>
        <ReasonPicker
          reasons={SWAP_REASONS}
          base="tudo.sheet.swap"
          value={reason}
          onValue={setReason}
          other={other}
          onOther={setOther}
        />
        {reason === "other" && other.trim().length > 0 && other.trim().length < 3 ? (
          <p className="tudo-muted" data-tone="danger">
            {t("tudo.sheet.reasonShort")}
          </p>
        ) : null}
      </section>
    </TudoSheetFrame>
  );
}

export function TudoRemoveSheet({
  deliveries,
  cardsByDelivery,
  actions,
  onDone,
  onResult,
  onClose,
}: {
  deliveries: readonly DeliveryDto[];
  cardsByDelivery: ReadonlyMap<string, TudoCard>;
  actions: TudoActions;
  onDone: (text: string) => void;
  onResult: (result: BatchResult) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [sending, setSending] = useState(false);
  const out = deliveries.some((delivery) => delivery.status === "DISPATCHED");
  const reasonText =
    reason === "other" ? other.trim() : reason ? t(`tudo.sheet.swap.reasons.${reason}`) : "";
  const names = useMemo(
    () => new Map(deliveries.map((delivery) => [delivery.id, nameOf(delivery, cardsByDelivery)])),
    [cardsByDelivery, deliveries],
  );
  const invalidOther = reason === "other" && reasonText.length > 0 && reasonText.length < 3;
  return (
    <TudoSheetFrame
      title={t("tudo.sheet.remove.title")}
      subtitle={deliveries.length === 1 ? names.get(deliveries[0].id) : undefined}
      onClose={onClose}
      footer={
        <div className="tudo-sheet-actions">
          <button
            type="button"
            className="tudo-btn"
            data-variant="primary"
            data-grow=""
            disabled={sending || invalidOther || deliveries.length === 0}
            onClick={async () => {
              setSending(true);
              const result = await actions.remove({ deliveries, reason: reasonText, names });
              setSending(false);
              if (result.failures.length === 0) onDone(t("tudo.sheet.remove.done"));
              else onResult(result);
            }}
          >
            <Undo2 size={17} aria-hidden="true" />
            {sending ? t("tudo.card.working") : t("tudo.sheet.remove.go", { count: deliveries.length })}
          </button>
          <button type="button" className="tudo-btn" data-variant="ghost" onClick={onClose}>
            {t("tudo.sheet.keep")}
          </button>
        </div>
      }
    >
      <p>{t("tudo.sheet.remove.body", { count: deliveries.length })}</p>
      {out ? <p className="tudo-callout" data-tone="warn">{t("tudo.sheet.remove.outNote")}</p> : null}
      <section className="tudo-sec">
        <h3>{t("tudo.sheet.remove.reason")}</h3>
        <ReasonPicker
          reasons={SWAP_REASONS}
          base="tudo.sheet.swap"
          value={reason}
          onValue={setReason}
          other={other}
          onOther={setOther}
          optional
        />
        {invalidOther ? (
          <p className="tudo-muted" data-tone="danger">
            {t("tudo.sheet.reasonShort")}
          </p>
        ) : null}
      </section>
    </TudoSheetFrame>
  );
}

export function TudoCollectSheet({
  block,
  actions,
  onDone,
  onOpenDelivery,
  onClose,
}: {
  block: CourierBlock;
  actions: TudoActions;
  onDone: (text: string) => void;
  onOpenDelivery: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const run = block.run;
  const summary = run?.collect ?? null;
  const cta = tudoCollectCta(summary);
  const [mode, setMode] = useState<"same" | "differ">("same");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ tone: "error" | "warn"; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const name = firstName(block.courier.name) || block.courier.name;
  const expected = cta.kind === "amount" ? cta.cents : cta.kind === "noCash" ? 0 : null;
  const countedResult = mode === "differ" ? parseMoneyInput(counted, { minCents: 0, maxCents: 100_000_00 }) : null;
  const countedCents = countedResult?.ok ? countedResult.cents : null;
  const difference = countedCents !== null && expected !== null ? countedCents - expected : null;
  const noteNeeded = mode === "differ" && difference !== null && difference !== 0;
  const ready =
    Boolean(run && summary) &&
    expected !== null &&
    (mode === "same" || (countedCents !== null && (!noteNeeded || note.trim().length >= 3)));

  const submit = async () => {
    if (!run || !summary || expected === null || sending) return;
    setSending(true);
    setMessage(null);
    const body = tudoCollectBody(
      summary,
      mode === "differ" && countedCents !== null && difference !== 0
        ? { receivedCashCents: countedCents, note: note.trim() }
        : null,
    );
    const outcome = await actions.collect({ runId: run.id, body, version: run.version });
    setSending(false);
    if ("result" in outcome) {
      actions.settleCollect(run.id);
      if (outcome.result.settlement === "PENDING") {
        setMessage({ tone: "warn", text: t("tudo.sheet.collect.pendingRegister") });
        return;
      }
      onDone(t("tudo.sheet.collect.done"));
      return;
    }
    const failure = tudoCollectFailure(outcome.error);
    if (failure !== "uncertain") actions.settleCollect(run.id);
    const text =
      failure === "uncertain"
        ? t("tudo.sheet.collect.uncertain")
        : failure === "versionConflict" || failure === "summaryChanged"
          ? t("tudo.sheet.collect.conflict")
          : failure === "alreadyCollected"
            ? t("tudo.sheet.collect.alreadyCollected")
            : failure === "stopsPending"
              ? t("tudo.sheet.collect.stopsPending")
              : failure === "paymentUnknown"
                ? t("tudo.sheet.collect.paymentUnknown")
                : failure === "differenceUnresolved"
                  ? t("tudo.sheet.collect.differenceUnresolved")
                  : actions.errorText(outcome.error);
    setMessage({ tone: "error", text });
  };

  const footer =
    cta.kind === "amount" || cta.kind === "noCash" ? (
      <>
        {message ? (
          <p className="tudo-feedback" data-tone={message.tone === "error" ? "error" : "warn"} role="alert">
            {message.text}
          </p>
        ) : null}
        <div className="tudo-sheet-actions">
          <button
            type="button"
            className="tudo-btn"
            data-variant="primary"
            data-grow=""
            disabled={!ready || sending}
            onClick={() => void submit()}
          >
            {sending
              ? t("tudo.card.working")
              : expected && expected > 0
                ? t("tudo.sheet.collect.go", {
                    amount: money(mode === "differ" && countedCents !== null ? countedCents : expected),
                  })
                : t("tudo.sheet.collect.goNoCash")}
          </button>
        </div>
      </>
    ) : (
      <div className="tudo-sheet-actions">
        <button type="button" className="tudo-btn" data-variant="primary" data-grow="" onClick={onOpenDelivery}>
          {t("tudo.sheet.collect.openDelivery")}
        </button>
      </div>
    );

  return (
    <TudoSheetFrame title={t("tudo.sheet.collect.title", { name })} onClose={onClose} footer={footer}>
      {!summary || cta.kind === "unavailable" ? (
        <p className="tudo-callout">{t("tudo.sheet.collect.unavailable")}</p>
      ) : cta.kind === "blocked" ? (
        <p className="tudo-callout" data-tone="warn">
          {t("tudo.sheet.collect.blocked")}
        </p>
      ) : cta.kind === "resolve" ? (
        <p className="tudo-callout" data-tone="warn">
          {t("tudo.sheet.collect.resolve")}
        </p>
      ) : (
        <>
          <div className="tudo-expected">
            <small>{t("tudo.sheet.collect.expected")}</small>
            <b>{money(expected)}</b>
          </div>
          <dl className="tudo-facts">
            <div className="tudo-fact">
              <dt>{t("tudo.sheet.collect.sales")}</dt>
              <dd>{money(summary.cashSalesCents)}</dd>
            </div>
            {summary.changeFundCents > 0 ? (
              <div className="tudo-fact">
                <dt>{t("tudo.sheet.collect.fund")}</dt>
                <dd>{money(summary.changeFundCents)}</dd>
              </div>
            ) : null}
            {(summary.custodyCents ?? 0) > 0 ? (
              <div className="tudo-fact">
                <dt>{t("tudo.sheet.collect.custody")}</dt>
                <dd>{money(summary.custodyCents ?? 0)}</dd>
              </div>
            ) : null}
            {summary.alreadySettledCents > 0 ? (
              <div className="tudo-fact" data-muted="">
                <dt>{t("tudo.sheet.collect.settled")}</dt>
                <dd>{money(summary.alreadySettledCents)}</dd>
              </div>
            ) : null}
            {summary.prepaidCents > 0 ? (
              <div className="tudo-fact" data-muted="">
                <dt>{t("tudo.sheet.collect.prepaid")}</dt>
                <dd>{money(summary.prepaidCents)}</dd>
              </div>
            ) : null}
          </dl>
          {summary.electronic.length > 0 ? (
            <section className="tudo-sec">
              <h3>{t("tudo.sheet.collect.electronic")}</h3>
              <ul className="tudo-plain-list">
                {summary.electronic.map((line) => (
                  <li key={`${line.deliveryId}:${line.method}`}>
                    <span>
                      {t(`tudo.sheet.settle.methods.${line.method}`, { defaultValue: line.method })}
                      {line.declared ? <small className="tudo-muted"> · {t("tudo.sheet.collect.declared")}</small> : null}
                    </span>
                    <b>{money(line.cents)}</b>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {expected !== null && expected > 0 ? (
            <section className="tudo-sec">
              <h3>{t("tudo.sheet.collect.counted")}</h3>
              <div className="tudo-chips" role="radiogroup" aria-label={t("tudo.sheet.collect.counted")}>
                <button type="button" role="radio" aria-checked={mode === "same"} className="tudo-chip" onClick={() => setMode("same")}>
                  {t("tudo.sheet.collect.same")}
                </button>
                <button type="button" role="radio" aria-checked={mode === "differ"} className="tudo-chip" onClick={() => setMode("differ")}>
                  {t("tudo.sheet.collect.differ")}
                </button>
              </div>
              {mode === "differ" ? (
                <>
                  <input
                    className="tudo-input"
                    inputMode="decimal"
                    autoFocus
                    value={counted}
                    aria-label={t("tudo.sheet.collect.countedLabel")}
                    placeholder={t("tudo.sheet.collect.countedLabel")}
                    onChange={(event) => setCounted(event.target.value)}
                  />
                  {difference !== null && difference !== 0 ? (
                    <p className="tudo-callout" data-tone="warn">
                      {difference < 0
                        ? t("tudo.sheet.collect.diffShort", { amount: money(-difference) })
                        : t("tudo.sheet.collect.diffOver", { amount: money(difference) })}
                    </p>
                  ) : null}
                  {noteNeeded ? (
                    <>
                      <textarea
                        className="tudo-input"
                        rows={2}
                        maxLength={200}
                        value={note}
                        aria-label={t("tudo.sheet.collect.note")}
                        placeholder={t("tudo.sheet.collect.notePlaceholder")}
                        onChange={(event) => setNote(event.target.value)}
                      />
                      <p className="tudo-muted">{t("tudo.sheet.collect.noteNeeded")}</p>
                    </>
                  ) : null}
                </>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </TudoSheetFrame>
  );
}

const SETTLE_METHODS = [
  "CASH",
  "PIX_EXTERNAL",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "VOUCHER",
  "PREPAID",
] as const;
type SettleMethod = (typeof SETTLE_METHODS)[number];

/** Notas que fazem sentido acima do valor: a redonda seguinte, 50, 100, 200. */
function tenderOptions(due: number): number[] {
  const options = [due];
  for (const note of [Math.ceil(due / 1000) * 1000, 5000, 10000, 20000]) {
    if (note > due && !options.includes(note) && options.length < 4) options.push(note);
  }
  return options;
}

/**
 * "ENTREGUE" NA PORTA, com as regras do acerto da tela de Entregas
 * (`DeliverySettlementModal`): cobra o que FALTA na conta (nunca o total
 * bruto), dinheiro precisa cobrir o que falta, as outras formas registram o
 * proprio valor que falta e "Ja estava pago" so registra a entrega.
 *
 * O CODIGO DA PORTA NAO TRAVA AQUI (29/11/2026). Entrega que ainda espera o
 * codigo mostra UM aviso, e o mesmo toque de sempre fecha sem o codigo
 * (`actions.settle` com `closeWithoutCode`). O aviso aparece quando a
 * entrega ja chega com `requiresCode` ou quando o servidor recusa a baixa
 * por causa do codigo (retrato velho): ai o proximo toque fecha. Sem
 * `delivery.code.waive` o aviso diz que quem fecha e o gerente.
 */
export function TudoSettleSheet({
  delivery,
  name,
  canCloseWithoutCode,
  actions,
  onDone,
  onClose,
}: {
  delivery: DeliveryDto;
  name: string;
  /** `delivery.code.waive`: fecha sem o codigo da porta, so com o aviso. */
  canCloseWithoutCode: boolean;
  actions: TudoActions;
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const due = delivery.bill?.remainingCents ?? delivery.totalCents;
  const paid = delivery.bill?.paidCents ?? 0;
  // Comeca na forma que o cliente escolheu (Pix, vale ou dinheiro).
  const [method, setMethod] = useState<SettleMethod>(() => settleStartMethod(delivery));
  const [tendered, setTendered] = useState<number | "other">(due);
  const [other, setOther] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // O servidor recusou pelo codigo que o retrato ainda nao mostrava.
  const [codeRefused, setCodeRefused] = useState(false);
  const codePending = Boolean(delivery.requiresCode) || codeRefused;
  const closesWithoutCode = codePending && canCloseWithoutCode;
  const otherResult = tendered === "other" ? parseMoneyInput(other, { minCents: 0, maxCents: 100_000_00 }) : null;
  const tenderedCents = tendered === "other" ? (otherResult?.ok ? otherResult.cents : null) : tendered;
  const change = method === "CASH" && tenderedCents !== null ? tenderedCents - due : null;
  const ready = method !== "CASH" || (tenderedCents !== null && tenderedCents >= due);

  const confirm = async () => {
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    const proofNote = note.trim() || undefined;
    const body =
      method === "PREPAID"
        ? { proofNote }
        : method === "CASH"
          ? { paymentMethod: method, tenderedCents: tenderedCents ?? due, proofNote }
          : { paymentMethod: method, tenderedCents: due, proofNote };
    const failure = await actions.settle(delivery, body, { closeWithoutCode: closesWithoutCode });
    setSending(false);
    if (!failure) {
      onDone(t("tudo.sheet.settle.done"));
      return;
    }
    if (failure.codeRequired) {
      const firstWarning = !codePending;
      setCodeRefused(true);
      // Quem pode fechar sem o codigo ve o aviso, e o proximo toque fecha.
      if (canCloseWithoutCode && firstWarning) return;
      // Quem nao pode: a frase do servidor manda para a Central de Rotas;
      // aqui o caminho e o gerente.
      if (!canCloseWithoutCode) {
        setError(t("tudo.sheet.settle.codeManagerRefused"));
        return;
      }
    }
    setError(failure.text);
  };

  return (
    <TudoSheetFrame
      title={t("tudo.sheet.settle.title", { name })}
      subtitle={delivery.addressLine}
      onClose={onClose}
      footer={
        <>
          {error ? (
            <p className="tudo-feedback" data-tone="error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="tudo-sheet-actions">
            <button
              type="button"
              className="tudo-btn"
              data-variant="primary"
              data-grow=""
              disabled={!ready || sending}
              onClick={() => void confirm()}
            >
              <Check size={17} aria-hidden="true" />
              {sending
                ? t("tudo.card.working")
                : closesWithoutCode
                  ? t("tudo.sheet.settle.goWithoutCode")
                  : t("tudo.sheet.settle.go")}
            </button>
          </div>
        </>
      }
    >
      {codePending ? (
        <p className="tudo-callout" data-tone="warn" role="note">
          <b>{t("tudo.sheet.settle.codeWarnTitle")}</b>{" "}
          {canCloseWithoutCode ? t("tudo.sheet.settle.codeWarnBody") : t("tudo.sheet.settle.codeManager")}
        </p>
      ) : null}
      <div className="tudo-expected">
        <small>{t("tudo.sheet.settle.due")}</small>
        <b>{money(due)}</b>
        {paid > 0 ? <small>{t("tudo.sheet.settle.alreadyPaid", { amount: money(paid) })}</small> : null}
      </div>
      <section className="tudo-sec">
        <h3>{t("tudo.sheet.settle.howPaid")}</h3>
        <div className="tudo-chips" data-cols="3" role="radiogroup" aria-label={t("tudo.sheet.settle.howPaid")}>
          {SETTLE_METHODS.map((entry) => (
            <button
              key={entry}
              type="button"
              role="radio"
              aria-checked={method === entry}
              className="tudo-chip"
              onClick={() => setMethod(entry)}
            >
              {t(`tudo.sheet.settle.methods.${entry}`)}
            </button>
          ))}
        </div>
      </section>
      {method === "CASH" ? (
        <section className="tudo-sec">
          <h3>{t("tudo.sheet.settle.tendered")}</h3>
          <div className="tudo-chips" role="radiogroup" aria-label={t("tudo.sheet.settle.tendered")}>
            {tenderOptions(due).map((cents, index) => (
              <button
                key={cents}
                type="button"
                role="radio"
                aria-checked={tendered === cents}
                className="tudo-chip"
                onClick={() => setTendered(cents)}
              >
                {index === 0 ? t("tudo.sheet.settle.exact") : money(cents)}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={tendered === "other"}
              className="tudo-chip"
              onClick={() => setTendered("other")}
            >
              {t("tudo.sheet.dispatch.changeOther")}
            </button>
          </div>
          {tendered === "other" ? (
            <input
              className="tudo-input"
              inputMode="decimal"
              autoFocus
              value={other}
              aria-label={t("tudo.sheet.settle.tendered")}
              onChange={(event) => setOther(event.target.value)}
            />
          ) : null}
          {change !== null && change > 0 ? (
            <p className="tudo-callout" data-tone="ok">
              {t("tudo.sheet.settle.change")} <b>{money(change)}</b>
            </p>
          ) : change !== null && change < 0 ? (
            <p className="tudo-muted" data-tone="danger">
              {t("tudo.sheet.settle.short", { amount: money(-change) })}
            </p>
          ) : null}
        </section>
      ) : null}
      <section className="tudo-sec">
        <h3>{t("tudo.sheet.settle.note")}</h3>
        <input
          className="tudo-input"
          value={note}
          maxLength={200}
          placeholder={t("tudo.sheet.settle.notePlaceholder")}
          aria-label={t("tudo.sheet.settle.note")}
          onChange={(event) => setNote(event.target.value)}
        />
      </section>
    </TudoSheetFrame>
  );
}
