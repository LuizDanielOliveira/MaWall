/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia (`i18n/index.ts`), entao registrar nela e o mesmo
 * que registrar no catalogo -- a mesma tecnica de `order-edit-locale.ts`.
 */
import i18n from "i18next";
import ptBR from "../../i18n/locales/parts/pt-BR.tudo";
import enUS from "../../i18n/locales/parts/en-US.tudo";

/**
 * O TEXTO DA TELA DE TUDO viaja DENTRO do chunk da secao (07/11/2026).
 *
 * Uma parte em `LOCALE_PARTS` custaria dois carregadores no fecho de ENTRADA,
 * que mora a centimos do teto. Aqui o import e estatico: quando o modulo da
 * secao chega, o texto ja chegou com ele, e o registro roda antes do primeiro
 * render -- nunca chave crua. Os dois idiomas de uma vez: a troca de idioma
 * nunca encontra a tela sem texto.
 */
i18n.addResourceBundle("pt-BR", "translation", ptBR, true, true);
i18n.addResourceBundle("en-US", "translation", enUS, true, true);

export const TUDO_LOCALE_READY = true;
