import { useId, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { BranchSettings } from "../../../lib/api";
import type { SettingField } from "../settings.config";
import {
  numberFieldProblem,
  settingsRuleViolations,
} from "../../../lib/settings-cross-rules";
import { useKitPanelChrome, useKitPanelTab } from "../kit/kit-context";
import { KitNote, KitReadOnly } from "../kit/kit-fields";
import { KitHelp } from "../kit/KitHelp";
import { useBranchTab } from "./branch-context";
import {
  discardTask,
  editTaskField,
  taskConflicts,
  taskDraft,
  taskFields,
} from "./branch-model";

export function BranchTaskPanel() {
  const { t } = useTranslation();
  const rulesId = useId();
  const { panel } = useKitPanelTab();
  const { props, engine, tasks, prefix } = useBranchTab();
  const task = tasks.find((item) => item.id === panel);
  const patch = task ? taskDraft(props.session, task) : {};
  const keys = Object.keys(patch);
  const data = engine.data;
  const values = data ? { ...data, ...patch } : null;
  const fields = task ? taskFields(props.group, task) : [];
  const rules =
    values && task
      ? settingsRuleViolations(values).filter((rule) =>
          rule.fields.some((key) =>
            task.fields.includes(key as keyof BranchSettings),
          ),
        )
      : [];
  const invalid = new Map(
    fields.flatMap((field) => {
      const problem =
        field.type === "number" && values
          ? numberFieldProblem(values[field.key], field)
          : null;
      return problem
        ? [
            [
              field.key,
              t(`settings.fieldErrors.${problem}`, {
                min: field.min,
                max: field.max,
              }),
            ] as const,
          ]
        : [];
    }),
  );
  const dirty = keys.length > 0;
  const blocked = invalid.size > 0 || rules.length > 0;
  const conflicts =
    task && data ? taskConflicts(props.session, data, task) : [];
  const fieldErrors = fields
    .map((field) => engine.fields[field.key])
    .filter((state) => state?.state === "error");
  const error =
    fieldErrors
      .map((state) => state?.message)
      .filter(Boolean)
      .join(" ") || null;
  const savedAt =
    Math.max(
      0,
      ...fields.map((field) => engine.fields[field.key]?.savedAt ?? 0),
    ) || null;
  const save = () => {
    if (!task || !dirty || blocked || !engine.writable) return;
    void engine.commit(patch as Partial<BranchSettings>);
  };
  const discard = () => {
    if (task && !engine.saving) {
      engine.clearErrors(task.fields);
      props.onSessionChange((current) => discardTask(current, task));
    }
  };
  useKitPanelChrome({
    footer: !props.canManage
      ? { mode: "simple", hint: t("settings.kit.footer.readOnly") }
      : {
          mode: "draft",
          label: t("settings.branches.common.saveTask"),
          dirty,
          saving: engine.saving,
          canSave: engine.writable && !blocked,
          error,
          savedAt,
          onSave: save,
          onDiscard: discard,
        },
  });
  if (!task || !data || !values) return null;
  function change(field: SettingField, value: unknown) {
    if (!engine.editable || engine.saving || !data) return;
    props.onSessionChange((current) =>
      editTaskField(current, data, field.key, value),
    );
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    save();
  }
  return (
    <form className="skit-pbody gbr-task" onSubmit={submit} noValidate>
      {!props.canManage ? (
        <KitReadOnly>{t("settings.kit.readOnly")}</KitReadOnly>
      ) : null}
      <div className="gbr-task-intro">
        <p>{t(`${prefix}.panels.${task.id}.what`)}</p>
        <KitHelp
          title={t(`${prefix}.panels.${task.id}.title`)}
          what={t(`${prefix}.panels.${task.id}.what`)}
          where={t(`${prefix}.panels.${task.id}.where`)}
          how={t("settings.branches.common.how")}
          impact={t(`${prefix}.panels.${task.id}.impact`)}
        />
      </div>
      {fields.map((field) => (
        <DraftField
          key={field.key}
          field={field}
          value={values[field.key]}
          disabled={!engine.editable}
          busy={engine.saving}
          error={
            invalid.get(field.key) ??
            (engine.fields[field.key]?.state === "error"
              ? engine.fields[field.key]?.message
              : null) ??
            null
          }
          rulesId={
            rules.some((rule) => rule.fields.includes(field.key))
              ? rulesId
              : undefined
          }
          onChange={(value) => change(field, value)}
          where={t(`${prefix}.panels.${task.id}.where`)}
          impact={t(`${prefix}.panels.${task.id}.impact`)}
        />
      ))}
      {rules.length ? (
        <KitNote tone="bad" role="alert" id={rulesId}>
          <strong>{t("settings.rules.title")}</strong>
          <ul>
            {rules.map((rule) => (
              <li key={rule.id}>{t(`settings.rules.${rule.id}`)}</li>
            ))}
          </ul>
        </KitNote>
      ) : null}
      {conflicts.length ? (
        <KitNote tone="warn" role="status">
          <strong>{t("settings.conflict", { count: conflicts.length })}</strong>
          <p>{t("settings.branches.common.conflict")}</p>
          <ul>
            {conflicts.map((key) => (
              <li key={key}>
                <strong>
                  {t(
                    fields.find((field) => field.key === key)?.labelKey ?? key,
                  )}
                </strong>
                {" · "}
                {t("settings.branches.common.currentValue", {
                  value:
                    typeof data[key] === "boolean"
                      ? t(
                          data[key]
                            ? "settings.branches.common.on"
                            : "settings.branches.common.off",
                        )
                      : String(data[key]),
                })}
              </li>
            ))}
          </ul>
        </KitNote>
      ) : null}
      {!engine.authorityKnown ? (
        <KitNote tone="warn">{t("settings.kit.footer.blocked")}</KitNote>
      ) : null}
      <p className="gbr-muted">{t("settings.branches.common.scopeSave")}</p>
    </form>
  );
}

function DraftField({
  field,
  value,
  disabled,
  busy,
  error,
  rulesId,
  onChange,
  where,
  impact,
}: {
  field: SettingField;
  value: unknown;
  disabled: boolean;
  busy: boolean;
  error: string | null;
  rulesId?: string;
  onChange: (value: unknown) => void;
  where: string;
  impact: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const describedBy = [
    `${id}-hint`,
    field.warningKey ? `${id}-warning` : null,
    error ? `${id}-error` : null,
    rulesId,
  ]
    .filter(Boolean)
    .join(" ");
  const label = t(field.labelKey);
  const common = {
    id,
    disabled,
    "aria-labelledby": `${id}-label`,
    "aria-describedby": describedBy,
    "aria-invalid": Boolean(error || rulesId) || undefined,
    "aria-busy": busy || undefined,
    "aria-disabled": disabled || busy || undefined,
  };
  return (
    <div
      className={`gbr-field${error || rulesId ? " is-invalid" : ""}`}
      data-setting-key={field.key}
    >
      <div className="gbr-field__head">
        <label id={`${id}-label`} htmlFor={id}>
          {label}
        </label>
        <KitHelp
          title={label}
          what={t(field.descriptionKey)}
          where={where}
          how={t("settings.branches.common.how")}
          impact={field.warningKey ? t(field.warningKey) : impact}
        />
      </div>
      <p id={`${id}-hint`} className="gbr-muted">
        {t(field.descriptionKey)}
      </p>
      {field.type === "toggle" ? (
        <button
          {...common}
          type="button"
          className="gbr-switch"
          role="switch"
          aria-checked={value === true}
          aria-disabled={disabled || busy || undefined}
          onClick={() => {
            if (!disabled && !busy) onChange(value !== true);
          }}
        >
          <span aria-hidden="true" />
          <b>
            {t(
              value === true
                ? "settings.branches.common.on"
                : "settings.branches.common.off",
            )}
          </b>
        </button>
      ) : field.type === "select" ? (
        <select
          {...common}
          value={String(value ?? "")}
          onChange={(event) => {
            if (!busy) onChange(event.target.value);
          }}
        >
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </select>
      ) : (
        <div className="gbr-number">
          <input
            {...common}
            type={field.type === "number" ? "number" : "text"}
            inputMode={field.type === "number" ? "decimal" : "text"}
            min={field.min}
            max={field.max}
            readOnly={busy}
            value={value === null || value === undefined ? "" : String(value)}
            onChange={(event) => {
              const raw = event.target.value;
              onChange(
                field.type === "number"
                  ? raw === ""
                    ? null
                    : Number(raw)
                  : raw,
              );
            }}
          />
          {field.unit ? <span>{field.unit}</span> : null}
        </div>
      )}
      {field.warningKey ? (
        <p className="gbr-warning" id={`${id}-warning`}>
          {t(field.warningKey)}
        </p>
      ) : null}
      {error ? (
        <p role="alert" id={`${id}-error`} className="gbr-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function BranchDevicesPanel() {
  const { t } = useTranslation();
  const { props } = useBranchTab();
  useKitPanelChrome({
    footer: { mode: "list", hint: t("settings.branches.common.deviceSave") },
  });
  return (
    <div className="skit-pbody">
      <KitHelp
        title={t("settings.branches.print.panels.devices.title")}
        what={t("settings.branches.print.panels.devices.what")}
        where={t("settings.branches.print.panels.devices.where")}
        how={t("settings.branches.print.panels.devices.how")}
        impact={t("settings.branches.print.panels.devices.impact")}
      />
      {props.printerRoutes}
    </div>
  );
}
