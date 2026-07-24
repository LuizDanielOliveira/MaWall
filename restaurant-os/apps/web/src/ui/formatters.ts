/* ==========================================================================
 * Formatadores canonicos do RestaurantOS Design System.
 * Fonte UNICA de formatacao — dinheiro, datas, duracao, percentual, etc.
 * Outros modulos (billing/cash/documents utils) delegam para ca.
 *
 * A formatacao e REGIONALIZADA: moeda, locale e fuso vem das Configuracoes
 * da filial (Configuracoes → Geral) via `configureFormatting()`, chamado pelo
 * SettingsProvider. Como todo o app passa por estas funcoes, trocar a moeda
 * ou o locale nas Configuracoes reflete instantaneamente em todas as telas.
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

// Cache de Intl.NumberFormat por moeda (reconstruido quando o locale muda).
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
 * Define a regionalizacao ativa (moeda/locale/fuso) usada por todos os
 * formatadores. Idempotente: se nada mudar, nao faz nada (barato chamar a cada
 * render). Chamado pelo SettingsProvider a partir das Configuracoes da filial.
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
  // Locale mudou → invalida os caches de formatadores.
  currencyFormatters = new Map();
  relativeTimeFormatter = null;
}

let relativeTimeFormatter: Intl.RelativeTimeFormat | null = null;

function rtf(): Intl.RelativeTimeFormat {
  if (!relativeTimeFormatter) {
    relativeTimeFormatter = new Intl.RelativeTimeFormat(active.locale, {
      numeric: "auto",
      style: "narrow",
    });
  }
  return relativeTimeFormatter;
}

/** Regionalizacao ativa (somente leitura) — util para defaults de UI. */
export function getActiveFormatting(): Readonly<FormattingConfig> {
  return active;
}

/** Valor monetario a partir de centavos. Usa a moeda ativa por padrao. */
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
      /* moeda invalida → cai no formatador padrao abaixo */
    }
  }
  return currencyFormatter(cur).format((cents ?? 0) / 100);
}

/** Alias historico. */
export const formatMoney = formatCurrency;

/** Converte texto digitado (R$, virgula) em centavos. */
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

/** HH:MM:SS na regionalizacao da filial — para carimbos de sincronizacao. */
export function formatTimeWithSeconds(
  value?: string | number | null,
  timeZone?: string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  try {
    return new Date(value).toLocaleTimeString(active.locale, {
      timeZone: timeZone ?? active.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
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
 * Duracao compacta para timers (mesa ocupada, etc.): "45min", "2h05".
 */
export function formatElapsed(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}min`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/**
 * Duracao humanizada e COM TETO para "tempo atras" — evita rotulos absurdos.
 * Locale-aware via Intl.RelativeTimeFormat — segue o locale configurado da
 * filial, sem arquivo de traducao.
 */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return rtf().format(0, "minute");
  if (m < 60) return rtf().format(-m, "minute");
  const hours = Math.floor(m / 60);
  if (hours < 24) return rtf().format(-hours, "hour");
  const days = Math.floor(hours / 24);
  return rtf().format(-days, "day");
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
