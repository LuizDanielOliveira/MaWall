import { AlarmClock, BellRing, Gauge, MoonStar, ShieldHalf } from "lucide-react";
import type { InitiativeState, NudgeCategory } from "../../lib/api";
import { Toggle } from "../../ui/components";

/**
 * Iniciativa / Proatividade (Fase 9 · Salto 3): a IA te procura — e você manda
 * na conversa. Mostra os nudges ativos + a governança "não incomodar" (liga/
 * desliga, silêncio noturno, teto/hora, opt-out por categoria).
 */

const CATEGORY_LABEL: Record<NudgeCategory, string> = {
  surge: "Vai lotar",
  memory: "Já deu ruim antes",
  drift: "Fora do padrão",
  risk: "Sobrecarga agora",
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
  onConfig,
}: {
  data: InitiativeState;
  busy: boolean;
  onConfig: (patch: Partial<InitiativeState["config"]>) => void;
}) {
  const { config, nudges } = data;
  const nightQuiet = NIGHT_QUIET.every((h) => config.quietHours.includes(h));

  function toggleCategory(cat: NudgeCategory) {
    const muted = config.mutedCategories.includes(cat)
      ? config.mutedCategories.filter((c) => c !== cat)
      : [...config.mutedCategories, cat];
    onConfig({ mutedCategories: muted });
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
                ? `A Sinapse te chamou ${nudges.length}×`
                : "Proatividade ligada — nada urgente agora"
              : "Proatividade desligada"}
          </strong>
          <p>
            A IA só interrompe quando vale: previsão de lotação, um caso passado ruim
            parecido, movimento fora do padrão ou sobrecarga. Sempre rastreável.
          </p>
        </div>
        <Toggle
          checked={config.enabled}
          onChange={(v) => onConfig({ enabled: v })}
          disabled={busy}
        />
      </div>

      {nudges.length > 0 ? (
        <ul className="init-list">
          {nudges.map((n) => (
            <li key={n.id} className={`init-nudge ${SEV_CLASS[n.severity] ?? ""}`}>
              <div className="init-nudge-top">
                <strong>{n.title}</strong>
                <span className="init-cat">{CATEGORY_LABEL[n.category as NudgeCategory] ?? n.category}</span>
              </div>
              <p>{n.message}</p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="init-empty">
          <ShieldHalf size={16} /> Sem avisos ativos. A Sinapse está vigiando em silêncio.
        </div>
      )}

      <div className="init-gov">
        <span className="init-gov-title">Não incomodar</span>

        <label className="init-row">
          <span className="init-row-label">
            <MoonStar size={14} /> Silêncio noturno (00h–06h)
          </span>
          <Toggle
            checked={nightQuiet}
            onChange={(v) => onConfig({ quietHours: v ? NIGHT_QUIET : [] })}
            disabled={busy}
          />
        </label>

        <label className="init-row">
          <span className="init-row-label">
            <Gauge size={14} /> Só me chame se for
          </span>
          <select
            className="init-select"
            value={config.minPriority}
            disabled={busy}
            onChange={(e) => onConfig({ minPriority: Number(e.target.value) })}
          >
            <option value={40}>Relevante (40)</option>
            <option value={55}>Importante (55)</option>
            <option value={70}>Urgente (70)</option>
            <option value={85}>Só o crítico (85)</option>
          </select>
        </label>

        <label className="init-row">
          <span className="init-row-label">
            <AlarmClock size={14} /> No máximo por hora
          </span>
          <select
            className="init-select"
            value={config.maxPerHour}
            disabled={busy}
            onChange={(e) => onConfig({ maxPerHour: Number(e.target.value) })}
          >
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
            <option value={5}>5</option>
          </select>
        </label>

        <div className="init-cats">
          <span className="init-cats-label">Categorias que podem me chamar</span>
          <div className="init-cats-grid">
            {CATEGORIES.map((cat) => {
              const active = !config.mutedCategories.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  className={`init-chip ${active ? "on" : "off"}`}
                  onClick={() => toggleCategory(cat)}
                  disabled={busy}
                >
                  {CATEGORY_LABEL[cat]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <p className="init-foot">
        A Sinapse aprende com o descarte: se você dispensa a mesma categoria várias
        vezes seguidas, ela recua o limiar sozinha.
      </p>
    </div>
  );
}
