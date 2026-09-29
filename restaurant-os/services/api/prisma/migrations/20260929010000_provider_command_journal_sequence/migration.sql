-- Desempate do escoamento do diario de comandos (26/09/2026).
--
-- O drain elege por `createdAt` ascendente, e a coluna tem precisao de
-- milissegundo: preparo e despacho do mesmo pedido nascem em transacoes
-- separadas no mesmo tick e, no mesmo milissegundo, a ordem fica indefinida.
-- Esta coluna e a ordem de chegada no banco, monotonica e sem colisao, e entra
-- como segunda chave da ordenacao. Nenhuma linha existente muda de sentido: as
-- antigas recebem numeros na varredura do rewrite e so desempatam entre si.
--
-- ATENCAO NA PUBLICACAO: o default e volatil (nextval), entao o PostgreSQL
-- REESCREVE a tabela inteira sob ACCESS EXCLUSIVE para numerar as linhas que
-- ja existem. O envelope (lock_timeout 5s, statement_timeout 60s) faz a
-- migration falhar limpa em vez de travar o diario; se falhar, e so repetir
-- fora do horario de pico. O dono decide o momento.
--
-- Uma coluna nova com default de sequencia propria (OWNED BY); o rollback
-- derivado a derruba e leva a sequencia junto. O comentario nao repete o verbo
-- do comando, porque o corpus de migrations conta o texto bruto do arquivo.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE "ProviderCommandJournal" ADD COLUMN "sequence" BIGSERIAL NOT NULL;

COMMIT;
