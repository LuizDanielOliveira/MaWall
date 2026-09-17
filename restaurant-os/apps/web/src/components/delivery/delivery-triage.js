/**
 * F6 — a triagem da Central no pico, sem React e sem rede.
 *
 * Antes disto a tela mostrava duas listas na ordem que o backend mandou. Com 40
 * entregas na fila, "achar o pedido do cliente que acabou de ligar" era rolar a
 * lista com o olho, e a entrega mais atrasada podia estar em qualquer posicao.
 * As regras moram aqui porque cada uma tem um caso que ja custou um pedido:
 *
 *  1. Busca sem acento e sem mascara. Quem digita "jose" tem que achar "Jose",
 *     e quem digita "98765" tem que achar "(11) 98765-4321" — no pico ninguem
 *     digita o telefone com parentese e traco.
 *  2. Atraso e medido pelo PRAZO quando ele existe, e so cai para a idade do
 *     pedido quando nao existe. Ordenar tudo por idade poe na frente o pedido
 *     antigo que ja esta na porta do cliente, em vez do que estourou o prazo.
 *  3. O resumo do lote conta o que ENTROU e o que FALHOU, por item. O laco
 *     anterior disparava N mutations sem esperar: falhando a terceira de cinco,
 *     o lote ficava meio atribuido e a tela nao dizia quais.
 */

/**
 * A ESPERA LONGA DE UMA ENTREGA PENDENTE, em minutos desde `placedAt`.
 *
 * `placedAt` e dado REAL do servidor (`delivery.service.ts`, DeliveryDto):
 * a idade de uma entrega que ainda nao saiu e honesta. Nao ha outro sinal
 * de atraso para pendentes — `deadlineAt` so nasce no despacho — entao o
 * limite e este, e vale para a linha da lista E para o pino do mapa
 * (`RoutesDeliveries.tsx` e `MapboxDeliveryMap.tsx` leem daqui, nunca cada
 * um o seu numero). Quinze minutos e o mesmo piso que a fila do salao usa
 * para acender a espera (`tables-v2.css`, "ATRASO: a espera passa de 15
 * min").
 */
export const PENDING_LONG_WAIT_MINUTES = 15;

/** Sem acento e em minusculas: e o que o operador realmente digita. */
export function foldText(value) {
  return typeof value === "string"
    ? value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim()
    : "";
}

function digitsOf(value) {
  return typeof value === "string" ? value.replace(/\D+/g, "") : "";
}

/**
 * A entrega casa com o termo buscado?
 *
 * Casa por codigo, cliente, bairro, endereco e entregador (texto sem acento) e
 * tambem por telefone comparando SO os digitos dos dois lados.
 */
export function matchesDeliverySearch(delivery, rawQuery) {
  const query = foldText(rawQuery);
  if (query.length === 0) return true;
  const haystack = [
    delivery?.code,
    delivery?.customerName,
    delivery?.neighborhood,
    delivery?.addressLine,
    delivery?.courierName,
  ]
    .map(foldText)
    .join(" ");
  if (haystack.includes(query)) return true;

  const queryDigits = digitsOf(rawQuery);
  if (queryDigits.length >= 3) {
    const phoneDigits = digitsOf(delivery?.phone);
    if (phoneDigits.length > 0 && phoneDigits.includes(queryDigits))
      return true;
  }
  return false;
}

/**
 * Quantos minutos esta entrega esta "para tras", em ordem de confianca:
 * prazo estourado > minutos fora da loja > idade desde o pedido. Numero maior
 * = mais urgente. Nunca `null`, para a ordenacao ser total e estavel.
 */
export function delayScoreMinutes(delivery, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const deadline = delivery?.deadlineAt ? Date.parse(delivery.deadlineAt) : NaN;
  if (Number.isFinite(deadline)) return (now - deadline) / 60_000;
  if (typeof delivery?.minutesOut === "number") return delivery.minutesOut;
  const placed = delivery?.placedAt ? Date.parse(delivery.placedAt) : NaN;
  if (Number.isFinite(placed)) return (now - placed) / 60_000;
  return 0;
}

/**
 * Aplica busca + filtro de entregador + ordenacao a uma lista.
 *
 * `sort: "urgency"` poe o mais atrasado no topo; `sort: "backend"` preserva a
 * ordem que veio da API (que ja e a ordem de roteirizacao dentro de uma rota —
 * embaralhar isso por padrao esconderia a sequencia de paradas do entregador).
 * `courierId: "__none"` isola quem esta sem entregador: e a fila que decide se
 * a cozinha continua produzindo.
 */
export function triageDeliveries({
  deliveries,
  query = "",
  courierId = "",
  sort = "backend",
  nowMs = Date.now(),
}) {
  const list = (Array.isArray(deliveries) ? deliveries : []).filter(
    (delivery) => {
      if (!matchesDeliverySearch(delivery, query)) return false;
      if (courierId === "__none") return !delivery?.courierId;
      if (courierId) return delivery?.courierId === courierId;
      return true;
    },
  );
  if (sort !== "urgency") return list;
  return list
    .map((delivery, index) => ({ delivery, index }))
    .sort((a, b) => {
      const diff =
        delayScoreMinutes(b.delivery, nowMs) -
        delayScoreMinutes(a.delivery, nowMs);
      // Empate resolvido pela ordem original: sem isto a lista se reordena
      // sozinha a cada refetch e o operador clica no card errado.
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map((entry) => entry.delivery);
}

/**
 * Le o resultado de um `Promise.allSettled` de atribuicoes e devolve o que a
 * tela precisa dizer: quantas entraram, quantas falharam e por que.
 */
export function summarizeBatchAssign(results) {
  const settled = Array.isArray(results) ? results : [];
  const failures = settled.filter((entry) => entry?.status === "rejected");
  const reasons = [];
  for (const failure of failures) {
    const reason = failure.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === "string"
          ? reason
          : "";
    const clean = message.trim();
    if (clean.length > 0 && !reasons.includes(clean)) reasons.push(clean);
  }
  return {
    total: settled.length,
    assigned: settled.length - failures.length,
    failed: failures.length,
    reasons,
  };
}
