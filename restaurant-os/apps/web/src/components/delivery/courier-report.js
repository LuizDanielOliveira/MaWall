/**
 * O RELATO DO MOTOBOY, lido do SERVIDOR — as decisoes, sem React e sem rede.
 *
 * O portal do entregador (link por WhatsApp) deixa o motoboy dizer "entreguei"
 * e "voltei". Isso e RELATO, nunca a baixa: `deliveryDeliver` continua exigindo
 * conta e registrando dinheiro, e `deliveryConfirmReturn` continua sendo a
 * confirmacao do operador. Este modulo so escolhe QUAL VERDADE o cartao mostra
 * enquanto a confirmacao nao acontece.
 *
 * Duas regras nao negociaveis moram aqui:
 *
 *  1. NENHUM RELOGIO LOCAL DECIDE ATRASO. `returnLate` vem do servidor
 *     (`now > returnDueAt + 10 min && returnedAt == null`, relogio dele). O
 *     tablet do balcao pode estar com a hora errada; a lista de retornos
 *     atrasados nao pode depender disso. Por isso `returnDueAt` aqui so vira
 *     "previsto HH:MM" — comparar essa data com `Date.now()` seria inventar o
 *     atraso que o servidor ainda nao declarou.
 *  2. AUSENCIA DE CAMPO E AUSENCIA DE ROTULO. Sem `arrivedAt`, sem
 *     `courierReportedDeliveredAt`, sem `courierReportedReturnAt` e sem
 *     `returnDueAt` o cartao continua exatamente como era: a tela nao tem uma
 *     segunda fonte para esses fatos.
 */

/**
 * O estado RELATADO de uma entrega, ou `null` quando o servidor nao disse nada.
 *
 * A ordem das perguntas e a ordem da urgencia do operador:
 *
 *  - em rota com "entreguei" do motoboy: falta a BAIXA (dinheiro), e e a unica
 *    coisa que aquele cartao ainda pede;
 *  - em rota com "cheguei" e SEM "entreguei": `arrivedAt` e o carimbo que o
 *    servidor grava (com lat/lng) quando o motoboy toca "Cheguei" no portal.
 *    Ele PERDE para "entreguei" de proposito — quando os dois existem, o que
 *    o operador precisa ler e o que ainda falta, e o que falta e a baixa. Mas
 *    VENCE o silencio: sem ele o toque do motoboy nao virava pixel nenhum;
 *  - retorno vencido (`returnLate`, do servidor): e o que a faixa de perigo
 *    mostra. Vence o "motoboy disse que voltou" de proposito — quando os dois
 *    valem, a acao e a mesma (confirmar o retorno) e a frase que o operador
 *    precisa ler e a que diz que passou da hora;
 *  - "voltei" do motoboy sem confirmacao;
 *  - a volta prevista, que existe desde que a ultima parada ativa foi baixada.
 *
 * `tone` e o tom do cartao, nao a cor: quem pinta e a folha (`data-report`).
 */
export function courierReportState(delivery) {
  if (delivery === null || typeof delivery !== "object") return null;
  /*
   * "ENTREGUE PELO MOTOBOY · CONFIRMAR" — a pergunta e de DINHEIRO.
   *
   * Ate 19/09/2026 bastava `DISPATCHED`, porque o toque do motoboy nao mexia
   * no status. Desde que ele marca a entrega, amarrar esta frase a `DISPATCHED`
   * a faria sumir EXATAMENTE quando ela passa a ser verdade — o relato do
   * motoboy voltaria a ser byte certo e pixel nenhum, que e o defeito que este
   * modulo foi escrito para consertar. Quem responde "ainda falta o operador
   * receber" e `settledAt`; o status fica so para nao falar de entrega que nem
   * saiu da loja.
   */
  if (
    (delivery.status === "DISPATCHED" || delivery.status === "DELIVERED") &&
    !isStamp(delivery.settledAt) &&
    isStamp(delivery.courierReportedDeliveredAt)
  ) {
    return { kind: "reportedDelivered", tone: "report", at: null };
  }
  // "Cheguei" so fala enquanto a entrega esta EM ROTA: depois da baixa o
  // carimbo continua no DTO, mas o que o cartao pede ja e outro. Com a
  // tentativa encerrada (Entregas V3 4.8) quem fala e a ocorrencia: a
  // mercadoria volta, e "chegou" nao pede mais nada da loja.
  if (
    delivery.status === "DISPATCHED" &&
    !isStamp(delivery.attemptEndedAt) &&
    isStamp(delivery.arrivedAt)
  ) {
    return { kind: "reportedArrived", tone: "report", at: delivery.arrivedAt };
  }
  if (isStamp(delivery.returnedAt)) return null;
  if (delivery.returnLate === true) {
    return { kind: "returnLate", tone: "danger", at: null };
  }
  if (isStamp(delivery.courierReportedReturnAt)) {
    return { kind: "reportedReturn", tone: "report", at: null };
  }
  if (isStamp(delivery.returnDueAt)) {
    return { kind: "returning", tone: "info", at: delivery.returnDueAt };
  }
  return null;
}

/** Da urgencia para a calma: o que uma ficha de entregador mostra primeiro. */
const ROLLUP_ORDER = [
  "returnLate",
  "reportedDelivered",
  "reportedReturn",
  "reportedArrived",
  "returning",
];

/**
 * O relato mais urgente entre as entregas DAQUELE entregador, ou `null`.
 *
 * A ficha e uma pessoa, nao uma entrega: com tres paradas relatadas e um
 * retorno vencido, o que o operador precisa ver na ficha e o vencido.
 */
export function courierReportRollup(deliveries, courierId) {
  if (!Array.isArray(deliveries) || !courierId) return null;
  let best = null;
  let bestRank = ROLLUP_ORDER.length;
  for (const delivery of deliveries) {
    if (delivery?.courierId !== courierId) continue;
    const state = courierReportState(delivery);
    if (!state) continue;
    const rank = ROLLUP_ORDER.indexOf(state.kind);
    if (rank >= 0 && rank < bestRank) {
      best = state;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * O que a ficha pode dizer sobre ONDE o entregador esta.
 *
 * `position` so chega do servidor quando e FRESCA (ele mede contra o proprio
 * relogio). Presente, o mapa troca a simulacao por ela e a ficha ganha o anel
 * "ao vivo". Ausente com `lastPositionAt`, a resposta honesta e a idade da
 * ultima posicao — desenhar um ponto parado diria "esta aqui" sobre um dado
 * que o servidor acabou de recusar como fresco.
 *
 * `minutes` nasce de `nowMs`, que e o relogio JA sincronizado com o servidor
 * (`clockOffsetMs` do snapshot), o mesmo de "saiu ha N min".
 */
// Same freshness window as API delivery/courier-run.ts. The server can revoke a
// position sooner; the client only expires an already accepted snapshot.
export const COURIER_POSITION_FRESH_MS = 3 * 60 * 1000;

export function courierPositionState(courier, nowMs) {
  if (courier === null || typeof courier !== "object") return null;
  const at = Date.parse(courier.lastPositionAt ?? "");
  if (!Number.isFinite(at) || !Number.isFinite(nowMs)) return null;
  const position = courier.position;
  if (
    position &&
    typeof position.lat === "number" &&
    typeof position.lng === "number" &&
    Number.isFinite(position.lat) &&
    Number.isFinite(position.lng) &&
    Math.abs(position.lat) <= 90 &&
    Math.abs(position.lng) <= 180 &&
    // Allow only the API's bounded clock skew, never an unbounded expiry timer.
    at - nowMs <= 15_000 &&
    nowMs - at <= COURIER_POSITION_FRESH_MS
  ) {
    return { live: true, lat: position.lat, lng: position.lng, minutes: null };
  }
  return {
    live: false,
    lat: null,
    lng: null,
    minutes: Math.max(0, Math.floor((nowMs - at) / 60_000)),
  };
}

/**
 * Os ids de entregador com posicao REAL fresca, para o mapa.
 *
 * O veiculo simulado daquela pessoa NAO e desenhado: duas motos suas na tela,
 * uma no tempo prometido e outra onde ela esta, seriam duas historias.
 */
export function couriersWithLivePosition(couriers, nowMs) {
  const ids = new Set();
  if (!Array.isArray(couriers)) return ids;
  for (const courier of couriers) {
    const state = courierPositionState(courier, nowMs);
    if (state?.live) ids.add(courier.id);
  }
  return ids;
}

function isStamp(value) {
  return typeof value === "string" && value.length > 0;
}
