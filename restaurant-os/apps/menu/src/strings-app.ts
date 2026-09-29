/**
 * DICIONARIO DA CASCA DO APP (Loja App v5, onda 0 — 29/09/2026).
 *
 * `ta` = "textos do app". Frases do CHROME desenhado em
 * `docs/mockups/loja-app-v5/Loja App.dc.html`: as quatro abas da barra
 * inferior (Inicio, Pedidos, Cupons, Conta), a pilula de filial e o seletor
 * de filiais (D13), a faixa de fechado/abre-as, os avisos de rede e os textos
 * das transicoes entre telas (§1.1, §1.16 e §1.18 do plano 09-plan-v1).
 *
 * NASCE VAZIO DE PROPOSITO. A onda 0 registra o dicionario em
 * `dictionary-keys.mjs` para que as chaves ja saiam encurtadas no bundle
 * desde a primeira frase (o minificador encurta variaveis, nunca nomes de
 * propriedade) — as frases entram na onda 2a, com as telas que as usam.
 *
 * TOM E REGRAS: os mesmos de `strings.ts` — pt-BR, imperativo quando e acao,
 * erro nunca culpa o cliente e sempre diz COMO resolver, numero sempre com
 * unidade, nada de "Ops!" nem exclamacao enfeitando. `as const`: o tipo exato
 * e o que faz o renomeio de chaves provar que nenhuma referencia ficou para
 * tras.
 */
export const ta = {} as const;
