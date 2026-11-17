import {
  Fragment,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { BranchSettings } from "../../../lib/api";
import type { SettingField } from "../settings.config";
import type { ReadyPart, ReadySlot } from "./BranchReadyExtras";
import { ReadyPiece } from "./BranchScenario";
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

/**
 * PRONTO DO PEDIDO (15/11/2026): a parte de cada campo no celular (Escolha,
 * Tempo, Balcao e aviso, Efeito) e o pedaco preguicoso que mora DENTRO dele,
 * no fim do bloco. As notas, o tempo da Loja e a cena chegam por `import()`
 * (`ReadyPiece`); os campos ficam aqui e salvam mesmo sem o pedaco.
 */
const READY_FIELDS: Partial<
  Record<keyof BranchSettings, { part: ReadyPart; inside: ReadySlot }>
> = {
  readyAuthority: { part: "who", inside: "early" },
  readyClockCounter: { part: "more", inside: "counter" },
  readyOverdueAlert: { part: "more", inside: "alert" },
};

export function BranchTaskPanel() {
  const { t } = useTranslation();
  const rulesId = useId();
  const { panel } = useKitPanelTab();
  const { props, engine, tasks, prefix } = useBranchTab();
  const task = tasks.find((item) => item.id === panel);
  const ready = task?.id === "ready";
  // `null` ate a troca de partes existir: sem o pedaco, nenhuma parte some.
  const [part, setPart] = useState<ReadyPart | null>(null);
  // "Tentar novamente" num pedaco remonta todos (cada um tem a sua barreira).
  const [readyEpoch, setReadyEpoch] = useState(0);
  const retryReady = () => setReadyEpoch((epoch) => epoch + 1);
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
  // Escolha mostra o rotulo da opcao, nunca o valor cru ("TIME_CONFIRM").
  function optionLabel(key: keyof BranchSettings) {
    const option = fields
      .find((field) => field.key === key)
      ?.options?.find((item) => item.value === data?.[key]);
    return option ? t(option.labelKey) : null;
  }
  const piece = (
    slot: ReadySlot,
    extra?: { option?: string; hintId?: string },
  ) => (
    <ReadyPiece
      key={`${slot}:${extra?.option ?? ""}:${readyEpoch}`}
      slot={slot}
      values={values}
      part={part}
      onPart={setPart}
      onOpenStorefront={props.onOpenStorefront}
      onRetry={retryReady}
      option={extra?.option}
      hintId={extra?.hintId}
    />
  );
  return (
    <form
      className="skit-pbody gbr-task"
      onSubmit={submit}
      noValidate
      data-ready-part={ready && part ? part : undefined}
    >
      {!props.canManage ? (
        <KitReadOnly>{t("settings.kit.readOnly")}</KitReadOnly>
      ) : null}
      {ready ? piece("parts") : null}
      <div className="gbr-task-intro" data-part={ready ? "who" : undefined}>
        <p>{t(`${prefix}.panels.${task.id}.what`)}</p>
        <KitHelp
          title={t(`${prefix}.panels.${task.id}.title`)}
          what={t(`${prefix}.panels.${task.id}.what`)}
          where={t(`${prefix}.panels.${task.id}.where`)}
          how={t("settings.branches.common.how")}
          impact={t(`${prefix}.panels.${task.id}.impact`)}
        />
      </div>
      {ready ? (
        <p className="gbr-ready-callout" data-part="who">
          {t(`${prefix}.panels.ready.impact`)}
        </p>
      ) : null}
      {fields.map((field) => {
        const place = ready ? READY_FIELDS[field.key] : undefined;
        return (
          <Fragment key={field.key}>
            <DraftField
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
              part={place?.part}
              // A dica (e o aria-describedby que a cita) so depois que o
              // pedaco chegou: `part` sai de `null` quando a troca de partes
              // monta. Antes (falha, 404, rede lenta) o radio citaria um id
              // que nao existe (H5b-6, 16/11/2026).
              optionHint={
                place && part
                  ? (option, hintId) => piece("hint", { option, hintId })
                  : undefined
              }
              after={place ? piece(place.inside) : null}
            />
            {/* O tempo da Loja e uma parte propria, logo depois da escolha. */}
            {field.key === "readyAuthority" && ready ? piece("time") : null}
          </Fragment>
        );
      })}
      {ready ? (
        <section
          className="bex-scene gbr-ready-scene"
          data-part="scene"
          aria-label={t(`${prefix}.preview.title`)}
        >
          <header className="bex-heading">
            <strong>{t(`${prefix}.preview.title`)}</strong>
          </header>
          {piece("scene")}
        </section>
      ) : null}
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
                      : (optionLabel(key) ?? String(data[key])),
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
  part,
  optionHint,
  after,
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
  /** A parte do celular em que o campo mora (so o Pronto do pedido). */
  part?: ReadyPart;
  /** A dica de cada cartao (`presentation: "cards"`), com o id que o radio cita. */
  optionHint?: (option: string, hintId: string) => ReactNode;
  /** O que fecha o bloco do campo (as notas do Pronto do pedido). */
  after?: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const cards = field.type === "select" && field.presentation === "cards";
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
      data-part={part}
    >
      <div className="gbr-field__head">
        {/* Os cartoes sao um radiogroup: o rotulo o nomeia por aria-labelledby. */}
        <label id={`${id}-label`} htmlFor={cards ? undefined : id}>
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
      ) : cards ? (
        <div
          id={id}
          className="gbr-choices"
          role="radiogroup"
          aria-labelledby={`${id}-label`}
          aria-describedby={describedBy}
          aria-invalid={common["aria-invalid"]}
          aria-busy={common["aria-busy"]}
          aria-disabled={common["aria-disabled"]}
        >
          {field.options?.map((option) => {
            const hintId = `${id}-${option.value}`;
            const checked = value === option.value;
            return (
              <label
                key={option.value}
                className="gbr-choice"
                data-on={checked ? "true" : undefined}
              >
                <input
                  type="radio"
                  name={id}
                  value={option.value}
                  checked={checked}
                  disabled={disabled}
                  aria-describedby={optionHint ? hintId : undefined}
                  onChange={() => {
                    if (!disabled && !busy) onChange(option.value);
                  }}
                />
                <b>{t(option.labelKey)}</b>
                {optionHint?.(option.value, hintId)}
              </label>
            );
          })}
        </div>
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
      {after}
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
