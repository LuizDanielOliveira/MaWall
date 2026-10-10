import type {
  Fulfillment,
  JourneyStep,
  OrderStatus,
  TrackedPaymentStatus,
} from "../api";

/**
 * A JORNADA, TRADUZIDA PARA UMA ESCADA NA TELA.
 *
 * O servidor manda UM degrau (`journeyStep`). Esta tela precisa de tres coisas
 * que ele nao manda: quais degraus existem, qual ja passou, e ate quando vale a
 * pena continuar perguntando. Tudo isso e decisao de apresentacao — mora aqui,
 * puro e testavel, e nao dentro do componente.
 *
 * POR QUE PURO E FORA DO COMPONENTE. O gate de navegador do repositorio sobe
 * `apps/web/dist` e nao enxerga esta loja (`docs/plano-link-publico.md` §8.4):
 * nenhuma tela daqui e provada por clique automatizado. O que da para provar
 * por comando e funcao pura — entao a regra fica em funcao pura, e o componente
 * so desenha o que elas devolvem.
 */

/** Um degrau da escada. A palavra de cada um mora em `strings.ts`. */
export type TrailKey =
  | "sent"
  /**
   * O DEGRAU QUE SO EXISTE ENQUANTO A LOJA NAO RECEBEU O PEDIDO.
   *
   * Ele nao mora em nenhuma das escadas abaixo, e nao mora de proposito: a
   * esmagadora maioria dos pedidos nunca passa por ele. Quem o insere e
   * `trailFor`, e so quando o servidor diz que o pedido esta retido esperando
   * pagamento (`awaitingPayment`).
   */
  | "payment"
  | "accepted"
  | "preparing"
  | "ready"
  | "readyPickup"
  | "dispatched"
  | "delivered"
  | "pickedUp"
  | "concluded";

export type TrailRung = { key: TrailKey; state: "done" | "now" | "next" };

/**
 * A posicao do degrau na escada. Numero, e nao ordem de array, porque as tres
 * escadas abaixo compartilham a mesma regua: o que muda entre elas e a PALAVRA
 * do degrau, nao o momento em que ele acontece.
 *
 * `-1` = desfecho (recusado, expirado, cancelado). Desfecho nao e "um passo
 * antes do fim": e outro fim, e mostra-lo como etapa apagada sugeriria que o
 * pedido ainda pode andar.
 */
function ordinalOf(step: JourneyStep): number {
  switch (step) {
    case "PENDING_REVIEW":
      return 1;
    // Aceito e em preparo compartilham o degrau de proposito: para quem espera,
    // "a loja confirmou" e "a cozinha pegou" sao o mesmo minuto — e o pedido do
    // link nasce `IN_PREPARATION`, entao ACEITO e uma janela de segundos.
    case "ACEITO":
    case "EM_PREPARO":
      return 2;
    case "PRONTO":
    case "PRONTO_PARA_RETIRAR":
      return 3;
    case "SAIU_PARA_ENTREGA":
      return 4;
    case "ENTREGUE":
      return 5;
    default:
      return -1;
  }
}

/** Resposta atrasada nunca faz a comida andar para tras na tela. */
export function advanceJourney(
  current: JourneyStep | null,
  incoming: JourneyStep | null,
): JourneyStep | null {
  if (!incoming) return current;
  if (!current) return incoming;
  const terminalRank = (value: JourneyStep) =>
    value === "RECUSADO" || value === "EXPIRADO" || value === "CANCELADO"
      ? 100
      : ordinalOf(value);
  return terminalRank(incoming) >= terminalRank(current) ? incoming : current;
}

type Ladder = Array<{ key: TrailKey; at: number }>;

const PICKUP_LADDER: Ladder = [
  { key: "sent", at: 0 },
  { key: "accepted", at: 1 },
  { key: "preparing", at: 2 },
  { key: "readyPickup", at: 3 },
  { key: "pickedUp", at: 5 },
];

const DELIVERY_LADDER: Ladder = [
  { key: "sent", at: 0 },
  { key: "accepted", at: 1 },
  { key: "preparing", at: 2 },
  { key: "ready", at: 3 },
  { key: "dispatched", at: 4 },
  { key: "delivered", at: 5 },
];

/**
 * A escada de quem REABRIU O LINK e ainda nao sabe a modalidade.
 *
 * O comprovante que sobrevive ao F5 traz o token, e o token traz a jornada —
 * Antes de a primeira leitura autoritativa chegar, a escada para no que vale
 * para as duas modalidades. O contrato atual traz `fulfillment`; manter o
 * fallback neutro evita inferência durante a primeira pintura ou rollback.
 */
const UNKNOWN_LADDER: Ladder = [
  { key: "sent", at: 0 },
  { key: "accepted", at: 1 },
  { key: "preparing", at: 2 },
  { key: "ready", at: 3 },
  { key: "concluded", at: 5 },
];

/**
 * A modalidade, quando da para saber.
 *
 * `known` vem da memoria de quem acabou de pedir. Quem reabriu o link nao tem
 * nada em memoria, e ai o proprio degrau denuncia: "pronto para retirar" so
 * existe no balcao, "saiu para entrega" so existe na rua. `ENTREGUE` NAO
 * denuncia nada — retirada concluida termina nele do mesmo jeito.
 */
export function modalityOf(
  step: JourneyStep,
  known: Fulfillment | null,
): Fulfillment | null {
  if (known) return known;
  if (step === "PRONTO_PARA_RETIRAR") return "PICKUP";
  if (step === "PRONTO" || step === "SAIU_PARA_ENTREGA") return "DELIVERY";
  return null;
}

/**
 * A escada inteira, com o estado de cada degrau. `null` nos desfechos.
 *
 * `awaitingPayment` E O PEDIDO QUE A LOJA AINDA NAO RECEBEU, e sem ele esta
 * escada contradizia o titulo da propria tela. Numa filial que exige pagamento
 * antes, o ticket fica retido: o titulo passou a dizer "Falta o pagamento" e a
 * escada continuava marcando "Confirmado pela loja" como o degrau de AGORA —
 * duas frases sobre o mesmo pedido, uma dizendo que falta pagar e a outra que a
 * loja esta confirmando. A loja nao esta confirmando nada; ela nao sabe que o
 * pedido existe.
 *
 * A ESCADA GANHA UM DEGRAU em vez de mudar o significado de um existente:
 * "Confirmado pela loja" continua querendo dizer exatamente isso, e o que
 * estava faltando era o passo ANTES dele. Reaproveitar aquele degrau para
 * significar "pagamento" faria a mesma palavra contar duas histórias conforme o
 * estado — que e a forma mais barata de uma tela virar mentira.
 */
export function trailFor(
  step: JourneyStep,
  known: Fulfillment | null,
  awaitingPayment = false,
): TrailRung[] | null {
  const current = ordinalOf(step);
  if (current < 0) return null;

  const modality = modalityOf(step, known);
  const ladder =
    modality === "PICKUP"
      ? PICKUP_LADDER
      : modality === "DELIVERY"
        ? DELIVERY_LADDER
        : UNKNOWN_LADDER;

  /*
   * O RETIDO NAO PASSA PELA REGUA DE `at`, e nao ha por que forcar.
   *
   * `awaitingPayment` so acontece em `PENDING_REVIEW` — o servidor garante isso
   * na projecao —, entao este ramo e total: enviado JA aconteceu, o pagamento e
   * o que esta acontecendo, e tudo o mais ainda vai acontecer. Encaixar um
   * degrau fracionario na regua numerica das tres escadas obrigaria as tres a
   * conhecerem um caso que so uma configuracao de filial produz.
   */
  if (awaitingPayment) {
    return [
      { key: "sent", state: "done" },
      { key: "payment", state: "now" },
      ...ladder
        .filter((rung) => rung.key !== "sent")
        .map((rung) => ({ key: rung.key, state: "next" as const })),
    ];
  }

  return ladder.map((rung) => ({
    key: rung.key,
    // Entregue e o fim: nao ha nada acontecendo "agora" depois dele, e um
    // "agora" no ultimo degrau faria a tela parecer que ainda espera algo.
    state:
      rung.at < current || step === "ENTREGUE"
        ? "done"
        : rung.at === current
          ? "now"
          : "next",
  }));
}

/**
 * Vale continuar perguntando?
 *
 * O acompanhamento antigo parava ao sair de `PENDING_REVIEW`: dois segundos
 * depois do aceite a tela congelava e o cliente ficava sem saber se a comida
 * saiu. Agora ele segue a jornada e para nos ESTADOS TERMINAIS — nao no
 * primeiro que muda.
 *
 * `PRONTO_PARA_RETIRAR` conta como terminal de proposito: e o ultimo degrau que
 * a retirada tem (§K3), e quem esta com o pedido pronto no balcao sabe melhor
 * que a tela se ja foi buscar. Continuar perguntando de 15 em 15 segundos ate
 * alguem marcar a entrega gastaria bateria da fila do balcao para nao contar
 * nada novo.
 */
export function isTerminal(step: JourneyStep): boolean {
  return (
    step === "ENTREGUE" ||
    step === "PRONTO_PARA_RETIRAR" ||
    step === "RECUSADO" ||
    step === "EXPIRADO" ||
    step === "CANCELADO"
  );
}

/**
 * Desfecho ruim: a tela troca o simbolo e a acao principal vira falar com a loja.
 * Aceita `null` (a tela que ainda nao leu o pedido nao terminou nada).
 */
export function isBadEnding(step: JourneyStep | null): boolean {
  return step === "RECUSADO" || step === "EXPIRADO" || step === "CANCELADO";
}

/**
 * O pedido DEIXOU de estar "em andamento" para este aparelho?
 *
 * E a regra de baixa do tombstone confirmado (Onda 5): ENTREGUE — que na
 * retirada e o "Retirado", ver `PICKUP_LADDER` — e os desfechos ruins removem
 * a faixa de acompanhamento do cardapio. `PRONTO_PARA_RETIRAR` fica DE FORA de
 * proposito: o polling para ali (`isTerminal`), mas a comida ainda esta no
 * balcao esperando alguem sair de casa — sumir com a faixa nesse degrau seria
 * apagar o lembrete na unica hora em que ele muda o jantar de alguem.
 */
export function settlesActiveOrder(step: JourneyStep): boolean {
  return step === "ENTREGUE" || isBadEnding(step);
}

/**
 * A janela prometida ainda RESPONDE alguma pergunta?
 *
 * "Previsao" so vale enquanto a comida esta a caminho de alguem. Depois de
 * `ENTREGUE` ela vira uma hora que ja passou; em `PRONTO_PARA_RETIRAR` o prazo
 * acabou de deixar de importar (o que falta e a pessoa sair de casa, e o que a
 * tela precisa mostrar e o ENDERECO); e num desfecho ela promete comida que
 * ninguem vai fazer — o pior dos tres, porque a promessa fica ao lado de
 * "a loja nao pode aceitar" e o cliente continua esperando.
 */
export function showsPromise(step: JourneyStep): boolean {
  return (
    !isBadEnding(step) &&
    step !== "ENTREGUE" &&
    step !== "PRONTO_PARA_RETIRAR"
  );
}

/**
 * "NADA FOI COBRADO" SO QUANDO E VERDADE (nota N1 da revisao de pagamento da
 * R5).
 *
 * O desfecho ruim dizia "Nada foi cobrado" para todo pedido recusado ou
 * expirado. O ticket PAGO que a loja recusa ou que expira em 6 h ganha a
 * devolucao (`refunds.createForPublicOrderWithin`, na mesma transacao), e a
 * tela afirmava no corpo que nada tinha sido cobrado enquanto o bloco de
 * pagamento, logo abaixo, falava em devolucao.
 *
 * O que o acompanhamento PROVA que nao foi capturado (`publicPaymentStatus`
 * na API):
 *
 *   `null`          o pedido nao tem cobranca online (dinheiro, maquininha);
 *   `EXPIRED`       a cobranca venceu, falhou ou foi cancelada sem `paidAt`,
 *                   ou o estorno fechou como NAO capturado;
 *   `CARD_REFUSED`  o emissor recusou na hora.
 *
 * `PENDING` fica DE FORA de proposito: o Pix pode ter saido do banco e a
 * confirmacao ainda nao ter chegado — o bloco de pagamento diz "se voce ja
 * pagou, o valor volta", e o corpo nao pode desmenti-lo. `PAID`,
 * `REFUND_PENDING` e `REFUNDED` sao dinheiro que entrou.
 */
export function nothingCharged(
  paymentStatus: TrackedPaymentStatus | null,
): boolean {
  return (
    paymentStatus === null ||
    paymentStatus === "EXPIRED" ||
    paymentStatus === "CARD_REFUSED"
  );
}

/**
 * A UNICA acao em destaque da tela de acompanhamento.
 *
 * O defeito que esta funcao existe para impedir: "Copiar", "Compartilhar" e
 * "Fazer outro pedido" tinham o mesmo peso visual em TODOS os degraus. Numa tela
 * com tres botoes iguais nao existe acao principal — existe um menu, e o cliente
 * que precisa de alguma coisa (a comida atrasou, o pedido foi recusado, a
 * retirada esta pronta e ele nao sabe onde e o balcao) tem de decidir sozinho
 * qual dos tres serve. Nenhum dos tres servia.
 *
 * A escolha e do ESTADO REAL, e nao da tela:
 *
 *   `directions` pronto no balcao com endereco publicado. O que falta e chegar
 *                la; qualquer outro botao seria ruido em cima de uma comida
 *                esfriando.
 *   `again`      acabou e nao ha o que combinar — entregue, ou expirado sem
 *                nada cobrado (`nothingCharged`, `t.track.expiredBody`).
 *   `contact`    o pedido esta andando (falar com a loja e a unica coisa que
 *                muda alguma coisa), ou terminou mal com algo a resolver — e
 *                o expirado que COBROU e um desses: ha dinheiro voltando, e
 *                "fazer outro pedido" em destaque seria pedir um segundo
 *                pagamento antes de o primeiro voltar.
 *   `refresh`    a filial nao publicou telefone e o pedido ainda anda. Perguntar
 *                agora e honesto e util; oferecer "fazer outro pedido" no meio
 *                de um pedido em preparo seria sugerir gastar duas vezes.
 *
 * `hasContact` chega de fora de proposito: quem decide se ha telefone e
 * `components/StoreContact`, que se apaga sozinho quando a filial nao publicou
 * numero. Adivinhar aqui produziria um destaque para um botao que nao existe —
 * uma tela com ZERO acoes, que e pior que tres iguais. `paymentStatus` chega
 * pelo mesmo motivo, e e o do acompanhamento: obrigatorio, porque um padrao
 * `null` faria todo expirado PAGO cair em "nada foi cobrado" em silencio.
 */
export type PrimaryAction = "contact" | "directions" | "again" | "refresh";

export function primaryActionFor(
  step: JourneyStep,
  reach: { hasContact: boolean; hasPickupAddress: boolean },
  paymentStatus: TrackedPaymentStatus | null,
): PrimaryAction {
  if (step === "PRONTO_PARA_RETIRAR" && reach.hasPickupAddress) {
    return "directions";
  }
  if (
    step === "ENTREGUE" ||
    (step === "EXPIRADO" && nothingCharged(paymentStatus))
  ) {
    return "again";
  }
  if (isBadEnding(step)) return reach.hasContact ? "contact" : "again";
  if (reach.hasContact) return "contact";
  // Sem telefone. `refresh` so promete o que cumpre: em degrau TERMINAL o
  // acompanhamento ja parou de perguntar (ver `isTerminal`), e um botao
  // "Atualizar agora" que nao atualiza nada ensina o cliente a ignorar botoes.
  return isTerminal(step) ? "again" : "refresh";
}

/**
 * O cliente ainda pode desistir POR AQUI?
 *
 * So enquanto a loja nao decidiu. Depois do aceite a comida ja esta sendo
 * preparada, e o servidor responde 409 com essa mesma regra — o cancelamento
 * (`POST /s/:slug/t/:token/cancel`) e um CAS que so transiciona a partir de
 * `PENDING_REVIEW`. A tela nao oferece o gesto em nenhum outro degrau: um
 * botao de cancelar que sempre falha ensinaria o cliente a ignorar botoes.
 */
export function canCancel(step: JourneyStep | null): boolean {
  return step === "PENDING_REVIEW";
}

/**
 * O estado do ENVIO (`POST /orders`) na lingua da jornada.
 *
 * O 202 responde com o vocabulario do ticket (`PENDING_REVIEW`/`ACCEPTED`),
 * porque e o ticket que acabou de nascer. A tela tem um vocabulario so, entao a
 * traducao acontece na fronteira — e nao com um `if` espalhado por componente.
 */
export function stepFromOrderStatus(status: OrderStatus): JourneyStep {
  if (status === "ACCEPTED") return "ACEITO";
  if (status === "REJECTED") return "RECUSADO";
  if (status === "EXPIRED") return "EXPIRADO";
  if (status === "CANCELLED_BY_CUSTOMER") return "CANCELADO";
  return "PENDING_REVIEW";
}

/**
 * O degrau que veio do acompanhamento, tolerando uma API mais antiga.
 *
 * Mesmo motivo dos campos opcionais do cabecalho da loja: a loja pode estar
 * apontando para uma API anterior a esta frente (rollback, deploy pela metade,
 * um servico que ainda nao subiu). Sem esta traducao a tela receberia
 * `journeyStep` indefinido e quebraria no render — tela branca no lugar do
 * comprovante, que e a pior hora possivel para uma pagina sumir.
 */
export function stepFromTracked(payload: {
  journeyStep?: JourneyStep;
  status?: OrderStatus;
}): JourneyStep | null {
  if (payload.journeyStep) return payload.journeyStep;
  if (payload.status) return stepFromOrderStatus(payload.status);
  return null;
}
