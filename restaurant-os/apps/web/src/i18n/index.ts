import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { createLocaleRegistry } from "./locale-registry.js";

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
  "centralPrint",
  "integrations",
  "brain",
  "marketing",
  // Production-only text follows all KDS entry points; shared table labels stay in core.
  "kds",
  "overview",
  // Route-only account/operations copy; shared payment and bell labels remain in core.
  "billing",
  "alerts",
  "platform",
  "reports",
  "waiter",
  /*
   * "settings" saiu do núcleo em 26/08/2026 porque o núcleo tinha acabado.
   *
   * O chunk base chegou a menos de 1 KiB do limite que o gate de bundle impõe
   * a uma rota lazy, o que significa que a próxima tela nova do produto
   * reprovaria o gate qualquer que ela fosse — e havia cinco esperando na fila.
   * `settings` era o maior namespace restante no núcleo e o único grande cujo
   * consumo é inteiramente local a uma rota: nenhum `t("settings.…")` existe
   * fora de `components/settings/`. O que atravessa aquela fronteira é
   * `settings.view` / `settings.manage`, que são nomes de PERMISSÃO.
   */
  "settings",
  "storefrontV5",
  /*
   * "signup" nasceu como parte, e não passou pelo núcleo nem por um dia.
   *
   * O funil público de cadastro é a única tela do produto que uma pessoa vê
   * ANTES de ser cliente. Se o texto dela morasse no núcleo, cada boot de cada
   * operador pagaria ~1,6 KiB gzip (os dois idiomas) por linhas que só fazem
   * sentido para quem ainda não tem conta — no chunk que já é o mais perto do
   * teto de 70 KiB e que decide se a PRÓXIMA tela do produto cabe. Atrás da
   * fronteira lazy de `/signup` o custo fica com quem abre a porta.
   */
  "signup",
  "authV5",
  /*
   * "cash" e "customers" sairam do nucleo em 03/09/2026, e "admin" foi para a
   * parte "settings" (AdminCenter e importado por SettingsCenter, atras da
   * mesma fronteira). O chunk base passou de 70 KiB gzip (71,12) quando #190
   * levou os 73 textos JSX crus para o catalogo; os tres namespaces eram os
   * maiores que so UMA rota le, ~10,7 KiB gzip somados.
   */
  "cash",
  "customers",
  "reservations",
  "menu",
  "inventory",
  "onboarding",
  "salonStudio",
  /*
   * "delivery" saiu do nucleo em 27/09/2026, mas so em parte: os ramos que so
   * a Central de Rotas le. `delivery.address`, `.location` e `.new` ficam no
   * nucleo porque Configuracoes e Pedidos montam componentes de
   * `components/delivery/` que os leem; `.status` e pequeno e generico. O gate
   * de script por rota marcava settings 399,32 / delivery 398,54 KiB sob o
   * teto de 400 — a proxima chave de qualquer tela reprovaria Configuracoes.
   */
  "delivery",
  /*
   * "ifoodDriver" e o texto do painel "Entregador iFood", que ja era um chunk
   * proprio dentro da Central (27/09/2026). Na parte `delivery` ele custava
   * ~2,5 KiB a toda abertura de `/app/delivery` e deixava a rota 0,86 KiB
   * acima do teto; agora chega com o modal. Fica em `delivery` so o que a
   * fila desenha antes do toque (`ifoodDriver.pill`, `.rowCta`).
   */
  "ifoodDriver",
  /*
   * "sinapse" e o texto do cartao "A Sinapse sugere" da doca (28/09/2026,
   * Entregas V3 8.2). O cartao ja era um chunk proprio, e agora a doca so o
   * monta em ASSIST; na parte `delivery` o texto viajava com toda abertura
   * de `/app/delivery`, inclusive nas filiais em OBSERVE, que nunca o veem.
   */
  "sinapse",
  /*
   * "sinapseConfig" e o painel "Sinapse Chegada" das Configuracoes (8.3),
   * buscado por `import()` quando a aba abre. Parte propria, e nao a
   * `sinapse` do cartao da doca: quem abre a doca nao baixa o painel, e quem
   * abre o painel nao baixa o cartao.
   */
  "sinapseConfig",
  /*
   * "sinapseDispatch" e o painel "Despachar esta corrida" do cartao da
   * Sinapse (Entregas V3 8.7), buscado por `import()` so no toque. Parte
   * propria, e nao a `sinapse` do cartao: quem so ve a sugestao nao baixa o
   * texto da confirmacao.
   */
  "sinapseDispatch",
  /*
   * "sinapseOutcome" e a secao Resultados do painel da Sinapse nas
   * Configuracoes (Entregas V3 8.8), buscada por `import()` so no toque em
   * "Ver os resultados". Parte propria: quem abre o painel nao baixa o texto
   * dos resultados.
   */
  "sinapseOutcome",
  /*
   * "deliveryOnDemand" e o texto dos dois paineis da Central que so existem
   * sob demanda (Entregas V3, 5.6): o ensaio de rota, que abre com um
   * endereco escolhido na busca, e a recusa do despacho pela corrida anterior,
   * que so existe depois de um 409. Chega com o chunk de cada um; uma parte
   * so para os dois, porque cada parte custa um carregador AQUI, no chunk de
   * entrada que toda rota baixa.
   */
  "deliveryOnDemand",
  /* "brands": o seletor de marcas e o assistente; so quem tem marca baixa. */
  "brands",
  /*
   * "runReceipt" (Entregas V3 6.3/6.4): o recibo canonico da corrida e o
   * historico de corridas. Chega com o chunk do inspetor da Central e com o
   * painel do Caixa — as DUAS rotas o desenham, e o Caixa nao carrega a parte
   * `delivery`, entao estados, motivos e formas de pagamento moram aqui.
   */
  "runReceipt",
  /*
   * "deliveryRun" (Entregas V3 5.6): o replanejamento da corrida — o chip e o
   * "Revisar a corrida" do cartao, a linha "Rota publicada · recebida no
   * celular" e o painel da previa. Chega com o cartao de corrida e com o
   * inspetor, que ja sao chunks sob demanda; nada disso viaja na abertura de
   * `/app/delivery`.
   */
  "deliveryRun",
  /*
   * "deliveryIncident" (Entregas V3 4.8): as ocorrencias da entrega na
   * Central — os chips e as linhas do Recolher no cartao de corrida, o que o
   * inspetor mostra em cada parada e o painel da ocorrencia (lista, detalhe,
   * instrucao, resolver). Chega com esses chunks sob demanda; a pilula da
   * doca, que e da rota, fica na parte `delivery`.
   */
  "deliveryIncident",
  /*
   * "tableOperation" (09/10/2026): `tableOp` e `pad`, o texto do modal da
   * mesa. So `components/table-action/` le esses ramos, e o modal so existe
   * atras de `loadTableOperation` (OperationalDashboard), que traz a parte
   * junto. No nucleo eles custavam ~3,1 KiB comprimidos a TODA rota do painel
   * — e Entregas estava a 91 B do teto de script por rota. `tableOps` (o
   * painel de pagamento da mesa) fica no nucleo: o contrato da cortesia
   * (`waiter-authority-honesty-contract`) prende as frases dele la.
   */
  "tableOperation",
  /*
   * A nota fiscal (passo F1) NAO e uma parte daqui, de proposito: cada parte
   * paga os dois carregadores no fecho de entrada, e a entrada estava no teto
   * (16/10/2026). O texto dela chega pelo proprio chunk sob demanda —
   * `components/settings/fiscal/fiscal-locale.ts`. So o nome da aba fica na
   * parte `settings`.
   */
] as const;
export type LocalePart = (typeof LOCALE_PARTS)[number];

const partLoaders: Record<
  SupportedLocale,
  Record<LocalePart, () => Promise<{ default: Record<string, unknown> }>>
> = {
  "pt-BR": {
    centralPrint: () => import("./locales/parts/pt-BR.centralPrint"),
    integrations: () => import("./locales/parts/pt-BR.integrations"),
    brain: () => import("./locales/parts/pt-BR.brain"),
    marketing: () => import("./locales/parts/pt-BR.marketing"),
    kds: () => import("./locales/parts/pt-BR.kds"),
    overview: () => import("./locales/parts/pt-BR.overview"),
    billing: () => import("./locales/parts/pt-BR.billing"),
    alerts: () => import("./locales/parts/pt-BR.alerts"),
    platform: () => import("./locales/parts/pt-BR.platform"),
    reports: () => import("./locales/parts/pt-BR.reports"),
    waiter: () => import("./locales/parts/pt-BR.waiter"),
    settings: () => import("./locales/parts/pt-BR.settings"),
    storefrontV5: () => import("./locales/parts/pt-BR.storefrontV5"),
    signup: () => import("./locales/parts/pt-BR.signup"),
    authV5: () => import("./locales/parts/pt-BR.authV5"),
    cash: () => import("./locales/parts/pt-BR.cash"),
    customers: () => import("./locales/parts/pt-BR.customers"),
    reservations: () => import("./locales/parts/pt-BR.reservations"),
    menu: () => import("./locales/parts/pt-BR.menu"),
    inventory: () => import("./locales/parts/pt-BR.inventory"),
    onboarding: () => import("./locales/parts/pt-BR.onboarding"),
    salonStudio: () => import("./locales/parts/pt-BR.salonStudio"),
    delivery: () => import("./locales/parts/pt-BR.delivery"),
    ifoodDriver: () => import("./locales/parts/pt-BR.ifoodDriver"),
    sinapse: () => import("./locales/parts/pt-BR.sinapse"),
    sinapseConfig: () => import("./locales/parts/pt-BR.sinapseConfig"),
    sinapseDispatch: () => import("./locales/parts/pt-BR.sinapseDispatch"),
    sinapseOutcome: () => import("./locales/parts/pt-BR.sinapseOutcome"),
    deliveryOnDemand: () => import("./locales/parts/pt-BR.deliveryOnDemand"),
    brands: () => import("./locales/parts/pt-BR.brands"),
    runReceipt: () => import("./locales/parts/pt-BR.runReceipt"),
    deliveryRun: () => import("./locales/parts/pt-BR.deliveryRun"),
    deliveryIncident: () => import("./locales/parts/pt-BR.deliveryIncident"),
    tableOperation: () => import("./locales/parts/pt-BR.tableOperation"),
  },
  "en-US": {
    centralPrint: () => import("./locales/parts/en-US.centralPrint"),
    integrations: () => import("./locales/parts/en-US.integrations"),
    brain: () => import("./locales/parts/en-US.brain"),
    marketing: () => import("./locales/parts/en-US.marketing"),
    kds: () => import("./locales/parts/en-US.kds"),
    overview: () => import("./locales/parts/en-US.overview"),
    billing: () => import("./locales/parts/en-US.billing"),
    alerts: () => import("./locales/parts/en-US.alerts"),
    platform: () => import("./locales/parts/en-US.platform"),
    reports: () => import("./locales/parts/en-US.reports"),
    waiter: () => import("./locales/parts/en-US.waiter"),
    settings: () => import("./locales/parts/en-US.settings"),
    storefrontV5: () => import("./locales/parts/en-US.storefrontV5"),
    signup: () => import("./locales/parts/en-US.signup"),
    authV5: () => import("./locales/parts/en-US.authV5"),
    cash: () => import("./locales/parts/en-US.cash"),
    customers: () => import("./locales/parts/en-US.customers"),
    reservations: () => import("./locales/parts/en-US.reservations"),
    menu: () => import("./locales/parts/en-US.menu"),
    inventory: () => import("./locales/parts/en-US.inventory"),
    onboarding: () => import("./locales/parts/en-US.onboarding"),
    salonStudio: () => import("./locales/parts/en-US.salonStudio"),
    delivery: () => import("./locales/parts/en-US.delivery"),
    ifoodDriver: () => import("./locales/parts/en-US.ifoodDriver"),
    sinapse: () => import("./locales/parts/en-US.sinapse"),
    sinapseConfig: () => import("./locales/parts/en-US.sinapseConfig"),
    sinapseDispatch: () => import("./locales/parts/en-US.sinapseDispatch"),
    sinapseOutcome: () => import("./locales/parts/en-US.sinapseOutcome"),
    deliveryOnDemand: () => import("./locales/parts/en-US.deliveryOnDemand"),
    brands: () => import("./locales/parts/en-US.brands"),
    runReceipt: () => import("./locales/parts/en-US.runReceipt"),
    deliveryRun: () => import("./locales/parts/en-US.deliveryRun"),
    deliveryIncident: () => import("./locales/parts/en-US.deliveryIncident"),
    tableOperation: () => import("./locales/parts/en-US.tableOperation"),
  },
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

function activeLocale(): SupportedLocale {
  return isSupportedLocale(i18n.language) ? i18n.language : "pt-BR";
}

/**
 * Quem decide O QUE carregar por (idioma, parte) é o registro — testado em
 * `apps/web/src/lib/locale-registry.test.mjs`, sem navegador e sem i18next.
 * Aqui ficam apenas os carregadores concretos e a aplicação no catálogo.
 *
 * A coordenação mora lá porque a regra é sutil e foi paga com um defeito real:
 * o app SOBE em pt-BR e troca para o idioma da filial de forma assíncrona,
 * enquanto as partes lazy chegam junto com as rotas. Decidir o recarregamento
 * pelo que já estava CARREGADO deixava a parte em voo de fora — e a tela ficava
 * presa misturada (núcleo em inglês, `waiter` em português). Ver o cabeçalho de
 * `locale-registry.js`.
 */
const registry = createLocaleRegistry({
  loadBundle: (locale, part) =>
    part === null
      ? localeLoaders[locale as SupportedLocale]()
      : partLoaders[locale as SupportedLocale][part as LocalePart](),
  applyBundle: (locale, bundle) => {
    // deep + overwrite: as partes reencontram o núcleo na mesma árvore
    // 'translation', então nenhuma das 286 chamadas de useTranslation()
    // precisa saber que o catálogo é dividido.
    i18n.addResourceBundle(
      locale,
      "translation",
      (bundle as { default: Record<string, unknown> }).default,
      true,
      true,
    );
  },
  activeLocale,
});

export async function ensureLocaleResources(
  locale: SupportedLocale,
): Promise<void> {
  await registry.ensureCore(locale);
}

/** Carrega uma parte no idioma ativo. Idempotente e seguro em paralelo. */
export async function ensureLocalePart(part: LocalePart): Promise<void> {
  await registry.ensurePart(part);
}

/** Carrega o catálogo do idioma e só então troca — sem frame de chaves cruas. */
export async function setAppLanguage(locale: string): Promise<void> {
  if (!isSupportedLocale(locale)) {
    await i18n.changeLanguage(locale);
    return;
  }
  try {
    // Núcleo e TODAS as partes já pedidas — inclusive as que ainda estão
    // chegando — precisam existir no idioma novo ANTES da troca: uma tela
    // montada continua montada, e sem isso ela ficaria no idioma anterior.
    await registry.prepareLocale(locale);
    await i18n.changeLanguage(locale);
  } finally {
    // Só AGORA o idioma ativo é o novo. Enquanto as duas linhas acima rodam,
    // `i18n.language` ainda é o antigo, e uma rota lazy aberta nesse intervalo
    // se registraria só no idioma velho — a mesma tela presa misturada, pela
    // outra ponta da janela. `commitLocale` é o que fecha essa ponta, e vai no
    // `finally` porque uma troca que FALHA no meio não pode deixar o registro
    // apontando para um destino que nunca chegou.
    registry.commitLocale(locale);
  }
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
  parts: LocalePart | readonly LocalePart[],
  load: () => Promise<T>,
): () => Promise<T> {
  // Uma rota pode ler mais de uma parte (o Caixa le `reports` e `cash`).
  const lista: readonly LocalePart[] =
    typeof parts === "string" ? [parts] : parts;
  return () =>
    Promise.all([load(), ...lista.map((part) => ensureLocalePart(part))]).then(
      ([m]) => m,
    );
}

export default i18n;
