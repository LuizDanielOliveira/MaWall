-- A COLECAO EM DESTAQUE da vitrine.
--
-- O cardapio publico so sabia ordenar categorias (`sortOrder`). Ordenar nao e
-- destacar: a loja online quer renderizar "colecoes" — um punhado de secoes com
-- cartao diferente, antes das categorias comuns — e nao existia coluna nenhuma
-- que expressasse isso. Sem ela, a unica saida seria inventar a curadoria no
-- servidor ("a primeira categoria e destaque"), que e afirmar em nome do dono
-- uma decisao que ele nunca tomou.
--
-- Aditiva por inteiro: uma coluna com DEFAULT, nenhuma coluna existente
-- alterada ou removida, nenhuma linha reescrita a mao.
--
-- O DEFAULT E `false`, e esse e o contrato da migracao. Com todas as categorias
-- em `false`, o desempate seguinte continua sendo (sortOrder, name) — que e
-- exatamente a ordem de antes. A resposta do cardapio no dia da migracao e
-- identica para toda loja existente, e so muda para quem marcar alguma.
ALTER TABLE "Category"
    ADD COLUMN "isFeatured" BOOLEAN NOT NULL DEFAULT false;
