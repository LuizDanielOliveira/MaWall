# Operational snapshots: checkpoint e prova local de índices

Implementação local sobre `f9e80fbe77dd9d130b3da9cb2f81cbfe31ba8e39`, branch
`codex/go-operacao-20260923`. Não representa publicação nem aplicação de DDL em
produção. Não houve leitura de linhas produtivas, exclusão de dados, alteração
de TTL ou expansão de volume nesta frente.

## Captura sem repetir histórico idêntico

`LoadMonitorService` mantém o cálculo das nove métricas em cada observação
aceita, inclusive GET current, e a avaliação das transições de sobrecarga.
Histórico é inserido quando qualquer métrica muda ou quando a primeira captura
bem-sucedida observa pelo menos cinco minutos desde o último registro. Isso é
um limiar de heartbeat: agendamento, carga e indisponibilidade podem atrasar a
próxima execução; não existe promessa de observação durante uma interrupção.

Cada slot aceito atualiza `OperationalMetricCaptureCheckpoint`, uma linha por
tenant/filial. O advisory lock e o fence existentes continuam em uso; checkpoint,
snapshot, evento e outbox confirmam ou revertem na mesma transação. Slots
coalescidos sobrevivem ao reinício: replay igual devolve o estado confirmado,
slot mais antigo não publica efeito novo. Nenhum `capturedAt` histórico é
atualizado artificialmente. O endpoint de histórico continua retornando os
últimos 50 registros, agora uma série irregular de mudanças/heartbeats.

A migration aditiva `20260923120000_operational_capture_checkpoint` cria a
tabela vazia com chave primária tenant/filial, FK composta e CHECKs de tempo e
contagens. A primeira observação adota o último histórico existente, sem
backfill. O gate de isolamento foi corrigido para reconhecer `@@id` composto
como índice válido; oito testes cobrem prefixos corretos/incorretos, sem
relaxar a exigência de tenant/filial nem criar índice duplicado.

Provas locais com Node 22.23.2:

- 55/55 testes unitários em load-monitor, load-metrics e background-job.processor.
- API `tsc --noEmit -p tsconfig.build.json`: passou na rodada de implementação.
- ESLint dos quatro arquivos operational-load alterados: passou.
- Tenant isolation: 164 modelos, 61 relações compostas, 117 constraints.
- [PostgreSQL isolado](operational-capture-checkpoint-local-2026-09-23.json):
  10/10 cenários do monitor + 4/4 channel-finance-ledger; duas suites passaram
  novamente após a versão final da migration e ajustes de lint. Cluster com
  SCRAM em loopback, diretório privado, servidor parado e cluster removido.

Os cenários de banco incluem transação falhando após evento/outbox, duas
réplicas no mesmo slot, heartbeat, retry coalescido após reinício, falha na
segunda filial de um tick, concorrência coalescida, falha após atualizar só o
checkpoint, recuperação/reentrada em sobrecarga, GET fresco entre ticks e
adoção de snapshot produzido por binário antigo durante rollout.

Com dados constantes e cron de 15 s alinhado, o histórico passa de 5.760 para
cerca de 288 registros/dia/filial. A linha de checkpoint continua sendo
atualizada; isso reduz crescimento de histórico e seus índices, não elimina
WAL nem libera os gigabytes já ocupados. Mudanças reais são sempre registradas.

Limite de downgrade: a migration é compatível com o esquema anterior, mas o
binário antigo ignora o checkpoint. Antes de voltar a esse binário é necessário
quiescer/drenar o job e seus slots pendentes; replay de slot coalescido não deve
ser entregue ao consumidor antigo. A prova de rollback de artefato anterior
não certifica automaticamente esse novo contrato.

## Remoção do índice curto: efeito local comprovado, troca de desempenho

O [drill versionado](../../../scripts/drill-operational-index-local.mjs) cria
PostgreSQL 18 privado, 600 mil linhas sintéticas, 3 tenants, 15 filiais e os
três índices observados no inventário produtivo das 02:52 UTC. Há janelas
vencidas e recentes. Ele mede `EXPLAIN (ANALYZE, BUFFERS)` de histórico, último
snapshot, risco e retenção por filial e por tenant. As exclusões sintéticas de
retenção são revertidas em transação.

[Recibo completo](operational-index-local-2026-09-23.json). Primeiro ensaio
interrompido por incompatibilidade char/text em UNION do próprio harness:
[registro da tentativa](operational-index-local-first-attempt-2026-09-23.json).
O cast foi corrigido; a segunda execução concluiu todas as verificações. O
recibo final abaixo vem da terceira execução, que também validou o guard SQL
da proposta: recusa índice longo ausente, aceita as definições observadas e
aceita o índice curto já removido. A perda de desempenho no lote do tenant
apareceu nas duas execuções completas.

| Consulta                        | Antes (ms) | Sem índice curto (ms) | Recriado (ms) |
| ------------------------------- | ---------: | --------------------: | ------------: |
| Histórico 50                    |      0,032 |                 0,041 |         0,074 |
| Último snapshot                 |      0,017 |                 0,022 |         0,023 |
| Último risco                    |      0,018 |                 0,022 |         0,018 |
| Retenção: estatística da filial |     10,553 |                11,934 |        10,846 |
| Retenção: lote da filial        |      1,117 |                 1,289 |         1,409 |
| Retenção: estatística do tenant |    135,281 |                66,798 |        65,368 |
| Retenção: lote do tenant        |     72,999 |           **109,882** |        74,838 |

São medianas das três execuções aquecidas após a primeira, não SLAs. Os sete
conjuntos de resultados mantiveram o mesmo SHA-256 antes/depois/rollback. Todas
as 600 mil linhas permaneceram. Não havia dependência externa ou constraint no
índice curto da fixture. `DROP INDEX CONCURRENTLY` esperou um writer, enquanto
outro leitor e outro writer progrediram; a recriação concorrente também passou.

**Não foi comprovada ausência de regressão em todas as consultas.** O lote de
retenção com `branchId=null` mudou de acesso pelo índice curto para varredura
sequencial e ficou cerca de 50% mais lento nessa fixture; recriar o índice
reverteu a diferença. As consultas por filial usaram o índice longo sobrevivente.

A [proposta SQL](operational-index-consolidation-candidate-2026-09-23.sql) fica
fora de `prisma/migrations`, aguardando revisão dessa troca. Ela verifica nome,
definição, validade e dependências antes do DROP concorrente e mantém PK/FK,
índice longo, dados e TTL. O tamanho **histórico** do índice curto era
927.989.760 bytes; liberar esse espaço é uma hipótese operacional concreta,
não uma medição de espaço já recuperado. Recriar em produção exigirá espaço
para construção/WAL e pode demorar. DDL concorrente cancelado exige inspeção
de validade antes de nova tentativa.

Reprodução local (Windows, PG18 já instalado, sem URL de banco):

```powershell
node scripts/drill-operational-index-local.mjs --pg-bin <diretorio-pg18-bin> --report <arquivo-json-novo>
```

Esta prova compara 600 mil linhas sintéticas com aproximadamente 4,68 milhões
estimadas no banco real, hardware/cache diferentes e zero atividade comercial.
Ela sustenta a revisão da consolidação, não autoriza um deploy nem altera NO_GO.
