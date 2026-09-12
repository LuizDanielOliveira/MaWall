import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { OrderCard } from "./OrderCard";
import type { OrderGroupKey } from "./orders-next-action";
import { getOrderScheduledStart } from "./orders.utils";

/**
 * A LISTA POR GRUPO — um pedido, um lugar.
 *
 * Antes a lista era uma fila unica ordenada por "mais recente", que misturava
 * o rascunho com prazo de 8 minutos, a comanda pronta esperando despacho e o
 * pedido entregue as 19h52. Agora cada pedido aparece no grupo MAIS URGENTE em
 * que ele se encaixa (a tabela mora em `orders-next-action.ts`), o grupo vazio
 * some, e "Concluidos hoje" nasce recolhido.
 *
 * O CABECALHO CONTA A VERDADE. Quando a pagina trouxe menos linhas do que o
 * grupo tem, ele mostra "4 de 9" — o que nao coube e ANUNCIADO, nunca
 * escondido. O total vem do servidor (`summary`), nao da pagina corrente.
 */

export type OrdersListGroup = {
  key: OrderGroupKey;
  orders: Order[];
  /**
   * Total REAL do grupo. Pode ser maior que `orders.length`: a lista principal
   * pagina 30 por vez, e contar so a pagina esconderia pedido com prazo.
   */
  total: number;
  /** Prazo mais curto do grupo (ISO), quando ha algum correndo. */
  deadline?: string | null;
};

/** Ordem fixa de leitura: o que decide primeiro, o historico por ultimo. */
const GROUP_ORDER: OrderGroupKey[] = [
  "decidir",
  "prontos",
  "producao",
  "rota",
  "agendados",
  "concluidos",
];

export function OrdersList({
  groups,
  selectedOrderId,
  now,
  loading,
  scheduledByOrderId,
  newOrderIds,
  disputeDeadlineByOrderId,
  doneExpanded,
  onToggleDone,
  onSelect,
}: {
  groups: OrdersListGroup[];
  selectedOrderId: string | null;
  now: number;
  loading: boolean;
  /**
   * Pedidos AGENDADOS na fila de aceite (id -> hora de entrega combinada, ou
   * null quando a hora ainda nao veio). Um agendado nao pode parecer um
   * imediato atrasando — o chip diz por que ele esta "parado".
   *
   * E APENAS a fonte da FILA. O agendamento do proprio pedido
   * (`order.channelLink`) tem prioridade e vale DEPOIS do aceite: a fila so
   * devolve pedidos DRAFT, e sem a segunda fonte o chip sumia exatamente no
   * instante em que o relogio de atraso comecava a contar.
   */
  scheduledByOrderId?: ReadonlyMap<string, string | null>;
  /** Chegaram depois da primeira leitura autoritativa: ganham o selo NOVO. */
  newOrderIds?: ReadonlySet<string>;
  /** Prazo da disputa aberta, por pedido. */
  disputeDeadlineByOrderId?: ReadonlyMap<string, string | null>;
  doneExpanded: boolean;
  onToggleDone: () => void;
  onSelect: (orderId: string) => void;
}) {
  const { t } = useTranslation();

  if (loading) {
    return <div className="orders-list-state">{t("orders.list.loading")}</div>;
  }

  const visible = GROUP_ORDER.map((key) =>
    groups.find((group) => group.key === key),
  ).filter((group): group is OrdersListGroup => Boolean(group));
  const hasAnything = visible.some((group) => group.total > 0);

  if (!hasAnything) {
    return (
      <div className="orders-list-state">
        <strong>{t("orders.list.emptyTitle")}</strong>
        <span>{t("orders.list.emptyBody")}</span>
      </div>
    );
  }

  return (
    <div className="orders-list">
      {visible.map((group) => {
        if (group.total === 0) return null;
        const done = group.key === "concluidos";
        const collapsed = done && !doneExpanded;
        const rows = collapsed ? [] : group.orders;
        return (
          <section
            key={group.key}
            className="orders-group"
            data-group={group.key}
          >
            <header
              className="orders-group-head"
              data-tone={group.key === "decidir" ? "info" : undefined}
            >
              <span className="orders-group-kicker">
                {t(`orders.groups.${group.key}`)}
              </span>
              <span className="orders-group-count">
                {/* O que nao coube e dito, nao escondido. */}
                {!collapsed && rows.length < group.total
                  ? t("orders.groups.countOf", {
                      visible: rows.length,
                      total: group.total,
                    })
                  : group.total}
              </span>
              {done ? (
                <button
                  type="button"
                  className="orders-group-toggle"
                  onClick={onToggleDone}
                >
                  {doneExpanded
                    ? t("orders.groups.collapse")
                    : t("orders.groups.show", { count: group.total })}
                </button>
              ) : (
                group.deadline && (
                  <span className="orders-group-deadline">
                    {new Date(group.deadline).toLocaleTimeString(undefined, {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                )
              )}
            </header>

            {rows.length > 0 && (
              <div className="orders-group-rows">
                {rows.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    selected={selectedOrderId === order.id}
                    now={now}
                    scheduled={resolveScheduledChip(order, scheduledByOrderId)}
                    isNew={newOrderIds?.has(order.id)}
                    disputeExpiresAt={
                      disputeDeadlineByOrderId?.get(order.id) ?? null
                    }
                    onSelect={() => onSelect(order.id)}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/**
 * Valor do chip AGENDADO: `undefined` = imediato (sem chip), `string` = hora
 * combinada, `null` = agendado sem hora conhecida.
 *
 * O vinculo do PROPRIO pedido vem primeiro porque ele sobrevive ao aceite; a
 * fila de aceite fica como reserva para o pedido que ainda nao materializou o
 * agendamento no vinculo.
 */
function resolveScheduledChip(
  order: Order,
  scheduledByOrderId?: ReadonlyMap<string, string | null>,
): string | null | undefined {
  const link = order.channelLink;
  if (link && (link.orderTiming ?? "").toUpperCase() === "SCHEDULED") {
    return link.scheduledTo ?? getOrderScheduledStart(order)?.toISOString() ?? null;
  }
  if (scheduledByOrderId?.has(order.id)) {
    return scheduledByOrderId.get(order.id) ?? null;
  }
  return undefined;
}
