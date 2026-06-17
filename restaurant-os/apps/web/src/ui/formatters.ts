/* ==========================================================================
 * Formatadores canônicos do RestaurantOS Design System.
 * Fonte ÚNICA de formatação — dinheiro, datas, duração, percentual, etc.
 * Outros módulos (billing/cash/documents utils) delegam para cá.
 *
 * A formatação é REGIONALIZADA: moeda, locale e fuso vêm das Configurações
 * da filial (Configurações → Geral) via `configureFormatting()`, chamado pelo
 * SettingsProvider. Como todo o app passa por estas funções, trocar a moeda
 * ou o locale nas Configurações reflete instantaneamente em todas as telas.
 * ======================================================================== */

type FormattingConfig = {
  locale: string;
  currency: string;
  timeZone?: string;
};

const DEFAULT_CONFIG: FormattingConfig = {
  locale: "pt-BR",
  currency: "BRL",
  timeZone: undefined,
};

let active: FormattingConfig = { ...DEFAULT_CONFIG };

// Cache de Intl.NumberFormat por moeda (reconstruído quando o locale muda).
let currencyFormatters = new Map<string, Intl.NumberFormat>();

function currencyFormatter(currency: string): Intl.NumberFormat {
  let fmt = currencyFormatters.get(currency);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(active.locale, { style: "currency", currency });
    } catch {
      fmt = new Intl.NumberFormat(active.locale, {
        style: "currency",
        currency: "BRL",
      });
    }
    currencyFormatters.set(currency, fmt);
  }
  return fmt;
}

/**
 * Define a regionalização ativa (moeda/locale/fuso) usada por todos os
 * formatadores. Idempotente: se nada mudar, não faz nada (barato chamar a cada
 * render). Chamado pelo SettingsProvider a partir das Configurações da filial.
 */
export function configureFormatting(partial: Partial<FormattingConfig>): void {
  const next: FormattingConfig = {
    locale: partial.locale || DEFAULT_CONFIG.locale,
    currency: partial.currency || DEFAULT_CONFIG.currency,
    timeZone: partial.timeZone || undefined,
  };
  if (
    next.locale === active.locale &&
    next.currency === active.currency &&
    next.timeZone === active.timeZone
  ) {
    return;
  }
  active = next;
  // Locale mudou → invalida o cache de formatadores monetários.
  currencyFormatters = new Map();
}

/** Regionalização ativa (somente leitura) — útil para defaults de UI. */
export function getActiveFormatting(): Readonly<FormattingConfig> {
  return active;
}

/** Valor monetário a partir de centavos. Usa a moeda ativa por padrão. */
export function formatCurrency(
  cents: number,
  currency?: string,
  opts?: { maximumFractionDigits?: number },
): string {
  const cur = currency || active.currency;
  if (opts?.maximumFractionDigits != null) {
    try {
      return new Intl.NumberFormat(active.locale, {
        style: "currency",
        currency: cur,
        maximumFractionDigits: opts.maximumFractionDigits,
      }).format((cents ?? 0) / 100);
    } catch {
      /* moeda inválida → cai no formatador padrão abaixo */
    }
  }
  return currencyFormatter(cur).format((cents ?? 0) / 100);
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
    return new Date(value).toLocaleDateString(active.locale, {
      timeZone: timeZone ?? active.timeZone,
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
    return new Date(value).toLocaleString(active.locale, {
      timeZone: timeZone ?? active.timeZone,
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

export function formatTime(value?: string | null, timeZone?: string): string {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleTimeString(active.locale, {
      timeZone: timeZone ?? active.timeZone,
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
  return `${(value ?? 0).toLocaleString(active.locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  })}%`;
}

export function formatQuantity(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : (value ?? 0).toLocaleString(active.locale, { maximumFractionDigits: 3 });
}
