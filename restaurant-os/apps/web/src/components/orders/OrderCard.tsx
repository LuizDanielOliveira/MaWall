import { memo } from "react";
import { useTranslation } from "react-i18next";
import { emberPointerDown } from "../../ui/press-ember";
import type { Order } from "../../lib/api";
import { useOperationalChangeMotion } from "../../ui/use-operational-change-motion";
import { channelConclusionOf } from "./channel-conclusion";
import { ChannelConclusionChip } from "./ChannelConclusionChip";
import { OrderOriginBadge } from "./OrderOriginBadge";
import {
  clockText,
  leadToneOf,
  orderDoneAt,
  orderReadyAt,
  sinceText,
} from "./order-clock";
// O texto curto da situacao (`orders.queueRow.*`) chega com a propria linha.
import { partnerNoticeTranslator } from "./orders-queue-locale";
import {
  orderConsumerCancellationOf,
  orderDisputeOf,
  orderNextAction,
  orderRowState,
  rowSaysLate,
  type OrderNextActionInput,
} from "./orders-next-action";
import {
  CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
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
import {
  acceptanceSlaSecondsOf,
  isMarketplaceOrigin,
} from "../../lib/channel-origin.js";

/**
 * A LINHA DO PEDIDO — codigo primeiro, nada cortado.
 *
 * DUAS FAIXAS (Onda 1, 11/11/2026, prototipo aprovado). Na primeira, o codigo,
 * o nome, o selo NOVO e o pouso; a direita, o TEMPO ou a situacao ("Aceitar em
 * 06:42", "pronto ha 02:10", "Atrasado"). Na segunda, a origem, o tipo, a
 * marca, itens e idade; a direita, o total. Os selos (conclusao, agendado,
 * dinheiro) ganham uma terceira faixa so quando existem; o cancelamento de
 * canal deixou de ser selo na Onda 2 e e dito pela tabela, a direita.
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
 * O "pago" NAO e mais desenhado na linha (Onda 1, acabamento): o carimbo da
 * comanda ja diz "PAGO NO APLICATIVO", e o selo abria uma faixa a mais em
 * quase todo pedido do iFood. A linha gravada pelo servidor ("... NAO cobrar
 * na entrega.", sem til) continua nunca virando texto de tela nem selo
 * amarelo. O "a receber" continua sendo a linha literal (tem o valor) com o
 * tom de aviso. So o prefixo decide, e nenhum total entra na conta.
 */
function moneyChips(order: Order): Array<{ text: string; tone: "warning" }> {
  const rest = readChannelFulfillmentNote(order.fulfillmentNote).rest;
  if (!rest) return [];
  return rest
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        !PREPAID_NOTE_LINE.test(line) &&
        MONEY_NOTE_LINES.some((prefix) => prefix.test(line)),
    )
    .map((line) => ({ text: line, tone: "warning" as const }));
}

/** A faixa dos selos tem uma linha so: o texto inteiro fica no `title`. */
function titleFromText(node: HTMLElement | null) {
  if (!node) return;
  const text = (node.textContent ?? "").trim();
  if (node.title !== text) node.title = text;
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
  const { t: plainT } = useTranslation();
  // Pedido da 99Food: o rotulo da situacao que cita o parceiro ("A 99Food
  // negou", "Avisar a 99Food") sai pela chave dela. Fora dela `t` e o proprio
  // `plainT`.
  const t = partnerNoticeTranslator(plainT, order.origin);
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
    isMarketplaceOrigin(order.origin) && order.status === "DRAFT"
      ? channelAcceptanceDeadlineMs(
          {
            createdAt: order.createdAt,
            // Relogio do PARCEIRO: o iFood conta os 8 min de quando o cliente
            // fechou o pedido, nao de quando o polling o trouxe.
            partnerCreatedAt: order.channelLink?.partnerCreatedAt ?? null,
          },
          // O prazo e do parceiro: 8 min no iFood (o padrao), 5 na 99Food.
          acceptanceSlaSecondsOf(
            order.origin,
            CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
          ),
        )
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
    // O cancelamento pedido pelo CLIENTE vem na propria linha da lista, lido
    // pela MESMA funcao que o agrupador usa.
    ...orderConsumerCancellationOf(order),
    acceptanceDeadlineMs: acceptanceDeadline,
    late,
    scheduledAheadAt:
      scheduledStart && scheduledStart.getTime() > now
        ? scheduledStart.toISOString()
        : null,
    readyAt: orderReadyAt(order),
    arrivedAt: order.sentAt ?? order.createdAt,
    // "saiu ha N min": a corrida ja traz a hora em que saiu da loja.
    dispatchedAt: order.delivery?.dispatchedAt ?? null,
  };
  const next = orderNextAction(nextInput);
  const rowState = orderRowState(nextInput);

  const rawName = (order.customerName ?? "").trim();
  const masked = isMaskedName(rawName);
  const nameText = masked ? t("orders.row.maskedCustomer") : rawName;

  const clock = clockText(t, next.clock, now);
  /*
   * DECISAO DE DINHEIRO COM PRAZO: "Negociacao · 12:30", "Cancelamento ·
   * 04:10" (Onda 2, prototipo aprovado). O relogio solto ("12:30") nao dizia
   * DE QUE era o prazo. A situacao e o prazo vao juntos, no tom do proximo
   * passo, e vencem o atraso: atrasado o pedido ainda sai, e o prazo da
   * disputa vencido e o iFood decidindo sozinho.
   */
  const moneyDecision =
    next.kind === "dispute" || next.kind === "consumerCancellation"
      ? clock
        ? t("orders.queueRow.situationClock", {
            situation: t(next.labelKey),
            clock: clock.text,
          })
        : t(next.labelKey)
      : null;
  /*
   * "ATRASADO" SO QUANDO A REGRA UNICA DEIXA (`delaySpeechOf`, a mesma do
   * detalhe, lida por `rowSaysLate` e pelo tom `leadToneOf`). "Sem corrida",
   * "Falta despachar", o "pronto ha", quem pede decisao e o pedido em rota
   * falam no lugar da palavra: dizem o que falta, ou que ja saiu.
   *
   * A PALAVRA E A IDADE perguntam `rowSaysLate`. A COR (o contorno `is-late`
   * e `data-state`) segue o pedido atrasado (`isOrderLate`), como o chip
   * "Atrasados N" e o filtro que contam por ela: a tinta diz que esta
   * atrasado, o texto diz a situacao.
   */
  const showLate = rowSaysLate(nextInput);
  const showCritical = critical && showLate;
  const chips = moneyChips(order);
  const conclusion = channelConclusionOf(order);
  /*
   * A IDADE SO AO LADO DE "ATRASADO" E "CRITICO" (Onda 3, A7, prototipo
   * `rowInfo`). A situacao ("Negociacao", "Falta despachar", "Sem corrida",
   * "iFood nao avisado") fala sozinha: a idade ao lado cortava o nome, e ela
   * continua no detalhe. O relogio do proximo passo ja e tempo.
   */
  const showAge = showLate;
  /*
   * CONCLUIDO MOSTRA A HORA (prototipo `rowInfo`): "19:42" no tom apagado; o
   * do iFood, "Concluido · 19:42". A hora e a da ultima comanda entregue
   * (`orderDoneAt`); sem ela, so "Concluido". Cancelado continua sem hora.
   */
  const doneAt = next.kind === "done" ? orderDoneAt(order) : null;
  const situationText = doneAt
    ? isMarketplaceOrigin(order.origin)
      ? t("orders.queueRow.situationClock", {
          situation: t(next.labelKey),
          clock: formatOrderTime(doneAt),
        })
      : formatOrderTime(doneAt)
    : t(next.labelKey);
  /*
   * O CANCELAMENTO DE CANAL SAIU DOS SELOS (Onda 2). Ele abria uma terceira
   * faixa em todo cancelado do iFood, com um selo azul; agora o estado e o
   * PROXIMO PASSO da tabela, no lugar da situacao ("iFood negou", "Aguardando
   * o iFood"). O selo continua no detalhe.
   */
  const hasChips =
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
        {/* A esquerda corta com reticencias; a direita nunca encolhe. */}
        <span className="order-row-lead">
          <span className="order-row-code">
            #{order.code?.replace(/^#+/, "") ?? shortOrderId(order.id)}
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
        </span>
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
          ) : moneyDecision ? (
            <span className="order-next-chip" data-tone={next.tone}>
              {moneyDecision}
            </span>
          ) : showCritical ? (
            <strong className="order-delay critical">
              {t("orders.card.critical")}
            </strong>
          ) : showLate ? (
            <strong className="order-delay">{t("orders.card.late")}</strong>
          ) : null}
          {/* Atrasado com a situacao falando ("pronto ha"): o tom de alerta
              guarda o sinal do atraso sem a palavra. O tom e o do numero
              grande do detalhe (`leadToneOf`). */}
          {!acceptanceSla && !moneyDecision && !showCritical && !showLate && clock && (
            <span
              className="order-row-clock"
              data-tone={leadToneOf(next, nextInput, now)}
            >
              {clock.text}
            </span>
          )}
          {/* Sem relogio, a situacao fala no lugar do tempo ("Despachar",
              "Rascunho"): o proximo passo da MESMA tabela do detalhe. Quando
              o numero grande do detalhe e perigo ("Falta despachar" pronto ha
              10 min ou mais), a linha tambem: vale o mais grave. */}
          {!acceptanceSla && !moneyDecision && !showCritical && !showLate && !clock && (
            <span
              className="order-next-chip"
              data-tone={
                leadToneOf(next, nextInput, now) === "danger" ? "danger" : next.tone
              }
            >
              {situationText}
            </span>
          )}
          {showAge ? (
            <span className="order-row-age">
              {sinceText(t, getOrderElapsedMinutes(order, now), "since")}
            </span>
          ) : null}
          {/* ATRASO NUNCA SO POR COR: atrasado e a linha diz a situacao
              ("pronto ha", "saiu ha", "Sem corrida", a disputa), a tinta
              fala para quem ve e esta palavra para o leitor de tela. */}
          {late && !showLate ? (
            <span className="sr-only">
              {t(critical ? "orders.card.critical" : "orders.card.late")}
            </span>
          ) : null}
        </span>
      </span>

      <span className="order-row-line is-meta">
        {/* UM trecho so, que corta no fim: some primeiro "N itens", depois a
            marca; a origem e o tipo ficam. O total nunca encolhe. */}
        <span className="order-row-trail">
          <OrderOriginBadge origin={order.origin} originRef={order.originRef} />
          <i className="order-row-type">{rowTypeLabel(t, order)}</i>
          {order.brand ? (
            <span className="order-row-brand">{order.brand.name}</span>
          ) : null}
          <span className="order-row-meta">
            {t("orders.common.items", { count: getOrderRowItemsCount(order) })}
          </span>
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
        <span className="order-row-chips" ref={titleFromText}>
          {/* A Etapa 5 do wizard pede ver o pedido "Concluido". O CON do
              parceiro virava so "Entregue" aqui, igual a um pedido de mesa. */}
          <ChannelConclusionChip
            conclusion={conclusion}
            origin={order.origin}
          />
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
