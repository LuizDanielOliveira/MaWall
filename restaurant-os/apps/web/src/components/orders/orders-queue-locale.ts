/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia (`i18n/index.ts`), entao registrar nela e o mesmo
 * que registrar no catalogo -- a tecnica de `features/tudo/tudo-locale.ts`.
 */
import i18n from "i18next";
import ptBR from "../../i18n/locales/parts/pt-BR.ordersQueue";
import enUS from "../../i18n/locales/parts/en-US.ordersQueue";

/**
 * O TEXTO DA SITUACAO NA LINHA DA FILA viaja DENTRO do chunk de Pedidos
 * (Onda 2, 11/11/2026).
 *
 * Uma parte em `LOCALE_PARTS` custaria carregador no fecho de ENTRADA, que
 * mora a centimos do teto. Aqui o import e estatico: quando a linha chega, o
 * texto ja chegou com ela. Os dois idiomas de uma vez.
 *
 * DIFERENTE da Tela de Tudo num ponto: a linha tambem e montada em teste e
 * por modulo carregado antes do catalogo iniciar. `addResourceBundle` antes do
 * `init` nao existe na instancia (medido: "is not a function" no i18next 26),
 * entao, sem catalogo ainda, o registro espera o `initialized` -- e nunca
 * derruba quem importou a linha.
 */
function register() {
  if (typeof i18n.addResourceBundle !== "function") return;
  i18n.addResourceBundle("pt-BR", "translation", ptBR, true, true);
  i18n.addResourceBundle("en-US", "translation", enUS, true, true);
}

if (i18n.isInitialized) register();
else if (typeof i18n.on === "function") i18n.on("initialized", register);

export const ORDERS_QUEUE_LOCALE_READY = true;

/**
 * O AVISO AO PARCEIRO COM O ARTIGO DELE (15/11/2026).
 *
 * O detalhe do pedido diz os textos de canal pelo `partnerTranslator`
 * (`lib/channel-origin.js`), que so troca o nome: num pedido da 99Food o
 * aviso saia com o artigo do iFood (masculino), e o dono quer sempre "a
 * 99Food" ("Avisando a 99Food", "99Food avisada"). As frases do pronto e da
 * saida para entrega ganham chave propria da 99Food na parte `ordersQueue`,
 * no mesmo caminho da chave do nucleo debaixo de `orders.ninetyNineFood`
 * (`orders.channelReady.done` -> `orders.ninetyNineFood.channelReady.done`),
 * e o tradutor abaixo troca a CHAVE antes de traduzir.
 *
 * Mora aqui, e nao no nucleo nem em `channel-origin.js`, porque esses dois
 * pesam no fecho de entrada; esta parte so viaja no chunk de Pedidos, que ja
 * registra o texto ao carregar.
 */
export const NINETYNINE_FOOD_NOTICE_KEYS = [
  "orders.channelReady.sending",
  "orders.channelReady.done",
  "orders.channelReady.error",
  "orders.channelCard.readyHintCourier",
  "orders.channelCard.readyHintCustomer",
  "orders.channelDispatch.sending",
  "orders.channelDispatch.done",
  "orders.channelDispatch.hint",
  "orders.channelDispatch.error",
  "orders.channelDispatch.alreadyConcluded",
] as const;

const NINETYNINE_FOOD_NOTICE = new Set<string>(NINETYNINE_FOOD_NOTICE_KEYS);

/** A chave que o pedido desta origem le no lugar de `key`. */
export function partnerNoticeKey(
  key: string,
  origin: string | null | undefined,
): string {
  if (origin !== "NINETYNINE_FOOD" || !NINETYNINE_FOOD_NOTICE.has(key)) {
    return key;
  }
  return `orders.ninetyNineFood.${key.slice("orders.".length)}`;
}

/**
 * O `t` do detalhe com as chaves do aviso da origem. Fora da 99Food devolve o
 * PROPRIO `t`, intocado: o pedido do iFood le exatamente as frases de sempre.
 */
export function partnerNoticeTranslator<T>(
  t: T,
  origin: string | null | undefined,
): T {
  if (origin !== "NINETYNINE_FOOD") return t;
  const translate = t as unknown as (
    key: unknown,
    ...rest: unknown[]
  ) => unknown;
  return ((key: unknown, ...rest: unknown[]) =>
    translate(
      typeof key === "string" ? partnerNoticeKey(key, origin) : key,
      ...rest,
    )) as unknown as T;
}
