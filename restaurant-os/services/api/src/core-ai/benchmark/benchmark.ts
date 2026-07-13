/**
 * Benchmark multi-filial (Degrau 5) — núcleo PURO, determinístico, testável.
 *
 * Agrega o "normal da casa" (perfil operacional) e o desempenho da IA de TODAS
 * as filiais do tenant e compara contra a média da rede: "Filial A gira 18%
 * mais rápido; B tem a melhor aceitação de IA". Só leitura, sem LLM.
 */

export const BENCHMARK_VERSION = 1;

export interface BranchMetrics {
  branchId: string;
  name: string;
  stayOverallMin: number | null;
  avgTicketCents: number | null;
  acceptanceRate: number | null;
  resolutionRate: number | null;
  sessionsSampled: number;
}

export interface BenchmarkRow extends BranchMetrics {
  /** 1 = giro mais rápido da rede (menor permanência). null se sem dado. */
  stayRank: number | null;
  /** % da permanência vs média da rede (negativo = gira mais rápido). */
  vsNetworkStayPct: number | null;
  /** % do ticket médio vs média da rede. */
  vsNetworkTicketPct: number | null;
}

export interface NetworkAverages {
  avgStayMin: number | null;
  avgTicketCents: number | null;
  avgAcceptance: number | null;
  avgResolution: number | null;
}

export interface Benchmark {
  version: number;
  computedAt: string;
  branches: number;
  withData: number;
  network: NetworkAverages;
  rows: BenchmarkRow[];
  /** destaques legíveis ("Matriz gira 18% mais rápido que a rede"). */
  highlights: string[];
}

function avg(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x));
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

export function buildBenchmark(metrics: BranchMetrics[], now: Date): Benchmark {
  const network: NetworkAverages = {
    avgStayMin: avg(
      metrics.map((m) => m.stayOverallMin!).filter((x) => x != null),
    ),
    avgTicketCents: avg(
      metrics.map((m) => m.avgTicketCents!).filter((x) => x != null),
    ),
    avgAcceptance: avg(
      metrics.map((m) => m.acceptanceRate!).filter((x) => x != null),
    ),
    avgResolution: avg(
      metrics.map((m) => m.resolutionRate!).filter((x) => x != null),
    ),
  };

  // Ranking de giro: menor permanência = 1º (só filiais com dado).
  const ranked = metrics
    .filter((m) => m.stayOverallMin != null)
    .sort(
      (a, b) => (a.stayOverallMin as number) - (b.stayOverallMin as number),
    );
  const rankOf = new Map<string, number>();
  ranked.forEach((m, i) => rankOf.set(m.branchId, i + 1));

  const rows: BenchmarkRow[] = metrics.map((m) => ({
    ...m,
    stayRank: rankOf.get(m.branchId) ?? null,
    vsNetworkStayPct:
      m.stayOverallMin != null && network.avgStayMin
        ? Math.round((m.stayOverallMin / network.avgStayMin - 1) * 100)
        : null,
    vsNetworkTicketPct:
      m.avgTicketCents != null && network.avgTicketCents
        ? Math.round((m.avgTicketCents / network.avgTicketCents - 1) * 100)
        : null,
  }));

  // Ordena por giro (mais rápido primeiro), depois por nome.
  rows.sort(
    (a, b) =>
      (a.stayRank ?? 999) - (b.stayRank ?? 999) ||
      a.name.localeCompare(b.name, 'pt-BR'),
  );

  return {
    version: BENCHMARK_VERSION,
    computedAt: now.toISOString(),
    branches: metrics.length,
    withData: metrics.filter(
      (m) => m.stayOverallMin != null || m.acceptanceRate != null,
    ).length,
    network,
    rows,
    highlights: buildHighlights(rows, network),
  };
}

function buildHighlights(
  rows: BenchmarkRow[],
  network: NetworkAverages,
): string[] {
  const out: string[] = [];
  if (rows.length < 2) return out;

  const fastest = rows.find((r) => r.stayRank === 1);
  if (
    fastest &&
    fastest.vsNetworkStayPct != null &&
    fastest.vsNetworkStayPct < -5
  ) {
    out.push(
      `${fastest.name} gira ${Math.abs(fastest.vsNetworkStayPct)}% mais rápido que a rede`,
    );
  }

  const bestAccept = rows
    .filter((r) => r.acceptanceRate != null)
    .sort(
      (a, b) => (b.acceptanceRate as number) - (a.acceptanceRate as number),
    )[0];
  if (bestAccept?.acceptanceRate != null && network.avgAcceptance != null) {
    out.push(
      `${bestAccept.name} tem a melhor aceitação de IA (${Math.round(bestAccept.acceptanceRate * 100)}%)`,
    );
  }

  const bestTicket = rows
    .filter((r) => r.avgTicketCents != null)
    .sort(
      (a, b) => (b.avgTicketCents as number) - (a.avgTicketCents as number),
    )[0];
  if (
    bestTicket?.vsNetworkTicketPct != null &&
    bestTicket.vsNetworkTicketPct > 5
  ) {
    out.push(
      `${bestTicket.name} tem o maior ticket médio (${bestTicket.vsNetworkTicketPct}% acima da rede)`,
    );
  }
  return out;
}
