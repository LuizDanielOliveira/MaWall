import type { OrderOrigin, PaymentMethod, PaymentMethodSummary } from "../../lib/api";

/**
 * Conta pura do painel do turno (pedidos por canal e vendas por forma de
 * pagamento). Fica fora do componente para ser testada com numeros, sem DOM.
 */

export type ShiftChannelKey = "ifood" | "publicLink" | "internal" | "ninetynine";

export type ShiftChannelRow = {
  key: ShiftChannelKey;
  count: number;
  /** Fracao da maior contagem (0..1]: a barra do maior canal fica cheia. */
  share: number;
};

const CHANNELS: ReadonlyArray<{ key: ShiftChannelKey; origin: OrderOrigin }> = [
  { key: "ifood", origin: "IFOOD" },
  { key: "publicLink", origin: "PUBLIC_LINK" },
  { key: "internal", origin: "INTERNAL" },
  { key: "ninetynine", origin: "NINETYNINE_FOOD" },
];

/** Canais do maior para o menor; canal zerado (ou ausente) some. */
export function shiftChannelRows(
  byOrigin: Partial<Record<OrderOrigin, number>> | null | undefined,
): ShiftChannelRow[] {
  if (!byOrigin) return [];
  const rows = CHANNELS.map(({ key, origin }) => {
    const raw = Number(byOrigin[origin] ?? 0);
    return { key, count: Number.isFinite(raw) && raw > 0 ? raw : 0 };
  }).filter((row) => row.count > 0);
  // Ordenacao estavel: empate mantem a ordem fixa dos canais.
  rows.sort((a, b) => b.count - a.count);
  const max = rows[0]?.count ?? 0;
  return rows.map((row) => ({ ...row, share: max > 0 ? row.count / max : 0 }));
}

export type ShiftPaymentKey = "pix" | "credit" | "debit" | "cash";

/**
 * Metodos equivalentes somados numa linha so. CARD_ONLINE (cartao no link)
 * entra como credito. CHANNEL_PREPAID, VOUCHER, COURTESY e PENDING ficam de
 * fora: nao sao Pix, cartao nem dinheiro da casa.
 */
const PAYMENT_GROUPS: ReadonlyArray<{ key: ShiftPaymentKey; methods: PaymentMethod[] }> = [
  { key: "pix", methods: ["PIX_EXTERNAL", "PIX_ONLINE"] },
  { key: "credit", methods: ["CREDIT_MACHINE", "CARD_TERMINAL_CREDIT", "CARD_ONLINE"] },
  { key: "debit", methods: ["DEBIT_MACHINE", "CARD_TERMINAL_DEBIT"] },
  { key: "cash", methods: ["CASH"] },
];

/** Pix, Credito, Debito e Dinheiro, nessa ordem; linha zerada some. */
export function shiftPaymentRows(
  payments: Partial<PaymentMethodSummary> | null | undefined,
): Array<{ key: ShiftPaymentKey; amountCents: number }> {
  if (!payments) return [];
  return PAYMENT_GROUPS.map(({ key, methods }) => ({
    key,
    amountCents: methods.reduce((sum, method) => {
      const value = Number(payments[method]?.amountCents ?? 0);
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0),
  })).filter((row) => row.amountCents !== 0);
}

/** Vendas / pedidos validos (sem os cancelados); null quando o divisor e zero. */
export function shiftAverageTicketCents(totals: {
  salesCents: number;
  ordersCount: number;
  cancelledOrdersCount: number;
}): number | null {
  const valid = totals.ordersCount - totals.cancelledOrdersCount;
  if (!(valid > 0)) return null;
  return Math.round(totals.salesCents / valid);
}
