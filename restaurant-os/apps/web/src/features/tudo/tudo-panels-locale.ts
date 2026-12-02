/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia, entao registrar nela e o mesmo que registrar no
 * catalogo (a tecnica de `tudo-locale.ts`).
 */
import i18n from "i18next";
import ptBR from "../../i18n/locales/parts/pt-BR.tudoPanels";
import enUS from "../../i18n/locales/parts/en-US.tudoPanels";

/**
 * O TEXTO DOS PAINEIS DA BARRA (canais, esgotados e prazo), 27/11/2026.
 *
 * So aparece depois de um toque. Por isso nao mora na parte da secao, que paga
 * os dois idiomas na abertura da rota: este modulo e importado de forma
 * estatica por `TudoPanels.tsx`, que por sua vez so chega por `import()`. O
 * texto viaja no mesmo pedaco do painel e e registrado antes do primeiro
 * render dele -- nunca chave crua, e nenhuma espera a mais.
 */
i18n.addResourceBundle("pt-BR", "translation", ptBR, true, true);
i18n.addResourceBundle("en-US", "translation", enUS, true, true);

export const TUDO_PANELS_LOCALE_READY = true;
