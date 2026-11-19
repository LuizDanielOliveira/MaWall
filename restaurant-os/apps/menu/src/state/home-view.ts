import type { Fulfillment, Store } from "../api";
import { money } from "../format.ts";
import { ta } from "../strings-app.ts";
import { tv } from "../strings-home.ts";
export function homeEta(store: Store, fulfillment: Fulfillment): { min: number; max: number } {
  const extra = fulfillment === "DELIVERY" ? store.delivery?.extraMinutes ?? 0 : 0;
  return { min: store.prepMinutes.min + extra, max: store.prepMinutes.max + extra };
}
/** Short home preview only; the full address remains the source for directions and checkout. */
export function homePickupAddress(label: string | null | undefined): string | null {
  if (!label) return label ?? null;
  const withoutCountry = label.replace(/\s*[,;]\s*(?:Brasil|Brazil)\s*$/iu, '');
  const compact = withoutCountry.replace(/\s*[,;]\s*(?:CEP\s*:?\s*\d{5}-?\d{3}|\d{5}-\d{3})\s*$/iu, '');
  const withoutPostal = withoutCountry !== label ? compact.replace(/\s*[,;]\s*\d{8}\s*$/u, '') : compact;
  return withoutPostal.trim() ? withoutPostal : label;
}
/**
 * NO CARTAO DE RECEBER DO INICIO, so a rua e o numero (prototipo v6): "Rua tal, 751".
 * A cidade e o resto continuam na ficha da loja e no fechamento. Sem numero logo
 * depois da rua, o endereco inteiro (que quebra em duas linhas, nunca corta).
 */
export function homeStreetLine(label: string | null | undefined): string | null {
  const full = homePickupAddress(label);
  if (!full) return full;
  const parts = full.split(",").map((part) => part.trim());
  return parts.length > 2 && /^\d+[a-z]?$/i.test(parts[1]) ? parts.slice(0, 2).join(", ") : full;
}
/** Preview of published benefits, never a second coupon calculation. */
export function homeNotice(store: Store): string | null {
  if (store.fulfillment.delivery && store.delivery?.freeAboveCents != null)
    return ta.benefits.freeDelivery(money(store.delivery.freeAboveCents, store));
  if (store.capabilities.loyalty && store.loyalty) {
    const earn = ta.loyalty.earn(store.loyalty.pointsPerReal);
    return `${store.loyalty.name}: ${earn[0].toLocaleLowerCase(store.locale)}${earn.slice(1)}`;
  }
  return store.notice;
}
/**
 * A LINHA DE CONFIANCA DO CARTAO DE RECEBER (Loja publica 2.0, 17/11/2026).
 *
 * Duas promessas, e cada uma so quando e verdade nesta loja:
 *   - "Sem pedido minimo" so com `minOrderCents` zero; com minimo, o valor real;
 *   - "voce so paga na retirada/entrega" so quando nada pode ser cobrado antes:
 *     pre-pagamento obrigatorio (Pix exigido, `paymentFirst`, ou Pix exigido
 *     acima de um valor) cala a segunda metade em vez de mentir.
 */
export function homeTrust(store: Store, fulfillment: Fulfillment): string {
  // Pedido do dono (19/11/2026): "Sem pedido minimo" saiu; o minimo so aparece quando a loja tem um.
  const minimum = store.minOrderCents > 0 ? tv.minimum(money(store.minOrderCents, store)) : "";
  const online = store.onlinePayment;
  // `paymentFirst` so vale com pagamento online LIGADO: sem Pix nem cartao no site,
  // todo pedido e pago na porta, e a frase "voce so paga na entrega" e verdade.
  const onlineOn = online != null && (online.pix !== "disabled" || (online.card != null && online.card.mode !== "disabled"));
  const prepaid = onlineOn && (store.paymentFirst === true || online.pix === "required" || online.prepaymentRequired === true || online.requiredAboveCents > 0);
  if (!minimum) return "";
  return prepaid ? minimum : `${minimum} · ${fulfillment === "DELIVERY" ? tv.payDelivery : tv.payPickup}`;
}
