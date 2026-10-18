import { Check, Clock3, Printer, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { SettingField } from "../settings.config";
import { KitBoard, KitCard } from "../kit/KitCard";
import { useKitShell } from "../kit/kit-context";
import { useBranchTab } from "./branch-context";
import { taskDraft, taskFields, type BranchTask } from "./branch-model";
import { BranchScenario } from "./BranchScenario";

function useValueLabel() {
  const { t, i18n } = useTranslation();
  return (field: SettingField, value: unknown): string => {
    if (value === null || value === undefined)
      return t("settings.branches.common.empty");
    if (field.type === "toggle")
      return t(
        value === true
          ? "settings.branches.common.on"
          : "settings.branches.common.off",
      );
    const option = field.options?.find((item) => item.value === value);
    if (option) return t(option.labelKey);
    const text =
      typeof value === "number"
        ? value.toLocaleString(i18n.language)
        : String(value);
    return field.unit ? `${text} ${field.unit}` : text;
  };
}

function TaskValues({
  task,
  preview = false,
}: {
  task: BranchTask;
  preview?: boolean;
}) {
  const { props, engine } = useBranchTab();
  const valueLabel = useValueLabel();
  if (!engine.data) return null;
  const patch = taskDraft(props.session, task);
  const values = preview ? { ...engine.data, ...patch } : engine.data;
  return (
    <dl className="gbr-values">
      {taskFields(props.group, task).map((field) => (
        <div
          key={field.key}
          data-draft={
            preview && Object.hasOwn(patch, field.key) ? "true" : undefined
          }
        >
          <dt>
            <FieldName field={field} />
          </dt>
          <dd
            data-kind={field.type}
            data-enabled={
              field.type === "toggle"
                ? String(values[field.key] === true)
                : undefined
            }
          >
            {field.type === "toggle" && values[field.key] === true && (
              <Check size={13} aria-hidden="true" />
            )}
            {valueLabel(field, values[field.key])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function FieldName({ field }: { field: SettingField }) {
  const { t } = useTranslation();
  return <>{t(field.labelKey)}</>;
}

function TaskStatus({ task }: { task: BranchTask }) {
  const { t } = useTranslation();
  const { props, engine } = useBranchTab();
  const states = task.fields.map((key) => engine.fields[key]?.state);
  const dirty = Object.keys(taskDraft(props.session, task)).length > 0;
  const state = states.includes("saving")
    ? "saving"
    : states.includes("error")
      ? "error"
      : dirty
        ? "draft"
        : states.includes("saved")
          ? "saved"
          : null;
  if (!state) return null;
  return (
    <span
      className={`skit-pill skit-pill--${state === "error" ? "bad" : state === "draft" ? "warn" : state === "saving" ? "info" : "ok"}`}
    >
      {t(`settings.kit.save.${state}`)}
    </span>
  );
}

export function BranchBoard() {
  const { t } = useTranslation();
  const { engine, tasks, prefix } = useBranchTab();
  if (!engine.data) return null;
  return (
    <KitBoard area="inicio" className={`gbr-board gbr-board--${tasks.length}`}>
      <section className="gbr-overview skit-card--span3">
        <div className="gbr-overview__copy">
          <span className="gbr-overview__mark">
            <Settings2 size={24} aria-hidden="true" />
          </span>
          <h2>{t(`${prefix}.home.title`)}</h2>
          <p>{t(`${prefix}.home.description`)}</p>
        </div>
        <BranchScenario />
      </section>
      {tasks.map((task) => (
        <KitCard
          key={task.id}
          panel={task.id}
          status={<TaskStatus task={task} />}
          sub={t(`${prefix}.panels.${task.id}.question`)}
        >
          <TaskValues task={task} />
        </KitCard>
      ))}
    </KitBoard>
  );
}

export function BranchSummary() {
  const { t } = useTranslation();
  const { props, engine, prefix } = useBranchTab();
  if (!engine.data) return null;
  return (
    <div className="gbr-summary">
      <Settings2 size={20} aria-hidden="true" />
      <div>
        <strong>{t(`${prefix}.summary`)}</strong>
        <small>
          {t("settings.branches.common.fieldCount", {
            count: props.group.rows.length,
          })}
        </small>
      </div>
    </div>
  );
}

export function BranchDevicesBoard() {
  const { t } = useTranslation();
  return (
    <KitBoard area="devices" className="gbr-board">
      <KitCard
        panel="devices"
        value={t("settings.branches.common.deviceValue")}
      >
        <div className="gbr-device-picture" aria-hidden="true">
          <Printer size={40} />
          <span />
          <Printer size={28} />
        </div>
      </KitCard>
    </KitBoard>
  );
}

export function BranchPreview() {
  const { t } = useTranslation();
  const shell = useKitShell();
  const { props, engine, tasks, prefix } = useBranchTab();
  if (shell.route.area === "devices" || shell.route.panel === "devices")
    return (
      <div className="gbr-preview">
        <Printer size={28} aria-hidden="true" />
        <h3>{t("settings.branches.print.panels.devices.title")}</h3>
        <p>{t("settings.branches.print.panels.devices.what")}</p>
        <p className="gbr-muted">
          {t("settings.branches.print.panels.devices.impact")}
        </p>
      </div>
    );
  const task = tasks.find((item) => item.id === shell.route.panel) ?? tasks[0];
  if (!engine.data || !task)
    return <p className="gbr-muted">{t("settings.branches.common.unread")}</p>;
  const dirty = Object.keys(taskDraft(props.session, task)).length > 0;
  return (
    <div className="gbr-preview">
      <p className="gbr-preview__state">
        {dirty ? (
          <Clock3 size={14} aria-hidden="true" />
        ) : (
          <Check size={14} aria-hidden="true" />
        )}
        {t(
          dirty
            ? "settings.branches.common.previewDraft"
            : "settings.branches.common.previewSaved",
        )}
      </p>
      <h3>{t(`${prefix}.panels.${task.id}.title`)}</h3>
      {shell.route.panel && (
        <BranchScenario compact draft={taskDraft(props.session, task)} />
      )}
      <TaskValues task={task} preview />
      <p>{t(`${prefix}.panels.${task.id}.impact`)}</p>
      <p className="gbr-muted">{t(`${prefix}.panels.${task.id}.where`)}</p>
    </div>
  );
}
