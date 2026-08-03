-- Preflight do indice unico de "RefreshToken"."tokenHash".
--
-- Duas linhas com o mesmo hash so podem existir se o mesmo token cru tiver
-- sido emitido duas vezes — impossivel com randomBytes(48) passado por sha256
-- (`AuthService.hashRefreshToken`). Se mesmo assim existir, e sinal de dado
-- corrompido e a resposta certa e PARAR o deploy com mensagem acionavel, nao
-- escolher um vencedor em silencio: o token perdedor e uma sessao valida de
-- alguem, e a linha revogada e a unica evidencia de reuso de credencial
-- roubada que este sistema produz.
--
-- Arquivo separado por obrigacao do PostgreSQL: um bloco DO deixa contexto
-- transacional e o CREATE INDEX CONCURRENTLY da migration seguinte seria
-- recusado. Mesmo par usado em 20260714004050 / 20260714004100.

SET lock_timeout = '5s';
SET statement_timeout = '15min';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "RefreshToken"
    GROUP BY "tokenHash"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'RefreshToken preflight failed: duplicate tokenHash rows exist'
      USING ERRCODE = '23505';
  END IF;
END $$;
