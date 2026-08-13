import { Check, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Episode, RankedEpisode } from "../../lib/api";
import { branchWeekdayIndex, formatDate } from "../../ui/formatters";
import type { Translator } from "./agents";

/**
 * Memoria Episodica (Fase 9): a Sinapse deixa de saber so "a media" e passa a
 * LEMBRAR de casos. Mostra o que ela recorda AGORA + a linha do tempo vivida.
 */

const DAYPART_KEY: Record<string, string> = {
  lunch: "brain.memory.daypart.lunch",
  afternoon: "brain.memory.daypart.afternoon",
  dinner: "brain.memory.daypart.dinner",
  late: "brain.memory.daypart.late",
};
const WEEKDAY_KEYS = [
  "brain.memory.weekday.sun",
  "brain.memory.weekday.mon",
  "brain.memory.weekday.tue",
  "brain.memory.weekday.wed",
  "brain.memory.weekday.thu",
  "brain.memory.weekday.fri",
  "brain.memory.weekday.sat",
];

function when(t: Translator, iso: string) {
  return `${formatDate(iso)} (${t(WEEKDAY_KEYS[branchWeekdayIndex(iso)])})`;
}

function Outcome({ e }: { e: Episode }) {
  const { t } = useTranslation();
  if (!e.outcome.resolved && e.outcome.verdict === "pending") return null;
  const good = e.outcome.verdict === "good";
  return (
    <span className={`mem-outcome ${good ? "is-good" : "is-bad"}`}>
      {e.outcome.resolved
        ? e.outcome.minutesToResolve
          ? t("brain.memory.resolvedIn", { min: e.outcome.minutesToResolve })
          : t("brain.memory.resolved")
        : t("brain.memory.didNotWork")}
    </span>
  );
}

export function MemoryTimeline({
  episodes,
  recall,
}: {
  episodes: Episode[];
  recall: RankedEpisode[];
}) {
  const { t } = useTranslation();
  return (
    <div className="mem">
      {recall.length > 0 ? (
        <div className="mem-recall">
          <span className="mem-recall-tag">
            <Sparkles size={12} /> {t("brain.memory.recalling")}
          </span>
          {recall.map((r) => (
            <div key={r.episode.id} className="mem-recall-card">
              <div className="mem-recall-sim">
                {Math.round(r.similarity * 100)}%
              </div>
              <div>
                <strong>{r.episode.context.note}</strong>
                <span>
                  {when(t, r.episode.at)}
                  {r.episode.action?.title &&
                    ` · ${r.episode.action.title}`}{" "}
                  <Outcome e={r.episode} />
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="mem-empty-recall">{t("brain.memory.emptyRecall")}</p>
      )}

      <div className="mem-timeline-head">
        {t("brain.memory.timelineHead", { count: episodes.length })}
      </div>
      {episodes.length > 0 ? (
        <ul className="mem-timeline">
          {episodes.map((e) => (
            <li
              key={e.id}
              className={`mem-ep sal-${e.salience >= 0.7 ? "high" : e.salience >= 0.5 ? "mid" : "low"}`}
            >
              <div className="mem-ep-when">{when(t, e.at)}</div>
              <div className="mem-ep-body">
                <strong>{e.context.note}</strong>
                <div className="mem-ep-meta">
                  <span className="mem-ep-sig">
                    {DAYPART_KEY[e.signature.daypart]
                      ? t(DAYPART_KEY[e.signature.daypart])
                      : e.signature.daypart}{" "}
                    · {e.signature.riskLevel.toLowerCase()}
                  </span>
                  {e.action?.title && (
                    <span className="mem-ep-action">{e.action.title}</span>
                  )}
                  <Outcome e={e} />
                  {e.recalledCount > 0 && (
                    <span className="mem-ep-recalled">
                      <Check size={11} />{" "}
                      {t("brain.memory.recalledTimes", {
                        count: e.recalledCount,
                      })}
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mem-empty">{t("brain.memory.emptyTimeline")}</p>
      )}
    </div>
  );
}
