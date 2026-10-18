import "./substrate.css";
import {
  AlarmClock,
  BellRing,
  Gauge,
  MoonStar,
  ShieldHalf,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { InitiativeState, NudgeCategory } from "../../lib/api";
import { Toggle } from "../../ui/components";

/**
 * Iniciativa / Proatividade (Fase 9 · Salto 3): a IA te procura — e voce manda
 * na conversa. Mostra os nudges ativos + a governanca "nao incomodar" (liga/
 * desliga, silencio noturno, teto/hora, opt-out por categoria).
 */

const CATEGORY_KEY: Record<NudgeCategory, string> = {
  surge: "brain.initiative.category.surge",
  memory: "brain.initiative.category.memory",
  drift: "brain.initiative.category.drift",
  risk: "brain.initiative.category.risk",
};
const CATEGORIES: NudgeCategory[] = ["surge", "memory", "drift", "risk"];
const NIGHT_QUIET = [0, 1, 2, 3, 4, 5];

const SEV_CLASS: Record<string, string> = {
  CRITICAL: "is-critical",
  WARNING: "is-warning",
  INFO: "is-info",
};

export function Initiative({
  data,
  busy,
  canManage,
  onConfig,
}: {
  data: InitiativeState;
  busy: boolean;
  canManage: boolean;
  onConfig?: (patch: Partial<InitiativeState["config"]>) => void;
}) {
  const { t } = useTranslation();
  const { config, nudges } = data;
  const nightQuiet = NIGHT_QUIET.every((h) => config.quietHours.includes(h));

  function toggleCategory(cat: NudgeCategory) {
    const muted = config.mutedCategories.includes(cat)
      ? config.mutedCategories.filter((c) => c !== cat)
      : [...config.mutedCategories, cat];
    onConfig?.({ mutedCategories: muted });
  }

  return (
    <div className="initiative">
      <div className="init-head">
        <span className={`init-head-icon ${config.enabled ? "on" : "off"}`}>
          <BellRing size={18} />
        </span>
        <div>
          <strong>
            {config.enabled
              ? nudges.length > 0
                ? t("brain.initiative.calledYou", { count: nudges.length })
                : t("brain.initiative.onNothingUrgent")
              : t("brain.initiative.off")}
          </strong>
          <p>{t("brain.initiative.explainer")}</p>
        </div>
        <Toggle
          checked={config.enabled}
          onChange={(v) => onConfig?.({ enabled: v })}
          disabled={busy || !canManage}
        />
      </div>

      {nudges.length > 0 ? (
        <ul className="init-list">
          {nudges.map((n) => (
            <li
              key={n.id}
              className={`init-nudge ${SEV_CLASS[n.severity] ?? ""}`}
            >
              <div className="init-nudge-top">
                <strong>{n.title}</strong>
                <span className="init-cat">
                  {CATEGORY_KEY[n.category as NudgeCategory]
                    ? t(CATEGORY_KEY[n.category as NudgeCategory])
                    : n.category}
                </span>
              </div>
              <p>{n.message}</p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="init-empty">
          <ShieldHalf size={16} /> {t("brain.initiative.noActiveNudges")}
        </div>
      )}

      <div className="init-gov">
        <span className="init-gov-title">
          {t("brain.initiative.doNotDisturb")}
        </span>

        <label className="init-row">
          <span className="init-row-label">
            <MoonStar size={14} /> {t("brain.initiative.nightQuiet")}
          </span>
          <Toggle
            checked={nightQuiet}
            onChange={(v) => onConfig?.({ quietHours: v ? NIGHT_QUIET : [] })}
            disabled={busy || !canManage}
          />
        </label>

        <label className="init-row">
          <span className="init-row-label">
            <Gauge size={14} /> {t("brain.initiative.onlyCallIf")}
          </span>
          <select
            className="init-select"
            value={config.minPriority}
            disabled={busy || !canManage}
            onChange={(e) =>
              onConfig?.({ minPriority: Number(e.target.value) })
            }
          >
            <option value={40}>
              {t("brain.initiative.priority.relevant")}
            </option>
            <option value={55}>
              {t("brain.initiative.priority.important")}
            </option>
            <option value={70}>{t("brain.initiative.priority.urgent")}</option>
            <option value={85}>
              {t("brain.initiative.priority.criticalOnly")}
            </option>
          </select>
        </label>

        <label className="init-row">
          <span className="init-row-label">
            <AlarmClock size={14} /> {t("brain.initiative.maxPerHour")}
          </span>
          <select
            className="init-select"
            value={config.maxPerHour}
            disabled={busy || !canManage}
            onChange={(e) => onConfig?.({ maxPerHour: Number(e.target.value) })}
          >
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
            <option value={5}>5</option>
          </select>
        </label>

        <div className="init-cats">
          <span className="init-cats-label">
            {t("brain.initiative.categoriesLabel")}
          </span>
          <div className="init-cats-grid">
            {CATEGORIES.map((cat) => {
              const active = !config.mutedCategories.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  className={`init-chip ${active ? "on" : "off"}`}
                  onClick={() => toggleCategory(cat)}
                  disabled={busy || !canManage}
                >
                  {t(CATEGORY_KEY[cat])}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <p className="init-foot">{t("brain.initiative.foot")}</p>
    </div>
  );
}
