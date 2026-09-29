-- O AVISO DE MUDANCA DO PORTAL DO ENTREGADOR (Entregas V3 3.6, 28/09/2026).
--
-- O 3.1 instalou a revisao do portal sem NOTIFY nenhum: nada escutava. Agora o
-- canal de mudancas (`GET /public/v1/run/:token/changes`) escuta
-- `courier_portal` num `pg.Client` dedicado (`CourierPortalSignals`), e esta
-- migration acrescenta os dois avisos que ele consome:
--
--   1. `courier_portal_bump` passa a chamar
--      `pg_notify('courier_portal', '<tenant>:<branch>:<courier>:<revisao>')`
--      depois de subir a revisao — SO quando subiu (a segunda subida da mesma
--      transacao, barrada pelo `xmin`, nao avisa de novo). O resto da funcao e
--      o do 3.1, byte a byte: mesmo upsert, mesmo filtro por `xmin`.
--   2. Um gatilho em `CourierRunToken` avisa `revoked:<linkId>` quando o link
--      e revogado, tem o prazo mexido (revokedAt/expiresAt) ou e apagado. O
--      canal acorda quem espera naquele link, que RELE a credencial e responde
--      o mesmo 404 do guard (V3-SYN07). `Courier.isActive` ja sobe a revisao
--      (gatilho do 3.1) e por isso ja acorda pelo aviso 1.
--
-- SO IDS. O aviso diz QUEM mudou, nunca o que: nenhum nome, endereco, valor ou
-- token. O portal rele a vista sob a autorizacao atual.
--
-- SO DEPOIS DO COMMIT. `pg_notify` e transacional: o aviso sai no COMMIT de
-- quem escreveu e some no ROLLBACK (inclusive de um savepoint). O aviso 1
-- nasce dentro do gatilho ADIADO do 3.1 (no COMMIT), entao ele carrega a
-- revisao exata que a transacao deixou.
--
-- A JANELA DO DEPLOY. `CREATE OR REPLACE FUNCTION` troca a funcao sem travar
-- tabela nenhuma (a funcao e chamada pelos gatilhos no COMMIT de cada escritor,
-- que pega a versao vigente). `CREATE TRIGGER` pede SHARE ROW EXCLUSIVE em
-- `CourierRunToken` ate o COMMIT: leitura (o guard do portal) passa, escrita
-- (revogar, renovar, posicao) espera no maximo o `lock_timeout` de 5 s, e a
-- migration falha inteira em vez de esperar mais.
--
-- IDEMPOTENTE: funcoes com OR REPLACE e gatilhos so quando ausentes.
--
-- VOLTA MANUAL (sem perder fato): DROP TRIGGER dos dois gatilhos de
-- `CourierRunToken`, DROP FUNCTION `courier_link_revoked_notify` e reaplicar a
-- `courier_portal_bump` do 3.1 (`20260927180100`). A revisao continua subindo;
-- so o aviso para, e o portal volta a depender da releitura periodica.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Sobe a revisao de UM entregador, uma vez por transacao, e avisa quem escuta.
CREATE OR REPLACE FUNCTION courier_portal_bump(
  p_tenant_id TEXT,
  p_branch_id TEXT,
  p_courier_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  bumped INTEGER;
BEGIN
  IF p_tenant_id IS NULL OR p_branch_id IS NULL OR p_courier_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO "CourierPortalRevision" AS current_revision
    ("tenantId", "branchId", "courierId", "revision", "updatedAt")
  VALUES (p_tenant_id, p_branch_id, p_courier_id, 1, CURRENT_TIMESTAMP)
  ON CONFLICT ("tenantId", "branchId", "courierId") DO UPDATE
    SET "revision" = current_revision."revision" + 1,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE current_revision.xmin <> pg_current_xact_id()::xid
  RETURNING current_revision."revision" INTO bumped;
  IF bumped IS NOT NULL THEN
    PERFORM pg_notify(
      'courier_portal',
      p_tenant_id || ':' || p_branch_id || ':' || p_courier_id || ':' || bumped
    );
  END IF;
END;
$$;

-- O link do entregador mudou de validade (revogado, prazo mexido) ou sumiu.
CREATE OR REPLACE FUNCTION courier_link_revoked_notify()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_notify('courier_portal', 'revoked:' || OLD."id");
  RETURN NULL;
END;
$$;

-- Os gatilhos do link. Nao sao de restricao nem adiados: o aviso ja espera o
-- COMMIT sozinho, e nada aqui trava a revisao. GPS, presenca e tracking NAO
-- avisam (V3-SYN09): so revokedAt e expiresAt.
DO $courier_link_triggers$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"CourierRunToken"'::regclass
      AND tgname = 'CourierRunToken_link_revoked_update'
  ) THEN
    CREATE TRIGGER "CourierRunToken_link_revoked_update"
    AFTER UPDATE OF "revokedAt", "expiresAt" ON "CourierRunToken"
    FOR EACH ROW
    WHEN (
      OLD."revokedAt" IS DISTINCT FROM NEW."revokedAt"
      OR OLD."expiresAt" IS DISTINCT FROM NEW."expiresAt"
    )
    EXECUTE FUNCTION courier_link_revoked_notify();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"CourierRunToken"'::regclass
      AND tgname = 'CourierRunToken_link_revoked_delete'
  ) THEN
    CREATE TRIGGER "CourierRunToken_link_revoked_delete"
    AFTER DELETE ON "CourierRunToken"
    FOR EACH ROW
    EXECUTE FUNCTION courier_link_revoked_notify();
  END IF;
END;
$courier_link_triggers$;

COMMIT;
