/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel e o garcom
 * inicializam exatamente essa instancia (`i18n/index.ts`), entao registrar
 * nela e o mesmo que registrar no catalogo -- a tecnica de
 * `components/orders/orders-queue-locale.ts`.
 */
import i18n from "i18next";
import ptBR from "../../i18n/locales/parts/pt-BR.privacy";
import enUS from "../../i18n/locales/parts/en-US.privacy";

/**
 * O TEXTO DOS DIREITOS DO TITULAR viaja DENTRO do codigo que o desenha
 * (16/11/2026).
 *
 * "Meus dados" (o menu da conta, no painel e no garcom), as acoes da aba de
 * usuarios (Configuracoes) e as da ficha do entregador (Entregas) leem
 * `privacy.*`, e cada uma chega por uma fronteira lazy diferente. Uma parte
 * de `LOCALE_PARTS` so e garantida junto de UMA secao e custaria dois
 * carregadores no fecho de ENTRADA; no nucleo, o texto descia em toda rota.
 * Aqui o import e estatico: quando qualquer modulo da pasta chega, o texto
 * ja chegou com ele, e o registro roda antes do primeiro render. Os dois
 * idiomas de uma vez: a troca de idioma nunca encontra a tela sem texto.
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

export const PRIVACY_LOCALE_READY = true;
