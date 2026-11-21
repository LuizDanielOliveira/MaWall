/**
 * "QUANDO O CELULAR TOCA" (onda F6): pagina filha da folha de avisos, aberta
 * pelo pe do cartao "Avisar no celular".
 *
 * Duas escolhas da FILIAL (nao do aparelho; a pagina diz isso no topo):
 *  - a gravidade minima que vira notificacao (So o critico / Critico e
 *    atencao / Tudo), uma linha cada dizendo o que muda na pratica;
 *  - o horario de silencio, ligado ou desligado, das HH:MM as HH:MM na hora da
 *    filial (pode atravessar a meia-noite). O texto diz a verdade do servidor
 *    (`alert-delivery.policy.ts`): o silencio NUNCA segura o critico.
 *
 * Feedback no proprio elemento (a opcao gira e marca; a chave pulsa; o botao
 * "Salvar horario" mostra o andamento), sem toast. Quem nao pode gravar ve o
 * ajuste em leitura, sem controle morto.
 */
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_QUIET,
  PUSH_SEVERITIES,
  minutesToClock,
  quietCrossesMidnight,
  quietDraftCheck,
  quietHoldsSomething,
  type OwnerPushPolicy,
  type OwnerPushSeverity,
} from "../../../lib/owner-push-model";
import { OwnerIcon } from "../../ui/Icon";
import { ErrorRetry, Loading } from "../../ui/States";
import { Switch } from "../../ui/Switch";
import type { PushPolicyState } from "./use-push-policy";

type Draft = { on: boolean; start: string; end: string };

const draftOf = (policy: OwnerPushPolicy | null): Draft =>
  policy && policy.quietStart !== null && policy.quietEnd !== null
    ? { on: true, start: minutesToClock(policy.quietStart), end: minutesToClock(policy.quietEnd) }
    : { on: false, start: minutesToClock(DEFAULT_QUIET.start), end: minutesToClock(DEFAULT_QUIET.end) };

function RangeText({ start, end }: { start: number; end: number }) {
  const { t } = useTranslation();
  const key = quietCrossesMidnight(start, end) ? "rangeNext" : "range";
  return <>{t(`owner.alerts.policy.quiet.${key}`, { start: minutesToClock(start), end: minutesToClock(end) })}</>;
}

export function PushPolicy({ state }: { state: PushPolicyState }) {
  const { t } = useTranslation();
  const { query, policy, canEdit, forbidden, saving, saved, failure, save } = state;
  const severityId = useId();
  const quietId = useId();

  const [draft, setDraft] = useState<Draft>(() => draftOf(policy));
  const [dirty, setDirty] = useState(false);
  // O servidor mudou (leitura nova, volta depois de falha): sem edicao em
  // andamento, a tela segue o servidor.
  const serverStart = policy?.quietStart ?? null;
  const serverEnd = policy?.quietEnd ?? null;
  useEffect(() => {
    if (!dirty) setDraft(draftOf(policy));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- so os numeros do servidor importam
  }, [serverStart, serverEnd, dirty]);

  if (!policy) {
    if (query.isError) {
      return <ErrorRetry className="ow-card" height="12rem" busy={query.isFetching} onRetry={() => void query.refetch()} />;
    }
    return <Loading height="12rem" lines={3} />;
  }

  const failureOf = (field: "severity" | "quiet") =>
    failure && failure.field === field ? t(`owner.alerts.policy.error.${failure.reason}`) : null;

  const lead = (
    <p className="ow-policy__scope ow-in" data-ow-message="">
      <OwnerIcon name="lojas" />
      <span>{t("owner.alerts.policy.lead")}</span>
    </p>
  );

  /* ---------- leitura (sem permissao, 403 ou servidor que nao conhece) ---------- */
  if (!canEdit) {
    const note = !policy.available
      ? t("owner.alerts.policy.unavailable")
      : forbidden
        ? t("owner.alerts.policy.error.forbidden")
        : t("owner.alerts.policy.readOnly");
    return (
      <div className="ow-policy" data-ow-policy="read">
        {lead}
        {policy.available ? (
          <dl className="ow-card ow-facts ow-in" aria-label={t("owner.alerts.policy.facts.label")}>
            <div className="ow-facts__row">
              <dt>{t("owner.alerts.policy.facts.severity")}</dt>
              <dd>{t(`owner.alerts.policy.severity.${policy.minSeverity}`)}</dd>
            </div>
            <div className="ow-facts__row">
              <dt>{t("owner.alerts.policy.facts.quiet")}</dt>
              <dd>
                {policy.quietStart !== null && policy.quietEnd !== null ? (
                  <RangeText start={policy.quietStart} end={policy.quietEnd} />
                ) : (
                  t("owner.alerts.policy.facts.quietOff")
                )}
              </dd>
            </div>
          </dl>
        ) : null}
        <p className="ow-policy__note ow-in" data-ow-message="" role="status">
          {note}
        </p>
      </div>
    );
  }

  /* ---------- gravidade ---------- */
  const chooseSeverity = (next: OwnerPushSeverity) => {
    if (saving || next === policy.minSeverity) return;
    void save("severity", { alertDeliveryMinSeverity: next });
  };
  const severityMessage = failureOf("severity");

  /* ---------- silencio ---------- */
  const check = quietDraftCheck(draft);
  const toggleQuiet = async (next: boolean) => {
    if (saving) return;
    if (!next) {
      setDirty(false);
      setDraft((current) => ({ ...current, on: false }));
      await save("quiet", { alertQuietHoursStart: null, alertQuietHoursEnd: null });
      return;
    }
    // Ligar: as horas que estao na tela, se valem; senao, a proposta padrao.
    const proposal: Draft = quietDraftCheck({ ...draft, on: true }).ok
      ? { ...draft, on: true }
      : { ...draftOf(null), on: true };
    const ready = quietDraftCheck(proposal);
    if (!ready.ok) return;
    setDraft(proposal);
    setDirty(false);
    await save("quiet", ready.body);
  };
  const saveHours = async () => {
    if (saving || !check.ok) return;
    const reason = await save("quiet", check.body);
    // Deu certo, ou o servidor recusou de vez: a tela volta a seguir o servidor.
    // Rede ou erro passageiro: a edicao fica, para tentar de novo (mesma chave).
    if (reason === null || reason === "forbidden" || reason === "unavailable") setDirty(false);
  };
  const edit = (field: "start" | "end", value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setDirty(true);
  };
  const quietMessage = failureOf("quiet");
  const draftStart = check.ok ? check.body.alertQuietHoursStart : null;
  const draftEnd = check.ok ? check.body.alertQuietHoursEnd : null;
  const holdsNothing = !quietHoldsSomething(policy.minSeverity);

  return (
    <div className="ow-policy" data-ow-policy="edit">
      {lead}

      <section className="ow-card ow-policy__block ow-in" aria-labelledby={severityId}>
        <h3 id={severityId} className="ow-policy__title">
          {t("owner.alerts.policy.severity.title")}
        </h3>
        <div className="ow-options" role="group" aria-labelledby={severityId} data-ow-equal="push-severity">
          {PUSH_SEVERITIES.map((value) => {
            const chosen = policy.minSeverity === value;
            const busy = saving === "severity" && chosen;
            const done = saved === "severity" && chosen;
            return (
              <button
                key={value}
                type="button"
                className="ow-option ow-policy__option"
                aria-pressed={chosen}
                aria-busy={busy || undefined}
                data-ow-severity={value}
                onClick={() => chooseSeverity(value)}
              >
                <span className="ow-option__text">
                  {t(`owner.alerts.policy.severity.${value}`)}
                  <small>{t(`owner.alerts.policy.severity.${value}Hint`)}</small>
                </span>
                <span className={done ? "ow-option__tick ow-policy__tick--done" : "ow-option__tick"} aria-hidden="true">
                  <OwnerIcon name={busy ? "retry" : "check"} className={busy ? "ow-icon--spin" : undefined} />
                </span>
              </button>
            );
          })}
        </div>
        <p
          className={
            severityMessage
              ? "ow-policy__msg ow-policy__msg--error"
              : saved === "severity"
                ? "ow-policy__msg ow-policy__msg--ok"
                : "ow-policy__msg"
          }
          data-ow-message=""
          role={severityMessage ? "alert" : "status"}
          data-ow-policy-msg="severity"
        >
          {severityMessage ??
            (saving === "severity"
              ? t("owner.alerts.policy.saving")
              : saved === "severity"
                ? t("owner.alerts.policy.saved")
                : "")}
        </p>
      </section>

      <section className="ow-card ow-policy__block ow-in" aria-labelledby={quietId}>
        <div className="ow-policy__head">
          <div className="ow-policy__head-text">
            <h3 id={quietId} className="ow-policy__title">
              {t("owner.alerts.policy.quiet.title")}
            </h3>
            <p className="ow-policy__hint" data-ow-message="">
              {t("owner.alerts.policy.quiet.hint")}
            </p>
          </div>
          <Switch
            checked={draft.on}
            busy={saving === "quiet" && !dirty}
            label={t("owner.alerts.policy.quiet.title")}
            onChange={(next) => void toggleQuiet(next)}
          />
        </div>

        {draft.on ? (
          <div className="ow-policy__quiet">
            <div className="ow-policy__times" data-ow-equal="quiet-times" data-ow-equal-width="">
              <label className="ow-policy__time">
                <span>{t("owner.alerts.policy.quiet.from")}</span>
                <input
                  type="time"
                  value={draft.start}
                  step={300}
                  required
                  data-ow-quiet="start"
                  onChange={(event) => edit("start", event.target.value)}
                />
              </label>
              <label className="ow-policy__time">
                <span>{t("owner.alerts.policy.quiet.to")}</span>
                <input
                  type="time"
                  value={draft.end}
                  step={300}
                  required
                  data-ow-quiet="end"
                  onChange={(event) => edit("end", event.target.value)}
                />
              </label>
            </div>
            {draftStart !== null && draftEnd !== null ? (
              <p className="ow-policy__range" data-ow-message="" data-ow-policy-range="">
                <RangeText start={draftStart} end={draftEnd} />
              </p>
            ) : null}
            {holdsNothing ? (
              <p className="ow-policy__note" data-ow-message="" data-ow-policy-nothing="">
                {t("owner.alerts.policy.quiet.nothing")}
              </p>
            ) : null}
            {dirty ? (
              <button
                type="button"
                className="ow-ack__btn ow-policy__save"
                onClick={() => void saveHours()}
                aria-disabled={!check.ok || saving !== null || undefined}
                aria-busy={saving === "quiet" || undefined}
              >
                {saving === "quiet" ? <OwnerIcon name="retry" className="ow-icon--spin" /> : null}
                <span>{saving === "quiet" ? t("owner.alerts.policy.saving") : t("owner.alerts.policy.quiet.save")}</span>
              </button>
            ) : null}
          </div>
        ) : null}

        <p
          className={
            quietMessage || (draft.on && !check.ok)
              ? "ow-policy__msg ow-policy__msg--error"
              : saved === "quiet"
                ? "ow-policy__msg ow-policy__msg--ok"
                : "ow-policy__msg"
          }
          data-ow-message=""
          role={quietMessage ? "alert" : "status"}
          data-ow-policy-msg="quiet"
        >
          {quietMessage ??
            (draft.on && !check.ok
              ? t(`owner.alerts.policy.quiet.${check.error}`)
              : saving === "quiet"
                ? t("owner.alerts.policy.saving")
                : saved === "quiet"
                  ? t("owner.alerts.policy.saved")
                  : "")}
        </p>
      </section>
    </div>
  );
}
