import { Check, Sparkles } from "lucide-react";
import type { Episode, RankedEpisode } from "../../lib/api";

/**
 * Memória Episódica (Fase 9): a Sinapse deixa de saber só "a média" e passa a
 * LEMBRAR de casos. Mostra o que ela recorda AGORA + a linha do tempo vivida.
 */

const DAYPART_PT: Record<string, string> = {
  lunch: "almoço", afternoon: "tarde", dinner: "jantar", late: "noite",
};
const WEEKDAY_PT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function when(iso: string) {
  const d = new Date(iso);
  return `${d.toLocaleDateString("pt-BR")} (${WEEKDAY_PT[d.getDay()]})`;
}

function Outcome({ e }: { e: Episode }) {
  if (!e.outcome.resolved && e.outcome.verdict === "pending") return null;
  const good = e.outcome.verdict === "good";
  return (
    <span className={`mem-outcome ${good ? "is-good" : "is-bad"}`}>
      {e.outcome.resolved
        ? e.outcome.minutesToResolve
          ? `resolveu em ${e.outcome.minutesToResolve}min`
          : "resolveu"
        : "não deu certo"}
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
  return (
    <div className="mem">
      {recall.length > 0 ? (
        <div className="mem-recall">
          <span className="mem-recall-tag">
            <Sparkles size={12} /> A Sinapse está lembrando
          </span>
          {recall.map((r) => (
            <div key={r.episode.id} className="mem-recall-card">
              <div className="mem-recall-sim">{Math.round(r.similarity * 100)}%</div>
              <div>
                <strong>{r.episode.context.note}</strong>
                <span>
                  {when(r.episode.at)}
                  {r.episode.action?.title && ` · ${r.episode.action.title}`}{" "}
                  <Outcome e={r.episode} />
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="mem-empty-recall">
          Nada parecido com agora na memória — a situação atual é nova para a Sinapse.
        </p>
      )}

      <div className="mem-timeline-head">
        Linha do tempo · {episodes.length} episódio(s) vivido(s)
      </div>
      {episodes.length > 0 ? (
        <ul className="mem-timeline">
          {episodes.map((e) => (
            <li
              key={e.id}
              className={`mem-ep sal-${e.salience >= 0.7 ? "high" : e.salience >= 0.5 ? "mid" : "low"}`}
            >
              <div className="mem-ep-when">{when(e.at)}</div>
              <div className="mem-ep-body">
                <strong>{e.context.note}</strong>
                <div className="mem-ep-meta">
                  <span className="mem-ep-sig">
                    {DAYPART_PT[e.signature.daypart] ?? e.signature.daypart} ·{" "}
                    {e.signature.riskLevel.toLowerCase()}
                  </span>
                  {e.action?.title && <span className="mem-ep-action">{e.action.title}</span>}
                  <Outcome e={e} />
                  {e.recalledCount > 0 && (
                    <span className="mem-ep-recalled">
                      <Check size={11} /> lembrado {e.recalledCount}×
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mem-empty">
          A memória episódica está começando — a Sinapse guarda cada situação
          notável (lotação, atraso, uma ação que deu certo) para recordar depois.
        </p>
      )}
    </div>
  );
}
