/*
 * O CORPO DE CADA ENVIO E A IDENTIDADE DELE (chave de idempotencia).
 *
 * Uma chave fixa por rascunho e por passo: a mesma sacola reenviada (tentar de
 * novo depois de rede caida) leva a MESMA chave, e o servidor devolve o recibo
 * do primeiro envio em vez de criar outro pedido. A identidade e
 * `["np-v1", canal, draft.key, corpo canonico]`, com itens e escolhas
 * ordenados: o servidor ignora a ordem de `/items` e `/items/*\/modifiers`
 * (`orders.controller.ts`), entao a tela tambem ignora. Corpo diferente (o
 * operador editou depois de uma recusa) = chave nova.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { PanelPaymentChoice } from "../../../lib/api";
import { realBrandId } from "../../../lib/brand-lens";
import type { Draft } from "./draft";
import { addressOf, composeAddress, deliveryFee, DELIVERY_NOTE_MAX, outReasonSent, pointOf } from "./entrega";
import { itemsTotal, onlyDigits, PHONE_MIN_SEND, totalOf } from "./rules";
import { adjustmentFields, canonicalAdjustments, NO_ADJUST_FEATURES, type AdjustFeatures, type AdjustmentFields } from "./adjust-payload";

export type DirectItem = {
  productId: string;
  quantity: number;
  modifiers?: Array<{ modifierId: string; quantity: number }>;
  notes?: string;
};

export type DirectBody = AdjustmentFields & {
  channel: "COUNTER" | "TAKEAWAY";
  brandId?: string;
  customerName?: string;
  customerPhone?: string;
  fulfillmentNote?: string;
  payment?: PanelPaymentChoice;
  items: DirectItem[];
};

export type PayloadContext = {
  /** O servidor aceita `notes` por item (anunciado por `intake-context`). */
  itemNotes: boolean;
  /** Teto de troco do balcao (`panelChangeLimit(settings, "counter")`). */
  counterChangeLimit: number;
  /** Os ajustes que o servidor anunciou (`intake-context`). */
  adjust?: AdjustFeatures;
};

/** A marca vai so fora da mesa (`create-order` e `add-order-item` nao a tem). */
export function effectiveBrand(draft: Pick<Draft, "channel" | "brandId">) {
  return draft.channel === "mesa" ? null : realBrandId(draft.brandId);
}

/**
 * A forma de pagamento que sai na comanda: a que o cliente disse, com
 * "Cobrar agora" ou "Cobrar depois", com ou sem a permissao de receber (#78,
 * como o #513 imprimia). O "troco para" vai no balcao e na retirada so quando
 * a loja deixa troco acima do total e dentro do teto (senao o servidor recusa
 * a nota maior que o total, #33).
 */
export function paymentIntentOf(
  draft: Draft,
  ctx: Pick<PayloadContext, "counterChangeLimit">,
): PanelPaymentChoice | undefined {
  const pay = draft.payment;
  if (!pay.method) return undefined;
  const intent =
    pay.method === "dinheiro"
      ? "CASH_ON_DELIVERY"
      : pay.method === "cartao"
        ? "CARD_ON_DELIVERY"
        : pay.method === "pix"
          ? "PIX_ON_DELIVERY"
          : "VOUCHER_ON_DELIVERY";
  let cash: number | null = null;
  if ((draft.channel === "balcao" || draft.channel === "retirada") && pay.method === "dinheiro" && pay.cashCents) {
    const total = totalOf(draft);
    if (pay.cashCents >= total && pay.cashCents - total <= ctx.counterChangeLimit) {
      cash = pay.cashCents;
    }
  }
  return { paymentIntent: intent, cashTenderedCents: cash };
}

/** `POST /orders/direct` (balcao e retirada). */
export function directBody(draft: Draft, ctx: PayloadContext): DirectBody {
  const brandId = effectiveBrand(draft);
  const name = draft.customer.name.trim();
  const phone = onlyDigits(draft.customer.phone);
  const note = draft.note.trim();
  const payment = paymentIntentOf(draft, ctx);
  const adjustments = adjustmentFields({
    adjust: draft.adjust,
    channel: draft.channel === "retirada" ? "retirada" : "balcao",
    itemsCents: itemsTotal(draft.lines),
    quotedFeeCents: null,
    features: ctx.adjust ?? NO_ADJUST_FEATURES,
  });
  return {
    channel: draft.channel === "retirada" ? "TAKEAWAY" : "COUNTER",
    ...(brandId ? { brandId } : {}),
    ...(name ? { customerName: name } : {}),
    ...(phone.length >= PHONE_MIN_SEND ? { customerPhone: phone } : {}),
    ...(note ? { fulfillmentNote: note } : {}),
    ...(payment ? { payment } : {}),
    ...adjustments,
    items: draft.lines.map((line) => {
      const item: DirectItem = { productId: line.productId, quantity: line.qty };
      const modifiers = line.modifiers.filter((choice) => choice.quantity > 0);
      if (modifiers.length) {
        item.modifiers = modifiers.map((choice) => ({
          modifierId: choice.modifierId,
          quantity: choice.quantity,
        }));
      }
      const itemNote = line.note.trim();
      if (ctx.itemNotes && itemNote) item.notes = itemNote.slice(0, 140);
      return item;
    }),
  };
}

const compare = (left: unknown, right: unknown) =>
  JSON.stringify(left).localeCompare(JSON.stringify(right));

/** Corpo canonico: itens e escolhas em ordem fixa, chaves em ordem fixa. */
export function canonicalBody(body: DirectBody): unknown {
  return [
    body.channel,
    body.brandId ?? null,
    body.customerName ?? null,
    body.customerPhone ?? null,
    body.fulfillmentNote ?? null,
    body.payment ? [body.payment.paymentIntent, body.payment.cashTenderedCents] : null,
    body.items
      .map((item) => [
        item.productId,
        item.quantity,
        (item.modifiers ?? [])
          .map((choice) => [choice.modifierId, choice.quantity])
          .sort(compare),
        item.notes ?? null,
      ])
      .sort(compare),
    ...canonicalAdjustments(body),
  ];
}

export const NP_KEY_PREFIX = "restaurant-os:novo-pedido:v1:";

/** A identidade do envio: muda so quando o corpo muda (ou e outro rascunho). */
export function directIdentity(draft: Pick<Draft, "key">, body: DirectBody): string {
  return JSON.stringify(["np-v1", "direct", draft.key, canonicalBody(body)]);
}

/* -------------------------------- entrega -------------------------------- */

export type DeliveryItem = {
  productId: string;
  qty: number;
  modifiers?: Array<{ modifierId: string; quantity: number }>;
  notes?: string;
};

export type DeliveryBody = AdjustmentFields & {
  customerName: string;
  phone?: string;
  address: string;
  lat?: number;
  lng?: number;
  outOfRangeReason?: string;
  brandId?: string;
  note?: string;
  payment?: PanelPaymentChoice;
  items: DeliveryItem[];
};

export type DeliveryContext = {
  /** `items[].notes` (anunciado por `intake-context`: "item-notes"). */
  itemNotes: boolean;
  /** `note` livre da entrega ("delivery-note"). */
  deliveryNote: boolean;
  /** Os ajustes que o servidor anunciou (`intake-context`). */
  adjust?: AdjustFeatures;
};

/**
 * `POST /delivery`. O ponto CONFIRMADO na tela viaja junto (sem ele o
 * servidor geocodificaria o texto de novo e poderia discordar do mapa). A
 * forma de pagamento e obrigatoria; o troco vai so com dinheiro.
 */
export function deliveryBody(draft: Draft, ctx: DeliveryContext): DeliveryBody {
  const address = addressOf(draft);
  const point = pointOf(address);
  const brandId = effectiveBrand(draft);
  const phone = onlyDigits(draft.customer.phone);
  const note = draft.note.trim();
  const pay = draft.payment;
  const intent =
    pay.method === "dinheiro"
      ? "CASH_ON_DELIVERY"
      : pay.method === "cartao"
        ? "CARD_ON_DELIVERY"
        : pay.method === "pix"
          ? "PIX_ON_DELIVERY"
          : pay.method === "vale"
            ? "VOUCHER_ON_DELIVERY"
            : null;
  const reason = outReasonSent(address);
  const adjustments = adjustmentFields({
    adjust: draft.adjust,
    channel: "entrega",
    itemsCents: itemsTotal(draft.lines),
    quotedFeeCents: deliveryFee({ channel: "entrega", address: draft.address ?? null }),
    features: ctx.adjust ?? NO_ADJUST_FEATURES,
  });
  return {
    customerName: draft.customer.name.trim(),
    ...(phone.length >= PHONE_MIN_SEND ? { phone } : {}),
    address: composeAddress(address),
    ...(point ? { lat: point.lat, lng: point.lng } : {}),
    ...(reason ? { outOfRangeReason: reason } : {}),
    ...(brandId ? { brandId } : {}),
    // Pontos de codigo, como o servidor conta: o Falta ja barrou o que nao
    // cabe (`deliveryNoteRoom`), entao este corte nunca corta (A3).
    ...(ctx.deliveryNote && note ? { note: Array.from(note).slice(0, DELIVERY_NOTE_MAX).join("") } : {}),
    ...(intent
      ? {
          payment: {
            paymentIntent: intent,
            cashTenderedCents: intent === "CASH_ON_DELIVERY" && pay.cashCents ? pay.cashCents : null,
          },
        }
      : {}),
    ...adjustments,
    items: draft.lines.map((line) => {
      const item: DeliveryItem = { productId: line.productId, qty: line.qty };
      const modifiers = line.modifiers.filter((choice) => choice.quantity > 0);
      if (modifiers.length) {
        item.modifiers = modifiers.map((choice) => ({ modifierId: choice.modifierId, quantity: choice.quantity }));
      }
      const itemNote = line.note.trim();
      if (ctx.itemNotes && itemNote) item.notes = itemNote.slice(0, 140);
      return item;
    }),
  };
}

/** A identidade da entrega: o corpo inteiro, itens e escolhas em ordem fixa. */
export function deliveryIdentity(draft: Pick<Draft, "key">, body: DeliveryBody): string {
  const canonical = [
    body.customerName,
    body.phone ?? null,
    body.address,
    body.lat ?? null,
    body.lng ?? null,
    body.outOfRangeReason ?? null,
    body.brandId ?? null,
    body.note ?? null,
    body.payment ? [body.payment.paymentIntent, body.payment.cashTenderedCents] : null,
    body.items
      .map((item) => [
        item.productId,
        item.qty,
        (item.modifiers ?? []).map((choice) => [choice.modifierId, choice.quantity]).sort(compare),
        item.notes ?? null,
      ])
      .sort(compare),
    ...canonicalAdjustments(body),
  ];
  return JSON.stringify(["np-v1", "delivery", draft.key, canonical]);
}
