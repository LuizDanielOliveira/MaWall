/*
 * A IDENTIDADE DE UMA VENDA DE BALCAO.
 *
 * `POST /orders/direct` EXIGE chave de idempotencia
 * (`@RequireIdempotency(ORDER_IDEMPOTENCY.createDirect)`, escopo
 * `order.direct.create`) e o servidor deduplica por (escopo, chave) mais a
 * impressao digital do corpo. O comentario dele diz por que existe: sem isso
 * "um retry ... geraria fingerprint novo — e uma segunda venda de balcao para
 * o mesmo cliente".
 *
 * Ate 17/09/2026 o cliente jogava essa protecao fora. `api.createDirectOrder`
 * nao mandava chave nenhuma, entao `apiFetch` carimbava `crypto.randomUUID()`
 * — uma chave NOVA por tentativa. Nao havia o que deduplicar.
 *
 * O caminho real da cobranca dupla nao e o toque duplo (a trava sincrona de
 * `SellCenter` ja cobre esse): e a RESPOSTA PERDIDA. O tempo limite de comando
 * e 25 s; quando ele estoura, o pedido pode ter sido gravado, o botao reabre e
 * o operador toca de novo com o cliente na frente. Duas contas.
 *
 * Aqui mora so a IDENTIDADE do rascunho, pura, sem React e sem rede. A
 * maquina de chave (eleicao entre abas, leitura-ou-criacao atomica, limpeza
 * seletiva) e a mesma de pagamento — reusada, nunca copiada.
 *
 * LIMITE DECLARADO: a sacola vive em estado de componente, entao recarregar a
 * pagina perde o rascunho e, com ele, a identidade. A protecao cobre a
 * retentativa dentro da sessao, que e exatamente o modo de falha observado.
 * Persistir a sacola e trabalho do redesenho do balcao, nao deste conserto.
 */
import {
  clearCommandIdempotencyKey,
  commandIdempotencyKey,
} from "../../lib/payment-intent-idempotency.js";

export const SELL_DRAFT_PREFIX = "restaurant-os:sell-draft:v1:";

/**
 * Identidade de um rascunho novo. Ela roda quando a venda CONFIRMA — nunca
 * quando ela falha, senao a retentativa viraria outro pedido.
 */
export function newSellDraftId() {
  const cryptoImpl = globalThis.crypto;
  if (cryptoImpl && typeof cryptoImpl.randomUUID === "function") {
    return cryptoImpl.randomUUID();
  }
  const aleatorio = new Uint8Array(16);
  cryptoImpl?.getRandomValues?.(aleatorio);
  return Array.from(aleatorio, (byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

/**
 * A forma canonica do rascunho.
 *
 * A ordem dos itens e a dos complementos NAO fazem parte da identidade: o
 * servidor declara `unorderedArrayPaths: ['/items', '/items/*&#47;modifiers']`
 * exatamente para que reordenar "bacon, cheddar" nao vire outro pedido. Se o
 * cliente fosse sensivel a ordem, ele geraria chave nova para o mesmo pedido e
 * a protecao do servidor nunca seria exercida.
 *
 * `draftId` entra na identidade para que a venda SEGUINTE, mesmo identica,
 * seja uma venda nova — e nao um replay silencioso da anterior. Quem so
 * hasheia a sacola perde a segunda xicara de cafe do mesmo cliente.
 */
export function canonicalSellDraft(draft) {
  const items = [...(draft.items ?? [])]
    .map((item) => [
      item.productId,
      item.quantity,
      [...(item.modifiers ?? [])]
        .map((choice) => [choice.modifierId, choice.quantity])
        .sort(compareTuple),
    ])
    .sort(compareTuple);
  return JSON.stringify([
    "sell-draft-v1",
    draft.draftId,
    draft.customerName?.trim() || null,
    items,
  ]);
}

function compareTuple(left, right) {
  return JSON.stringify(left).localeCompare(JSON.stringify(right));
}

/** A mesma sacola devolve a mesma chave, tentativa após tentativa. */
export async function sellDraftIdempotencyKey(draft, options = {}) {
  return commandIdempotencyKey(
    SELL_DRAFT_PREFIX,
    canonicalSellDraft(draft),
    options,
  );
}

/**
 * So depois da venda CONFIRMADA. Enquanto a resposta nao voltou, a chave tem
 * de sobreviver: e ela que faz a retentativa receber o pedido anterior em vez
 * de criar outro.
 */
export async function clearSellDraftIdempotencyKey(
  draft,
  expectedKey,
  options = {},
) {
  return clearCommandIdempotencyKey(
    SELL_DRAFT_PREFIX,
    canonicalSellDraft(draft),
    expectedKey,
    options,
  );
}
