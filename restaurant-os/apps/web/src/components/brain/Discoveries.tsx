import { CheckCircle2, CircleDashed, FlaskConical, Moon, TrendingDown, TrendingUp } from "lucide-react";
import type { CausalHypothesis, HypothesisSet } from "../../lib/api";

/**
 * Consolidação / "sono" (Fase 9 · Salto 2): as HIPÓTESES CAUSAIS que a Sinapse
 * formou dormindo sobre o histórico e REVALIDOU a cada passada. Uma hipótese só
 * vira "confirmada" depois de reaparecer — honestidade acima do palpite.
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

function Row({ h }: { h: CausalHypothesis }) {
  const supported = h.status === "supported";
  const Dir = h.direction === "up" ? TrendingUp : TrendingDown;
  return (
    <li className={`disc-row ${supported ? "is-supported" : "is-proposed"}`}>
      <span className="disc-dir">
        <Dir size={16} />
      </span>
      <div className="disc-body">
        <p className="disc-statement">{h.statement}</p>
        <div className="disc-meta">
          <span className={`disc-badge ${supported ? "ok" : "wip"}`}>
            {supported ? <CheckCircle2 size={12} /> : <CircleDashed size={12} />}
            {supported ? "confirmada" : "em formação"}
          </span>
          <span className="disc-tag">{OUTCOME_LABEL[h.outcome] ?? h.outcome}</span>
          <span className="disc-tag">{h.sample} amostras</span>
          <span className="disc-tag">
            revista {h.seenCount}× · desde {fmtDate(h.firstSeen)}
          </span>
          <span className="disc-conf">{Math.round(h.confidence * 100)}% conf.</span>
        </div>
      </div>
    </li>
  );
}

export function Discoveries({ data }: { data: HypothesisSet }) {
  const items = [...data.items].sort((a, b) => {
    if (a.status !== b.status) return a.status === "supported" ? -1 : 1;
    return b.confidence - a.confidence;
  });
  const supported = items.filter((h) => h.status === "supported").length;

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
              Conforme o histórico cresce, ela forma hipóteses causais sozinha — e só
              apresenta as que se confirmam ao revê-las.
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
            {items.length} padrão(ões) aprendido(s) · {supported} confirmado(s)
          </strong>
          <p>
            No "sono", a Sinapse revê o histórico e forma hipóteses do porquê. Cada uma
            é revalidada a cada passada — só age sobre as que se sustentam.
          </p>
        </div>
      </div>

      <ul className="disc-list">
        {items.map((h) => (
          <Row key={h.key} h={h} />
        ))}
      </ul>

      <p className="disc-foot">
        <FlaskConical size={12} /> Hipóteses causais derivadas do perfil operacional real
        — não são regras fixas: somem quando o dado deixa de sustentá-las.
      </p>
    </div>
  );
}
