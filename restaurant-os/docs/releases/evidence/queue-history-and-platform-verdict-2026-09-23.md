# Filas: acervo histórico e operação corrente

Observação autenticada somente leitura em 23/09/2026, 02:48–02:53 UTC. Nenhum job foi removido, reexecutado, criado ou alterado; nenhuma flag foi modificada. Credencial Redis obtida pelo Railway CLI em memória; a evidência não contém credenciais, payloads, IDs brutos de jobs ou mensagens de erro brutas.

## Evidências

- `payment-queue-readonly-2026-09-23T02-41-26-403Z.json`: referência anterior, contagens critical 3.002, outbound 18 e DLQ 71.042.
- `queue-incident-readonly-2026-09-23T02-48-22-495Z.json`: inventário das falhas retidas nas quatro filas de origem e amostra estratificada de 695 envelopes da DLQ.
- `queue-incident-readonly-2026-09-23T02-53-12-193Z.json`: segunda leitura, categorias de motivo refinadas e comparação por fingerprint sem divulgar a mensagem original.

## O que está comprovado

| Fila | Falhas retidas | Distribuição temporal completa das falhas retidas | Falha mais recente |
| --- | ---: | --- | --- |
| critical | 3.002 | 3.000 `projection.catch-up` em 19/07; 2 `operational-alerts.scan` em 27/08 | 27/08/2026 00:25:13.350 UTC |
| outbound | 18 | 18 `outbox.relay` em 07/09 | 07/09/2026 09:41:14.855 UTC |
| analytics | 2.762 | `operational-load.capture`: 2.133 em 18/07 e 629 em 19/07 | 19/07/2026 02:55:02.518 UTC |
| legacy | 0 | Nenhuma falha retida | — |

Não houve falha retida com data nas últimas 24 horas. As contagens ficaram iguais nas leituras; a DLQ permaneceu em **71.042**, sem crescimento observado entre a referência 02:40 e a leitura 02:53. Isto não é uma medição contínua nem prova de ausência de toda falha transitória.

As filas correntes apresentaram `wait=0`, `paused=0`, `prioritized=0`. Na segunda leitura havia um job ativo na critical; as demais estavam sem job ativo. Os jobs delayed são separados do acervo de falhas e não são, por si só, atraso operacional.

`payment.reconcile` concluiu com `executed=true` a cada cinco minutos, inclusive 02:24, 02:29, 02:34, 02:39, 02:44 e 02:49 UTC. As execuções observadas retornaram zero cobranças varridas, zero refunds reclamados e zero falhas. `public-order.expire` também executou, inclusive 02:50 UTC, sem itens elegíveis. O retorno BullMQ é `{ executed, detail }`: procurar contadores somente na raiz produz um `{}` enganoso. Estas execuções provam funcionamento do scheduler/consumidor, **não** processamento de um estorno real nessa janela.

## Causas e limites da amostra

A amostra DLQ contém 500 envelopes do início da lista, 100 do fim e cinco em cada um de 19 pontos intermediários (695 IDs distintos). Não é censo nem amostra aleatória: suas proporções não devem ser extrapoladas para os 71.042.

- 431 `outbox.relay`, 205 `projection.catch-up`, 57 `operational-load.capture`, 2 `operational-alerts.scan`.
- 675 envelopes falharam em 18–19/07, 2 em 27/08, 18 em 07/09.
- Tipos: 412 `DriverAdapterError`, 252 `PrismaClientKnownRequestError`, 29 `LoadMonitorTickError`, 2 `AlertsEngineScanError`.
- As 18 falhas de 07/09 têm a mesma categoria comprovada: **não foi possível iniciar uma transação de banco**. Não há evidência suficiente nesta leitura para atribuir especificamente a timeout, falta de conexões ou lock.
- As falhas de projeção e captura de julho compartilham um fingerprint de erro Prisma em consulta ao banco. O fingerprint normalizado de `PrismaClientKnownRequestError`, `46f1922f8d4e3b69ef703157af42603f3d00c4176f59e0adc398ab5340e40bf9`, aparece em 201 dos 695 envelopes. A igualdade demonstra a mesma mensagem sanitizada; não demonstra sozinha a causa física do incidente.
- As classes `LoadMonitorTickError` e `AlertsEngineScanError` agregam falhas por filial e não identificam a falha original. Outros fingerprints já não têm fonte correspondente retida. Não inventar causa específica nem afirmar que todos os envelopes são descartáveis a partir desta amostra.

## Por que o acervo permanece

O código atual retém falhas de origem por sete dias/5.000 registros, política aplicada ao finalizar falhas; ela não comprova limpeza imediata de registros antigos. A DLQ recebe envelopes para análise e não tem consumidor que os execute automaticamente.

O reconciliador limita a recriação histórica a 20.000 envelopes (`5.000 × quatro filas`). Acima do teto ele continua somente a limpeza já autorizada por tombstones; novas falhas vivas continuam sendo registradas. Portanto aumentar o teto não resolve o acervo e não é indicado.

A tela autenticada observada pelo operador da tarefa confirmou limpeza/descarte desativados e inventário parcial. O código exige `BACKGROUND_JOBS_DISCARD_ENABLED=true` e não permite `DEAD_LETTER_SWEEP_ENABLED=false` para a limpeza automática. Nenhuma configuração foi alterada nesta investigação.

O resumo administrativo examina no máximo 2.000 envelopes; o planejador de limpeza examina no máximo 5.000 e adota no máximo 200 grupos por passagem. `awaitingHumanGroups=0` com `scanExhausted=false` significa zero **na parte examinada**, não ausência global de casos manuais.

## Correção feita no painel

O banner tratava esse zero parcial como prova de “Tudo estável” e ignorava erro da consulta DLQ. Agora considera erro, leitura incompleta, histórico com limpeza desativada, histórico com limpeza habilitada e fila vazia confirmada. O total histórico não é descrito como quantidade de trabalhos atuais parados. A alteração não muda dados nem política de descarte.

Validação local: 32 testes passaram (9 do veredito, 13 de contraste e 10 contratos existentes de honestidade/provisionamento), TypeScript web e lint dos arquivos alterados passaram. Não houve validação desta nova interface publicada nesta frente.

## Próximo passo operacional concreto

1. Preservar esta evidência e concluir inventário paginado, com classificação por grupo e marcação explícita de completude. Não ampliar a leitura síncrona do painel para 71 mil hashes por requisição.
2. Para cada grupo, usar as regras já existentes de `dead-letter-classifier.ts` e `dead-letter-disposition.ts`. `projection.catch-up`, `operational-load.capture`, `operational-alerts.scan` e `outbox.relay` podem ser auto-superados **somente** quando o envelope é válido e expirado; validar que ticks posteriores executaram antes de uma campanha.
3. Preparar campanha limitada de descarte auditado de grupos auto-superados, com preview, motivos, fence/tombstone e diário durável existentes. A habilitação e a execução são ações operacionais separadas, ainda não realizadas. Não usar `DEL`, flush ou retry em massa.
4. Preservar para análise humana `MONEY`, `HUMAN_ONLY`, `POISON` e grupos dentro do horizonte de replay. Não inferir que não existem no restante da fila não examinado.
5. Após eventual campanha, comparar total DLQ, falhas retidas e novos envelopes; manter alerta de falha recente separado de aviso de acervo histórico. A readiness de serviço não deve virar 503 permanente só porque existem recibos antigos.
