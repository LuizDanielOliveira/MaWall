/* ==========================================================================
 * Formatadores canônicos do RestaurantOS Design System.
 * Fonte ÚNICA de formatação — dinheiro, datas, duração, percentual, etc.
 * Outros módulos (billing/cash/documents utils) delegam para cá.
 * ======================================================================== */

const BRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/** Valor monetário a partir de centavos. */
export function formatCurrency(cents: number, currency = "BRL"): string {
  if (currency === "BRL") return BRL.format((cents ?? 0) / 100);
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(
      (cents ?? 0) / 100,
    );
  } catch {
    return `${((cents ?? 0) / 100).toFixed(2)}`;
  }
}

/** Alias histórico. */
export const formatMoney = formatCurrency;

/** Converte texto digitado (R$, vírgula) em centavos. */
export function parseMoneyToCents(value: string): number {
  const cleaned = value.replace(/[^\d,.-]/g, "");
  const normalized = cleaned.includes(",")
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

export function formatDate(value?: string | null, timeZone?: string): string {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleDateString("pt-BR", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export function formatDateTime(value?: string | null, timeZone?: string): string {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString("pt-BR", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

/** Minutos decorridos desde um timestamp (nunca negativo). */
export function minutesSince(value?: string | null): number {
  if (!value) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000));
}

/**
 * Duração compacta para timers (mesa ocupada, etc.): "45min", "2h05".
 */
export function formatElapsed(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}min`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/**
 * Duração humanizada e COM TETO para "tempo atrás" — evita "há 9770 min".
 * Ex.: "agora", "há 5 min", "há 3h", "há 6 dias".
 */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return "agora";
  if (m < 60) return `há ${m} min`;
  const hours = Math.floor(m / 60);
  if (hours < 24) return `há ${hours}h`;
  const days = Math.floor(hours / 24);
  return `há ${days} ${days === 1 ? "dia" : "dias"}`;
}

/** Igual ao acima, a partir de um timestamp ISO. */
export function formatAge(value?: string | null): string {
  if (!value) return "—";
  return formatDuration(minutesSince(value));
}

export function formatPercent(value: number, digits = 1): string {
  return `${(value ?? 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  })}%`;
}

export function formatQuantity(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : (value ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}
