import { useQuery } from "@tanstack/react-query";
import { Flame, ListOrdered } from "lucide-react";
import { api } from "../../lib/api";

/**
 * Faixa "Fila inteligente" — mostra a ordem de prioridade vinda do spine
 * (projeção item-level + score determinístico). Cada item exibe o fator que
 * justifica sua posição, sem alterar o board existente (zero regressão).
 */
export function KitchenRankingStrip({
  token,
  realtimeActive,
}: {
  token: string | null;
  realtimeActive: boolean;
}) {
  const { data } = useQuery({
    queryKey: ["kitchen", "ranking"],
    queryFn: () => api.kitchenRanking(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? false : 4_000,
  });

  const items = (data ?? []).slice(0, 6);
  if (items.length === 0) {
    return null;
  }

  return (
    <section className="kitchen-ranking-strip panel" aria-label="Fila priorizada">
      <header className="kitchen-ranking-head">
        <ListOrdered size={16} />
        <strong>Fila inteligente</strong>
        <span className="kitchen-ranking-sub">prioridade explicável</span>
      </header>
      <ol className="kitchen-ranking-list">
        {items.map((item, index) => {
          const reason =
            item.factors.find((f) => f.factor === "breach") ??
            item.factors.find((f) => f.factor === "overdue") ??
            item.factors[0];
          const late = item.overdueMinutes > 0;
          return (
            <li
              key={item.orderItemId}
              className={`kitchen-ranking-item${late ? " is-late" : ""}`}
              title={item.factors.map((f) => f.detail).join(" · ")}
            >
              <span className="kitchen-ranking-pos">{index + 1}</span>
              <span className="kitchen-ranking-name">
                {item.productName ?? "Item"}
              </span>
              <span className="kitchen-ranking-reason">
                {late && <Flame size={12} />}
                {reason?.detail ?? `esperando ${item.waitedMinutes}min`}
              </span>
              <span className="kitchen-ranking-score">{item.score}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
