import { memo } from "react";
import { useTranslation } from "react-i18next";
import { emberPointerDown } from "../../ui/press-ember";
import type { Order } from "../../lib/api";
import { formatElapsed } from "../../ui/formatters";
import { useOperationalChangeMotion } from "../../ui/use-operational-change-motion";
import { ChannelCancellationChip } from "./ChannelCancellationChip";
import { channelConclusionOf } from "./channel-conclusion";
import { ChannelConclusionChip } from "./ChannelConclusionChip";
import { OrderOriginBadge } from "./OrderOriginBadge";
import {
  orderDisputeOf,
  orderNextAction,
  orderRowState,
  type NextActionClock,
  type OrderNextActionInput,
} from "./orders-next-action";
import {
  channelAcceptanceDeadlineMs,
  describeChannelAcceptanceSla,
  formatOrderMoney,
  formatOrderTime,
  formatScheduleWhen,
  getOrderElapsedMinutes,
  getOrderRowItemsCount,
  getOrderScheduledStart,
  getOrderTableLabel,
  getOrderTotalCents,
  isOrderCritical,
  isOrderLate,
  orderChannelLabel,
  readChannelFulfillmentNote,
  shortOrderId,
  type Translator,
} from "./orders.utils";

/**
 * A LINHA DO PEDIDO — codigo primeiro, nada cortado.
 *
 * DUAS FAIXAS (Onda 1, 11/11/2026, prototipo aprovado). Na primeira, o codigo,
 * o nome, o selo NOVO e o pouso; a direita, o TEMPO ou a situacao ("Aceitar em
 * 06:42", "pronto ha 02:10", "Atrasado"). Na segunda, a origem, o tipo, a
 * marca, itens e idade; a direita, o total. Os selos (cancelamento,
 * conclusao, agendado, dinheiro) ganham uma terceira faixa so quando existem.
 * O estado nao pinta mais uma beira: ele tinge o texto do tempo.
 *
 * O titulo era "Entrega · ****": o campo que o iFood MASCARA virava a
 * identidade da linha, e o numero que o cliente, o entregador e o proprio
 * iFood citam ficava por ultimo. Agora o codigo abre a linha em mono tabular,
 * os selos podem quebrar para a linha de baixo (nunca somem), o nome ocupa ate
 * duas linhas sem `nowrap` e a coluna da direita diz o PROXIMO PASSO.
 *
 * O proximo passo NAO e decidido aqui: vem de `orders-next-action.ts`, a mesma
 * tabela que a barra de acao do detalhe le. Duas leituras do mesmo pedido foi o
 * que produziu o 6374 da homologacao.
 */

/** Nome mascarado pelo parceiro ("****"): nao e nome, e ausencia de nome. */
function isMaskedName(value: string) {
  return value.length > 0 && /^[*\s.]+$/.test(value);
}

/** O tipo do pedido como a outra tela tambem o chama (Entrega, Mesa 12...). */
function rowTypeLabel(t: Translator, order: Order) {
  if (order.channel !== "DINE_IN") return orderChannelLabel(t, order.channel);
  return getOrderTableLabel(t, order);
}

/**
 * Quando a comanda ficou pronta: o MAIOR `readyAt` das pracas.
 *
 * Sem nenhuma praca pronta devolve null, e a linha fica sem o "pronto ha" — em
 * vez de carimbar uma hora que ninguem registrou.
 */
function orderReadyAt(order: Order): string | null {
  let latest: number | null = null;
  let iso: string | null = null;
  for (const ticket of order.kitchenTickets ?? []) {
    if (!ticket.readyAt) continue;
    const at = Date.parse(ticket.readyAt);
    if (!Number.isFinite(at)) continue;
    if (latest === null || at > latest) {
      latest = at;
      iso = ticket.readyAt;
    }
  }
  return iso;
}

/**
 * Chips de DINHEIRO lidos da linha LITERAL que o servidor ja escreveu em
 * `fulfillmentNote` ("Pago no aplicativo", "A receber na entrega: ...").
 *
 * Nunca recalculados a partir de totais: o troco e o "pago" sao afirmacoes
 * sobre dinheiro, e derivar no cliente numero que o servidor nao afirmou e a
 * familia de defeito que ja custou caro em dinheiro/relatorios.
 */
const PREPAID_NOTE_LINE = /^Pago no aplicativo/i;
const MONEY_NOTE_LINES = [PREPAID_NOTE_LINE, /^A receber na entrega:/i];

/**
 * O "pago" vira o chip NEUTRO "Pago no app": e fato consumado, nao alerta, e a
 * linha gravada pelo servidor ("... NAO cobrar na entrega.", sem til) nao e
 * texto de tela. A leitura continua sendo a afirmacao do servidor — so o
 * prefixo decide, e nenhum total entra na conta. O "a receber" continua sendo
 * a linha literal (tem o valor) com o tom de aviso.
 */
function moneyChips(
  t: Translator,
  order: Order,
): Array<{ text: string; tone: "neutral" | "warning" }> {
  const rest = readChannelFulfillmentNote(order.fulfillmentNote).rest;
  if (!rest) return [];
  return rest
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => MONEY_NOTE_LINES.some((prefix) => prefix.test(line)))
    .map((line) =>
      PREPAID_NOTE_LINE.test(line)
        ? { text: t("orders.row.prepaidChip"), tone: "neutral" as const }
        : { text: line, tone: "warning" as const },
    );
}

/**
 * "ha 12 min" ate a primeira hora; depois, horas ("ha 2h08"). "ha 128 min"
 * obrigava o operador a fazer conta no pico.
 */
function sinceText(
  t: Translator,
  minutes: number,
  kind: "since" | "dispatchedSince",
): string {
  if (minutes < 60) return t(`orders.row.${kind}`, { count: minutes });
  // Chaves LITERAIS: uma varredura de chave nos catalogos precisa enxerga-las.
  const elapsed = formatElapsed(minutes);
  return kind === "since"
    ? t("orders.row.sinceElapsed", { elapsed })
    : t("orders.row.dispatchedSinceElapsed", { elapsed });
}

function mmss(ms: number) {
  const total = Math.floor(Math.abs(ms) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** O relogio da linha. O modulo puro diz O QUE contar; aqui vira texto. */
function clockText(
  t: Translator,
  clock: NextActionClock,
  now: number,
): { text: string; tone: "plain" | "warning" | "danger" } | null {
  if (!clock) return null;
  const at = Date.parse(clock.at);
  if (!Number.isFinite(at)) return null;

  if (clock.kind === "countdown") {
    const left = at - now;
    if (left <= 0) return { text: t("orders.row.overdue"), tone: "danger" };
    return {
      text: mmss(left),
      tone: left < 120_000 ? "warning" : "plain",
    };
  }
  if (clock.kind === "readySince") {
    const waiting = now - at;
    return {
      text: t("orders.row.readySince", { clock: mmss(waiting) }),
      // 10 min esperando saida deixa de ser espera normal.
      tone: waiting >= 600_000 ? "danger" : "plain",
    };
  }
  if (clock.kind === "since") {
    return {
      text: sinceText(t, Math.max(0, Math.floor((now - at) / 60_000)), "since"),
      tone: "plain",
    };
  }
  if (clock.kind === "dispatchedSince") {
    return {
      text: sinceText(
        t,
        Math.max(0, Math.floor((now - at) / 60_000)),
        "dispatchedSince",
      ),
      tone: "plain",
    };
  }
  return {
    text: t("orders.row.opensAt", { time: formatOrderTime(clock.at) }),
    tone: "plain",
  };
}

/*
 * LINHA MEMORIZADA (04/10/2026). Abrir um pedido, mudar o selo NOVO ou
 * reler a lista a cada 5-30 s re-renderizava as 24 linhas do turno, mesmo
 * quando so duas mudavam (a que perde e a que ganha a selecao). Com `memo` e
 * `onSelect` estavel (recebe o id), a linha so renderiza quando o pedido,
 * a selecao ou o relogio dela mudam. Medido no Mac Intel emulado: o clique
 * que abre um pedido renderizava 24-72 linhas por toque.
 */
export const OrderCard = memo(function OrderCard({
  order,
  selected,
  now,
  scheduled,
  isNew,
  landing,
  deliveredBy,
  disputeDeadlineByOrderId,
  onSelect,
}: {
  order: Order;
  selected: boolean;
  now: number;
  /**
   * Presente = pedido AGENDADO (ISO da entrega combinada; null = agendado sem
   * hora conhecida). Ausente (undefined) = imediato, sem chip.
   */
  scheduled?: string | null;
  /** Chegou depois da primeira leitura autoritativa e ainda nao foi aberto. */
  isNew?: boolean;
  /**
   * O pouso do novo pedido feito agora (troco, falta receber). Excecao a regra
   * de dinheiro do servidor: e a frase do proprio modal, desta sessao.
   */
  landing?: { tone: "ok" | "warn"; text: string };
  /**
   * `deliveredBy` da logistica, quando o chamador o tem. A LISTA nao o recebe
   * hoje — e por isso a tabela tem um ramo proprio para a ausencia, em vez de
   * supor frota propria e mandar despachar no escuro.
   */
  deliveredBy?: string | null;
  /**
   * Disputas ABERTAS por pedido (id -> prazo, ou null quando o parceiro nao o
   * publicou). O MAPA, nunca so o prazo: a linha precisa das duas perguntas
   * ("ha disputa?" e "ate quando?"), e recebe-las separadas foi o que fez a
   * linha e o agrupador discordarem sobre o mesmo pedido — em dinheiro.
   */
  disputeDeadlineByOrderId?: ReadonlyMap<string, string | null>;
  /** Recebe o id: o chamador passa a MESMA funcao para todas as linhas. */
  onSelect: (orderId: string) => void;
}) {
  const { t } = useTranslation();
  const motionRef = useOperationalChangeMotion<HTMLButtonElement>(
    order.id,
    order.status,
    ".order-next-chip",
  );
  const late = isOrderLate(order, now);
  const critical = isOrderCritical(order, now);
  // `null` = o payload nao permite saber o total (mesa sem a lista de itens).
  // O R$ 0,00 antigo era uma afirmacao falsa sobre dinheiro.
  const totalCents = getOrderTotalCents(order);
  // SLA de ACEITE do iFood (8 min): so enquanto o pedido esta em DRAFT — o
  // unico periodo em que o parceiro cancela sozinho.
  const acceptanceDeadline =
    order.origin === "IFOOD" && order.status === "DRAFT"
      ? channelAcceptanceDeadlineMs({
          createdAt: order.createdAt,
          // Relogio do PARCEIRO: o iFood conta os 8 min de quando o cliente
          // fechou o pedido, nao de quando o polling o trouxe.
          partnerCreatedAt: order.channelLink?.partnerCreatedAt ?? null,
        })
      : null;
  const acceptanceSla =
    acceptanceDeadline !== null
      ? describeChannelAcceptanceSla(acceptanceDeadline, now)
      : null;

  const scheduledStart = getOrderScheduledStart(order);
  const nextInput: OrderNextActionInput = {
    order,
    deliveredBy,
    // A disputa vem da MESMA leitura que o agrupador usa. Escrever
    // `disputeOpen` aqui foi a terceira leitura divergente do mesmo pedido.
    ...orderDisputeOf(order.id, disputeDeadlineByOrderId),
    acceptanceDeadlineMs: acceptanceDeadline,
    late,
    scheduledAheadAt:
      scheduledStart && scheduledStart.getTime() > now
        ? scheduledStart.toISOString()
        : null,
    readyAt: orderReadyAt(order),
    arrivedAt: order.sentAt ?? order.createdAt,
  };
  const next = orderNextAction(nextInput);
  const rowState = orderRowState(nextInput);

  const rawName = (order.customerName ?? "").trim();
  const masked = isMaskedName(rawName);
  const nameText = masked ? t("orders.row.maskedCustomer") : rawName;

  const clock = clockText(t, next.clock, now);
  const chips = moneyChips(t, order);
  const conclusion = channelConclusionOf(order);
  /*
   * A IDADE SO NAO SE REPETE. Quando a direita ja mostra o tempo (o prazo do
   * aceite ou o relogio do proximo passo), a segunda faixa fica com os itens;
   * atrasado, critico ou sem relogio, a idade continua nela.
   */
  const timeOnRight = Boolean(acceptanceSla) || (!late && !critical && clock !== null);
  const hasChips =
    (order.status === "CANCELLED" &&
      Boolean(order.channelLink?.cancellation)) ||
    conclusion !== null ||
    scheduled !== undefined ||
    chips.length > 0;

  return (
    <button
      ref={motionRef}
      onPointerDown={emberPointerDown}
      className={[
        "order-card",
        "order-row",
        selected ? "is-selected" : "",
        late ? "is-late" : "",
        critical ? "is-critical" : "",
        acceptanceSla?.state === "overdue" ? "is-acceptance-overdue" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      // Identidade do FLIP da lista: a linha que troca de grupo e um cartao
      // NOVO (outra secao), e o id e o que liga o lugar antigo ao novo.
      data-flip-id={order.id}
      data-state={rowState}
      data-selected={selected}
      onClick={() => onSelect(order.id)}
    >
      <span className="order-row-line">
        <span className="order-row-code">
          {order.code ??
            t("orders.common.orderNumber", { id: shortOrderId(order.id) })}
        </span>
        {nameText && (
          <span className={masked ? "order-row-name is-muted" : "order-row-name"}>
            {nameText}
          </span>
        )}
        {isNew && (
          <span className="order-row-new">
            <i aria-hidden="true" />
            {t("orders.row.isNew")}
          </span>
        )}
        {landing ? (
          <span className="order-row-landed" data-tone={landing.tone} role="status">
            {landing.text}
          </span>
        ) : null}
        <span className="order-row-right">
          {acceptanceSla ? (
            <strong
              className={`order-acceptance-sla is-${acceptanceSla.state}`}
              role={acceptanceSla.state === "ok" ? undefined : "status"}
            >
              {t(
                acceptanceSla.state === "overdue"
                  ? "orders.channelSla.overdue"
                  : acceptanceSla.state === "warning"
                    ? "orders.channelSla.warning"
                    : "orders.channelSla.remaining",
                { time: acceptanceSla.clock },
              )}
            </strong>
          ) : critical ? (
            <strong className="order-delay critical">
              {t("orders.card.critical")}
            </strong>
          ) : late ? (
            <strong className="order-delay">{t("orders.card.late")}</strong>
          ) : null}
          {!acceptanceSla && !critical && !late && clock && (
            <span className="order-row-clock" data-tone={clock.tone}>
              {clock.text}
            </span>
          )}
          {/* Sem relogio, a situacao fala no lugar do tempo ("Despachar",
              "Rascunho"): o proximo passo da MESMA tabela do detalhe. */}
          {!acceptanceSla && !critical && !late && !clock && (
            <span className="order-next-chip" data-tone={next.tone}>
              {t(next.labelKey)}
            </span>
          )}
        </span>
      </span>

      <span className="order-row-line is-meta">
        <OrderOriginBadge origin={order.origin} originRef={order.originRef} />
        <i className="order-row-type">{rowTypeLabel(t, order)}</i>
        {order.brand ? (
          <span className="order-row-brand">{order.brand.name}</span>
        ) : null}
        <span className="order-row-meta">
          {t("orders.common.items", { count: getOrderRowItemsCount(order) })}
          {timeOnRight
            ? null
            : ` · ${sinceText(t, getOrderElapsedMinutes(order, now), "since")}`}
        </span>
        <span
          className="order-row-total"
          title={
            totalCents === null
              ? t("orders.common.totalUnknownHint")
              : undefined
          }
        >
          {totalCents === null
            ? t("orders.common.totalUnknown")
            : formatOrderMoney(totalCents)}
        </span>
      </span>

      {/* Selos SO quando existem: uma faixa a menos por pedido e a diferenca
          entre ver 6 e ver 9 pedidos na mesma coluna. */}
      {hasChips && (
        <span className="order-row-chips">
          {/* Pedido CANCELLED do iFood: "solicitado ao iFood" ate o parceiro
              confirmar; "recusou"/"nao confirmou" e alerta — o pedido esta
              VIVO la. O estado vem anotado na lista (sem chamada extra). */}
          {order.status === "CANCELLED" && (
            <ChannelCancellationChip
              state={order.channelLink?.cancellation ?? null}
            />
          )}
          {/* A Etapa 5 do wizard pede ver o pedido "Concluido". O CON do
              parceiro virava so "Entregue" aqui, igual a um pedido de mesa. */}
          <ChannelConclusionChip conclusion={conclusion} />
          {/* Chip AGENDADO na fila: hora marcada explica por que o pedido
              esta "parado" — sem ele, um agendado de 19h30 pareceria um
              imediato atrasando e alguem abriria a cozinha cedo. */}
          {scheduled !== undefined && (
            <i className="channel-schedule-chip is-inline">
              {scheduled
                ? t("orders.channelSchedule.queueChip", {
                    when: formatScheduleWhen(t, scheduled),
                  })
                : t("orders.channelSchedule.chip")}
            </i>
          )}
          {chips.map((chip) => (
            <span
              key={chip.text}
              className="order-row-chip"
              data-tone={chip.tone}
            >
              {chip.text}
            </span>
          ))}
        </span>
      )}
    </button>
  );
});
