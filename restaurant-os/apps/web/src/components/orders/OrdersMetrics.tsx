import { useTranslation } from "react-i18next";
import { emberPointerDown } from "../../ui/press-ember";
import type { OrderStatus } from "../../lib/api";
import { describeChannelAcceptanceSla } from "./orders.utils";

/**
 * OS QUATRO CHIPS DE ACAO — contagem, prazo e um clique que FILTRA.
 *
 * Eram seis contadores de mesmo peso (Ativos, Em preparo, Prontos, Entregues,
 * Cancelados, Atrasados): tres deles eram historico, nenhum levava a lugar
 * nenhum, e "Entregues 38" ocupava o mesmo destaque que "Atrasados 1". Agora
 * so sobrevive o que pede ACAO, cada chip carrega o prazo mais curto do que
 * conta, e tocar nele recorta a lista.
 *
 * CHIP AUSENTE NAO E CHIP ZERADO. Quando a fila de aceite ou a lista de
 * disputas nao pode ser consultada (papel sem permissao, integracao desligada),
 * a fonte chega como `null` e o chip simplesmente NAO EXISTE. "Aceitar 0"
 * afirmaria que nao ha pedido esperando; a verdade e que esta tela nao pode
 * saber.
 */

export type OrdersChipKey = "accept" | "dispute" | "ready" | "late";

export type OrdersMetricSummary = {
  byStatus: Partial<Record<OrderStatus, number>>;
  lateCount: number;
};

/** Contagem com o prazo mais curto que ela representa. */
export type OrdersChipSource = {
  count: number;
  /** ISO do prazo que vence primeiro, quando ha algum. */
  deadline: string | null;
};

export function OrdersMetrics({
  summary,
  accept,
  dispute,
  active,
  now,
  onToggle,
}: {
  /** Agregado do servidor; evita baixar pedido para contar. */
  summary?: OrdersMetricSummary;
  /** `null` = esta tela nao pode saber (o chip nao aparece). */
  accept?: OrdersChipSource | null;
  dispute?: OrdersChipSource | null;
  active: OrdersChipKey | null;
  now: number;
  onToggle: (key: OrdersChipKey | null) => void;
}) {
  const { t } = useTranslation();

  const chips: Array<{
    id: OrdersChipKey;
    label: string;
    count: number;
    deadline: string | null;
    tone: "info" | "danger" | "success";
  }> = [];

  if (accept) {
    chips.push({
      id: "accept",
      label: t("orders.chips.accept"),
      count: accept.count,
      deadline: accept.deadline,
      tone: "info",
    });
  }
  if (dispute) {
    chips.push({
      id: "dispute",
      label: t("orders.chips.dispute"),
      count: dispute.count,
      deadline: dispute.deadline,
      tone: "danger",
    });
  }
  chips.push({
    id: "ready",
    label: t("orders.chips.readyToGo"),
    count: summary?.byStatus.READY ?? 0,
    deadline: null,
    tone: "success",
  });
  chips.push({
    id: "late",
    label: t("orders.chips.lateOrders"),
    count: summary?.lateCount ?? 0,
    deadline: null,
    tone: "danger",
  });

  return (
    <div className="orders-chips" role="group">
      {chips.map((chip) => {
        // Contagem zero perde a cor: um chip vermelho anunciando "0" treina o
        // operador a ignorar vermelho.
        const tone = chip.count > 0 ? chip.tone : "neutral";
        const sla =
          chip.count > 0 && chip.deadline
            ? describeChannelAcceptanceSla(Date.parse(chip.deadline), now)
            : null;
        return (
          <button
            key={chip.id}
            type="button"
            className="orders-chip"
            data-tone={tone}
            aria-pressed={active === chip.id}
            onPointerDown={emberPointerDown}
            onClick={() => onToggle(active === chip.id ? null : chip.id)}
          >
            {chip.label}
            <span className="orders-chip-count">{chip.count}</span>
            {sla && (
              <>
                <span className="orders-chip-sep" aria-hidden="true">
                  ·
                </span>
                <span className="orders-chip-clock" data-state={sla.state}>
                  {sla.state === "overdue"
                    ? t("orders.row.overdue")
                    : sla.clock}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
