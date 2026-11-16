/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia (`i18n/index.ts`), entao registrar nela e o mesmo
 * que registrar no catalogo -- a tecnica de
 * `components/orders/orders-queue-locale.ts`.
 */
import i18n from "i18next";
import ptBR from "../../i18n/locales/parts/pt-BR.sell";
import enUS from "../../i18n/locales/parts/en-US.sell";

/**
 * O TEXTO DA TELA VENDER viaja DENTRO do chunk da secao (16/11/2026).
 *
 * Uma parte em `LOCALE_PARTS` custaria dois carregadores no fecho de
 * ENTRADA; no nucleo, o texto descia em toda rota do painel. Aqui o import e
 * estatico: quando a secao chega, o texto ja chegou com ela, e o registro
 * roda antes do primeiro render. Os dois idiomas de uma vez: a troca de
 * idioma nunca encontra a tela sem texto.
 *
 * Como em `orders-queue-locale.ts`: `addResourceBundle` antes do `init` nao
 * existe na instancia, entao, sem catalogo ainda (teste, modulo carregado
 * cedo), o registro espera o `initialized` e nunca derruba quem importou.
 */
function register() {
  if (typeof i18n.addResourceBundle !== "function") return;
  i18n.addResourceBundle("pt-BR", "translation", ptBR, true, true);
  i18n.addResourceBundle("en-US", "translation", enUS, true, true);
}

if (i18n.isInitialized) register();
else if (typeof i18n.on === "function") i18n.on("initialized", register);

export const SELL_LOCALE_READY = true;
