# Onda 3 — barreira de schema e ordem de rollout

## Objetivo

Impedir que API, workers por lane ou consumer Kafka executem o Prisma Client da
Onda 3 enquanto o banco ainda está no release anterior. O serviço `api` é o
único dono de migrations; os demais processos apenas aguardam a barreira.

## Contrato fail-closed

`db:preflight:onda3:strict` só retorna sucesso quando, na mesma transação
read-only:

- as 27 migrations da Onda 3 aparecem concluídas em
  `_prisma_migrations`, com os checksums compilados no release;
- não existe migration sem `finished_at` e sem `rolled_back_at`;
- tabelas, colunas, índices válidos/prontos, constraints validadas e triggers
  críticos estão presentes;
- os catálogos `LEGACY_FULL` e `FOUNDATION_TRIAL`, os seis entitlements de
  recursos e a assinatura corrente de cada tenant estão íntegros.

Uma migration marcada manualmente como aplicada, um índice concorrente
inválido ou um checksum divergente não libera o processo.

`db:preflight:onda3:wait` repete a mesma inspeção por até dez minutos, com
intervalo de dois segundos. Banco/schema ainda inexistente é tratado como
bootstrap não pronto, não como permissão para iniciar.

## Ordem obrigatória

1. Manter integrações, Partner API, webhooks e Kafka consumer desabilitados.
2. Iniciar uma janela de freeze para criação de tenant e superadmin. O binário
   antigo não conhece `TenantSubscription` e poderia criar um tenant depois do
   backfill, deixando-o sem assinatura corrente.
3. Fazer backup e validar restore antes da janela.
4. Promover a API, cujo pre-deploy executa, nesta ordem:
   `deploy:preflight:api`, preflight Onda 2C, `prisma migrate deploy`, preflight
   estrito Onda 2C e preflight estrito Onda 3.
5. Confirmar `onda3_schema_preflight` com `ready=true` nos logs da API.
6. Promover worker critical, outbound, analytics e consumer. Eles não executam
   migrations; seu pre-deploy aguarda Onda 2C e depois Onda 3.
7. Confirmar readiness individual antes de habilitar produtores/flags e antes
   de remover a drenagem da fila legada.
8. Criar um tenant canário pelo novo fluxo, repetir
   `db:preflight:onda3:strict` e confirmar que não existe finding
   `data.tenant.current-subscription`. Só então encerrar o freeze.

A migration `20260714121500_onda3_webhook_signing_rotation` adiciona
`nextSecretRef`, `nextSigningKeyId` e `nextActivatesAt` como colunas opcionais e
valida a constraint `WebhookEndpoint_next_signing_key_shape_check`. O gate exige
as três colunas e a definição all-or-none da constraint: um estado parcial de
rotação não libera API nem workers. A alteração usa `lock_timeout=5s` e
`statement_timeout=30s`; timeout de lock deve abortar o deploy para uma nova
tentativa, nunca ser contornado manualmente.

A migration seguinte `20260714121600_onda3_kafka_inbox_attempts` cria o
contador tenant-scoped de falhas desconhecidas do consumer. A identidade é
única por `consumer/topic/partition/offset`; o fingerprint fica fora da unique
para que bytes divergentes na mesma posição sejam detectados e colocados em
quarentena, sem gerar uma segunda linha. FKs de tenant/filial, checks de estado
e fingerprints SHA-256 são validados antes de o gate liberar os processos.

As migrations `20260714121700`–`20260714122100` minimizam respostas históricas
de pagamento, ligam cada novo efeito financeiro ao comando idempotente e fazem
o pagamento concluir efeito e journal na mesma transação. O preflight fixa os
checksums, as colunas nullable de rollout, os índices compostos, a FK
tenant/filial e a janela de lease validada.

As migrations `20260714122200`–`20260714122500` fecham o drift entre Prisma e
banco. Três índices desejados são criados isoladamente com
`CREATE INDEX CONCURRENTLY`. A última migration remove 23 FKs single-column
redundantes somente depois de provar, pelo catálogo, que cada substituta
tenant-scoped está presente e validada. O modo estrito rejeita a reintrodução
dessas constraints legadas.

## DDL online e locks

- As duas colunas nullable de `DeliveryOrder` são adicionadas em uma transação
  curta, com `lock_timeout=5s` e `statement_timeout=30s`. O lock
  `ACCESS EXCLUSIVE` termina logo após esse único `ALTER TABLE`.
- Cada um dos treze índices críticos vive em sua própria
  migration com exatamente um `CREATE INDEX CONCURRENTLY`, sem
  `IF NOT EXISTS`.
- Os quatro triggers de invalidação sobre `Product`, `Order`, `OrderItem` e
  `ExternalPaymentRecord` também são isolados em transações curtas, com os
  mesmos timeouts. O lock de `CREATE TRIGGER` não atravessa a migration longa
  do modelo de integração.
- A migration principal cria somente objetos novos. FKs nela adicionadas têm
  o lado filho novo e vazio; não há backfill nem índice bloqueante em tabela
  operacional preexistente dentro dessa transação.

O start de todos os processos repete os gates estritos. Isso fecha a corrida
entre builds/deploys paralelos no Railway e também protege restarts posteriores.

## Falhas e recuperação

- `migration.*.authoritative` ou `migration.*.checksum`: não iniciar nenhum
  binário novo; verificar o artefato e `_prisma_migrations`. Não editar uma
  migration já aplicada.
- `migration.unresolved`: deixar o dono de migration terminar. Se houve falha,
  diagnosticar, corrigir por roll-forward e usar `prisma migrate resolve`
  somente depois de verificar o estado físico do catálogo.
- `catalog.index.*`: consultar `pg_index.indisvalid`, `indisready` e `indislive`.
  Índice concorrente inválido deve ser removido com `DROP INDEX CONCURRENTLY`
  antes de reexecutar a migration.
- `catalog.*` ou `data.*`: manter flags desabilitadas e corrigir por nova
  migration; nunca contornar o gate no comando de start.

As migrations são aditivas e o rollback operacional preferido é voltar o
binário/flags enquanto o schema novo permanece. Não remover colunas, enums,
tabelas ou constraints durante o rollback de aplicação. Alterações destrutivas
exigem uma migration posterior, após confirmar que nenhum binário antigo ou
novo depende do objeto.

Se o binário da API for revertido para uma versão anterior à Onda 3, mantenha o
freeze de criação de tenant/superadmin. O fluxo antigo não executa
`provisionTrialWithin`; antes de reabrir onboarding, restaure o binário novo ou
provisione a assinatura por operação transacional auditada e confirme o gate.
