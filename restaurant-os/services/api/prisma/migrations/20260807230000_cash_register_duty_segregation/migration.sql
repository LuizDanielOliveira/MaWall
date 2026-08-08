-- SEGREGACAO DE FUNCAO NO CAIXA (P0-06 da Auditoria 360, item 10).
--
-- Ate aqui, "cash_register.manage" era chave unica para abrir, fechar,
-- reabrir, conferir, SANGRAR e AJUSTAR. Quem confere a gaveta e quem tira
-- dinheiro dela e quem reescreve o saldo esperado: um operador sacava e, no
-- mesmo turno, lancava um ADJUSTMENT do mesmo valor -- o fechamento bate, a
-- conferencia nao acusa nada. Duas chaves novas quebram esse par de maos:
--
--   cash_register.withdraw  WITHDRAWAL (sangria), OUT (saida) e a retirada da
--                           carteira da filial para o cofre;
--   cash_register.adjust    ADJUSTMENT (reescrever o saldo esperado sem que
--                           dinheiro nenhum se mova).
--
-- ADITIVA E COMPATIVEL, DE PROPOSITO -- E SO PARA QUEM JA EXISTE. O segundo
-- INSERT concede as duas chaves a TODO cargo que ja tinha
-- "cash_register.manage", em todos os tenants. Ninguem perde poder no deploy e
-- nenhum turno para no meio: quem sangrava ontem sangra hoje. A partir daqui o
-- dono pode REVOGAR "withdraw" e/ou "adjust" de um cargo (tela de Cargos ->
-- PUT /roles/:id/permissions) SEM tirar dele o fechamento do caixa, que antes
-- vinha grudado na mesma chave.
--
-- CONTA NOVA NAO NASCE ASSIM. Compatibilidade e a escolha certa para quem esta
-- no meio do turno, e a escolha errada para quem ainda nao abriu a porta --
-- faculdade que ninguem exerce nao protege ninguem. O cargo "Caixa" de fabrica
-- passa a nascer SEM "cash_register.adjust" (confere, fecha e sangra; nao
-- reescreve o saldo esperado), e isso vale nos DOIS caminhos pelos quais uma
-- conta nasce: `SEED_ROLES` em src/auth/rbac-catalog.ts (banco semeado do zero)
-- e `FACTORY_WITHHELD_PERMISSIONS`, que src/tenants/clone-template-roles.ts
-- aplica quando `TenantsService.provisionWithin` clona os cargos da
-- conta-modelo -- que numa instalacao viva e uma conta REAL, ja contemplada
-- por esta migracao e portanto com a chave. Sem essa retencao, o molde
-- devolveria o defeito para toda conta criada amanha.
--
-- A regra que as duas metades perseguem: quem fecha o caixa nao reescreve o
-- saldo esperado; quem sangra nao silencia a propria diferenca.
--
-- Idempotente por construcao: os dois INSERT terminam em ON CONFLICT DO
-- NOTHING sobre indices unicos que ja existem ("Permission_key_key" e
-- "RolePermission_roleId_permissionId_key"). Reexecucao nao toca linha
-- nenhuma. Nenhuma coluna, tabela, constraint ou indice e criado -- por isso
-- nao ha ADD CONSTRAINT NOT VALID/VALIDATE aqui, e nada muda em
-- prisma/tenant-isolation.contract.json ("Permission" e "RolePermission" sao
-- globais/derivadas e ja estao classificadas).
--
-- Provado em src/database/cash-register-duty-segregation.integration.spec.ts,
-- que executa este arquivo VERBATIM contra um mundo semeado na forma antiga
-- (cargo com manage e sem as chaves novas) e afirma compatibilidade,
-- abrangencia multi-tenant, escopo (cargo sem manage NAO ganha nada) e
-- idempotencia.

SET lock_timeout = '5s';
SET statement_timeout = '5min';

-- 1) O catalogo global ganha as duas chaves.
INSERT INTO "Permission" ("id", "key", "name", "module", "createdAt", "updatedAt")
VALUES
  (
    gen_random_uuid(),
    'cash_register.withdraw',
    'Sangria e saída de dinheiro do caixa',
    'cash_register',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  ),
  (
    gen_random_uuid(),
    'cash_register.adjust',
    'Ajustar saldo esperado do caixa',
    'cash_register',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  )
ON CONFLICT ("key") DO NOTHING;

-- 2) Quem ja podia sangrar/ajustar por dentro de "manage" continua podendo --
--    agora nomeadamente, e portanto revogavel.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  gen_random_uuid(),
  granted."roleId",
  novo."id",
  CURRENT_TIMESTAMP
FROM "RolePermission" AS granted
INNER JOIN "Permission" AS antigo
  ON antigo."id" = granted."permissionId"
 AND antigo."key" = 'cash_register.manage'
INNER JOIN "Permission" AS novo
  ON novo."key" IN ('cash_register.withdraw', 'cash_register.adjust')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- 3) O rotulo. "Gerenciar caixa" dizia, na tela de Cargos, exatamente o que
--    deixou de ser verdade: que aquela chave abrange tudo que se faz com a
--    gaveta. Quem for revogar a sangria precisa ler o que sobra. Guardado
--    pelo proprio WHERE, entao reexecutar nao atualiza linha nenhuma.
UPDATE "Permission"
SET "name" = 'Abrir, fechar e conferir caixa',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'cash_register.manage'
  AND "name" <> 'Abrir, fechar e conferir caixa';
