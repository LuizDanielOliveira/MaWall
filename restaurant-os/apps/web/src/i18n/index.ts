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
 *
 * O catálogo inteiro pesava mais que o orçamento de uma rota lazy sozinho, e
 * todo mundo pagava por ele no boot — inclusive quem nunca abre integrações,
 * a Sinapse ou o console da plataforma. Por isso ele é NÚCLEO + PARTES: cada
 * parte vive atrás de exatamente uma fronteira lazy e é carregada junto com o
 * chunk daquela rota (ver `withLocalePart`), então quem não abre a tela nunca
 * baixa aquele texto — e quem abre nunca vê chave crua, porque o React só
 * monta a rota depois que as duas promessas resolvem.
 */
const localeLoaders: Record<
  SupportedLocale,
  () => Promise<{ default: Record<string, unknown> }>
> = {
  "pt-BR": () => import("./locales/pt-BR"),
  "en-US": () => import("./locales/en-US"),
};

export const LOCALE_PARTS = [
  "integrations",
  "brain",
  "platform",
  "reports",
  "waiter",
] as const;
export type LocalePart = (typeof LOCALE_PARTS)[number];

const partLoaders: Record<
  SupportedLocale,
  Record<LocalePart, () => Promise<{ default: Record<string, unknown> }>>
> = {
  "pt-BR": {
    integrations: () => import("./locales/parts/pt-BR.integrations"),
    brain: () => import("./locales/parts/pt-BR.brain"),
    platform: () => import("./locales/parts/pt-BR.platform"),
    reports: () => import("./locales/parts/pt-BR.reports"),
    waiter: () => import("./locales/parts/pt-BR.waiter"),
  },
  "en-US": {
    integrations: () => import("./locales/parts/en-US.integrations"),
    brain: () => import("./locales/parts/en-US.brain"),
    platform: () => import("./locales/parts/en-US.platform"),
    reports: () => import("./locales/parts/en-US.reports"),
    waiter: () => import("./locales/parts/en-US.waiter"),
  },
};

/**
 * O que já está registrado, por (idioma, parte). Precisa ser por idioma: ao
 * trocar de idioma as partes já abertas têm de ser recarregadas no novo, senão
 * a tela aberta volta para o texto do idioma anterior (ou para a chave crua).
 */
const loaded = new Set<string>();
const inFlight = new Map<string, Promise<void>>();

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

function activeLocale(): SupportedLocale {
  return isSupportedLocale(i18n.language) ? i18n.language : "pt-BR";
}

/**
 * Registra um bundle uma única vez por (idioma, chave), deduplicando chamadas
 * simultâneas — duas rotas irmãs podem pedir a mesma parte no mesmo frame.
 */
function register(
  key: string,
  load: () => Promise<{ default: Record<string, unknown> }>,
  locale: SupportedLocale,
): Promise<void> {
  if (loaded.has(key)) return Promise.resolve();
  const pending = inFlight.get(key);
  if (pending) return pending;
  const promise = load()
    .then((bundle) => {
      // deep + overwrite: as partes reencontram o núcleo na mesma árvore
      // 'translation', então nenhuma das 286 chamadas de useTranslation()
      // precisa saber que o catálogo é dividido.
      i18n.addResourceBundle(locale, "translation", bundle.default, true, true);
      loaded.add(key);
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, promise);
  return promise;
}

export async function ensureLocaleResources(
  locale: SupportedLocale,
): Promise<void> {
  await register(`${locale}:core`, localeLoaders[locale], locale);
}

/** Carrega uma parte no idioma ativo. Idempotente e seguro em paralelo. */
export async function ensureLocalePart(part: LocalePart): Promise<void> {
  const locale = activeLocale();
  await register(`${locale}:${part}`, partLoaders[locale][part], locale);
}

/** Carrega o catálogo do idioma e só então troca — sem frame de chaves cruas. */
export async function setAppLanguage(locale: string): Promise<void> {
  if (isSupportedLocale(locale)) {
    // As partes já abertas precisam existir no idioma novo ANTES da troca:
    // uma tela montada continua montada, e sem isso ela voltaria para a chave.
    const openParts = LOCALE_PARTS.filter((part) =>
      loaded.has(`${activeLocale()}:${part}`),
    );
    await ensureLocaleResources(locale);
    await Promise.all(
      openParts.map((part) =>
        register(`${locale}:${part}`, partLoaders[locale][part], locale),
      ),
    );
  }
  await i18n.changeLanguage(locale);
}

/** Boot: registra o catálogo base antes do primeiro render (main.tsx aguarda). */
export async function initI18n(): Promise<void> {
  await ensureLocaleResources("pt-BR");
}

/**
 * Envolve o loader de uma rota lazy para que o texto dela chegue junto com o
 * código. O React só resolve o `lazy` quando as duas promessas terminam, então
 * a tela nunca renderiza um frame com chave crua — o que, além de feio, é
 * falha estrutural no gate de navegador (ele mede h1 e volume de texto).
 */
export function withLocalePart<T>(
  part: LocalePart,
  load: () => Promise<T>,
): () => Promise<T> {
  return () => Promise.all([load(), ensureLocalePart(part)]).then(([m]) => m);
}

export default i18n;
