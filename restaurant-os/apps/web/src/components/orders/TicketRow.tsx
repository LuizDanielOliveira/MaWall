import { memo } from "react";
import { useTranslation } from "react-i18next";
import { emberPointerDown } from "../../ui/press-ember";
import { OrderOriginBadge } from "./OrderOriginBadge";
import { clockText } from "./order-clock";
import { ticketNextAction } from "./orders-next-action";
import type { QueueTicket } from "./orders-queue-tickets";
import {
  formatOrderMoney,
  formatOrderTime,
  formatScheduleWhen,
  orderChannelLabel,
} from "./orders.utils";

/**
 * A LINHA DO PEDIDO DO LINK QUE AINDA ESPERA ACEITE (Onda 2, prototipo
 * aprovado: `lj-novo` em "Precisa de voce", `lj-agendado` em Agendados).
 *
 * As MESMAS classes e as mesmas duas faixas da linha do pedido (`OrderCard`):
 * nenhum seletor novo de linha, e o paginador mede as duas do mesmo jeito.
 *
 * SEM CODIGO (decisao D4): o ticket nao tem `code` ate virar pedido, e um
 * codigo inventado a partir do id seria um numero que o cliente nao conhece.
 * O nome abre a linha.
 *
 * O PROXIMO PASSO VEM DA TABELA (`ticketNextAction`), como o de todo pedido:
 * agora, "ha 3 min" na cor da marca (o cliente esperando); agendado, a hora
 * em que ele entra na fila de agora ("abre as 20:55", prototipo `lj-agendado`)
 * com o `promotesAt` do servidor (D5), ou a hora combinada ("Agendado · hoje
 * as 21:30") quando a API nao o manda. A linha nunca aceita nem recusa: o
 * toque abre a coluna da acao.
 */
export const TicketRow = memo(function TicketRow({
  entry,
  selected,
  now,
  failure = null,
  onSelect,
}: {
  entry: QueueTicket;
  selected: boolean;
  now: number;
  /**
   * A decisao deste ticket falhou (o aceite ou a recusa responderam com erro,
   * talvez depois de o operador ter saido dele). Fica na linha ate o operador
   * dispensar na coluna do ticket.
   */
  failure?: string | null;
  /** Recebe o id do TICKET: a mesma funcao para todas as linhas. */
  onSelect: (ticketId: string) => void;
}) {
  const { t } = useTranslation();
  const { ticket } = entry;
  const next = ticketNextAction({
    ticket,
    scheduled: entry.scheduled,
    promotesAt: ticket.promotesAt ?? null,
  });
  /*
   * "abre as 20:55": o texto curto do prototipo, na parte da rota. A fila de
   * agendados nao tem limite de data (a loja aceita ate 7 dias): em OUTRO
   * dia a linha diz o dia ("abre amanha as 19:50"), pelo mesmo formatador da
   * hora combinada. E a hora combinada desce para uma faixa propria, a
   * terceira, para nao sumir da linha nem ser cortada.
   */
  const opensAt = next.clock?.kind === "opensAt" ? next.clock.at : null;
  const today = new Date(now);
  const clock = opensAt
    ? {
        text:
          new Date(opensAt).toDateString() === today.toDateString()
            ? t("orders.queueRow.opensAt", { time: formatOrderTime(opensAt) })
            : t("orders.queueRow.opensAtWhen", {
                when: formatScheduleWhen(t, opensAt, today),
              }),
      }
    : clockText(t, next.clock, now);
  const scheduledBelow =
    opensAt && ticket.scheduledFor
      ? t("orders.queueRow.scheduledFor", {
          when: formatScheduleWhen(t, ticket.scheduledFor, today),
        })
      : null;
  const items = ticket.itemsSnapshot.reduce(
    (sum, line) => sum + (line.quantity ?? 0),
    0,
  );
  // A hora marcada, nas DUAS filas: o agendado que ja entrou na fila de agora
  // continua dizendo para quando e (a tabela nao lhe da relogio).
  const scheduledText = ticket.scheduledFor
    ? t("orders.channelSchedule.queueChip", {
        when: formatScheduleWhen(t, ticket.scheduledFor),
      })
    : entry.scheduled
      ? t(next.labelKey)
      : null;

  return (
    <button
      type="button"
      onPointerDown={emberPointerDown}
      className={["order-card", "order-row", selected ? "is-selected" : ""]
        .filter(Boolean)
        .join(" ")}
      data-flip-id={entry.id}
      data-state={next.group === "decidir" ? "new" : "plain"}
      data-selected={selected}
      onClick={() => onSelect(ticket.id)}
    >
      <span className="order-row-line">
        <span className="order-row-lead">
          <span className="order-row-name">{ticket.customerName}</span>
          {failure ? (
            <span
              className="order-row-landed"
              data-tone="warn"
              role="status"
              title={failure}
            >
              {failure}
            </span>
          ) : null}
        </span>
        <span className="order-row-right">
          {clock ? (
            <span className="order-row-clock" data-tone={next.tone}>
              {clock.text}
            </span>
          ) : (
            <span className="order-next-chip" data-tone={next.tone}>
              {scheduledText ?? t(next.labelKey)}
            </span>
          )}
        </span>
      </span>

      <span className="order-row-line is-meta">
        <span className="order-row-trail">
          <OrderOriginBadge origin="PUBLIC_LINK" />
          {ticket.channel ? (
            <i className="order-row-type">
              {orderChannelLabel(t, ticket.channel)}
            </i>
          ) : null}
          {ticket.brandName ? (
            <span className="order-row-brand">{ticket.brandName}</span>
          ) : null}
          <span className="order-row-meta">
            {t("orders.common.items", { count: items })}
          </span>
        </span>
        <span className="order-row-total">
          {formatOrderMoney(ticket.totalCents)}
        </span>
      </span>

      {/* A hora combinada numa faixa propria: na faixa de cima ela vinha
          depois de "Loja online · Entrega" e, a 1366, era cortada ao lado do
          total ("para hoje…"). Aqui ela tem a linha inteira. */}
      {scheduledBelow ? (
        <span className="order-row-chips">
          <span className="order-row-scheduled-for">{scheduledBelow}</span>
        </span>
      ) : null}
    </button>
  );
});
