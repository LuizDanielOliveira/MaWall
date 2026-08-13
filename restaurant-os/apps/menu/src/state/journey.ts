import type { Fulfillment, JourneyStep, OrderStatus } from "../api";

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

/** A escada inteira, com o estado de cada degrau. `null` nos desfechos. */
export function trailFor(
  step: JourneyStep,
  known: Fulfillment | null,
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

/** Desfecho ruim: a tela troca o simbolo e a acao principal vira falar com a loja. */
export function isBadEnding(step: JourneyStep): boolean {
  return step === "RECUSADO" || step === "EXPIRADO" || step === "CANCELADO";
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
