import i18n from "i18next";
import { initReactI18next } from "react-i18next";

export const SUPPORTED_LOCALES = ["pt-BR", "en-US"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/**
 * i18n da UI. O idioma segue o locale da filial (Configurações → Geral): o
 * SettingsProvider chama setAppLanguage(settings.locale). Base = pt-BR.
 *
 * Os catálogos NÃO entram no bundle de entrada: cada idioma é um chunk async
 * (orçamento de entry JS). main.tsx aguarda initI18n() registrar o catálogo
 * base antes do primeiro render, então nenhum componente vê chave crua.
 */
const localeLoaders: Record<
  SupportedLocale,
  () => Promise<{ default: Record<string, unknown> }>
> = {
  "pt-BR": () => import("./locales/pt-BR"),
  "en-US": () => import("./locales/en-US"),
};

void i18n.use(initReactI18next).init({
  resources: {},
  partialBundledLanguages: true,
  lng: "pt-BR",
  fallbackLng: "pt-BR",
  interpolation: { escapeValue: false },
  returnNull: false,
});

function isSupportedLocale(locale: string): locale is SupportedLocale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(locale);
}

export async function ensureLocaleResources(
  locale: SupportedLocale,
): Promise<void> {
  if (i18n.hasResourceBundle(locale, "translation")) return;
  const bundle = await localeLoaders[locale]();
  i18n.addResourceBundle(locale, "translation", bundle.default, true, true);
}

/** Carrega o catálogo do idioma e só então troca — sem frame de chaves cruas. */
export async function setAppLanguage(locale: string): Promise<void> {
  if (isSupportedLocale(locale)) {
    await ensureLocaleResources(locale);
  }
  await i18n.changeLanguage(locale);
}

/** Boot: registra o catálogo base antes do primeiro render (main.tsx aguarda). */
export async function initI18n(): Promise<void> {
  await ensureLocaleResources("pt-BR");
}

export default i18n;
