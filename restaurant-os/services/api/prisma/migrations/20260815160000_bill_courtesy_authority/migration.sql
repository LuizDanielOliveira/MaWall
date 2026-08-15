-- ============================================================================
-- PERDOAR DINHEIRO DEIXA DE MORAR NA CHAVE DE RECEBER DINHEIRO.
--
-- O cargo de fabrica Garcom NAO tem "bill.discount.apply": ele nao consegue dar
-- R$ 1,00 de desconto, e um desconto alto ainda exige step-up financeiro. Mas
-- ele tem "bill.payment.register" -- e com essa MESMA chave podia registrar um
-- pagamento COURTESY de R$ 500,00 e liquidar a conta inteira. Sem step-up, sem
-- segunda chave, sem aprovacao. Bastava a filial ligar "allowCourtesy", o que
-- qualquer restaurante faz para tratar reclamacao de mesa, e toda a autoridade
-- de perdoar ficava na chave que o garcom precisa ter para receber cartao.
--
-- Cortesia nao e uma forma de recebimento: nada entra no caixa. E desconto de
-- ate 100% com outro nome. A chave nova separa as duas:
--
--   bill.payment.register   dinheiro que ENTROU (CASH, cartao, Pix, voucher...)
--   bill.courtesy.apply     COURTESY -- perdao de ate 100% da conta
--
-- ADITIVA E COMPATIVEL PARA QUEM JA EXISTE -- COM UMA EXCECAO DELIBERADA. O
-- segundo INSERT concede a chave nova a todo cargo que ja tinha
-- "bill.payment.register", em todos os tenants, EXCETO o cargo de sistema
-- "waiter". Ninguem perde poder no deploy e nenhum turno para no meio: o dono,
-- o gerente, o caixa e QUALQUER cargo que o proprio dono montou continuam
-- concedendo cortesia exatamente como ontem.
--
-- Por que o "waiter" fica de fora, e nao e um esquecimento: ele E o defeito
-- relatado. Manter a compatibilidade para ele seria preservar em producao a
-- unica coisa que esta mudanca existe para remover. O dono que QUISER dar
-- cortesia ao garcom concede a chave na tela de Cargos, deliberadamente -- que
-- e a diferenca entre uma decisao e um acidente.
--
-- Cargo com chave PROPRIA (criado pelo dono) clona/mantem integralmente: o que
-- ele montou e decisao dele, e mexer nisso seria o produto reescrevendo o RBAC
-- do cliente. So o cargo de SISTEMA reconhecido pela chave "waiter" e tocado.
--
-- CONTA NOVA NAO NASCE ASSIM. Compatibilidade e a escolha certa para quem esta
-- no meio do turno e a escolha errada para quem ainda nao abriu a porta. O
-- cargo Garcom de fabrica nasce SEM a chave nos DOIS caminhos pelos quais uma
-- conta nasce: SEED_ROLES em src/auth/rbac-catalog.ts (banco semeado do zero) e
-- FACTORY_WITHHELD_PERMISSIONS, que src/tenants/clone-template-roles.ts aplica
-- quando TenantsService.provisionWithin clona os cargos da conta-modelo -- que
-- numa instalacao viva e uma conta REAL. Sem essa retencao, o molde devolveria
-- o defeito para toda conta criada amanha.
--
-- Idempotente por construcao: os dois INSERT terminam em ON CONFLICT DO NOTHING
-- sobre indices unicos que ja existem ("Permission_key_key" e
-- "RolePermission_roleId_permissionId_key"). Reexecucao nao toca linha nenhuma.
-- Nenhuma coluna, tabela, constraint ou indice e criado -- por isso nao ha ADD
-- CONSTRAINT NOT VALID/VALIDATE aqui, e nada muda em
-- prisma/tenant-isolation.contract.json ("Permission" e "RolePermission" sao
-- globais/derivadas e ja estao classificadas).
-- ============================================================================

SET lock_timeout = '5s';
SET statement_timeout = '5min';

-- 1) O catalogo global ganha a chave.
INSERT INTO "Permission" ("id", "key", "name", "module", "createdAt", "updatedAt")
VALUES
  (
    gen_random_uuid(),
    'bill.courtesy.apply',
    'Conceder cortesia (perdoar a conta)',
    'bill',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  )
ON CONFLICT ("key") DO NOTHING;

-- 2) Quem ja podia perdoar por dentro de "bill.payment.register" continua
--    podendo -- agora nomeadamente, e portanto revogavel. O garcom de fabrica
--    e a excecao deliberada descrita no cabecalho.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  gen_random_uuid(),
  concedida."roleId",
  nova."id",
  CURRENT_TIMESTAMP
FROM "RolePermission" AS concedida
INNER JOIN "Permission" AS antiga
  ON antiga."id" = concedida."permissionId"
 AND antiga."key" = 'bill.payment.register'
INNER JOIN "Role" AS cargo
  ON cargo."id" = concedida."roleId"
INNER JOIN "Permission" AS nova
  ON nova."key" = 'bill.courtesy.apply'
WHERE cargo."key" IS DISTINCT FROM 'waiter'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- 3) O rotulo. "Registrar pagamento externo" dizia, na tela de Cargos,
--    exatamente o que deixou de ser verdade: que aquela chave abrange tudo que
--    se faz com dinheiro na conta. Quem for revisar a cortesia precisa ler o
--    que sobra. Guardado pelo proprio WHERE, entao reexecutar nao atualiza
--    linha nenhuma.
UPDATE "Permission"
SET "name" = 'Registrar pagamento recebido',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'bill.payment.register'
  AND "name" <> 'Registrar pagamento recebido';
