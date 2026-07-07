import { Trophy } from "lucide-react";
import type { Benchmark as BenchmarkData, BenchmarkRow } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Benchmark multi-filial (Degrau 5): compara o "normal da casa" e o desempenho
 * da IA de cada filial contra a média da rede. Só leitura, agregação real.
 */

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

function Delta({ value, invert }: { value: number | null; invert?: boolean }) {
  if (value == null) return <span className="bm-delta is-none">—</span>;
  // invert: para giro, menor (negativo) é MELHOR (verde).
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
  if (data.withData === 0) {
    return (
      <p className="bm-empty">
        Ainda não há perfil operacional suficiente nas filiais — a rede aparece
        aqui assim que cada filial acumular histórico (o monitor de padrões está
        coletando).
      </p>
    );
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
        <span>Média da rede ({data.withData} de {data.branches} filiais)</span>
        <div>
          {data.network.avgStayMin != null && (
            <em>Permanência {Math.round(data.network.avgStayMin)}min</em>
          )}
          {data.network.avgTicketCents != null && (
            <em>Ticket {formatCurrency(data.network.avgTicketCents)}</em>
          )}
          {data.network.avgAcceptance != null && <em>Aceitação {pct(data.network.avgAcceptance)}</em>}
        </div>
      </div>

      <div className="bm-table">
        <div className="bm-row bm-head">
          <span>Filial</span>
          <span>Giro</span>
          <span>Permanência</span>
          <span>Ticket</span>
          <span>Aceitação IA</span>
          <span>Resolvidas</span>
        </div>
        {data.rows.map((r: BenchmarkRow) => (
          <div key={r.branchId} className="bm-row">
            <span className="bm-name">
              {r.stayRank === 1 && <Trophy size={12} className="bm-crown" />}
              {r.name}
            </span>
            <span>{r.stayRank != null ? `${r.stayRank}º` : "—"}</span>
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
