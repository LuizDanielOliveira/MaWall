-- A LIBERACAO DE EMERGENCIA GANHA CHAVE PROPRIA (19/09/2026).
--
-- `delivery.code.waive` e a autoridade de deixar uma entrega SEGUIR sem o
-- codigo da porta, quando o cliente nao consegue chegar ate o numero (celular
-- sem bateria, sem internet, pedido feito por outra pessoa) ou quando o
-- motoboy estoura as cinco tentativas. Sem ela a entrega fica presa na rua:
-- sem baixa, sem retorno, com a comida na garupa.
--
-- POR QUE ELA NAO E `delivery.cancel`. As duas decisoes tem sinais opostos.
-- Cancelar MATA a entrega — a mercadoria volta e a venda se perde. Liberar
-- deixa ela seguir SEM A PROVA de que o motoboy chegou na porta certa. Quem
-- pode desistir de uma venda nao necessariamente pode dispensar a prova, e o
-- atendente que esta no telefone com o cliente sem bateria nao precisa poder
-- jogar a venda fora. Reusar a chave do cancelamento faria a unica saida
-- honesta custar a autoridade errada, e o operador escolheria a porta errada
-- por nao ter a certa.
--
-- ESTA MIGRACAO E SO PARA TENANT QUE JA EXISTE. Conta nova nasce certa por
-- outro caminho: a chave entrou em `PERMISSION_CATALOG`
-- (`src/auth/rbac-catalog.ts`), e a fabrica de cargos
-- (`src/tenants/factory-roles.ts`, sobre `SEED_ROLES`) monta `owner` e
-- `manager` a partir do catalogo inteiro. Sao dois mundos e duas escritas.
INSERT INTO "Permission" ("id", "key", "name", "module", "createdAt", "updatedAt")
VALUES (
  'permission-delivery-code-waive',
  'delivery.code.waive',
  'Liberar entrega sem o código da porta',
  'delivery',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO UPDATE SET
  "name" = EXCLUDED."name",
  "module" = EXCLUDED."module",
  "updatedAt" = CURRENT_TIMESTAMP;

-- OS MESMOS CARGOS QUE CARREGAM `delivery.cancel` NA FABRICA, e so eles.
--
-- Em `SEED_ROLES` (`src/auth/rbac-catalog.ts`) `delivery.cancel` chega a
-- `owner` e a `manager`, que sao montados a partir do catalogo inteiro; a
-- lista explicita do `waiter` nao a inclui — e nao inclui esta tambem. Espelhar
-- esse conjunto e a decisao, escrita aqui como duas chaves literais em vez de
-- um JOIN derivado da concessao atual de `delivery.cancel`: um JOIN daria a
-- chave a quem o dono tivesse concedido cancelamento por conta propria, o que
-- e justamente a inferencia que a separacao existe para impedir.
--
-- `admin` NAO ENTRA, ao contrario das duas migracoes de delivery anteriores
-- (`20260713180000`, `20260801090000`). Ele nao e cargo de fabrica: nao existe
-- em `SEED_ROLES`, so sobrevive como chave legada em bancos antigos. O pedido
-- foi espelhar EXATAMENTE o conjunto da fabrica, e conceder autoridade a menos
-- e o erro recuperavel — o dono liga a chave para qualquer cargo em um clique
-- na tela de Cargos; conceder a mais so se descobre depois que alguem usou.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  md5(r."id" || ':' || p."id"),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."key" = 'delivery.code.waive'
WHERE r."key" IN ('owner', 'manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
