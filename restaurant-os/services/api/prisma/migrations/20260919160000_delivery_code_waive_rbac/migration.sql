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

-- OS MESMOS CARGOS QUE CARREGAM `delivery.cancel` NA FABRICA, mais o `admin`
-- legado dos bancos antigos.
--
-- Em `SEED_ROLES` (`src/auth/rbac-catalog.ts`) `delivery.cancel` chega a
-- `owner` e a `manager`, que sao montados a partir do catalogo inteiro; a
-- lista explicita do `waiter` nao a inclui — e nao inclui esta tambem. Espelhar
-- esse conjunto e a decisao, escrita aqui como tres chaves literais em vez de
-- um JOIN derivado da concessao atual de `delivery.cancel`: um JOIN daria a
-- chave a quem o dono tivesse concedido cancelamento por conta propria, o que
-- e justamente a inferencia que a separacao existe para impedir.
--
-- `admin` ENTRA, e o molde sao as duas migracoes de delivery anteriores
-- (`20260713180000:30`, `20260801090000:179`), que semearam exatamente
-- ('owner', 'admin', 'manager'). Ele nao e cargo de fabrica — nao existe em
-- `SEED_ROLES`, so sobrevive como chave legada em bancos antigos —, e por isso
-- uma versao anterior desta migracao o deixou de fora, apostando que "conceder
-- a menos e o erro recuperavel".
--
-- NAO E RECUPERAVEL, E ERA ISSO QUE ESTAVA ESCRITO ERRADO AQUI. O comentario
-- prometia que "o dono liga a chave na tela de Cargos em um clique", mas
-- `roles.service.ts` (`PROTECTED_ROLE_KEYS = ['owner', 'admin']`, usado em
-- `update` e em `setPermissions`) RECUSA alterar as permissoes dos cargos
-- `owner` e `admin`. Num tenant antigo cujo cargo operacional e `admin` a tela
-- nao tem esse clique: a chave nao existe e nao ha como liga-la. A entrega que
-- estourasse as cinco tentativas ficaria presa na rua sem saida nenhuma pela
-- interface — e a saida de emergencia e justamente o que esta chave destranca.
--
-- Entre dar autoridade a mais a um cargo que ja carrega `delivery.cancel`
-- (matar a venda inteira) nos mesmos bancos legados, e deixar comida na garupa
-- sem porta de saida, a escolha e a primeira. Quem pode cancelar a entrega ja
-- pode causar dano maior do que libera-la com motivo escrito.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  md5(r."id" || ':' || p."id"),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."key" = 'delivery.code.waive'
WHERE r."key" IN ('owner', 'admin', 'manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
