import { Check, Sparkles } from "lucide-react";
import type { DailySummary as DailySummaryData } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Resumo do dia (Degrau 5): a narrativa gerencial do dia + os números reais,
 * incluindo o CUSTO da própria IA. A memória vira história.
 */

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

export function DailySummary({ summary }: { summary: DailySummaryData }) {
  const { revenue, operation, ai } = summary;
  return (
    <div className="daily-sum">
      <div className={`ds-narrative ${summary.source === "llm" ? "is-llm" : ""}`}>
        <span className="ds-narrative-tag">
          <Sparkles size={12} /> {summary.source === "llm" ? "Escrito pela Sinapse" : "Resumo automático"}
        </span>
        <p>{summary.narrative}</p>
      </div>

      {summary.highlights.length > 0 && (
        <ul className="ds-highlights">
          {summary.highlights.map((h) => (
            <li key={h}>
              <Check size={13} /> {h}
            </li>
          ))}
        </ul>
      )}

      <div className="ds-metrics">
        <div className="ds-metric">
          <span>Faturamento</span>
          <strong>{formatCurrency(revenue.cents)}</strong>
          <small>
            {revenue.bills} conta(s)
            {revenue.avgTicketCents > 0 && ` · ticket ${formatCurrency(revenue.avgTicketCents)}`}
            {revenue.vsRefPct != null && ` · ${revenue.vsRefPct >= 0 ? "+" : ""}${revenue.vsRefPct}% vs normal`}
          </small>
        </div>
        <div className="ds-metric">
          <span>Giro</span>
          <strong>{operation.sessionsClosed}</strong>
          <small>
            mesas · {operation.guests} pessoas
            {operation.avgStayMin != null && ` · ${operation.avgStayMin}min médios`}
          </small>
        </div>
        <div className="ds-metric">
          <span>Cozinha</span>
          <strong>{operation.itemsMade}</strong>
          <small>
            itens{operation.avgPrepMin != null && ` · preparo ${operation.avgPrepMin}min`}
          </small>
        </div>
        <div className="ds-metric is-accent">
          <span>Decisões da IA</span>
          <strong>{ai.decisions}</strong>
          <small>
            {ai.feedbacks} veredito(s)
            {ai.acceptanceRate != null && ` · ${pct(ai.acceptanceRate)} aceitação`}
          </small>
        </div>
        <div className="ds-metric is-success">
          <span>Resolvidas no mundo real</span>
          <strong>{pct(ai.resolutionRate)}</strong>
          <small>sem clique humano</small>
        </div>
        <div className="ds-metric">
          <span>Custo de IA no dia</span>
          <strong>{formatCurrency(ai.costCents)}</strong>
          <small>
            {ai.calls} chamada(s)
            {ai.cacheHitRate != null && ` · ${pct(ai.cacheHitRate)} de cache`}
          </small>
        </div>
      </div>
    </div>
  );
}
