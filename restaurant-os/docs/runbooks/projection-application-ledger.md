# Projeções: recibos, reconciliação e manutenção

A migração `20261013183000_projection_application_ledger` é aditiva. Preserva as visões e o `lastGlobalSeq` existente; marca checkpoints anteriores como `repairRequired`. Não reconstrói dados durante o boot. Não executar este procedimento em produção como parte de um teste local.

## Contrato e custo

`globalSequence` ordena alocações, não commits PostgreSQL. O trigger `event_store_projection_enqueue` insere uma aplicação por assinatura na mesma transação do evento, inclusive em inserts SQL/Prisma diretos. Recibo e alteração da visão confirmam juntos, sob advisory lock por projeção e fence da lease do job. Eventos confirmados abaixo do high-water continuam pendentes e são processados. Rollback não deixa recibo nem efeito confirmado.

O índice `(projectionName, generation, appliedAt, globalSequence)` busca pendências sem reler todos os recibos aplicados a cada tick. A carga de escrita adicional é uma linha por evento e por projeção interessada. A geração atual deve ser retida enquanto o evento existir: nunca eliminar recibos atuais por idade. O FK ao evento elimina recibos quando a política autorizada elimina o próprio evento; não torna permitido excluir o journal financeiro.

Registro inicial e rebuild usam `LOCK TABLE EventStoreEntry IN SHARE MODE` para aguardar escritores anteriores e estabelecer um corte entre histórico e trigger. O registro grava apenas assinatura/limite; o backfill posterior é paginado, por padrão 500 eventos por transação. O rebuild também limpa a visão sob essa barreira: é uma operação de manutenção, pode bloquear escritores e deixar a visão parcial durante a recuperação. Não há lock global de escritores no consumo normal. Os escritores canônicos continuam serializando versões do mesmo agregado via DomainEventsService; imports diretos devem respeitar essa ordem semântica. O ledger não corrige streams historicamente contraditórios.

Uma nova geração permite retomar um rebuild interrompido por `catch-up`, sem apagar recibos em massa. Gerações anteriores podem ser removidas com `prune`, em lotes de no máximo 500, sem tocar nos eventos ou nos recibos atuais. Acompanhar tamanho de tabela/índices, gerações antigas e pendências; não inferir backlog por `max(globalSequence) - lastGlobalSeq`.

## Atualização controlada

### Atualização aditiva sem reconstrução histórica

A atualização do código pode preservar as visões atuais e manter
`repairRequired=true`. Esse caminho não certifica consistência histórica nem
resolve eventos criadores ausentes. O registro da assinatura usa o
`lastGlobalSeq` legado como início do backfill; não chama `reset()` nem reproduz
eventos anteriores ou iguais a esse cursor. Após o corte, o trigger registra
as aplicações novas. O indicador de reparo continua visível no diagnóstico e
nos logs, sem impedir o consumo normal.

Antes desse caminho, ensaiar em restauração isolada do backup e comprovar:

- Os seis checkpoints existem e correspondem às visões; nenhum cursor foi
  zerado, recuado ou avançado manualmente. Visão populada sem checkpoint é
  bloqueador, pois o backfill começaria do zero.
- Todos os consumidores e escritores antigos estão parados durante o corte.
  Não reiniciar binários antigos depois de ativar a assinatura.
- Executar somente migrações e `catch-up` para cada projeção, em processo
  dedicado sem HTTP, schedulers ou monitor de deadlines. Não executar
  `rebuild`, `reset` ou `prune`, nem limpar `repairRequired`.
- Registrar eventos relevantes acima de cada cursor. Com backlog zero,
  comparar fingerprints completos das seis visões antes/depois; havendo
  backlog, explicar cada alteração pelos eventos efetivamente consumidos.
  Preservar IDs e fatos históricos de deadlines, incluindo `breachedAt` de
  registros resolvidos. Domínio, eventos e alertas não devem mudar quando não
  há eventos pendentes que justifiquem o efeito.
- Uma segunda chamada de `catch-up` deve aplicar zero eventos; confirmar
  assinatura ativa, backfill concluído e ausência de pendências do novo ledger.
  `pending=0` não permite declarar `CONSISTENT` enquanto o reparo histórico
  continua exigido.

Esse procedimento adia a reconstrução para uma manutenção própria. O replay
histórico descrito abaixo só é apropriado quando a restauração demonstra que
os eventos reconstituem todos os fatos necessários. Em particular, não usar
o reset de `order_deadlines` quando perderia histórico de atraso já resolvido.

### Reconstrução histórica em manutenção

1. Registrar backup, contagens e diagnóstico canônico por filial. Drenar/parar **todos** os consumidores antigos de projeções, inclusive jobs BullMQ e timers. Não misturar runner antigo baseado apenas no cursor e runner novo: o antigo não grava recibos e poderia causar reaplicação de incrementos pelo novo.
2. Aplicar migração e atualizar todos os consumidores. A fila cobre novas escritas após ativação da assinatura; backfill retoma o trecho posterior ao cursor antigo. `REPAIR_REQUIRED` continua explícito para a parte histórica não comprovada. A migração sozinha não cura as lacunas antigas nem o estorno já ignorado.
3. Em janela aprovada, suspender consumidores de leitura da projeção escolhida e concorrentes administrativos. No diretório `restaurant-os/services/api`, com `DATABASE_URL` do ambiente correto já fornecida pelo operador, executar:

   ```sh
   pnpm projections:maintain status
   pnpm projections:maintain rebuild bill_state --confirm-maintenance
   pnpm projections:maintain status bill_state
   ```

   Repetir individualmente para `order_state`, `order_item_state`, `table_session_state`, `cash_register_state` e `order_deadlines`. O comando é um processo dedicado sem HTTP, schedulers ou chamadas a provedores. Todas as visões são globais: não usar este comando como ação de usuário de uma filial.
4. Em interrupção **após** criação da geração, executar `pnpm projections:maintain catch-up bill_state`; não iniciar outra geração sem motivo. Se o reset falhar, a transação reverte visão e metadados juntos. Após sucesso, verificar `subscriptionActive`, `repairRequired=false`, backfill concluído e `pending=0`. `caughtUp` descreve consumo de eventos, não prova igualdade com os dados canônicos.
5. Repetir diagnóstico canônico e resolver ausência de eventos de abertura, streams incompletos e divergências antes de liberar os consumidores. Rebuild não inventa fatos faltantes. Retomar os processos atualizados e observar `projection_repair_required`, `projection_catch_up_failed` e fila pendente.
6. Fora do pico, usar `pnpm projections:maintain prune bill_state` repetidamente para limpar recibos de gerações substituídas, se necessário. Cada chamada apaga no máximo 500 linhas e preserva a geração corrente. Não existe limpeza automática por TTL.

Rollback de aplicação para o runner antigo não é suportado após a ativação do ledger. Em incidente, pausar consumidores e corrigir adiante; preservar eventos, recibos, geração e backup. Não rebaixar apenas o binário e assumir que o high-water antigo continua completo.

## Estornos e notificações

Novos `bill.payment_reversed` v2 carregam `status`, `totalCents` e `paidCents` recalculados sob lock de Bill. Eventos v1 são compensações por delta: o domínio proíbe estornar PENDING, portanto a compensação reduz dinheiro recebido. O handler preserva CLOSED/CANCELLED e OPEN legados, limpa `paidAt` quando o saldo deixa de quitar a conta e ignora repetição já aplicada. Delta que gera saldo negativo indica stream incompleto e falha explicitamente. O reparo do passado requer o rebuild controlado acima.

A resolução de alertas de deadline usa o mesmo `tx`. No worker, o runner estabelece contexto transacional ambiente e só entrega callbacks realtime após commit; em rollback eles são descartados. Essas notificações continuam best effort: falha após commit gera log e os clientes podem recarregar a visão. O CLI de manutenção resolve o estado persistido dos alertas sem emitir notificações históricas; usuários recarregam após a janela.

## Diagnóstico com orçamento

`ProjectionDriftService` mantém REPEATABLE READ, compara quatro visões críticas com a fonte canônica e conta a fila por geração/escopo, incluindo sequências inferiores ao high-water. Expõe `REPAIR_REQUIRED` e `backfillPending` separadamente. Não afirma consistência enquanto esses estados existirem.

O relatório interativo agora carrega no máximo 5001 linhas/grupos por fonte, agrega itens no PostgreSQL e limita amostras a 100. A transação tem teto de 15 segundos (o statement timeout configurado também se aplica). Acima de 5000 linhas/grupos por fonte responde `PROJECTION_DIAGNOSTIC_BUDGET_EXCEEDED`, sem certificar uma amostra como se fosse a filial inteira. Isso limita memória e duração, mas o PostgreSQL ainda pode precisar agregar/contar histórico. Reconciliação paginada completa de filiais acima desse teto permanece uma evolução; não há ganho percentual medido nem certificação de escala de produção.

## Gate de convergência

Com `TEST_DATABASE_URL` de PostgreSQL local descartável:

```sh
pnpm test:projections:postgres
pnpm test:unit --runTestsByPath src/bills/bill-reversal-projection.spec.ts src/projections/projection-drift.spec.ts src/projections/projection-drift.service.spec.ts src/projections/projection.scheduler.spec.ts
```

O runner cria e remove um banco `mawall_test_*`, aplica migrations e nunca usa `DATABASE_URL` como fallback. O corpus cobre commit tardio real em duas transações, registro/rebuild concorrente (terceira conexão somente para observar `pg_locks`), rollback, múltiplas réplicas, buracos de sequência por rollback, cursor migrado preservado, geração interrompida e perda de sinal de lease. Exercita também replay de todos os read models existentes e o evento v2 produzido pela rota de estorno com journal real. Não substitui homologação, backup/restore operacional nem ensaio de carga de produção.
