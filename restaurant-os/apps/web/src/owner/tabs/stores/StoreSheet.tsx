/**
 * O MIOLO DAS FOLHAS da aba Lojas (a folha em si e a `ui/Sheet`, com UMA
 * pagina so):
 *
 *  - PAUSAR: "Para de entrar pedido novo...", quatro escolhas iguais (30 min,
 *    1 h, 2 h, ate eu reabrir = o teto de 7 dias, dito numa linha), o aviso da
 *    99Food quando ela entra, e o botao que diz o que vai acontecer.
 *  - REABRIR: uma linha de consequencia e "Reabrir agora".
 *  - FECHADO PELO PARCEIRO / SEM RESPOSTA: a verdade e o motivo que o servidor
 *    deu, sem botao que nao funciona.
 *
 * Confirmacao NO PROPRIO BOTAO ("Pausada ate 21:14"); a folha fecha sozinha e
 * a tela rele o servidor. Falha: frase curta acima do botao, que vira "Tentar
 * de novo". A nova tentativa e a MESMA intencao: o plano calculado no primeiro
 * toque fica guardado e retoma do passo que falhou (as rotas da marca e do
 * parceiro executam de novo se repetidas; ver `api/stores-api.ts`). Trocar a
 * duracao, ou fechar e abrir a folha, e intencao nova (plano novo).
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  OWNER_PAUSE_CHOICES,
  dropExpectations,
  errorKind,
  intentPlan,
  pauseMinutes,
  pauseTouchesNinetyNine,
  planAfterFailure,
  planAfterSuccess,
  planRemaining,
  reasonKey,
  reopenDoneKey,
  reopenLeavesClosed,
  untilParts,
  type OwnerStore,
  type OwnerStoreExpectation,
  type OwnerStoreFailure,
  type OwnerStoreOutcome,
  type OwnerStorePlan,
  type OwnerStoresPermissions,
} from "../../../lib/owner-stores-model";
import { StorePlanError, runStorePlan } from "../../api/stores-api";
import { ownerIntentKey } from "../../owner-api";
import { OwnerIcon } from "../../ui/Icon";
import { useOwner } from "../../use-owner";
import { storeNames, type StoreSheetRequest } from "./names";

/** Quanto a confirmacao fica no botao antes de a folha fechar. */
const CONFIRM_MS = 900;
const CHOICE_KEYS: Record<number, "thirty" | "hour" | "twoHours" | "untilReopen"> = {
  30: "thirty",
  60: "hour",
  120: "twoHours",
  0: "untilReopen",
};

type Phase =
  | { name: "idle" }
  | { name: "busy" }
  | { name: "done"; label: string }
  | { name: "error"; message: string }
  | { name: "partial"; outcome: OwnerStoreOutcome; label: string };

export function StoreSheetBody({
  request,
  stores,
  permissions,
  branchPausedUntil,
  onWritten,
  onClose,
}: {
  request: StoreSheetRequest;
  stores: readonly OwnerStore[];
  permissions: OwnerStoresPermissions;
  branchPausedUntil: string | null;
  onWritten: (expectations: OwnerStoreExpectation[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { region } = useOwner();
  const [choice, setChoice] = useState(60);
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  /** A intencao em curso: a chave e o plano calculado UMA vez (retoma do passo que falhou). */
  const intent = useRef<{ key: string; plan: OwnerStorePlan; doneLabel: string } | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const target = request.target;
  const store = target.scope === "all" ? undefined : stores.find((item) => item.id === target.storeId);
  const nameOf = (storeId: string) =>
    storeNames(stores.find((item) => item.id === storeId), t).inline;

  /* ---------- fechado pelo parceiro / sem resposta: so a verdade ---------- */
  if (request.kind === "info") {
    const channel =
      target.scope === "channel" ? store?.channels.find((item) => item.key === target.channel) : undefined;
    const reason = reasonKey(channel?.reason ?? null);
    return (
      <div className="ow-st-sheet">
        <p className="ow-st-sheet__text" data-ow-message="">
          {t(request.state === "closed" ? "owner.stores.sheet.closedLead" : "owner.stores.sheet.unknownLead")}
        </p>
        <p className="ow-st-reason" data-ow-message="">
          {t("owner.stores.sheet.reasonLabel", { reason: t(reason.key, reason.params) })}
        </p>
      </div>
    );
  }

  const pausing = request.kind === "pause";
  const minutes = pauseMinutes(choice);
  const busy = phase.name === "busy";
  const settled = phase.name === "done";

  const finish = (outcome: OwnerStoreOutcome, expected: OwnerStoreExpectation[], doneLabel: string) => {
    onWritten(dropExpectations(expected, outcome));
    intent.current = null;
    if (outcome.failures.length > 0 || outcome.heldByOther.length > 0) {
      setPhase({ name: "partial", outcome, label: doneLabel });
      return;
    }
    setPhase({ name: "done", label: doneLabel });
    closeTimer.current = window.setTimeout(onClose, CONFIRM_MS);
  };

  const run = async () => {
    if (busy || settled) return;
    if (!intent.current) {
      // Intencao nova: o plano sai daqui, com ESTE relogio e ESTA leitura, e nao
      // muda nas novas tentativas (a releitura ja mostra o que ele fez).
      const now = Date.now();
      const plan = intentPlan({
        action: pausing ? "pause" : "reopen",
        target,
        minutes,
        stores,
        permissions,
        branchPausedUntil,
        nowMs: now,
      });
      // Reabrir com iFood/99Food: "Pausa removida" (a releitura diz se abriu).
      let doneLabel = t(reopenDoneKey(target, stores));
      if (pausing) {
        const onlyNinetyNine = target.scope === "channel" && target.channel === "ninetynine";
        const parts = onlyNinetyNine ? null : untilParts(new Date(now + minutes * 60_000).toISOString(), now, region);
        doneLabel = parts
          ? t(`owner.stores.sheet.done.paused${parts.kind}`, { time: parts.time, date: parts.date })
          : t("owner.stores.sheet.done.paused");
      }
      intent.current = { key: ownerIntentKey(), plan, doneLabel };
    }
    const current = intent.current;
    setPhase({ name: "busy" });
    try {
      const outcome = await runStorePlan(planRemaining(current.plan), current.key);
      const done = planAfterSuccess(current.plan, outcome);
      finish(done.outcome, done.expected, current.doneLabel);
    } catch (error) {
      const original = error instanceof StorePlanError ? error.original : error;
      // O que deu certo fica feito: a nova tentativa comeca no passo que falhou.
      if (error instanceof StorePlanError) {
        intent.current = { ...current, plan: planAfterFailure(current.plan, error.step, error.outcome) };
      }
      setPhase({ name: "error", message: t(`owner.stores.error.${errorKind(original)}`) });
      // A tela volta a verdade: o que mudou antes da falha aparece.
      onWritten([]);
    }
  };

  const failureLine = (failure: OwnerStoreFailure) => {
    const name = failure.name ?? nameOf(failure.storeId);
    return failure.channel
      ? t(`owner.stores.sheet.failed.${failure.channel}`, { store: name })
      : t("owner.stores.sheet.failed.store", { store: name });
  };

  const goLabel = (() => {
    if (phase.name === "busy") return t(pausing ? "owner.stores.sheet.go.pausing" : "owner.stores.sheet.go.reopening");
    if (phase.name === "done") return phase.label;
    if (phase.name === "error") return t("owner.stores.sheet.go.retry");
    if (phase.name === "partial" && phase.outcome.failures.length > 0) return t("owner.stores.sheet.go.retry");
    if (phase.name === "partial") return phase.label;
    return pausing ? t(`owner.stores.sheet.go.${CHOICE_KEYS[choice]}`) : t("owner.stores.sheet.go.reopen");
  })();
  const confirmed = phase.name === "done" || (phase.name === "partial" && phase.outcome.failures.length === 0);

  const online = store?.channels.find((item) => item.key === "online");
  const branchReopen =
    !pausing &&
    target.scope !== "all" &&
    (target.scope === "store" || target.channel === "online") &&
    (online?.cause === "branch" || online?.cause === "both");
  const lines: string[] = [];
  if (request.note === "mainOnline") {
    lines.push(t(pausing ? "owner.stores.sheet.mainOnlinePause" : "owner.stores.sheet.mainOnlineReopen"));
  }
  if (pausing && choice === 0) lines.push(t("owner.stores.sheet.sevenDays"));
  if (pausing && pauseTouchesNinetyNine(target, stores)) lines.push(t("owner.stores.sheet.ninetynine"));
  if (branchReopen) lines.push(t("owner.stores.sheet.reopenBranch"));
  if (!pausing && reopenLeavesClosed(target, stores)) lines.push(t("owner.stores.sheet.reopenClosed"));

  return (
    <div className="ow-st-sheet">
      <p className="ow-st-sheet__text" data-ow-message="">
        {t(pausing ? "owner.stores.sheet.pauseLead" : "owner.stores.sheet.reopenLead")}
      </p>
      {pausing ? (
        <div
          className="ow-st-opts"
          role="group"
          aria-label={t("owner.stores.aria.durations")}
          data-ow-equal="duracoes"
          data-ow-equal-width=""
        >
          {OWNER_PAUSE_CHOICES.map((value, index) => (
            <button
              key={value}
              type="button"
              className="ow-st-opt ow-in"
              style={{ "--ow-i": index } as CSSProperties}
              aria-pressed={value === choice}
              disabled={busy || settled}
              onClick={() => {
                if (value === choice) return;
                setChoice(value);
                // Outra duracao e outro pedido: chave nova e o botao volta ao normal.
                intent.current = null;
                if (phase.name === "error") setPhase({ name: "idle" });
              }}
            >
              <span>{t(`owner.stores.sheet.duration.${CHOICE_KEYS[value]}`)}</span>
              <span className="ow-st-opt__tick" aria-hidden="true">
                <OwnerIcon name="check" />
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {lines.map((line) => (
        <p key={line} className="ow-st-fine" data-ow-message="">
          {line}
        </p>
      ))}
      {phase.name === "partial" ? (
        <div className="ow-st-outcome" role="status">
          {phase.outcome.failures.length > 0 ? (
            <p className="ow-st-outcome__lead" data-ow-message="">
              {t("owner.stores.sheet.partial")}
            </p>
          ) : null}
          {phase.outcome.failures.map((failure, index) => (
            <p key={`f${index}`} className="ow-st-outcome__row ow-st-outcome__row--off" data-ow-message="">
              {failureLine(failure)}
            </p>
          ))}
          {phase.outcome.heldByOther.map((held, index) => (
            <p key={`h${index}`} className="ow-st-outcome__row" data-ow-message="">
              {t(`owner.stores.sheet.held.${held.channel === "ninetynine" ? "ninetynine" : "ifood"}`, {
                store: nameOf(held.storeId),
              })}
            </p>
          ))}
        </div>
      ) : null}
      {phase.name === "error" ? (
        <p className="ow-st-error" role="alert" data-ow-message="">
          {phase.message}
        </p>
      ) : null}
      <button
        type="button"
        className={`ow-st-go${confirmed ? " ow-st-go--done" : ""}${busy ? " ow-st-go--busy" : ""}`}
        disabled={busy || confirmed}
        aria-busy={busy || undefined}
        onClick={() => void run()}
      >
        {confirmed ? <OwnerIcon name="check" className="ow-st-go__icon" /> : null}
        {busy ? <OwnerIcon name="retry" className="ow-icon--spin ow-st-go__icon" /> : null}
        <span key={goLabel}>{goLabel}</span>
      </button>
    </div>
  );
}
