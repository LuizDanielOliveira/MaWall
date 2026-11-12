import { useRef } from "react";
import { ExitPresence } from "../../ui/exit-presence";
import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { OrderCard } from "./OrderCard";
import { TicketRow } from "./TicketRow";
import type { QueueRow } from "./orders-queue-tickets";
import type {
  ConsumerCancellationEntry,
  OrderGroupKey,
} from "./orders-next-action";
import { GROUP_ORDER } from "./orders-queue";
import { getOrderScheduledStart } from "./orders.utils";
import { ordersRowRevisions, useOrdersRowFlip } from "./use-orders-row-flip";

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
 * escondido. E o numero grande so aparece quando ele descreve o MESMO recorte
 * que esta na tela: a regra mora em `orders-summary-scope.ts`, e sem agregado
 * que descreva o recorte o cabecalho volta a contar o que tem em maos.
 *
 * A LISTA PAGINA E NAO ROLA (Onda 1, 11/11/2026). A entrega que CLIPAVA a
 * lista foi reprovada tres vezes: cada cura da medida mudou o esconderijo de
 * lugar. Esta nao clipa: a Central mede a coluna e passa `visibleIds`, as
 * linhas que cabem inteiras; o resto esta na pagina seguinte, a uma seta.
 * Sem `visibleIds` (teste, aba escondida) a lista mostra tudo, como antes.
 * Movimento e saida continuam contados sobre TODAS as linhas: uma linha que
 * passa para a pagina seguinte nao "sai" da fila.
 */

export type OrdersListGroup = {
  key: OrderGroupKey;
  orders: Order[];
  /**
   * Total do grupo NO RECORTE que esta na tela. Pode ser maior que
   * `orders.length`: a lista pagina 30 por vez, e contar so a pagina esconderia
   * pedido com prazo. Quando o agregado do servidor nao descreve o recorte,
   * este numero JA vem sendo o que esta na tela (nunca um agregado alheio).
   */
  total: number;
  /** Prazo mais curto do grupo (ISO), quando ha algum correndo. */
  deadline?: string | null;
  /**
   * As linhas do grupo com os PEDIDOS DO LINK que ainda esperam aceite (Onda
   * 2), na ordem do grupo (`withTicketRows`). Ausente = so os pedidos.
   */
  rows?: QueueRow[];
};

/** As linhas do grupo: pedidos e tickets, ou so os pedidos. */
function groupRows(group: OrdersListGroup): QueueRow[] {
  return (
    group.rows ??
    group.orders.map((order) => ({ kind: "order" as const, id: order.id, order }))
  );
}

/*
 * O FLIP e a saida contam linha por id e status. O ticket nao tem status de
 * pedido: ele espera decisao, como o rascunho, e nunca muda de status enquanto
 * e ticket (no aceite ele SAI e o pedido ENTRA, com outro id).
 */
function motionRow(row: QueueRow) {
  return row.kind === "order"
    ? row.order
    : { id: row.id, status: "DRAFT" as const };
}

const ORDER_PRESENCE_ATTRIBUTES = ["data-flip-id"];

function noop() {}

export function OrdersList({
  groups,
  selectedOrderId,
  selectedTicketId = null,
  ticketFailures,
  now,
  loading,
  scheduledByOrderId,
  newOrderIds,
  landing,
  disputeDeadlineByOrderId,
  consumerCancellationByOrderId,
  visibleIds,
  empty,
  doneExpanded,
  layoutKey = "",
  settled = true,
  onToggleDone,
  onSelect,
  onSelectTicket,
}: {
  groups: OrdersListGroup[];
  selectedOrderId: string | null;
  /** O ticket do link aberto na coluna da acao (id do TICKET). */
  selectedTicketId?: string | null;
  /** A decisao que falhou, por id do TICKET (fica na linha dele). */
  ticketFailures?: ReadonlyMap<string, string>;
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
  /** O pouso do novo pedido (troco, falta receber): fica no proprio pedido. */
  landing?: { orderId: string; tone: "ok" | "warn"; text: string } | null;
  /** Prazo da disputa aberta, por pedido. */
  disputeDeadlineByOrderId?: ReadonlyMap<string, string | null>;
  /** Cancelamento pedido pelo cliente, por pedido (o mesmo mapa do agrupador). */
  consumerCancellationByOrderId?: ReadonlyMap<string, ConsumerCancellationEntry>;
  /**
   * As linhas da PAGINA visivel (o paginador da Central). Ausente = todas.
   * So decide o que se desenha: contagem, movimento e saida contam todas.
   */
  visibleIds?: ReadonlySet<string>;
  /**
   * O vazio da aba, com texto proprio. Ausente = o vazio de filtro. `null` =
   * vazio SEM prova (o recorte nao esta todo em maos): nenhuma frase, porque
   * "nenhum pedido" seria uma afirmacao que a tela nao pode fazer.
   */
  empty?: { title: string; body: string } | null;
  doneExpanded: boolean;
  /**
   * O RECORTE em vigor (chip, origem, filtros, busca, periodo, pagina,
   * ordenacao, "Concluidos" aberto). Mudar o recorte mede de novo e nunca
   * anima: so evento de operacao move linha.
   */
  layoutKey?: string;
  /** Falso enquanto a lista ainda mostra a resposta do recorte anterior. */
  settled?: boolean;
  /** A porta do grupo recolhido. Ausente = sem porta (a aba ja e o grupo). */
  onToggleDone?: () => void;
  onSelect: (orderId: string) => void;
  /** Abre o ticket do link na coluna da acao. */
  onSelectTicket?: (ticketId: string) => void;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);

  /** Ordem fixa de leitura, ja sem os grupos vazios. */
  const visible = GROUP_ORDER.map((key) =>
    groups.find((group) => group.key === key),
  ).filter((group): group is OrdersListGroup => Boolean(group));

  /** O que cada grupo REALMENTE monta: recolhido nao monta linha. */
  const rowsOf = (group: OrdersListGroup) =>
    group.key === "concluidos" && !doneExpanded ? [] : groupRows(group);

  const motionGroups = visible
    .filter((group) => group.total > 0)
    .map((group) => ({ key: group.key, rows: rowsOf(group).map(motionRow) }));
  useOrdersRowFlip(listRef, {
    groups: motionGroups,
    layoutKey: `${layoutKey}|${doneExpanded ? "open" : "closed"}`,
    settled,
  });

  const content = (() => {
    if (loading) {
      return (
        <div className="orders-list-state">{t("orders.list.loading")}</div>
      );
    }

    const hasAnything = visible.some((group) => group.total > 0);

    if (!hasAnything) {
      if (empty === null) return <div className="orders-list-state" />;
      return (
        <div className="orders-list-state">
          <strong>{empty?.title ?? t("orders.list.emptyTitle")}</strong>
          <span>{empty?.body ?? t("orders.list.emptyBody")}</span>
        </div>
      );
    }

    /*
     * Grupo sem linha carregada (o total veio do servidor, as linhas estao
     * na pagina 2 dele) fica na PRIMEIRA pagina da coluna, onde sempre esteve.
     */
    const firstLoaded = visible
      .map((group) => rowsOf(group))
      .find((rows) => rows.length > 0)?.[0]?.id;
    const onFirstPage =
      !visibleIds || firstLoaded === undefined || visibleIds.has(firstLoaded);

    return (
      <div className="orders-list" ref={listRef}>
        {visible.map((group) => {
          if (group.total === 0) return null;
          const done = group.key === "concluidos";
          const collapsed = done && !doneExpanded;
          const rows = rowsOf(group);
          const shown = visibleIds
            ? rows.filter((row) => visibleIds.has(row.id))
            : rows;
          if (visibleIds && shown.length === 0 && (rows.length > 0 || !onFirstPage)) {
            return null;
          }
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
                  {/*
                   * O que a pagina nao trouxe e DITO, nao escondido. Recolhido, o
                   * numero volta a ser o total: ali nenhuma linha esta a vista de
                   * proposito, e o botao ao lado diz quantas ha para mostrar.
                   */}
                  {!collapsed && rows.length < group.total
                    ? t("orders.groups.countOf", {
                        visible: rows.length,
                        total: group.total,
                      })
                    : group.total}
                </span>
                {/* So nome e contagem, como no prototipo: o prazo corre na
                    propria linha, e um horario de relogio aqui repetia o
                    mesmo prazo em outra forma. */}
                {done && onToggleDone ? (
                  <button
                    type="button"
                    className="orders-group-toggle"
                    onClick={onToggleDone}
                  >
                    {doneExpanded
                      ? t("orders.groups.collapse")
                      : t("orders.groups.show", { count: group.total })}
                  </button>
                ) : null}
              </header>

              {shown.length > 0 && (
                <div className="orders-group-rows">
                  {shown.map((row) => {
                    if (row.kind === "ticket") {
                      return (
                        <TicketRow
                          key={row.id}
                          entry={row.entry}
                          selected={selectedTicketId === row.entry.ticket.id}
                          now={now}
                          failure={ticketFailures?.get(row.entry.ticket.id) ?? null}
                          onSelect={onSelectTicket ?? noop}
                        />
                      );
                    }
                    const order = row.order;
                    return (
                    <OrderCard
                      key={order.id}
                      order={order}
                      selected={selectedOrderId === order.id}
                      now={now}
                      scheduled={resolveScheduledChip(
                        order,
                        scheduledByOrderId,
                      )}
                      isNew={newOrderIds?.has(order.id)}
                      landing={landing && landing.orderId === order.id ? landing : undefined}
                      disputeDeadlineByOrderId={disputeDeadlineByOrderId}
                      consumerCancellationByOrderId={consumerCancellationByOrderId}
                      onSelect={onSelect}
                    />
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    );
  })();
  return (
    <ExitPresence
      rootRef={listRef}
      attributes={ORDER_PRESENCE_ATTRIBUTES}
      entities={
        new Map(
          [...ordersRowRevisions(motionGroups)].map(([id, revision]) => [
            id,
            { revision },
          ]),
        )
      }
      layoutKey={`${layoutKey}|${doneExpanded ? "open" : "closed"}`}
      settled={settled && !loading}
    >
      {content}
    </ExitPresence>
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
    return (
      link.scheduledTo ?? getOrderScheduledStart(order)?.toISOString() ?? null
    );
  }
  if (scheduledByOrderId?.has(order.id)) {
    return scheduledByOrderId.get(order.id) ?? null;
  }
  return undefined;
}
