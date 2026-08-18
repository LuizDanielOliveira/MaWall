-- O TEMA DA LOJA PUBLICA vira decisao da filial.
--
-- Ate aqui a vitrine so tinha tema escuro por `prefers-color-scheme`, com os
-- mesmos tokens do sistema de gestao — toda loja aberta num celular no modo
-- escuro parecia um painel administrativo com a logo do restaurante, e filial
-- nenhuma podia escolher outra coisa.
--
-- Aditiva por inteiro: um tipo novo e uma coluna com DEFAULT. Nenhuma coluna
-- existente e alterada ou removida, e nenhuma linha precisa ser reescrita a mao
-- — o DEFAULT preenche as filiais que ja existem.
--
-- O PADRAO E 'LIGHT', e nao 'AUTO'. Manter 'AUTO' preservaria o comportamento
-- de hoje, que e justamente o defeito: um restaurante que nunca abriu esta tela
-- merece a vitrine clara e quente, nao a heranca de uma decisao que pertencia
-- ao painel administrativo. Quem quiser seguir o aparelho escolhe 'AUTO'.
CREATE TYPE "PublicStoreTheme" AS ENUM ('LIGHT', 'DARK', 'AUTO');

ALTER TABLE "BranchSettings"
    ADD COLUMN "publicStoreTheme" "PublicStoreTheme" NOT NULL DEFAULT 'LIGHT';
