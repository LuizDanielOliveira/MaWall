-- MONEY-01 correcao: ABRIR E FECHAR A GAVETA VAZIA E VALIDO, E O BANCO RECUSAVA.
--
-- `CashMovement_amount_money01_check` exige `BETWEEN 1 AND 100000000` para todo
-- tipo que nao seja ADJUSTMENT. Mas as DUAS pontas do turno de caixa aceitam
-- zero na porta de entrada, com todas as letras:
--
--   * `OpenCashRegisterDto.openingAmountCents`  -> `@Min(0)`
--   * `CloseCashRegisterDto.countedCashCents`   -> `@Min(0)`
--
-- e as duas gravam esse numero direto em `CashMovement.amountCents`
-- (`CashRegistersService.open`, `CashRegistersService.close`). Abrir o caixa
-- sem troco e fechar a gaveta zerada — dia so no cartao, ou sangria de tudo
-- antes de fechar — sao operacoes NORMAIS de restaurante, e a validacao da API
-- diz que sao. O banco discordava.
--
-- O RESULTADO EM PRODUCAO. `NOT VALID` nao afrouxa nada para linha NOVA: o
-- Postgres cobra a checagem de todo INSERT. Entao desde 12/08/2026 abrir ou
-- fechar caixa com zero morre em erro cru do PostgreSQL, na cara do operador,
-- no comeco ou no fim do turno. As 9 linhas `OPENING` com zero que existem no
-- banco de producao sao mais VELHAS que a restricao — e sao a prova de que a
-- operacao sempre foi essa.
--
-- ISTO E A SEGUNDA VEZ. A migracao 20260815170000 consertou exatamente este
-- erro para o ADJUSTMENT: a regra do banco tinha sido escrita a partir de UMA
-- leitura do dominio, e as outras portas de escrita nao foram lidas. Ali morreu
-- "Reduzir esperado" por tres dias; aqui morreram a abertura e o fechamento
-- zerados por catorze. A licao que fica escrita: o predicado do banco tem que
-- ser derivado de TODOS os DTOs que escrevem na coluna, nao de um.
--
-- A REGRA NOVA, EXPLICITA POR TIPO — cada ramo espelha um DTO:
--   * ADJUSTMENT           : delta com sinal, zero proibido   (CreateCashMovementDto + direcao)
--   * OPENING / CLOSING    : `BETWEEN 0 AND 1e8`              (Open/CloseCashRegisterDto, @Min(0))
--   * IN / OUT / WITHDRAWAL: `BETWEEN 1 AND 1e8`              (CreateCashMovementDto, @Min(1))
--
-- Note que os tres ramos NAO sao um afrouxamento geral: IN, OUT e WITHDRAWAL
-- continuam recusando zero, porque `CreateCashMovementDto` continua exigindo
-- `@Min(1)` — movimentar zero real de dinheiro nao e um evento, e um engano.
--
-- POR QUE ESTE ARQUIVO VEM ANTES DE 20260826140000. Aquela migracao valida as
-- 32 restricoes contra o historico, e `VALIDATE CONSTRAINT` ABORTA na primeira
-- linha que nao cabe. Com as 9 linhas `OPENING` zeradas la dentro, ela pararia
-- o deploy no meio e deixaria a migration marcada como falha — e todo
-- `migrate deploy` seguinte pararia no mesmo lugar (P3009). O relatorio de
-- divida (`scripts/money01-drift-report.mjs`) foi rodado contra a producao em
-- 26/08/2026 e apontou exatamente estas 9, e so estas: as outras 31 restricoes
-- vieram zeradas.
--
-- NOME MANTIDO, pelo mesmo motivo de 20260815170000: o preflight de schema
-- (`onda3-schema-preflight`) e a contagem MONEY-01 apontam para este nome.
--
-- VALIDATE AQUI DENTRO, e nao so em 20260826140000: assim o estado final
-- ("corrigida E validada") nao depende da ordem em que os dois arquivos
-- alcancam um banco. Num banco onde 20260826140000 ja rodou, este arquivo
-- reconstroi a restricao e a revalida sozinho; num banco novo, o VALIDATE de
-- 20260826140000 vira confirmacao do que ja e verdade.
--
-- REVERSAO: `DROP CONSTRAINT` + o `ADD CONSTRAINT` de 20260815170000. Mas
-- reverter reabre a porta de proposito: volta a matar abertura e fechamento
-- zerados.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10min';

ALTER TABLE "CashMovement"
  DROP CONSTRAINT IF EXISTS "CashMovement_amount_money01_check";

ALTER TABLE "CashMovement"
  ADD CONSTRAINT "CashMovement_amount_money01_check"
    CHECK (
      CASE
        WHEN "type" = 'ADJUSTMENT'
          THEN "amountCents" BETWEEN -100000000 AND 100000000
            AND "amountCents" <> 0
        WHEN "type" = 'OPENING' OR "type" = 'CLOSING'
          THEN "amountCents" BETWEEN 0 AND 100000000
        ELSE "amountCents" BETWEEN 1 AND 100000000
      END
    ) NOT VALID;

ALTER TABLE "CashMovement"
  VALIDATE CONSTRAINT "CashMovement_amount_money01_check";

COMMIT;
