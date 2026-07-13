import { CheckCircle2, CircleDashed, FlaskConical, Moon, TrendingDown, TrendingUp } from "lucide-react";
import type { HypothesisSet, ObservedPattern } from "../../lib/api";

/**
 * Consolidação: padrões observacionais que reaparecem no histórico. Recorrência
 * aumenta a força do sinal, mas não confirma causalidade.
 */

const OUTCOME_LABEL: Record<string, string> = {
  ticket: "ticket médio",
  stay: "permanência",
  occupancy: "ocupação",
};

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

function Row({ h }: { h: ObservedPattern }) {
  const recurring = h.status === "recurring";
  const Dir = h.direction === "up" ? TrendingUp : TrendingDown;
  return (
    <li className={`disc-row ${recurring ? "is-supported" : "is-proposed"}`}>
      <span className="disc-dir">
        <Dir size={16} />
      </span>
      <div className="disc-body">
        <p className="disc-statement">{h.statement}</p>
        <div className="disc-meta">
          <span className={`disc-badge ${recurring ? "ok" : "wip"}`}>
            {recurring ? <CheckCircle2 size={12} /> : <CircleDashed size={12} />}
            {recurring ? "recorrente" : "detectado agora"}
          </span>
          <span className="disc-tag">{OUTCOME_LABEL[h.outcome] ?? h.outcome}</span>
          <span className="disc-tag">{h.sample} amostras</span>
          <span className="disc-tag">
            revista {h.seenCount}× · desde {fmtDate(h.firstSeen)}
          </span>
          <span className="disc-conf">
            força do sinal {Math.round(h.signalStrength * 100)}/100
          </span>
        </div>
      </div>
    </li>
  );
}

export function Discoveries({ data }: { data: HypothesisSet }) {
  const items = [...data.items].sort((a, b) => {
    if (a.status !== b.status) return a.status === "recurring" ? -1 : 1;
    return b.signalStrength - a.signalStrength;
  });
  const recurring = items.filter((h) => h.status === "recurring").length;

  if (items.length === 0) {
    return (
      <div className="discoveries">
        <div className="disc-head">
          <span className="disc-head-icon">
            <Moon size={18} />
          </span>
          <div>
            <strong>A Sinapse ainda está dormindo sobre os dados</strong>
            <p>
              Conforme o histórico cresce, ela detecta padrões observacionais e
              destaca os que reaparecem em novas consolidações.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="discoveries">
      <div className="disc-head">
        <span className="disc-head-icon">
          <Moon size={18} />
        </span>
        <div>
          <strong>
            {items.length} padrão(ões) observado(s) · {recurring} recorrente(s)
          </strong>
          <p>
            A Sinapse revê o histórico e encontra associações recorrentes. Elas
            informam sugestões, mas não são tratadas como prova de causa.
          </p>
        </div>
      </div>

      <ul className="disc-list">
        {items.map((h) => (
          <Row key={h.key} h={h} />
        ))}
      </ul>

      <p className="disc-foot">
        <FlaskConical size={12} /> Padrões observacionais derivados do perfil operacional
        — podem refletir confundidores e somem quando o sinal deixa de reaparecer.
      </p>
    </div>
  );
}
