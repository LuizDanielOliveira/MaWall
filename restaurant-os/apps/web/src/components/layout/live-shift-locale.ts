/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia, entao registrar nela e o mesmo que registrar no
 * catalogo (a tecnica de `features/tudo/tudo-locale.ts`).
 */
import i18n from "i18next";
import ptBR from "../../i18n/locales/parts/pt-BR.shiftSummary";
import enUS from "../../i18n/locales/parts/en-US.shiftSummary";

/**
 * O TEXTO DO RESUMO DO TURNO (27/11/2026) viaja com `LiveShiftDetails.tsx`,
 * que so chega por `import()` quando o chip do turno abre. No catalogo
 * principal estes 20 textos pesariam em TODA rota, e a de Configuracoes mora a
 * centesimos do teto de bytes.
 */
i18n.addResourceBundle("pt-BR", "translation", ptBR, true, true);
i18n.addResourceBundle("en-US", "translation", enUS, true, true);

export const LIVE_SHIFT_LOCALE_READY = true;
