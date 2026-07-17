import { useQuery } from "@tanstack/react-query";
import { Flame, ListOrdered } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";

/**
 * Faixa "Fila inteligente" — mostra a ordem de prioridade vinda do spine
 * (projecao item-level + score deterministico). Cada item exibe o fator que
 * justifica sua posicao, sem alterar o board existente (zero regressao).
 */
export function KitchenRankingStrip({
  token,
  realtimeActive,
}: {
  token: string | null;
  realtimeActive: boolean;
}) {
  const { t } = useTranslation();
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
    <section className="kitchen-ranking-strip panel" aria-label={t("kds.ranking.aria")}>
      <header className="kitchen-ranking-head">
        <ListOrdered size={16} />
        <strong>{t("kds.ranking.title")}</strong>
        <span className="kitchen-ranking-sub">{t("kds.ranking.subtitle")}</span>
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
                {item.productName ?? t("kds.ranking.itemFallback")}
              </span>
              <span className="kitchen-ranking-reason">
                {late && <Flame size={12} />}
                {reason?.detail ?? t("kds.ranking.waiting", { minutes: item.waitedMinutes })}
              </span>
              <span className="kitchen-ranking-score">{item.score}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
