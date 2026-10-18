import "./substrate.css";
import { Trophy } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Benchmark as BenchmarkData, BenchmarkRow } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Benchmark multi-filial (Degrau 5): compara o "normal da casa" e o desempenho
 * da IA de cada filial contra a media da rede. So leitura, agregacao real.
 */

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

function Delta({ value, invert }: { value: number | null; invert?: boolean }) {
  if (value == null) return <span className="bm-delta is-none">—</span>;
  // invert: para giro, menor (negativo) e MELHOR (verde).
  const good = invert ? value < 0 : value > 0;
  const cls = value === 0 ? "is-none" : good ? "is-good" : "is-bad";
  return (
    <span className={`bm-delta ${cls}`}>
      {value > 0 ? "+" : ""}
      {value}%
    </span>
  );
}

export function Benchmark({ data }: { data: BenchmarkData }) {
  const { t } = useTranslation();
  if (data.withData === 0) {
    return <p className="bm-empty">{t("brain.benchmark.empty")}</p>;
  }

  return (
    <div className="benchmark">
      {data.highlights.length > 0 && (
        <ul className="bm-highlights">
          {data.highlights.map((h) => (
            <li key={h}>
              <Trophy size={13} /> {h}
            </li>
          ))}
        </ul>
      )}

      <div className="bm-network">
        <span>
          {t("brain.benchmark.networkAvg", { withData: data.withData, branches: data.branches })}
        </span>
        <div>
          {data.network.avgStayMin != null && (
            <em>{t("brain.benchmark.stayMin", { min: Math.round(data.network.avgStayMin) })}</em>
          )}
          {data.network.avgTicketCents != null && (
            <em>{t("brain.benchmark.ticketValue", { value: formatCurrency(data.network.avgTicketCents) })}</em>
          )}
          {data.network.avgAcceptance != null && (
            <em>{t("brain.benchmark.acceptanceValue", { pct: pct(data.network.avgAcceptance) })}</em>
          )}
        </div>
      </div>

      <div className="bm-table">
        <div className="bm-row bm-head">
          <span>{t("brain.benchmark.columns.branch")}</span>
          <span>{t("brain.benchmark.columns.turnover")}</span>
          <span>{t("brain.benchmark.columns.stay")}</span>
          <span>{t("brain.benchmark.columns.ticket")}</span>
          <span>{t("brain.benchmark.columns.aiAcceptance")}</span>
          <span>{t("brain.benchmark.columns.resolved")}</span>
        </div>
        {data.rows.map((r: BenchmarkRow) => (
          <div key={r.branchId} className="bm-row">
            <span className="bm-name">
              {r.stayRank === 1 && <Trophy size={12} className="bm-crown" />}
              {r.name}
            </span>
            <span>
              {r.stayRank != null ? t("brain.benchmark.rankOrdinal", { rank: r.stayRank }) : "—"}
            </span>
            <span>
              {r.stayOverallMin != null ? `${r.stayOverallMin}min ` : "— "}
              <Delta value={r.vsNetworkStayPct} invert />
            </span>
            <span>
              {r.avgTicketCents != null ? `${formatCurrency(r.avgTicketCents)} ` : "— "}
              <Delta value={r.vsNetworkTicketPct} />
            </span>
            <span>{pct(r.acceptanceRate)}</span>
            <span>{pct(r.resolutionRate)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
