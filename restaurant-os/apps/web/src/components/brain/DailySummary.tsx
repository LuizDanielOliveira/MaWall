import "./substrate.css";
import { Check, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { DailySummary as DailySummaryData } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Resumo do dia (Degrau 5): a narrativa gerencial do dia + os numeros reais,
 * incluindo o CUSTO da propria IA. A memoria vira historia.
 */

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

export function DailySummary({ summary }: { summary: DailySummaryData }) {
  const { t } = useTranslation();
  const { revenue, operation, ai } = summary;
  return (
    <div className="daily-sum">
      <div className={`ds-narrative ${summary.source === "llm" ? "is-llm" : ""}`}>
        <span className="ds-narrative-tag">
          <Sparkles size={12} />{" "}
          {summary.source === "llm" ? t("brain.daily.writtenByAi") : t("brain.daily.autoSummary")}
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
          <span>{t("brain.daily.revenue")}</span>
          <strong>{formatCurrency(revenue.cents)}</strong>
          <small>
            {t("brain.daily.bills", { count: revenue.bills })}
            {revenue.avgTicketCents > 0 &&
              ` · ${t("brain.daily.avgTicket", { value: formatCurrency(revenue.avgTicketCents) })}`}
            {revenue.vsRefPct != null &&
              ` · ${t("brain.daily.vsNormal", { pct: `${revenue.vsRefPct >= 0 ? "+" : ""}${revenue.vsRefPct}` })}`}
          </small>
        </div>
        <div className="ds-metric">
          <span>{t("brain.daily.turnover")}</span>
          <strong>{operation.sessionsClosed}</strong>
          <small>
            {t("brain.daily.tablesGuests", { guests: operation.guests })}
            {operation.avgStayMin != null &&
              ` · ${t("brain.daily.avgStay", { min: operation.avgStayMin })}`}
          </small>
        </div>
        <div className="ds-metric">
          <span>{t("brain.daily.kitchen")}</span>
          <strong>{operation.itemsMade}</strong>
          <small>
            {t("brain.daily.items")}
            {operation.avgPrepMin != null &&
              ` · ${t("brain.daily.avgPrep", { min: operation.avgPrepMin })}`}
          </small>
        </div>
        <div className="ds-metric is-accent">
          <span>{t("brain.daily.aiDecisions")}</span>
          <strong>{ai.decisions}</strong>
          <small>
            {t("brain.daily.verdicts", { count: ai.feedbacks })}
            {ai.acceptanceRate != null &&
              ` · ${t("brain.daily.acceptance", { pct: pct(ai.acceptanceRate) })}`}
          </small>
        </div>
        <div className="ds-metric is-success">
          <span>{t("brain.daily.resolvedReal")}</span>
          <strong>{pct(ai.resolutionRate)}</strong>
          <small>{t("brain.daily.noHumanClick")}</small>
        </div>
        <div className="ds-metric">
          <span>{t("brain.daily.aiCost")}</span>
          <strong>{formatCurrency(ai.costCents)}</strong>
          <small>
            {t("brain.daily.calls", { count: ai.calls })}
            {ai.cacheHitRate != null &&
              ` · ${t("brain.daily.cacheRate", { pct: pct(ai.cacheHitRate) })}`}
          </small>
        </div>
      </div>
    </div>
  );
}
