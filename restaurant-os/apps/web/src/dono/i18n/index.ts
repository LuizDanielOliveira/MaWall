/**
 * I18N DO APP DO DONO (`I18nApi`).
 *
 * Nao e o i18next do painel: cada area guarda os proprios textos
 * (`texts.pt-BR.ts` estatico, dentro do pacote de entrada, e `texts.en-US.ts`
 * com as MESMAS chaves, buscado so quando a loja fala ingles) e cria o seu `t`
 * com `defineTexts`. Chave inexistente quebra o typecheck.
 *
 * Os formatadores usam `Intl` em CACHE por chave (idioma, moeda, fuso): criar
 * um `Intl.*` por chamada, em laco, era um dos custos medidos na v1.
 * Tudo no fuso e na moeda da regiao da loja (`setRegion`, vinda do
 * bootstrap), guardada no aparelho para a proxima abertura ja formatar certo.
 */
import type { I18nApi, Iso, OwnerBootstrap, TextVars } from "../contract";
import ptTexts from "./texts.pt-BR";

type Region = OwnerBootstrap["region"];
type Language = "pt-BR" | "en-US";

const REGION_KEY = "dono:region";
const DEFAULT_REGION: Region = {
  timeZone: "America/Sao_Paulo",
  currency: "BRL",
  locale: "pt-BR",
};

function readStoredRegion(): Region {
  try {
    const raw = JSON.parse(window.localStorage.getItem(REGION_KEY) ?? "null") as Partial<Region> | null;
    if (
      raw &&
      typeof raw.timeZone === "string" &&
      typeof raw.currency === "string" &&
      typeof raw.locale === "string"
    ) {
      return { timeZone: raw.timeZone, currency: raw.currency, locale: raw.locale };
    }
  } catch {
    /* Sem copia valida: a regiao padrao da casa. */
  }
  return DEFAULT_REGION;
}

function languageOf(locale: string): Language {
  return /^en\b/i.test(locale) ? "en-US" : "pt-BR";
}

let region: Region = typeof window === "undefined" ? DEFAULT_REGION : readStoredRegion();
let language: Language = languageOf(region.locale);

/* ------------------------------------------------------------- textos */

type Catalog = {
  pt: Record<string, string>;
  en: () => Promise<{ default: Record<string, string> }>;
  loaded: Record<string, string> | null;
  loading: Promise<void> | null;
};

const catalogs: Catalog[] = [];
const languageListeners = new Set<() => void>();

function loadEnglish(catalog: Catalog): Promise<void> {
  if (catalog.loaded) return Promise.resolve();
  if (!catalog.loading) {
    catalog.loading = catalog
      .en()
      .then((module) => {
        catalog.loaded = module.default;
      })
      .catch(() => {
        // Sem o pedaco em ingles (rede), o texto segue em portugues.
        catalog.loading = null;
      });
  }
  return catalog.loading;
}

/** Ouvinte de troca de idioma (o catalogo ingles chegou). */
export function onLanguageChange(listener: () => void): () => void {
  languageListeners.add(listener);
  return () => {
    languageListeners.delete(listener);
  };
}

function announceLanguage(): void {
  for (const listener of [...languageListeners]) listener();
}

/**
 * Promessa de "textos prontos no idioma da loja": em pt-BR resolve na hora;
 * em ingles espera os catalogos registrados ate aqui (a entrada usa antes do
 * primeiro render, para nao pintar portugues e trocar no quadro seguinte).
 */
export function textsReady(): Promise<void> {
  if (language === "pt-BR") return Promise.resolve();
  return Promise.all(catalogs.map(loadEnglish)).then(() => undefined);
}

const PLACEHOLDER = /\{(\w+)\}/g;

function interpolate(template: string, vars?: TextVars): string {
  if (!vars) return template;
  return template.replace(PLACEHOLDER, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/* ------------------------------------------------------- formatadores */

const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.PluralRules>();

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.PluralRules>(
  key: string,
  create: () => T,
): T {
  let formatter = formatters.get(key) as T | undefined;
  if (!formatter) {
    formatter = create();
    formatters.set(key, formatter);
  }
  return formatter;
}

function currencyFormat(): Intl.NumberFormat {
  const { locale, currency } = region;
  return cached(`money|${locale}|${currency}`, () =>
    new Intl.NumberFormat(locale, { style: "currency", currency }),
  );
}

function countFormat(): Intl.NumberFormat {
  return cached(`count|${region.locale}`, () => new Intl.NumberFormat(region.locale));
}

function clockFormat(): Intl.DateTimeFormat {
  const { locale, timeZone } = region;
  return cached(`clock|${locale}|${timeZone}`, () =>
    new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    }),
  );
}

/** AAAA-MM-DD no fuso da loja (en-CA escreve exatamente nesse formato). */
function dayKeyFormat(): Intl.DateTimeFormat {
  return cached(`day|${region.timeZone}`, () =>
    new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: region.timeZone,
    }),
  );
}

function weekdayFormat(): Intl.DateTimeFormat {
  const { locale, timeZone } = region;
  return cached(`weekday|${locale}|${timeZone}`, () =>
    new Intl.DateTimeFormat(locale, { weekday: "long", timeZone }),
  );
}

function shortDateFormat(): Intl.DateTimeFormat {
  const { locale, timeZone } = region;
  return cached(`short|${locale}|${timeZone}`, () =>
    new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", timeZone }),
  );
}

function pluralRules(): Intl.PluralRules {
  return cached(`plural|${region.locale}`, () => new Intl.PluralRules(region.locale));
}

/** Numero de dias corridos (no fuso da loja) entre `iso` e agora. */
function dayDistance(date: Date, now: number): number {
  const format = dayKeyFormat();
  const toUtc = (value: Date) => {
    const [year, month, day] = format.format(value).split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((toUtc(new Date(now)) - toUtc(date)) / 86_400_000);
}

function parseIso(iso: Iso): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

const own = defineTextsImpl(ptTexts, () => import("./texts.en-US"));

function defineTextsImpl<T extends Record<string, string>>(
  pt: T,
  en: () => Promise<{ default: T }>,
): (key: keyof T & string, vars?: TextVars) => string {
  const catalog: Catalog = { pt, en, loaded: null, loading: null };
  catalogs.push(catalog);
  if (language === "en-US") void loadEnglish(catalog).then(announceLanguage);
  return (key, vars) => {
    const source = language === "en-US" && catalog.loaded ? catalog.loaded : pt;
    return interpolate(source[key] ?? pt[key] ?? key, vars);
  };
}

/** Categoria de plural da regiao ("one", "other"...), com regra em cache. */
export function pluralCategory(count: number): Intl.LDMLPluralRule {
  return pluralRules().select(count);
}

export const i18n: I18nApi = {
  defineTexts: defineTextsImpl,

  setRegion(next) {
    if (
      next.timeZone === region.timeZone &&
      next.currency === region.currency &&
      next.locale === region.locale
    ) {
      return;
    }
    // Fuso invalido nao pode derrubar a tela: valida antes de trocar.
    try {
      new Intl.DateTimeFormat(next.locale, { timeZone: next.timeZone });
      new Intl.NumberFormat(next.locale, { style: "currency", currency: next.currency });
    } catch {
      return;
    }
    region = { timeZone: next.timeZone, currency: next.currency, locale: next.locale };
    try {
      window.localStorage.setItem(REGION_KEY, JSON.stringify(region));
    } catch {
      /* Sem armazenamento: so a proxima abertura formata com o padrao. */
    }
    const nextLanguage = languageOf(region.locale);
    if (nextLanguage !== language) {
      language = nextLanguage;
      if (language === "en-US") void textsReady().then(announceLanguage);
      else announceLanguage();
    }
  },

  money(cents) {
    return currencyFormat().format(cents / 100);
  },

  moneyParts(cents) {
    let symbol = "";
    let whole = "";
    let fraction = "";
    for (const part of currencyFormat().formatToParts(cents / 100)) {
      if (part.type === "currency") symbol = part.value;
      else if (part.type === "integer" || part.type === "group" || part.type === "minusSign") {
        whole += part.value;
      } else if (part.type === "fraction") fraction = part.value;
    }
    return { symbol, whole, cents: fraction };
  },

  count(value) {
    return countFormat().format(value);
  },

  clock(iso) {
    const date = parseIso(iso);
    return date ? clockFormat().format(date) : "";
  },

  dayLabel(iso) {
    const date = parseIso(iso);
    if (!date) return "";
    const distance = dayDistance(date, Date.now());
    if (distance === 0) return own("today");
    if (distance === 1) return own("yesterday");
    if (distance > 1 && distance < 7) {
      // "sexta-feira" vira "sexta": o dono fala assim, e cabe na linha.
      return weekdayFormat().format(date).replace(/-feira$/, "");
    }
    return shortDateFormat().format(date);
  },

  ago(iso, now = Date.now()) {
    const date = parseIso(iso);
    if (!date) return "";
    const minutes = Math.floor((now - date.getTime()) / 60_000);
    if (minutes < 1) return own("now");
    if (minutes < 60) return own("agoMinutes", { n: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return own("agoHours", { n: hours });
    return own("agoDays", { n: Math.floor(hours / 24) });
  },
};

export const { defineTexts, setRegion, money, moneyParts, count, clock, dayLabel, ago } = i18n;

/** Regiao em uso (para quem precisa do fuso cru, ex.: rotulos de grafico). */
export function currentRegion(): Region {
  return region;
}
