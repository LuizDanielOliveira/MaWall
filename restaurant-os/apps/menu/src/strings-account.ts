/**
 * DICIONARIO DAS TELAS DA PESSOA (Loja App v5, onda 0 — 29/09/2026).
 *
 * `tu` = "textos do usuario". Frases do que e do CLIENTE e nao do cardapio:
 * lista de pedidos (`/pedidos`), cupons (`/cupons`, cupom de boas-vindas),
 * conta do aparelho e login por codigo (`/conta`, `/entrar` — D25, D8, com o
 * aviso de privacidade e o gesto "Apagar meus dados deste aparelho"),
 * enderecos salvos (`customer.ts` v3, ate tres), avaliacao do pedido e o
 * clube de pontos quando a filial o liga (D7, D10) — §1.9 a §1.12 e §1.18 do
 * plano 09-plan-v1.
 *
 * NASCE VAZIO DE PROPOSITO. A onda 0 registra o dicionario em
 * `dictionary-keys.mjs` para que as chaves ja saiam encurtadas no bundle
 * desde a primeira frase — as frases entram na onda 3, com as telas.
 *
 * TOM E REGRAS: os mesmos de `strings.ts` — pt-BR, imperativo quando e acao,
 * erro nunca culpa o cliente e sempre diz COMO resolver, numero sempre com
 * unidade. PII so aparece em frase quando a tela a mostra de proposito (o
 * telefone MASCARADO, nunca inteiro). `as const`: o tipo exato e o que faz o
 * renomeio de chaves provar que nenhuma referencia ficou para tras.
 */
export const tu = {} as const;
