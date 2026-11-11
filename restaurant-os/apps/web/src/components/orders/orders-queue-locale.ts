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
