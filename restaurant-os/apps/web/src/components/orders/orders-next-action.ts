import type { ChannelCancellationState, Order } from "../../lib/api";
import {
  channelReadySignalApplies,
  passReleaseConcludes,
  passReleaseOf,
} from "../../kds/kds-pass-release";
import {
  channelOrderCancelledByPartner,
  channelOrderClosedByPartner,
  channelOrderDispatched,
} from "./channel-dispatch-gate";
import { isMarketplaceOrigin } from "../../lib/channel-origin.js";

/**
 * A TABELA UNICA DO PROXIMO PASSO — grupo da lista, rotulo, tom e relogio.
 *
 * Tres superficies leem daqui: a linha da Central de Pedidos (chip da coluna
 * direita), a barra de acao do detalhe e, por tabela-irma, o cartao do passe.
 * Antes disso cada tela montava a sua propria leitura de "o que falta neste
 * pedido", e elas divergiam — foi assim que o pedido 6374 da homologacao de
 * 11/09/2026 ganhou "Entregue ao salao" numa tela enquanto a outra ainda pedia
 * o despacho.
 *
 * QUEM CONCLUI NAO SE DECIDE AQUI. `concludes` e sempre
 * `passReleaseConcludes(passReleaseOf(...))`: este modulo pergunta ao espelho
 * do servidor (`kds/kds-pass-release.ts`) e so acrescenta rotulo, tom e
 * relogio. Uma segunda tabela escrita a mao seria uma segunda regra de passe,
 * livre para divergir da primeira em silencio.
 *
 * PURO DE PROPOSITO: importa apenas tipos de `lib/api` e duas tabelas puras
 * (`kds-pass-release`, `channel-dispatch-gate`). Nao formata data, nao traduz
 * e nao le relogio — devolve CHAVE de i18n e um descritor de relogio, e quem
 * renderiza formata. Assim ele e avaliado em teste sem montar React e sem
 * arrastar `orders.utils.ts` (que puxa api-error, business-day e formatters).
 *
 * O QUE ELE NAO CALCULA, E POR QUE: atraso (`late`), hora marcada
 * (`scheduledAheadAt`), prazo de aceite (`acceptanceDeadlineMs`) e o instante
 * do PRONTO (`readyAt`) entram como ENTRADA. Os limiares de 20/35 min e o SLA
 * de 8 min ja tem dono em `orders.utils.ts`; recopia-los aqui criaria duas
 * verdades sobre o mesmo minuto.
 */

export type OrderGroupKey =
  /** Tem prazo correndo e exige decisao agora (aceite, disputa, cancelamento). */
  | "decidir"
  /** Produzido: falta sair, e a linha diz o que falta. */
  | "prontos"
  /** Na cozinha. */
  | "producao"
  /** Ja saiu da loja. */
  | "rota"
  /** Hora marcada que ainda nao chegou. */
  | "agendados"
  /** Entregue ou cancelado. */
  | "concluidos";

/** Vocabulario FECHADO de tom: cor de estado, nunca cor de marca por enfeite. */
export type NextActionTone =
  | "info"
  | "warning"
  | "success"
  | "danger"
  | "brand"
  | "neutral";

/**
 * O QUE o relogio da linha conta. `null` = nao ha relogio, e a tela nao
 * inventa um: prazo que o parceiro nao publicou nao vira contagem.
 */
export type NextActionClock =
  /** Falta X para o prazo (mm:ss, "Vencido" depois dele). */
  | { kind: "countdown"; at: string }
  /** "pronto ha mm:ss". */
  | { kind: "readySince"; at: string }
  /** "ha N min" desde a chegada. */
  | { kind: "since"; at: string }
  /** "saiu ha N min". */
  | { kind: "dispatchedSince"; at: string }
  /** "Abre a cozinha as HH:MM". */
  | { kind: "opensAt"; at: string }
  | null;

export type NextActionKind =
  | "accept"
  | "dispute"
  | "consumerCancellation"
  /** O parceiro cancelou e o pedido daqui continua vivo: decidir agora. */
  | "cancelledByPartner"
  /**
   * Cancelado AQUI e o iFood negou, nao respondeu ou nem foi avisado: o pedido
   * pode estar vivo la, com o cliente esperando.
   */
  | "cancellationProblem"
  /** Cancelado aqui e pedido ao iFood; a resposta ainda nao veio. */
  | "cancellationPending"
  /** Pedido do link que ainda espera aceite (ticket, nao `Order`). */
  | "ticket"
  | "draft"
  | "serveTable"
  | "handToCustomer"
  | "pickedUp"
  | "awaitDispatch"
  | "awaitCourier"
  | "awaitCustomer"
  | "notifyPartner"
  /** iFood de ENTREGA sem `deliveredBy` na resposta: pronto, sem verbo. */
  | "awaitUnknown"
  | "late"
  /** Entrega da loja online na cozinha SEM corrida viva: ninguem vai levar. */
  | "noRun"
  | "inProduction"
  | "enRoute"
  | "scheduled"
  | "done"
  | "cancelled";

export type OrderNextActionInput = {
  order: Pick<
    Order,
    "origin" | "channel" | "status" | "delivery" | "channelLink"
  >;
  /**
   * `deliveredBy` da LOGISTICA do parceiro ('IFOOD' | 'MERCHANT').
   *
   * ATENCAO: ele NAO viaja na lista de pedidos hoje — `CHANNEL_LINK_SELECT`
   * (services/api/src/orders/orders.service.ts) nao o seleciona; so a comanda
   * do KDS e a logistica por pedido o trazem. Por isso `undefined` tem ramo
   * PROPRIO aqui (veja `readyAction`), em vez de cair no padrao do servidor.
   */
  deliveredBy?: string | null;
  /**
   * Ha disputa ABERTA da Plataforma de Negociacao neste pedido.
   *
   * SEPARADO do prazo de proposito: o parceiro nem sempre publica `expiresAt`,
   * e derivar "existe disputa" da presenca do prazo apagaria da tela justamente
   * a disputa sem relogio — que continua valendo dinheiro.
   */
  disputeOpen?: boolean;
  /** Prazo da disputa, SO quando o parceiro o publicou. */
  disputeExpiresAt?: string | null;
  /** Cancelamento pedido pelo CLIENTE, e se ele ainda espera decisao. */
  consumerCancellation?: {
    pending: boolean;
    expiresAt: string | null;
  } | null;
  /** Prazo de aceite (8 min do iFood), em ms. So existe enquanto DRAFT. */
  acceptanceDeadlineMs?: number | null;
  /** `isOrderLate` do chamador — o limiar mora em `orders.utils.ts`. */
  late?: boolean;
  /** ISO do inicio de preparo quando ele ainda NAO chegou. */
  scheduledAheadAt?: string | null;
  /** ISO do instante em que o pedido ficou PRONTO (maior readyAt das comandas). */
  readyAt?: string | null;
  /** ISO da chegada (sentAt ?? createdAt), para "ha N min". */
  arrivedAt?: string | null;
  /** ISO do despacho da corrida, para "saiu ha N min". */
  dispatchedAt?: string | null;
};

export type OrderNextAction = {
  group: OrderGroupKey;
  kind: NextActionKind;
  /** Chave de i18n. Este modulo nunca devolve texto. */
  labelKey: string;
  tone: NextActionTone;
  clock: NextActionClock;
  /**
   * A tela conclui (grava DELIVERED) este pedido?
   *
   * Regra do dono: pedido do iFood e entrega da loja online com corrida param
   * em PRONTO. Derivado de `passReleaseConcludes`, nunca escrito a mao.
   */
  concludes: boolean;
};

/**
 * Os rotulos desta tabela que DIZEM O NOME DO PARCEIRO ("Avisar o iFood",
 * "Cancelado no iFood"). Num pedido da 99Food a linha da fila troca a chave
 * pela da 99Food, com o artigo dela (`partnerNoticeKey`, em
 * `orders-queue-locale.ts`, que le esta lista).
 *
 * A lista mora AQUI porque so a tabela escreve chave de proximo passo
 * (`lib/orders-next-action-binding.test.mjs`): quem precisa saber quais
 * rotulos citam o parceiro le daqui, e nao copia a chave. Rotulo novo que cite
 * o parceiro sem entrar aqui reprova na varredura de
 * `lib/aviso-parceiro-artigo.contract.test.mjs`.
 */
export const NEXT_ACTION_PARTNER_LABEL_KEYS = [
  "orders.nextAction.notifyPartner",
  "orders.nextAction.cancelledByPartner",
] as const;

/**
 * Status do vinculo em que o parceiro JA FOI AVISADO de que o pedido esta
 * pronto — e qualquer estado posterior.
 *
 * Ler o SERVIDOR, e nao a memoria do monitor, e o que impede a Cozinha e o Bar
 * de oferecerem "Avisar o iFood" ao mesmo tempo para o mesmo pedido: hoje a
 * trava e um Set em memoria por aparelho, que zera ao trocar de pedido.
 * `externalStatus` JA viaja na lista, entao esta leitura funciona sem depender
 * de campo novo no servidor.
 */
const PARTNER_NOTIFIED_STATUSES = [
  "RTP",
  "READY_TO_PICKUP",
  "READY",
  "DSP",
  "DISPATCHED",
  "CON",
  "CONCLUDED",
];

function partnerAlreadyNotified(
  order: Pick<Order, "channelLink">,
): boolean {
  const status = order.channelLink?.externalStatus;
  if (typeof status !== "string") return false;
  return PARTNER_NOTIFIED_STATUSES.includes(status.toUpperCase());
}

/** O cliente pediu cancelamento e ninguem respondeu ainda. */
function consumerCancellationPending(input: OrderNextActionInput): boolean {
  return input.consumerCancellation?.pending === true;
}

/**
 * Disputa aberta. O prazo e opcional: disputa SEM `expiresAt` continua sendo
 * disputa, e cai no mesmo grupo — so entra sem relogio.
 */
function hasOpenDispute(input: OrderNextActionInput): boolean {
  return input.disputeOpen === true || Boolean(input.disputeExpiresAt);
}

/**
 * A DISPUTA DESTE PEDIDO, LIDA UMA VEZ SO — e sobre DINHEIRO.
 *
 * A existencia da disputa e a CHAVE no mapa (`has`); o prazo e o VALOR
 * (`get`), que o parceiro nem sempre publica. Sao duas perguntas diferentes, e
 * foi por confundi-las que a onda nasceu com duas leituras do mesmo booleano:
 * a linha fazia `Boolean(disputeExpiresAt)` e o agrupador fazia
 * `mapa.has(id)`. A disputa aberta SEM prazo publicado (que continua valendo
 * dinheiro) existia para o grupo "Decidir agora" e nao existia para a linha
 * que o operador le — o pedido caia no grupo urgente dizendo "Pronto para
 * sair". Uma fonte, os dois campos, sempre juntos.
 */
export function orderDisputeOf(
  orderId: string,
  disputeDeadlineByOrderId?: ReadonlyMap<string, string | null>,
): Pick<OrderNextActionInput, "disputeOpen" | "disputeExpiresAt"> {
  return {
    disputeOpen: disputeDeadlineByOrderId?.has(orderId) === true,
    disputeExpiresAt: disputeDeadlineByOrderId?.get(orderId) ?? null,
  };
}

/** O cancelamento pedido pelo CLIENTE, como a lista o descreve. */
export type ConsumerCancellationEntry = {
  pending: boolean;
  expiresAt: string | null;
};

/**
 * O CANCELAMENTO DO CLIENTE DESTE PEDIDO, LIDO UMA VEZ SO -- a irma de
 * `orderDisputeOf`, e pela mesma razao: o agrupador, a linha, a ordem do
 * grupo e o ponto da aba perguntam a MESMA funcao, e nao podem discordar
 * sobre um pedido que pede decisao agora.
 *
 * A LISTA traz o estado (Onda 2, PR B): `channelLink.consumerCancellation`,
 * com o `pending` igual ao `canDecide` da logistica. Ausente (API antiga) ou
 * `null` (nunca houve) e "sem cancelamento do cliente". O detalhe continua
 * lendo a logistica, que traz o motivo e o comando.
 */
export function orderConsumerCancellationOf(order: {
  channelLink?: {
    consumerCancellation?: {
      pending?: boolean;
      expiresAt?: string | null;
    } | null;
  } | null;
}): Pick<OrderNextActionInput, "consumerCancellation"> {
  const entry = order.channelLink?.consumerCancellation;
  return {
    consumerCancellation: entry
      ? { pending: entry.pending === true, expiresAt: entry.expiresAt ?? null }
      : null,
  };
}

/**
 * O ESTADO DO CANCELAMENTO DE CANAL, so de pedido CANCELLED -- a anotacao que
 * a lista ja traz (`channelLink.cancellation`), sem chamada extra.
 */
function channelCancellationOf(
  order: OrderNextActionInput["order"],
): ChannelCancellationState | null {
  if (order.status !== "CANCELLED") return null;
  return order.channelLink?.cancellation ?? null;
}

/**
 * CANCELADO AQUI, E O iFOOD NAO FECHOU A CONTA. Negou, nao respondeu ou nem
 * foi avisado: o pedido pode estar VIVO la, com o cliente esperando a comida.
 * Ate a Onda 2 ele ia para "Concluidos" -- o grupo recolhido -- com um selo; a
 * aba Agora nem o via.
 *
 * O rotulo e o texto do prototipo aprovado; o tom tambem: a recusa e perigo
 * (o iFood disse NAO), o silencio e o nao-aviso sao alerta.
 */
const CANCELLATION_PROBLEM: Partial<
  Record<
    ChannelCancellationState,
    { labelKey: string; tone: Extract<NextActionTone, "danger" | "warning"> }
  >
> = {
  REFUSED_BY_PARTNER: {
    labelKey: "orders.queueRow.cancelRefused",
    tone: "danger",
  },
  UNCONFIRMED_BY_PARTNER: {
    labelKey: "orders.queueRow.cancelUnconfirmed",
    tone: "warning",
  },
  NOT_DELIVERED_TO_PARTNER: {
    labelKey: "orders.queueRow.cancelNotDelivered",
    tone: "warning",
  },
};

function cancellationProblemOf(order: OrderNextActionInput["order"]) {
  const state = channelCancellationOf(order);
  return state ? (CANCELLATION_PROBLEM[state] ?? null) : null;
}

/**
 * ENTREGA DA LOJA ONLINE SEM CORRIDA VIVA. O aceite pode ter criado o pedido
 * sem corrida (`deliveryCreated: false`), ou a corrida foi cancelada depois. A
 * comida esta sendo feita e ninguem foi designado para leva-la.
 *
 * A regra de "sem corrida" e a do passe (`passReleaseOf`: corrida CANCELADA
 * conta como nenhuma), nunca escrita de novo aqui. Antes, so quem CLICOU no
 * aceite via o aviso, e ele morava no estado local da caixa do link.
 */
function storefrontDeliveryWithoutRun(
  order: OrderNextActionInput["order"],
): boolean {
  return (
    order.origin === "PUBLIC_LINK" &&
    order.channel === "DELIVERY" &&
    passReleaseOf({
      origin: order.origin,
      channel: order.channel,
      deliveryStatus: order.delivery?.status,
    }) === "customerHandoff"
  );
}

/**
 * O PEDIDO 6374 DA HOMOLOGACAO. iFood de entrega que o passe antigo gravou
 * como DELIVERED sem despacho nenhum: o parceiro nunca recebeu DISPATCH_ORDER.
 *
 * Ele NAO pode ir para "Concluidos hoje": a barra de acao ainda oferece "Saiu
 * para entrega" (channel-dispatch-gate deixou de esconder o botao pelo
 * DELIVERED local em 11/09/2026), e grupo e acao diriam coisas opostas sobre o
 * mesmo pedido — um no grupo recolhido, o outro pedindo o despacho.
 */
function isUndispatchedChannelDelivery(
  order: OrderNextActionInput["order"],
): boolean {
  return (
    isMarketplaceOrigin(order.origin) &&
    order.channel === "DELIVERY" &&
    !channelOrderDispatched(order) &&
    !channelOrderClosedByPartner(order)
  );
}

export function orderGroup(input: OrderNextActionInput): OrderGroupKey {
  const { order } = input;

  // 1. Prazo de dinheiro vence tudo, inclusive pedido ja entregue: a disputa
  //    AFTER_DELIVERY mira, por definicao, um pedido concluido.
  if (hasOpenDispute(input) || consumerCancellationPending(input)) {
    return "decidir";
  }

  // 2. Esperando aceite.
  if (order.status === "DRAFT") return "decidir";

  // 3. Terminais — com duas excecoes: o cancelamento que o iFood nao fechou
  //    (o pedido pode estar vivo la) e o 6374.
  if (order.status === "CANCELLED") {
    // A SAIDA E UM FATO DO PARCEIRO: enquanto o iFood nao encerra o pedido
    // (concluiu ou cancelou), ele pode estar vivo la e pede voce. Encerrado,
    // nao ha mais o que tratar -- sem esta saida o "iFood nao avisado", que o
    // servidor nao deixa reabrir (`canReopen` so vale para comando recusado),
    // ficava em "Precisa de voce" ate o periodo virar, com o ponto aceso.
    return cancellationProblemOf(order) && !channelOrderClosedByPartner(order)
      ? "decidir"
      : "concluidos";
  }
  if (order.status === "DELIVERED") {
    if (isUndispatchedChannelDelivery(order)) return "prontos";
    // O passe legado encerrou so a producao local. DSP ainda espera a
    // entrega/conclusao no parceiro, portanto continua na fila visivel.
    if (
      isMarketplaceOrigin(order.origin) && order.channel === "DELIVERY" &&
      !channelOrderClosedByPartner(order) && channelOrderDispatched(order)
    ) return "rota";
    return "concluidos";
  }

  /*
   * 4. O PARCEIRO ENCERROU, mesmo que a comanda local continue READY.
   *
   *    Sem esta saida o pedido fica preso em "Pronto para sair" (ou, com DSP,
   *    em "Em rota") para sempre: o CON do iFood nem sempre fecha as comandas
   *    daqui, e a faixa de espera nao tem quem a retire. E o risco que o
   *    briefing registra como "o passe pode acumular pedidos".
   *
   *    CONCLUIDO e CANCELADO NAO SAO A MESMA COISA AQUI. O CON do parceiro
   *    fecha o ciclo: nada a decidir, vai para o grupo recolhido. O CANCELADO
   *    com o pedido AINDA VIVO daqui e o oposto: tem comida feita ou em
   *    producao e ninguem para recebe-la, e mandar isso para "Concluidos hoje"
   *    e esconder no grupo recolhido justamente o pedido que precisa de uma
   *    decisao agora (parar a praca, dar baixa, tratar a perda).
   */
  if (channelOrderClosedByPartner(order)) {
    return channelOrderCancelledByPartner(order) ? "decidir" : "concluidos";
  }

  // 5. Hora marcada que ainda nao chegou, e a cozinha nao comecou. Assim que o
  //    status avanca, o pedido volta para o fluxo normal: agendado ja
  //    produzido esta PRONTO de verdade, e mante-lo esmaecido em "Agendados"
  //    esconderia comida pronta no balcao.
  if (input.scheduledAheadAt && order.status === "SENT") return "agendados";

  // 6. Ja saiu da loja (corrida em rota, ou o parceiro despachou).
  if (channelOrderDispatched(order)) return "rota";

  // 7. Produzido.
  if (order.status === "READY") return "prontos";

  return "producao";
}

type ReadyAction = Pick<
  OrderNextAction,
  "kind" | "labelKey" | "tone" | "concludes"
>;

function readyAction(input: OrderNextActionInput): ReadyAction {
  const { order } = input;
  const release = passReleaseOf({
    origin: order.origin,
    channel: order.channel,
    deliveryStatus: order.delivery?.status,
    deliveredBy: input.deliveredBy,
  });
  const concludes = passReleaseConcludes(release);

  /*
   * iFood de ENTREGA sem `deliveredBy` na resposta.
   *
   * `passReleaseOf` trata ausente como frota propria — correto no KDS, onde o
   * campo CHEGA. Na lista ele nunca chega, entao repetir aquele padrao aqui
   * chamaria TODO pedido de entrega do iFood de "Aguardando despacho" e
   * convidaria a despachar o que o proprio iFood coleta: o clique errado do
   * pedido 9547 na homologacao, agora em toda a lista.
   *
   * Ausencia de dado nao vira afirmacao: rotulo neutro e SEM VERBO, que leva o
   * operador ao detalhe (onde a logistica responde). Quando `deliveredBy`
   * passar a viajar na lista, este ramo se apaga sozinho.
   */
  if (
    isMarketplaceOrigin(order.origin) &&
    order.channel === "DELIVERY" &&
    (input.deliveredBy === undefined || input.deliveredBy === null)
  ) {
    return {
      kind: "awaitUnknown",
      labelKey: "orders.nextAction.ready",
      tone: "neutral",
      concludes: false,
    };
  }

  switch (release) {
    case "floor":
      return order.channel === "DINE_IN"
        ? {
            kind: "serveTable",
            labelKey: "orders.nextAction.serveTable",
            tone: "success",
            concludes,
          }
        : {
            kind: "handToCustomer",
            labelKey: "orders.nextAction.handedOff",
            tone: "success",
            concludes,
          };
    case "customerPickup":
      return {
        kind: "pickedUp",
        labelKey: "orders.nextAction.pickedUp",
        tone: "success",
        concludes,
      };
    case "customerHandoff":
      return {
        kind: "handToCustomer",
        labelKey: "orders.nextAction.handedOff",
        tone: "success",
        concludes,
      };
    case "awaitDispatch":
      return {
        kind: "awaitDispatch",
        labelKey: "orders.nextAction.awaitDispatch",
        tone: "warning",
        concludes,
      };
    /*
     * ENTREGA QUE O PROPRIO iFOOD COLETA — a linha diz o ESTADO, nao o verbo.
     *
     * O mockup aprovado e a lei visual, e ele e explicito aqui: `passRelease`
     * devolve a faixa "Pronto · aguardando entregador do iFood" e `nextStep`
     * escreve "Aguardando entregador". "Avisar o iFood" ele reserva para a
     * RETIRADA ("So retirada do iFood tem esse botao", roteiro da tela), e no
     * detalhe deste caso ele nao desenha botao nenhum: so a nota da coleta.
     *
     * E e a mesma forma que a linha ja usa em `awaitDispatch`: ela diz
     * "Aguardando despacho" enquanto a barra do detalhe oferece "Saiu para
     * entrega". A linha e leitura de estado; o comando mora onde o operador
     * age. Nada fica escondido — o pedido continua sendo aberto pelo mesmo
     * clique, e la a regra compartilhada (`channelReadySignalApplies`) decide
     * o botao.
     */
    case "awaitCourier":
      return {
        kind: "awaitCourier",
        labelKey: "orders.nextAction.awaitCourier",
        tone: "info",
        concludes,
      };
    case "awaitPartner": {
      /*
       * RETIRADA E CONSUMO NO LOCAL — aqui o verbo E o proximo passo, e o
       * mockup o escreve na linha: "Avisar o iFood".
       *
       * A condicao vem da regra compartilhada (`channelReadySignalApplies`,
       * em kds-pass-release.ts), nunca escrita de novo aqui, e vale so
       * enquanto o aviso nao saiu — lido do SERVIDOR (`externalStatus`). A
       * trava em memoria do monitor zera ao trocar de pedido, e a Cozinha e o
       * Bar chamariam o mesmo cliente duas vezes.
       */
      const signal = channelReadySignalApplies({
        origin: order.origin,
        channel: order.channel,
        status: order.status,
        deliveredBy: input.deliveredBy,
      });
      if (signal && !partnerAlreadyNotified(order)) {
        return {
          kind: "notifyPartner",
          labelKey: "orders.nextAction.notifyPartner",
          tone: "brand",
          concludes,
        };
      }
      return {
        kind: "awaitCustomer",
        labelKey: "orders.nextAction.awaitCustomer",
        tone: "info",
        concludes,
      };
    }
  }
}

/**
 * COMO O ATRASO FALA -- UMA REGRA SO, para a linha da fila e para a coluna do
 * detalhe (Onda 3, A5). Antes eram duas: a linha isentava "Sem corrida",
 * "Falta despachar" e o pedido em rota; o detalhe isentava so o grupo em rota.
 * O mesmo pedido dizia "Atrasado" de um lado e "Falta despachar" do outro.
 *
 * - `silent`: nao esta atrasado, ou JA SAIU da loja. "Atrasado" e palavra de
 *   quem ainda esta na loja; como o atraso conta 20 min desde o envio, quase
 *   toda entrega em rota ja passou dele, e "saiu ha" nunca aparecia.
 * - `situation`: atrasado, mas a SITUACAO fala no lugar da palavra, porque diz
 *   o que falta (prototipo aprovado, `rowInfo`): "Sem corrida", o "Falta
 *   despachar" da loja online e o pronto com o relogio de "pronto ha". Com
 *   "Atrasado" por cima, o pedido que ninguem vai levar parecia so atrasado,
 *   e o pronto escondia ha quanto tempo esta no balcao. Tambem quem pede
 *   decisao sem prazo de dinheiro (o cancelado no iFood vivo aqui, o
 *   cancelamento que o iFood nao fechou): diz a situacao, sempre.
 * - `word`: "Atrasado" (ou "Critico"), com a idade ao lado.
 *
 * QUEM esta atrasado nao se decide aqui: `late` vem do chamador
 * (`isOrderLate`, os limiares de `orders.utils.ts`). Aqui so se decide que
 * palavra aparece.
 *
 * A DECISAO DO iFOOD NAO CONTA. A disputa e o cancelamento do cliente nao
 * dizem nada sobre a cozinha: a regra le o passo do pedido SEM eles, o mesmo
 * que o detalhe usa para dizer se o pedido esta pronto para sair. Onde a
 * decisao ocupa o lugar da palavra (a linha), isso e do lugar, nao da regra.
 */
export type DelaySpeech = "silent" | "situation" | "word";

export function delaySpeechOf(input: OrderNextActionInput): DelaySpeech {
  if (!input.late) return "silent";
  const kitchen = orderNextAction({
    ...input,
    disputeOpen: false,
    disputeExpiresAt: null,
    consumerCancellation: null,
  });
  if (kitchen.group === "rota") return "silent";
  if (
    // Quem pede decisao diz a situacao ("Cancelado no iFood", "iFood negou",
    // "Aceitar", "Rascunho"), nunca "Atrasado" (prototipo, `pc-partner`): o
    // pedido cancelado la e vivo aqui nao se resolve correndo com a cozinha.
    kitchen.group === "decidir" ||
    kitchen.kind === "noRun" ||
    (kitchen.kind === "awaitDispatch" && input.order.origin === "PUBLIC_LINK") ||
    (kitchen.group === "prontos" && kitchen.clock?.kind === "readySince")
  ) {
    return "situation";
  }
  return "word";
}

/**
 * A LINHA DA FILA DIZ "ATRASADO" (OU "CRITICO")? A regra unica, menos o que e
 * do LUGAR: na linha, a decisao de dinheiro com prazo ("Negociacao · 12:30",
 * "Cancelamento · 04:10") ocupa o lugar da palavra. A palavra e a idade ao
 * lado perguntam aqui. A COR nao: ela segue `isOrderLate` (`orderRowState`).
 */
export function rowSaysLate(input: OrderNextActionInput): boolean {
  if (delaySpeechOf(input) !== "word") return false;
  const kind = orderNextAction(input).kind;
  return kind !== "dispute" && kind !== "consumerCancellation";
}

/**
 * O TOM QUE O ATRASO IMPOE ao que fala no lugar dele (Onda 3, A5), o MESMO
 * na linha e no detalhe: a palavra "Atrasado" e perigo; a situacao no lugar
 * dela fica no tom DELA, e pelo menos em ALERTA -- "Sem corrida" e "Cancelado
 * no iFood" sao perigo, "pronto ha 12:40" e "Falta despachar" sao alerta.
 * Nunca rebaixa um perigo. Em silencio, nada.
 */
export function delayToneOf(
  input: OrderNextActionInput,
): "danger" | "warning" | null {
  const speech = delaySpeechOf(input);
  if (speech === "word") return "danger";
  if (speech === "silent") return null;
  const situation = orderNextAction({
    ...input,
    disputeOpen: false,
    disputeExpiresAt: null,
    consumerCancellation: null,
  });
  return situation.tone === "danger" ? "danger" : "warning";
}

const TONE_WEIGHT = { plain: 0, warning: 1, danger: 2 } as const;

/** O tom mais forte entre o do proprio relogio e o piso do atraso. */
export function atLeastTone<T extends keyof typeof TONE_WEIGHT>(
  tone: T,
  floor: "danger" | "warning" | null,
): T | "danger" | "warning" {
  if (!floor) return tone;
  return TONE_WEIGHT[floor] > TONE_WEIGHT[tone] ? floor : tone;
}

export function orderNextAction(
  input: OrderNextActionInput,
): OrderNextAction {
  const group = orderGroup(input);
  const { order } = input;

  if (group === "decidir") {
    if (hasOpenDispute(input)) {
      return {
        group,
        kind: "dispute",
        // "Negociacao": o nome que o prototipo aprovado da a disputa na linha.
        labelKey: "orders.queueRow.negotiation",
        tone: "danger",
        clock: input.disputeExpiresAt
          ? { kind: "countdown", at: input.disputeExpiresAt }
          : null,
        concludes: false,
      };
    }
    if (consumerCancellationPending(input)) {
      const expiresAt = input.consumerCancellation?.expiresAt ?? null;
      return {
        group,
        kind: "consumerCancellation",
        labelKey: "orders.nextAction.cancelRequest",
        tone: "danger",
        // O prazo so existe se o parceiro o publicou. Sem ele, sem relogio.
        clock: expiresAt ? { kind: "countdown", at: expiresAt } : null,
        concludes: false,
      };
    }
    // Cancelado aqui e o iFood nao fechou: sem prazo publicado, sem relogio.
    const problem = cancellationProblemOf(order);
    if (problem) {
      return {
        group,
        kind: "cancellationProblem",
        labelKey: problem.labelKey,
        tone: problem.tone,
        clock: null,
        concludes: false,
      };
    }
    /*
     * O PARCEIRO CANCELOU e o pedido daqui continua vivo (ou nem chegou a ser
     * aceito). Nao ha o que aceitar — "Aceitar" mandaria o operador procurar
     * um botao que compra um 409 — e nao ha o que concluir: ha comida feita ou
     * em producao e ninguem para recebe-la.
     */
    if (channelOrderCancelledByPartner(order)) {
      return {
        group,
        kind: "cancelledByPartner",
        labelKey: "orders.nextAction.cancelledByPartner",
        tone: "danger",
        clock: null,
        concludes: false,
      };
    }
    // Rascunho da CASA nao tem parceiro para aceitar: ele so precisa ser
    // concluido no balcao/mesa. "Aceitar" ali mandaria procurar um botao que
    // nao existe.
    if (!isMarketplaceOrigin(order.origin) && order.origin !== "PUBLIC_LINK") {
      return {
        group,
        kind: "draft",
        labelKey: "orders.nextAction.draft",
        tone: "neutral",
        clock: null,
        concludes: false,
      };
    }
    return {
      group,
      kind: "accept",
      labelKey: "orders.nextAction.accept",
      tone: "info",
      clock:
        typeof input.acceptanceDeadlineMs === "number"
          ? {
              kind: "countdown",
              at: new Date(input.acceptanceDeadlineMs).toISOString(),
            }
          : null,
      concludes: false,
    };
  }

  if (group === "prontos") {
    const action = readyAction(input);
    /*
     * FALTA DESPACHAR (decisao D6, prototipo `lj-despacho`): a entrega da loja
     * online com a corrida pronta e sem despacho. A linha diz o que falta no
     * lugar de "pronto ha", em tom de alerta; o iFood de frota propria
     * continua com "pronto ha". O detalhe mostra "Pronto ha" no numero grande
     * com o `readyAt` da propria entrada (o mesmo da fila).
     */
    if (action.kind === "awaitDispatch" && order.origin === "PUBLIC_LINK") {
      return {
        group,
        ...action,
        labelKey: "orders.queueRow.awaitDispatch",
        clock: null,
      };
    }
    return {
      group,
      ...action,
      clock: input.readyAt ? { kind: "readySince", at: input.readyAt } : null,
    };
  }

  if (group === "producao") {
    /*
     * SEM CORRIDA VENCE O ATRASO, como no prototipo: atrasado o pedido ainda
     * sai; sem corrida, ninguem o leva. Sem relogio de proposito: a situacao
     * fala no lugar do tempo, e a linha mostra a idade ao lado.
     */
    if (storefrontDeliveryWithoutRun(order)) {
      return {
        group,
        kind: "noRun",
        labelKey: "orders.queueRow.noRun",
        tone: "danger",
        clock: null,
        concludes: false,
      };
    }
    if (input.late) {
      return {
        group,
        kind: "late",
        labelKey: "orders.nextAction.late",
        tone: "danger",
        clock: input.arrivedAt ? { kind: "since", at: input.arrivedAt } : null,
        concludes: false,
      };
    }
    return {
      group,
      kind: "inProduction",
      labelKey: "orders.nextAction.inProduction",
      tone: "warning",
      clock: input.arrivedAt ? { kind: "since", at: input.arrivedAt } : null,
      concludes: false,
    };
  }

  if (group === "rota") {
    return {
      group,
      kind: "enRoute",
      labelKey: "orders.nextAction.enRoute",
      tone: "info",
      clock: input.dispatchedAt
        ? { kind: "dispatchedSince", at: input.dispatchedAt }
        : null,
      concludes: false,
    };
  }

  if (group === "agendados") {
    return {
      group,
      kind: "scheduled",
      labelKey: "orders.nextAction.scheduled",
      tone: "neutral",
      clock: input.scheduledAheadAt
        ? { kind: "opensAt", at: input.scheduledAheadAt }
        : null,
      concludes: false,
    };
  }

  const cancellation = channelCancellationOf(order);
  /*
   * CANCELAMENTO PEDIDO AO iFOOD, sem resposta ainda. O pedido parou aqui e
   * mora em Concluidos (como no prototipo), mas a linha nao diz "Cancelado"
   * como fato consumado: diz que espera o iFood, em tom de alerta.
   */
  if (cancellation === "REQUESTED") {
    return {
      group,
      kind: "cancellationPending",
      labelKey: "orders.queueRow.cancelPending",
      tone: "warning",
      clock: null,
      concludes: false,
    };
  }
  /*
   * CANCELADO PELO iFOOD. Fica em Concluidos ate o dono decidir se ele pede
   * decisao (pergunta D3 aberta): a acao nao tem botao e nao ha regra de
   * saida. O texto da direita vai em tom de perigo, para nao parecer um
   * cancelamento da casa.
   */
  if (cancellation === "CANCELLED_BY_PARTNER") {
    return {
      group,
      kind: "cancelled",
      labelKey: "orders.nextAction.cancelledByPartner",
      tone: "danger",
      clock: null,
      concludes: false,
    };
  }
  return {
    group,
    kind: order.status === "CANCELLED" ? "cancelled" : "done",
    labelKey:
      order.status === "CANCELLED"
        ? "orders.nextAction.cancelled"
        : "orders.nextAction.done",
    tone: "neutral",
    clock: null,
    concludes: false,
  };
}

/** O que a tabela le de um ticket do link (o tipo da API, so os campos). */
export type TicketNextActionInput = {
  ticket: { createdAt: string; scheduledFor?: string | null };
  /** O ticket veio da fila de AGENDADOS do servidor (`queue=scheduled`). */
  scheduled: boolean;
  /**
   * Quando o servidor promove o agendado para a fila de agora. Ainda nao vem
   * na resposta (decisao D5): sem ele, sem relogio -- a linha diz a hora
   * combinada com o texto que ja existe.
   */
  promotesAt?: string | null;
};

/**
 * O PROXIMO PASSO DE UM PEDIDO DO LINK QUE AINDA NAO E PEDIDO.
 *
 * O ticket do link (`PublicOrderTicket`) so vira `Order` no aceite. Ate la ele
 * espera decisao: "Precisa de voce", com o tempo de espera do cliente
 * correndo desde a chegada. O agendado mora em Agendados. Nunca conclui: o
 * aceite e a recusa sao da coluna de acao, nunca da linha.
 *
 * Mesma tabela dos pedidos de proposito: o rotulo, o grupo e o tom do ticket
 * nao podem nascer numa segunda regra da tela.
 */
export function ticketNextAction(input: TicketNextActionInput): OrderNextAction {
  if (input.scheduled) {
    return {
      group: "agendados",
      kind: "scheduled",
      labelKey: "orders.nextAction.scheduled",
      tone: "neutral",
      clock: input.promotesAt
        ? { kind: "opensAt", at: input.promotesAt }
        : null,
      concludes: false,
    };
  }
  /*
   * O AGENDADO QUE JA ENTROU NA FILA DE AGORA (o servidor o promove quando
   * falta o tempo de preparo) continua com HORA MARCADA. "ha N min" contado da
   * criacao (que pode ser de dias atras) seria falso, e um pedido para outra
   * hora no meio da fila de agora sem a hora a vista e o que faz a cozinha
   * produzir cedo demais. Sem relogio aqui: a linha e a coluna dizem a hora
   * marcada.
   */
  if (input.ticket.scheduledFor) {
    return {
      group: "decidir",
      kind: "ticket",
      labelKey: "orders.nextAction.accept",
      tone: "brand",
      clock: null,
      concludes: false,
    };
  }
  return {
    group: "decidir",
    kind: "ticket",
    labelKey: "orders.nextAction.accept",
    // "ha 3 min" na cor da marca, como no prototipo: e o cliente esperando.
    tone: "brand",
    clock: { kind: "since", at: input.ticket.createdAt },
    concludes: false,
  };
}

/** Estado da borda esquerda da linha — a mesma cor de estado das duas telas. */
export type OrderRowState = "new" | "prep" | "ready" | "late" | "done" | "plain";

export function orderRowState(input: OrderNextActionInput): OrderRowState {
  const group = orderGroup(input);
  if (group === "concluidos") return "done";
  /*
   * A COR DIZ QUE O PEDIDO ESTA ATRASADO (`isOrderLate`), diga a linha o que
   * disser: o chip "Atrasados N" e o filtro contam pela mesma regra, e clicar
   * nele tem de achar as linhas pintadas. A palavra e outra pergunta
   * (`rowSaysLate`); onde ela nao aparece, a linha escreve "Atrasado" so para
   * o leitor de tela -- o atraso nunca fica so na cor.
   */
  if (input.late) return "late";
  if (group === "prontos") return "ready";
  if (group === "producao") {
    return input.order.status === "SENT" ? "new" : "prep";
  }
  if (group === "decidir") return "new";
  return "plain";
}
