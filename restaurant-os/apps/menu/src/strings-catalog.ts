/**
 * DICIONARIO DAS TELAS DO CATALOGO (Loja App v5, onda 0 — 29/09/2026).
 *
 * `tp` = "textos de produto". Frases das telas que VENDEM: Home nas variantes
 * capa/promo (banners, stories, colecoes, selo "novo", "a partir de"), pagina
 * e folha do produto, montador meio a meio (`builderKind`, `pricingMode`
 * MAX_OF_SELECTED — D6) e a sacola como tela (`/sacola`, D31) — §1.2 a §1.4
 * e §1.18 do plano 09-plan-v1. O que ja existe em `strings.ts` (`t.cart`,
 * `t.menu`) continua la; aqui entra so o que a v5 acrescenta.
 *
 * NASCE VAZIO DE PROPOSITO. A onda 0 registra o dicionario em
 * `dictionary-keys.mjs` para que as chaves ja saiam encurtadas no bundle
 * desde a primeira frase — as frases entram na onda 2a/2b, com as telas.
 *
 * TOM E REGRAS: os mesmos de `strings.ts` — pt-BR, imperativo quando e acao,
 * erro nunca culpa o cliente e sempre diz COMO resolver, numero sempre com
 * unidade. `as const`: o tipo exato e o que faz o renomeio de chaves provar
 * que nenhuma referencia ficou para tras.
 */
export const tp = {} as const;
