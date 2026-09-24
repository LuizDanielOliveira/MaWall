# Concorrência no catálogo de permissões — 23/09/2026

O `release:verify` de `922a950700c8b642578ab349c5f938f6e70a8234`
passou em 26 fases, incluindo 8.068 testes unitários API, 2.947 contratos do
painel e 841 do cardápio. Parou em PostgreSQL: **801 aprovados e 4 reprovados**.
As quatro falhas de provisionamento reportaram `Permission_key_key` na
materialização do catálogo global. O recibo original continua `NO_GO` em
`artifacts/release/922a950700c8b642578ab349c5f938f6e70a8234/evidence.json`.

## Causa e alteração

Duas criações de conta podem ler a mesma permissão ausente. O `upsert` com
`update: {}` não assegurava uma única inserção concorrente nesse caminho do
Prisma; uma execução perdia a disputa pela chave global. A reprodução isolada
do teste original falhou em **4 de 11 casos** antes de qualquer alteração.

A fábrica agora insere as permissões ausentes em lote com
`createMany({ skipDuplicates: true })` e relê os IDs efetivamente persistidos.
Ela preserva IDs e metadados existentes, recusa catálogo ainda incompleto e
continua derivando os cargos exclusivamente das definições versionadas.
Não há migração nem alteração nos cargos e vínculos de restaurantes existentes.

## Provas focadas

- **11/11 unitários**: catálogo completo/incompleto, ID inserido pelo
  concorrente, falha de escrita e recusa de catálogo não confirmado.
- **13/13 com PostgreSQL real descartável**: duas conexões sincronizadas após
  lerem a mesma lacuna, preservação de ID/metadados, replay e provisionamentos
  com a mesma chave e com chaves diferentes. Os cargos do tenant preexistente
  permanecem iguais. O catálogo da disputa usa schema próprio dentro do banco
  descartável, sem apagar permissões globais de outras fixtures.
- Revisão independente da resolução global, do chamador e dos vínculos de
  cargos, sem mutações adicionais.
- Lint dos três arquivos alterados e typecheck da API aprovados.

Logs locais: [reprodução anterior](../../../.tmp/factory-permission-pg-1790197780715.log),
[unitários](../../../.tmp/factory-permission-unit-1790198042657.log) e
[PostgreSQL após correção](../../../.tmp/factory-permission-pg-1790198056361.log),
[lint](../../../.tmp/factory-permission-lint-1790198133946.log) e
[typecheck](../../../.tmp/factory-permission-typecheck-1790198198882.log).

Essas provas focadas não convertem o recibo reprovado em aprovação integral.
O SHA resultante do merge precisa de sua própria execução formal e conferência
de publicação. Provas de restore, rollback e monitoramento de SHAs anteriores
continuam identificadas pelos respectivos artefatos e datas.
