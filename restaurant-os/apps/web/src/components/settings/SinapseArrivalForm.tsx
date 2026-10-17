import { useId } from "react";
import { useTranslation } from "react-i18next";
import { KitHelp } from "./kit/KitHelp";
import {
  SINAPSE_LOAD_POLICIES,
  SINAPSE_MATRIX_PROVIDERS,
  SINAPSE_MODES,
  SINAPSE_NUMBER_RULES,
  SINAPSE_QUALITY_POLICIES,
  effectiveModeKey,
  matrixStatusKey,
  modeSelectable,
  type SinapseArrivalConfigDto,
  type SinapseArrivalDraft,
  type SinapseDraftProblem,
  type SinapseNumberRuleKey,
} from "./sinapse-arrival-config";

type Props = {
  dto: SinapseArrivalConfigDto;
  draft: SinapseArrivalDraft;
  problems: SinapseDraftProblem[];
  canManage: boolean;
  saving: boolean;
  notice: string | null;
  onChange: (draft: SinapseArrivalDraft) => void;
  onSave: () => void;
};

export function ArrivalHelp({
  topic,
  title,
}: {
  topic: string;
  title: string;
}) {
  const { t } = useTranslation();
  const base = `settings.sinapseArrival.help.${topic}`;
  return (
    <KitHelp
      title={title}
      what={t(`${base}.what`)}
      where={t(`${base}.where`)}
      how={t(`${base}.how`)}
      impact={t(`${base}.impact`)}
    />
  );
}

/** Presentation only. Units, ranges, body construction and server authority stay in the existing contract. */
export function SinapseArrivalForm({
  dto,
  draft,
  problems,
  canManage,
  saving,
  notice,
  onChange,
  onSave,
}: Props) {
  const { t } = useTranslation();
  const id = useId();
  const blocked = !canManage || saving;
  const text = (key: string) => t(`settings.sinapseArrival.${key}`);
  const problemFor = (field: string) =>
    problems.find((problem) => problem.field === field);
  const numberField = (key: SinapseNumberRuleKey) => {
    const rule = SINAPSE_NUMBER_RULES.find(
      (candidate) => candidate.key === key,
    )!;
    const problem = problemFor(key);
    const fieldId = `${id}-${key}`;
    return (
      <div className="sar-field" key={key}>
        <label htmlFor={fieldId}>{text(`rules.${key}`)}</label>
        <input
          disabled={blocked}
          id={fieldId}
          inputMode="decimal"
          value={draft.numbers[key]}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${fieldId}-hint${problem ? ` ${fieldId}-error` : ""}`}
          onChange={(event) =>
            onChange({
              ...draft,
              numbers: { ...draft.numbers, [key]: event.target.value },
            })
          }
        />
        <small id={`${fieldId}-hint`}>
          <span>{text(`fieldHints.${key}`)}</span>
          <span>
            {text(`units.${rule.unit}`)} ·{" "}
            {t("settings.sinapseArrival.default", {
              value: dto.defaults[key] / rule.scale,
            })}
          </span>
        </small>
        {problem && "min" in problem ? (
          <span id={`${fieldId}-error`} className="sar-error" role="alert">
            {t("settings.sinapseArrival.range", {
              min: problem.min / rule.scale,
              max: problem.max / rule.scale,
            })}
          </span>
        ) : null}
      </div>
    );
  };
  const heading = (topic: string, key: string) => (
    <div className="sar-heading">
      <h3>{text(key)}</h3>
      <ArrivalHelp topic={topic} title={text(key)} />
    </div>
  );

  return (
    <form
      className="sar-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canManage && !saving) onSave();
      }}
    >
      {!canManage ? <p className="sar-notice">{text("ui.readOnly")}</p> : null}
      <div className="sar-current" role="status">
        <span className="sar-eyebrow">{text("ui.current")}</span>
        <strong>{t(effectiveModeKey(dto))}</strong>
        <details className="sar-details">
          <summary>{text("ui.availability")}</summary>
          <ul>
            <li>
              {t("settings.sinapseArrival.layers.env", {
                mode: text(`modes.${dto.mode.env}`),
              })}
            </li>
            <li>
              {text(
                dto.mode.tenantAssist ? "layers.tenantOn" : "layers.tenantOff",
              )}
            </li>
            <li>
              {t("settings.sinapseArrival.layers.branch", {
                mode: text(`modes.${dto.mode.branch}`),
              })}
            </li>
          </ul>
        </details>
      </div>

      <fieldset className="sar-editable">
        <legend className="sr-only">{text("ui.configuration")}</legend>
        <section className="sar-section">
          {heading("mode", "modeTitle")}
          <p className="sar-muted">{text("ui.modeIntro")}</p>
          <fieldset className="sar-options sar-mode-options">
            <legend>{text("branchMode")}</legend>
            {SINAPSE_MODES.map((mode) => (
              <label
                className="sar-option"
                key={mode}
                data-selected={draft.mode === mode}
              >
                <input
                  type="radio"
                  name={`${id}-mode`}
                  value={mode}
                  checked={draft.mode === mode}
                  disabled={blocked || !modeSelectable(dto, mode)}
                  onChange={() => onChange({ ...draft, mode })}
                />
                <span>
                  <strong>{text(`modes.${mode}`)}</strong>
                  <small>{text(`modeHelp.${mode}`)}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {!modeSelectable(dto, "ASSIST") ? (
            <p className="sar-notice">
              {text(
                dto.mode.ceilingLimitedBy === "TENANT"
                  ? "ceiling.tenant"
                  : "ceiling.env",
              )}
            </p>
          ) : null}
          {draft.mode !== dto.mode.branch ? (
            <div className="sar-field">
              <label htmlFor={`${id}-reason`}>{text("reason")}</label>
              <textarea
                disabled={blocked}
                id={`${id}-reason`}
                value={draft.reason}
                maxLength={500}
                aria-invalid={problemFor("reason") ? true : undefined}
                aria-describedby={`${id}-reason-hint${problemFor("reason") ? ` ${id}-reason-error` : ""}`}
                onChange={(event) =>
                  onChange({ ...draft, reason: event.target.value })
                }
              />
              <small id={`${id}-reason-hint`}>{text("ui.reasonHint")}</small>
              {problemFor("reason") ? (
                <span
                  id={`${id}-reason-error`}
                  className="sar-error"
                  role="alert"
                >
                  {text("reasonRequired")}
                </span>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="sar-section">
          {heading("timing", "ui.timingTitle")}
          <p className="sar-muted">{text("ui.timingIntro")}</p>
          <div className="sar-grid">
            {(
              [
                "waitAtStoreForReadyMaxSec",
                "pickupSlackSec",
                "stationParallelism",
                "prepFallbackMinutes",
              ] as const
            ).map(numberField)}
          </div>
        </section>

        <section className="sar-section">
          {heading("limits", "ui.limitsTitle")}
          <p className="sar-muted">{text("ui.limitsIntro")}</p>
          <div className="sar-grid">
            {(
              [
                "serviceSec",
                "estimateSpeedKmh",
                "defaultCapacityUnits",
                "defaultMaxStops",
              ] as const
            ).map(numberField)}
          </div>
          <label className="sar-check">
            <input
              disabled={blocked}
              type="checkbox"
              checked={draft.returnToStore}
              onChange={(event) =>
                onChange({ ...draft, returnToStore: event.target.checked })
              }
            />
            <span>
              {text("rules.returnToStore")}
              <small>{text("ui.returnHint")}</small>
            </span>
          </label>
        </section>

        <section className="sar-section">
          {heading("policies", "policies.title")}
          <p className="sar-notice">{text("policies.intro")}</p>
          <div className="sar-grid">
            <fieldset className="sar-options">
              <legend>{text("policies.qualityLimitPolicy")}</legend>
              {SINAPSE_QUALITY_POLICIES.map((policy) => (
                <label
                  className="sar-option"
                  key={policy}
                  data-selected={draft.qualityLimitPolicy === policy}
                >
                  <input
                    disabled={blocked}
                    type="radio"
                    name={`${id}-quality-policy`}
                    checked={draft.qualityLimitPolicy === policy}
                    value={policy}
                    onChange={() =>
                      onChange({ ...draft, qualityLimitPolicy: policy })
                    }
                  />
                  <span>{text(`policies.${policy}`)}</span>
                </label>
              ))}
            </fieldset>
            <fieldset className="sar-options">
              <legend>{text("policies.loadCompatibilityPolicy")}</legend>
              {SINAPSE_LOAD_POLICIES.map((policy) => (
                <label
                  className="sar-option"
                  key={policy}
                  data-selected={draft.loadCompatibilityPolicy === policy}
                >
                  <input
                    disabled={blocked}
                    type="radio"
                    name={`${id}-load-policy`}
                    checked={draft.loadCompatibilityPolicy === policy}
                    value={policy}
                    onChange={() =>
                      onChange({ ...draft, loadCompatibilityPolicy: policy })
                    }
                  />
                  <span>{text(`policies.${policy}`)}</span>
                </label>
              ))}
            </fieldset>
          </div>
        </section>

        <section className="sar-section">
          {heading("router", "router.title")}
          <p className="sar-muted">{text("router.intro")}</p>
          <fieldset className="sar-options">
            <legend>{text("router.provider")}</legend>
            {SINAPSE_MATRIX_PROVIDERS.map((provider) => (
              <label
                className="sar-option"
                key={provider}
                data-selected={draft.matrixProvider === provider}
              >
                <input
                  disabled={blocked}
                  type="radio"
                  name={`${id}-matrix-provider`}
                  checked={draft.matrixProvider === provider}
                  value={provider}
                  onChange={() =>
                    onChange({ ...draft, matrixProvider: provider })
                  }
                />
                <span>{text(`router.providers.${provider}`)}</span>
              </label>
            ))}
          </fieldset>
          <div className="sar-field sar-budget">
            <label htmlFor={`${id}-matrix-budget`}>
              {text("router.budget")}
            </label>
            <input
              disabled={blocked}
              id={`${id}-matrix-budget`}
              inputMode="numeric"
              value={draft.matrixBudget}
              aria-invalid={problemFor("matrixBudget") ? true : undefined}
              aria-describedby={`${id}-matrix-hint${problemFor("matrixBudget") ? ` ${id}-matrix-error` : ""}`}
              onChange={(event) =>
                onChange({ ...draft, matrixBudget: event.target.value })
              }
            />
            <small id={`${id}-matrix-hint`}>{text("ui.budgetHint")}</small>
            {problemFor("matrixBudget") ? (
              <span
                id={`${id}-matrix-error`}
                className="sar-error"
                role="alert"
              >
                {text(
                  problemFor("matrixBudget")?.kind === "requiredForProvider"
                    ? "router.budgetRequired"
                    : "router.budgetRange",
                )}
              </span>
            ) : null}
          </div>
          <p className="sar-notice" role="status">
            {t(matrixStatusKey(dto.matrix))}
          </p>
          {dto.matrix ? (
            <p className="sar-muted">
              {t("settings.sinapseArrival.router.usage", {
                used: dto.matrix.usedToday,
                budget: dto.rules.matrixDailyElementBudget ?? 0,
              })}
            </p>
          ) : null}
        </section>
      </fieldset>
      <footer className="sar-save">
        <div>
          <strong>{text("ui.saveScope")}</strong>
          <small>
            {dto.source === "DEFAULT"
              ? text("sourceDefault")
              : t("settings.sinapseArrival.sourceBranch", {
                  revision: dto.revision,
                })}
          </small>
        </div>
        {canManage ? (
          <button type="submit" className="set-save" disabled={saving}>
            {text(saving ? "saving" : "save")}
          </button>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
      </footer>
    </form>
  );
}
