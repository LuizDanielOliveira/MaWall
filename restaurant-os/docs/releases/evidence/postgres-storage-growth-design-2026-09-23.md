# Crescimento de telemetria no PostgreSQL de 5 GB

**A capacidade continua urgente: 94,47% do volume usado na observação das
02:25 UTC.** O titular decidiu manter Hobby/5 GB. Esta análise identifica uma
redução concreta de gravações repetidas, mas **não altera a captura nesta
rodada**: a compactação correta precisa de um marcador durável por filial e
validação de concorrência. O simples descarte de amostras idênticas quebraria a
idempotência de retries parciais.

Fonte de código: HEAD `0fa0374535d722a55a64adacea55c806313c67b4`, branch
`codex/operacao-producao-20260923`, worktree `auditoria-main-20260921/MaWall`.
Houve revisão independente dos leitores e do contrato de retry. Nenhum código
de captura, TTL, flag, índice ou dado produtivo foi alterado; não houve DELETE,
VACUUM, REINDEX, reset de estatísticas, migração ou expansão do volume.

## Evidência autenticada

- [Capacidade às 02:25 UTC](postgres-capacity-readonly-2026-09-23T02-25-27-552Z.json).
- [Índices, flags, idade e composição às 02:52 UTC](postgres-metrics-storage-readonly-2026-09-23T02-52-40-999Z.json).
- [Observação anterior da retenção](postgres-retention-readonly-2026-09-22T18-50-39-925Z.json).

As consultas novas usaram `BEGIN TRANSACTION READ ONLY`, timeout de 8 s por
statement e 2 s para lock, encerradas com ROLLBACK. Somente catálogo, tamanhos,
contagens agregadas e flags não secretas foram persistidos. Credenciais ficaram
em memória. Colunas timestamp sem fuso são emitidas como texto SQL, com fuso do
banco `Etc/UTC`, evitando conversão acidental pelo Windows.

| Medida                                        |                                        Resultado |
| --------------------------------------------- | -----------------------------------------------: |
| Volume usado, série Railway 02:25             |              4.723.630.080 bytes / 5.000.000.000 |
| Margem naquela observação                     |                                276.369.920 bytes |
| Crescimento líquido nas 24 h da amostra       |                                         77,34 MB |
| `OperationalMetricSnapshot`, tabela + índices |                              4.013.588.480 bytes |
| Parcela do banco da aplicação                 |                                           94,71% |
| Heap/TOAST da tabela                          |                                997.408.768 bytes |
| Índices da tabela, 02:25                      | 3.016.179.712 bytes (75,15% do total da relação) |
| Tuplas vivas estimadas                        |                                        4.677.893 |
| Filiais com snapshots, 02:52                  |                                               15 |
| Snapshots nas últimas 24 h, contagem exata    |                                           86.400 |
| Snapshots vencidos segundo TTL de 90 dias     |                                                0 |

Na última hora consultada havia **3.600 linhas**. Descontando a primeira linha de
cada uma das 15 filiais, **todas as 3.585 comparações** tinham os mesmos nove
valores operacionais da amostra anterior; não ocorreu mudança. Dessas linhas,
3.360 estavam em NORMAL, sem fila, atraso, prazo estourado nem amostras de
preparo. Isso demonstra repetição nesta janela; não demonstra que uma hora de
movimento terá a mesma taxa.

A folga é pequena para uma base transacional e o crescimento exige ação. Não
foi fixada uma data de esgotamento: crescimento, WAL, manutenção e uso comercial
variam. A ausência de expirados significa que acionar novamente a retenção
vigente não libera a margem necessária agora.

## Origem das gravações e índices

`services/api/src/background-jobs/background-jobs.types.ts` agenda
`operational-load.capture` a cada 15.000 ms. O runtime observado não sobrescreve
esse intervalo. `LoadMonitorService.tick()` enumera todas as filiais e
`captureBranchOnce()` cria uma linha em cada slot, mesmo quando nada mudou.
São 5.760 linhas por dia por filial; 15 filiais explicam as 86.400 observadas.

Existe ainda um caminho sob demanda: `GET /operational-load/current` chama
`captureBranch()`, que também persiste. `OperationalRiskBadge` consulta esse GET
a cada 8 s quando o realtime está indisponível. A janela medida foi compatível
com o cron; o GET é uma fonte adicional possível, não foi contabilizado como
causa observada dos 86.400.

Índices efetivamente medidos às 02:52, todos válidos e com scans registrados:

| Índice                                                          |         Bytes |
| --------------------------------------------------------------- | ------------: |
| `OperationalMetricSnapshot_tenantId_branchId_capturedAt_id_idx` | 1.531.944.960 |
| `OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx`    |   927.989.760 |
| `OperationalMetricSnapshot_pkey`                                |   557.244.416 |

O PK atual é `load_` + SHA-256 hexadecimal, usado como recibo determinístico por
filial/slot; não pode ser removido para economizar espaço. O índice composto
longo inclui esse texto. O curto é prefixo do longo e candidato a consolidação
em trabalho separado, não prova de índice inútil. A regra de prefixo de B-tree
permite analisar essa possibilidade, mas não substitui EXPLAIN e carga do
histórico/retention/último snapshot no artefato restaurado.
[Documentação PostgreSQL 18](https://www.postgresql.org/docs/18/indexes-multicolumn.html).

Nenhum dos tamanhos prova bloat. Não foi feita proposta de VACUUM FULL: ele
reescreve a tabela, precisa de espaço extra e lock exclusivo. VACUUM comum
normalmente disponibiliza espaço para reutilização, sem diminuir o arquivo no
sistema operacional.
[Documentação PostgreSQL 18](https://www.postgresql.org/docs/18/routine-vacuuming.html).

## Retenção: ativa, porém não resolve esta janela

API, worker e worker-analytics têm `RETENTION_SWEEP_ENABLED=true` e
`RETENTION_PURGE_ENABLED=true`. Intervalo/lote não são sobrescritos: 24 h e
200 linhas por tenant/classe/passagem, além da passagem no boot. Foram vistos
300 runs `PURGE/COMPLETED` da classe nas últimas 24 h, zero exclusões e nenhuma
falha dessa classe nos sete dias consultados.

`retention-policy.ts` declara 90 dias para `OPERATIONAL_SNAPSHOT`. O mais antigo
continua em `2026-07-01 08:14:57.656`; o primeiro vencimento dessa amostra ocorrerá
em 29/09, caso política e linha permaneçam. Não há autorização nesta frente
para antecipar esse prazo. A classe compartilha o orçamento entre recursos,
incluindo o resumo de uso iFood.

Há também um desequilíbrio futuro: 200 exclusões diárias por tenant/classe não
acompanham 5.760 entradas por filial/dia. Mesmo um histórico estável de 5 minutos
geraria 288 entradas por filial/dia. Passagens extras por deploy/réplica não
constituem um dimensionamento garantido. Uma drenagem com orçamento de tempo e
lotes limitados deve preservar o TTL, holds, isolamento e capacidade de WAL;
alterá-la é frente distinta, sem purga antecipada.

## Contratos dos consumidores

A busca por modelo/tabela e consulta de histórico no código de apps, API,
packages e scripts identificou estes consumidores de runtime:

| Consumidor                                    | Dependência real                                      | Efeito de compactar estados iguais                                                                                                      |
| --------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `BrainService.state()`                        | Último risco                                          | Valor permanece; `capturedAt` do Brain é o instante do próprio request.                                                                 |
| `EvidenceService.gather()`                    | Último risco/contagens                                | Valores preservados; não calcula média histórica nem exige idade de 15 s.                                                               |
| `InitiativeService.gatherSignals()`           | Último risco e fila                                   | Valores preservados; previsão vem de serviço independente.                                                                              |
| `EpisodeService`                              | Última fila, atraso e risco                           | Não lê sequência da tabela; grava suas próprias observações episódicas.                                                                 |
| `OperationalLoadController.current()` / badge | Cálculo ao vivo no request                            | Precisa continuar calculando, não retornar cache de 5 minutos.                                                                          |
| `OperationalLoadController.history()`         | Últimos 50 registros, ordenados por `capturedAt`      | Alcance temporal muda: 50 amostras a 15 s cobrem 12m15s; 50 heartbeats a 5 min cobrem 4h05m. Não deve ser descrito como grade uniforme. |
| `LoadMonitorService`                          | PK por slot, último timestamp/estado e risco anterior | **Depende de recibo durável para deduplicar e rejeitar slots atrasados.**                                                               |
| Retention                                     | `capturedAt` e corte de 90 dias                       | Timestamp original não pode ser atualizado artificialmente para fingir frescor.                                                         |

Nenhum consumidor encontrado calcula média/percentil sobre essas linhas.
`prepP50/90/95/99` derivam dos eventos `order.sent`/`order.item.ready` na janela
de 120 minutos. `PatternService` usa sessões, status, kitchen tickets, contas e
turnos; `ForecastService` usa perfis, reservas e sessões, com sua própria tabela
e freshness. Não há método de histórico no cliente web atual. Watermark e
observabilidade do job acompanham conclusão da execução global, não amostras
da tabela.

Essa compatibilidade dos leitores não basta: séries irregulares exigem
ponderação por duração para futuros agregadores. O contrato de histórico deve
explicitar instantes de mudança, limites de observação e heartbeat; não se deve
inventar amostras de 15 s onde pode ter havido interrupção do worker.

## Bloqueio que impede um patch de descarte simples

1. A filial A persiste NORMAL no slot `t0`.
2. No slot `t15`, A está idêntica; um patch ingênuo não gravaria nada.
3. A filial B falha. O watermark global não conclui `t15`, permitindo retry.
4. O estado real de A muda para OVERLOAD.
5. O retry de `t15` não encontra seu PK, e o snapshot mais recente de A ainda é
   `t0`. Ele pode recalcular o estado atual e publicar sobrecarga com `occurredAt`
   antigo. Antes, o recibo de `t15` impedia repetir esse efeito.

O mesmo risco existe após reinício. Um cache de processo ou somente o watermark
global não atende ao caso. Este bloqueador foi confirmado na revisão
independente; não houve implementação parcial em produção ou no fonte.

## Proposta concreta para implementação dedicada

1. Acrescentar um **estado durável por tenant/filial**, de cardinalidade limitada,
   contendo último slot observado, métricas correspondentes e instante da última
   gravação histórica. FK composta mantém isolamento. Definir os campos de
   observação separados de `capturedAt` histórico; nenhum backfill destrutivo.
2. Sob o advisory lock da filial e o fence existentes, verificar o marcador
   antes de calcular: slot já concluído devolve seu estado autorizado; slot
   anterior ao marcador não gera efeito. Atualização do marcador, snapshot e
   evento precisam confirmar ou reverter na **mesma transação**.
3. Continuar cálculo e avaliação de alertas a cada 15 s e nos GETs atuais.
   Persistir toda mudança de qualquer uma das nove métricas; estado igual só
   gera heartbeat histórico. Dimensionar o limiar com a cadência para intervalo
   máximo de 5 min enquanto o worker está saudável, sem prometer heartbeat
   durante indisponibilidade. Todo ciclo atualiza o marcador durável, mesmo
   quando não cria nova linha histórica.
4. Preservar transição de sobrecarga e seu evento atômico. Expor contagem de
   capturas calculadas, mudanças persistidas, heartbeats e coalescidas nos
   resultados/observabilidade do job; redução de amostras deve ser visível.
5. Documentar o contrato irregular de `/history`, manter os timestamps reais e
   não converter ausência de coleta em continuidade fictícia. Caso seja
   necessário reconstruir grade regular, persistir cobertura/contagem de
   observações e definir fronteiras de lacunas, em vez de duplicar valores sem
   evidência.

Em uma janela **estável** como a observada, a hipótese de heartbeat de 5 min
reduz histórico de 86.400 para aproximadamente 4.320 linhas/dia nas 15 filiais
(~95%). Isso é projeção aritmética das linhas, não medição de bytes pós-deploy.
Mudanças reais continuam gravadas e diminuem o ganho; a guarda para manter o
heartbeat dentro de 5 min também pode aumentar ligeiramente a contagem. Updates
do novo marcador geram WAL/versões de linha e precisam ser medidos. Não se
liberam automaticamente os 4 GB históricos existentes.

Gates antes de integrar essa implementação:

- PostgreSQL isolado: réplicas concorrentes no mesmo slot; slot subsequente igual;
  mudança de cada métrica; entrada/saída/reentrada de sobrecarga; heartbeat no
  limite; clock/slot atrasado; duas filiais com falha parcial; restart e retry
  depois de coalescer; falha entre gravação do marcador e evento com rollback
  integral. Conferir contagem de eventos e outbox, não só retorno em memória.
- GET continua fresco após alteração da fila, inclusive entre dois ticks.
- Preservar os consumidores acima e documentar histórico sem viés por amostras.
- Medir linhas/dia, WAL, tuplas mortas do marcador, bytes de tabela/índices,
  tempo de lock e latência. Comparar janela estável e janela de mudanças; manter
  alarmes de capacidade e de falha do monitor durante a prova.
- Provar rollback da versão nova para a antiga com migração aditiva; não apagar
  amostras anteriores nem desativar os alertas para conseguir resultado verde.

**Decisão desta rodada:** evidência e desenho concluídos; implementação de
compactação permanece pendente do trabalho de estado durável e dos gates acima.
A pressão de capacidade continua registrada e não foi convertida em GO.
