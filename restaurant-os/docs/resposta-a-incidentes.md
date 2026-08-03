# Resposta a incidentes — MaWall Restaurant OS

**Estado:** baseline operacional para desenvolvimento, homologação e piloto
controlado. Os tempos abaixo são objetivos internos de mobilização, não um SLA
comercial. Antes de qualquer piloto devem existir contatos nominais e uma escala
de atendimento compatível com o horário prometido ao restaurante.

## Princípios de segurança

1. Segurança de pessoas, isolamento entre tenants e integridade financeira têm
   prioridade sobre disponibilidade ou velocidade de recuperação.
2. Diante de dúvida sobre uma ação autônoma, configure
   `AUTOPILOT_ENABLED=false`, preserve o journal e mantenha aprovação humana.
3. Não apague filas, DLQ, eventos, auditoria, logs ou registros para fazer um
   indicador voltar ao verde.
4. Segredos, tokens, cookies, dados pessoais, payloads e connection strings não
   entram em chat, ticket, canal de incidente, screenshot ou postmortem.
5. Rollback de código não reverte migration. Mudança de banco é corrigida por
   migration forward, com backup e evidência preservados.
6. Redrive nunca é automático. Primeiro corrija a causa e prove idempotência;
   depois siga o procedimento auditável de background jobs.

## Severidade e mobilização

| Nível    | Critério                                                                                           | Exemplos                                                                                                                                            |      Confirmação |          Atualização |
| -------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------: | -------------------: |
| **SEV0** | risco imediato de segurança, privacidade, integridade financeira ou efeito autônomo fora do limite | cross-tenant; credencial privilegiada comprometida; perda/corrupção financeira; exfiltração de PII; IA executando efeito inseguro em escala         |            5 min |        a cada 15 min |
| **SEV1** | serviço crítico indisponível ou processamento operacional interrompido sem contorno seguro         | API/readiness indisponível; PostgreSQL fora; nenhum worker; Redis/BullMQ crítico; DLQ não vazia; outbox bloqueado com impacto real; deploy quebrado |           10 min |        a cada 30 min |
| **SEV2** | degradação parcial, risco contido ou perda relevante de observabilidade                            | 5xx/latência acima do limite; scheduler atrasado; collector/Prometheus indisponível; uma função degradada com contorno seguro                       |           30 min |           a cada 2 h |
| **SEV3** | falha menor sem impacto operacional imediato                                                       | dashboard incorreto; warning isolado; documentação ou automação não crítica                                                                         | próximo dia útil | na mudança de estado |

Reclassifique para cima quando o impacto for desconhecido, crescer, atravessar
tenant, envolver pagamento/dado pessoal ou quando a telemetria necessária para
limitar o incidente estiver indisponível. Incidente de dados é no mínimo SEV1;
cross-tenant, credencial privilegiada ou risco financeiro não limitado é SEV0.

## Papéis

- **Incident Commander (IC):** declara severidade, mantém foco, autoriza mudanças
  de contenção e decide recuperação/encerramento. Não precisa ser a pessoa mais
  sênior, mas deve ter autoridade operacional durante o incidente.
- **Líder técnico/operações:** investiga, executa mudanças aprovadas e apresenta
  evidência objetiva ao IC.
- **Segurança e privacidade:** obrigatório em suspeita de acesso indevido, PII,
  credencial, cross-tenant ou abuso de IA; coordena preservação e jurídico.
- **Responsável de comunicação:** publica atualizações sem dados sensíveis para
  operação, clientes/controlador e liderança conforme o impacto.
- **Scribe:** registra linha do tempo, hipóteses, comandos autorizados, evidências
  e decisões em horário UTC. Horário BRT pode ser exibido adicionalmente.
- **Owner do domínio:** valida o comportamento de restaurante — pedidos, cozinha,
  delivery, pagamentos, caixa ou Sinapse — antes do retorno.

Uma pessoa pode acumular papéis em SEV2/SEV3. Em SEV0/SEV1, o IC não deve executar
sozinho todas as mudanças: mantenha segunda revisão para segredo, banco,
permissão, redrive, retenção e autonomia.

## Cadência de comunicação

Cada atualização contém somente:

- identificador, severidade, início e estado atual;
- impacto conhecido e limite ainda desconhecido;
- medidas de contenção concluídas;
- próximo teste/decisão e horário da atualização seguinte.

Não publique causa como fato antes de existir evidência. Use “hipótese em
investigação”. Mudança de severidade, expansão de escopo, risco de dados e
recuperação parcial são comunicados imediatamente, sem esperar a cadência.

## Fluxo de resposta

### 1. Detectar e validar

1. Confirme o alerta em uma segunda fonte: blackbox/`up`, health, métricas,
   traces redigidos ou estado do provedor.
2. Abra o incidente com ID opaco, por exemplo `INC-2026-0001`; nunca use tenant,
   e-mail, pedido ou usuário no título.
3. Registre hora UTC, alerta, revisão em produção, ambiente e primeiro sintoma.
4. Classifique a severidade pelo pior impacto plausível ainda não descartado.

### 2. Colocar o sistema em estado seguro

- Em qualquer suspeita de ação indevida, confirme `AUTOPILOT_ENABLED=false`.
- Suspenda deploys concorrentes, purges, restores, redrives e rotações não
  relacionados ao incidente.
- Preserve banco, outbox, event store, journal de IA, auditoria, DLQ e logs.
- Revogue sessões/segredos somente quando o vetor exigir; registre escopo e
  versão, sem copiar o valor do segredo.
- Não habilite timers inline em produção para contornar worker/Redis.

### 3. Conter com a menor mudança reversível

Prefira kill switch específico, retirada de uma revisão, isolamento de uma
integração ou redução de tráfego. Mudanças destrutivas exigem autorização do IC,
segunda revisão e plano de recuperação. Para suspeita cross-tenant, interrompa o
vetor antes de buscar disponibilidade total.

### 4. Diagnosticar

1. Construa uma linha do tempo com deploys, migrations, mudanças de variável e
   início do desvio.
2. Correlacione por `requestId`, `traceId`, execution ID ou ID técnico já
   autorizado; não pesquise por PII em ferramentas compartilhadas.
3. Compare versão afetada e última versão saudável.
4. Teste uma hipótese por vez e registre o resultado, inclusive negativos.
5. Se a observabilidade estiver comprometida, trate o limite do impacto como
   desconhecido e aumente a severidade.

### 5. Mitigar e recuperar

- Código: reverta para a última imagem comprovadamente saudável quando a
  compatibilidade expand/contract permitir.
- Banco: preserve migrations aplicadas; execute correção forward. Restauração é
  último recurso e segue RPO/RTO e o runbook de backup.
- Worker/Redis: recupere a dependência e espere heartbeat, snapshot, fila e lag
  convergirem; não faça redrive durante instabilidade.
- Kafka/outbox: preserve eventos pendentes, recupere o broker/publisher e
  reconcilie antes de marcar a integração como saudável.
- IA: recupere execuções pelo journal; não deduza sucesso pelo estado ambiente e
  não reative autonomia durante o incidente.

### 6. Validar retorno

Antes de declarar recuperação, confirme por pelo menos duas janelas de coleta:

- liveness e blackbox da API disponíveis;
- `/api/health/ready` 200 e PostgreSQL estável;
- `/api/health/background-jobs` 200 quando fila é obrigatória;
- worker ativo, snapshot fresco, DLQ zero e lag convergente;
- taxa de 5xx e p95 dentro da baseline;
- login, refresh, CSRF e WebSocket autenticado em smoke controlado;
- isolamento de tenant, pagamentos/caixa e projeções sem drift crítico;
- collector pode falhar sem derrubar o produto, mas sua recuperação continua
  como ação SEV2 aberta.

### 7. Encerrar

O IC encerra somente quando o impacto terminou, sinais permaneceram estáveis,
ações emergenciais foram removidas ou documentadas e existe owner para cada
pendência. Registre consumo de orçamento de erro e programe postmortem para
SEV0/SEV1; SEV2 recorrente também exige postmortem.

## Runbooks por alerta

Os títulos abaixo são âncoras estáveis usadas pelas regras Prometheus.

### MaWallApiTargetMissing

Trate como SEV1. Confirme blackbox e estado do deploy, verifique crash loop,
preflight e variáveis apenas por presença. Preserve a migration já aplicada e
faça rollback de código somente para imagem compatível. Consulte também
[deploy no Railway](./deploy-railway.md#verificacao-e-rollback).

### MaWallApiReadinessFailed

Trate como SEV1. Se liveness estiver verde e readiness falhar, investigue
PostgreSQL, pool, rede privada e timeout. Não enfraqueça readiness para restaurar
tráfego e não desfaça migration automaticamente.

### MaWallDatabaseNotReady

Mesmo procedimento de `MaWallApiReadinessFailed`. Confirme que o probe externo
está alcançando `/api/health/ready`; o gauge interno sozinho não comprova
disponibilidade contínua.

### MaWallJobsReadinessFailed

Trate como SEV1 quando fila é obrigatória. Verifique producer, Redis, heartbeat,
snapshot, scheduler lag e DLQ. Restaure worker/Redis; não ative fallback inline.

### MaWallWorkerMissing

Trate como SEV1. Confirme ausência por duas coletas, estado do processo worker,
papel `worker`, Redis e graceful shutdown. Só escale réplicas depois de corrigir
a causa e confirmar leases/idempotência.

### MaWallWorkerLaneMissing

Trate como SEV1. O contador agregado pode continuar positivo enquanto uma lane
inteira esta parada; use o label `lane` somente para localizar o servico
`worker-critical`, `worker-outbound` ou `worker-analytics`. No Railway, confira
se o ultimo deploy terminou em `Crashed`/`Stopped` depois de consumir
`restartPolicyMaxRetries=3`, preserve os logs sanitizados das tres tentativas e
corrija primeiro a causa do preflight, dependencia ou bootstrap. Faca um unico
redeploy controlado da mesma revisao corrigida; nao aumente o limite de retries,
nao ligue fallback inline e nao redirecione jobs para outra lane. Encerre apenas
depois de dois ciclos de coleta com
`restaurant_os_background_jobs_worker_lane_active{lane="<lane>"} >= 1`,
readiness verde, lag convergente e nenhuma nova DLQ.

### MaWallJobsSnapshotStale

Trate inicialmente como SEV1, pois o estado distribuído ficou desconhecido.
Verifique event loop da API, polling BullMQ e Redis. Um snapshot antigo nunca é
aceito como saudável.

### MaWallDeadLetterPresent

Trate como SEV1 sem período de tolerância e preserve o envelope. Primeiro
classifique a decisão terminal: use **redrive** somente quando a causa foi
corrigida, a idempotência foi provada e o efeito ainda precisa acontecer; use
**resolução sem replay** quando o envelope é artefato comprovado de rollout,
legado inválido ou efeito obsoleto e reexecutá-lo seria incorreto. Siga o fluxo
com preview autoritativo, MFA, journal e kill switch em
[background jobs](./background-jobs-operacao.md#retry-falha-e-dlq). Nunca remova
diretamente no Redis nem converta automaticamente todo dead-letter em replay.
Se o POST terminal retornar erro, perder a conexão ou coincidir com restart,
desligue **os dois** switches antes de qualquer retry e trate o resultado como
desconhecido. Consulte o journal e siga a
[recuperação de resolução interrompida](./background-jobs-operacao.md#recuperacao-de-resolucao-terminal-interrompida);
DLQ vazia e health verde, isoladamente, não provam conclusão ou enqueue.

### MaWallOutboxNotReady

Trate como SEV1 quando a outbox estiver habilitada. Confirme frescor do snapshot,
conectividade PostgreSQL/Kafka, processo relay e contagem por estado. Preserve os
eventos e seus leases; não marque publicação manualmente e não contorne a falha
com escrita direta no broker. Se o sinal estiver ausente, assuma o estado como
desconhecido até comprovar a coleta.

### MaWallOutboxDeadLetterPresent

Trate como SEV1 sem tolerância. Preserve envelope, tentativas, fingerprint do
erro e trilha de auditoria. Corrija a causa, prove idempotência no consumidor e
reconcilie o efeito externo antes de qualquer redrive manual. Nunca altere o
status para `PUBLISHED` sem confirmação verificável do destino.

Como o dead-letter bloqueia por segurança os sucessores da mesma partição, use
somente o fluxo protegido em
[background jobs](./background-jobs-operacao.md#dead-letter-e-redrive-do-outbox):
kill switch temporário, superadmin + MFA, confirmação exata tenant/evento,
motivo, advisory lock, CAS e auditoria transacional. Volte o kill switch para
`false` assim que a partição estabilizar.

### MaWallOutboxStaleProcessing

Trate como SEV1. Confirme que o lease realmente excedeu
`OUTBOX_LOCK_TIMEOUT_MS`, verifique se o heartbeat CAS deixou de renovar
`lockedAt`, e investigue crash/restart do relay e saúde do banco e do broker. O
mecanismo normal deve recuperar o lease expirado com fencing; não desbloqueie a
linha por SQL ad hoc durante a investigação.

Se houver `outbox_publish_wait_expired`, o evento já passou pela política
FAILED/DLQ e o publisher daquele processo está em quarentena. Reconcilie no
broker/consumidor a possível entrega tardia e só então reinicie o worker; nunca
faça redrive sem provar idempotência pelo `eventId`.

### MaWallOutboxBacklogOld

Trate inicialmente como SEV2 e promova a SEV1 se pedidos, pagamentos, caixa ou
integrações operacionais estiverem divergentes. Compare idade do evento mais
antigo, taxa de publicação, falhas e capacidade do broker/relay. Escalar réplicas
só é seguro após confirmar `SKIP LOCKED`, fencing e idempotência ponta a ponta.

### MaWallHttpLatencyP95High

Trate como SEV2, promovendo se pedidos, pagamentos ou caixa forem afetados.
Separe rota, status, banco e saturação; não use tenant ou ID de entidade como
label. Compare traces redigidos e revisão do deploy.

### MaWallHttpErrorRateHigh

Trate como SEV2 ou SEV1 no fast burn. Confirme volume mínimo, rotas afetadas e
blackbox. Ausência total de processo é coberta por `MaWallApiTargetMissing`, não
pela razão de 5xx.

### MaWallTelemetryTargetMissing

Trate como SEV2. Confirme Prometheus e collector; o produto deve permanecer
saudável. Durante outro incidente, perda de telemetria promove a severidade do
incidente principal porque o limite do impacto ficou desconhecido.

### MaWallCollectorExportFailures

Trate como SEV2. Inspecione fila/retry, memória e destino Tempo. Não habilite
exportador de debug detalhado com payload e não transforme falha do collector em
readiness da aplicação.

### MaWallTenantIsolationViolation

**Trate como SEV1.** Uma consulta dentro de uma requisição autenticada tocou
dados de outro cliente. Se `TENANT_GUARD_MODE=log`, a resposta **foi entregue** —
assuma vazamento até provar o contrário.

Ordem de trabalho:

1. Leia os rótulos do alerta: `model`, `operation`, `kind`.
   `kind=args` significa que a consulta declarou um `tenantId` diferente do
   autenticado — quase sempre um bug de código. `kind=result` significa que
   linhas de outro tenant **saíram** do banco — assuma exposição de dados.
2. Correlacione pelo log estruturado `event=tenant_guard_violation` e pelo
   `x-request-id` da janela para identificar rota, ator e tenants envolvidos.
3. Se `kind=result`: acione o processo de incidente de dados pessoais da
   [baseline LGPD](./lgpd-baseline-operacional.md). Registre quais tenants,
   quais campos e quantos registros.
4. Contenção: `TENANT_GUARD_MODE=enforce` transforma a violação em erro em vez
   de resposta entregue. É mais seguro para os dados e mais barulhento para a
   operação — decida com o dono do produto, e prefira enforce se `kind=result`.
5. Só depois corrija a consulta e adicione o escopo de tenant.

Não silencie este alerta. Ele não tem `for:` de propósito: uma única ocorrência
já é suficiente para acordar alguém.

### MaWallTenantIsolationMetricMissing

Trate como SEV2, e como **SEV1 se houver outro incidente aberto**. A série é
emitida sempre, inclusive zerada; sumir significa que perdemos a única evidência
de isolamento entre clientes e que uma violação passaria despercebida.

Causa mais comum: `/api/metrics` deixou de ser coletado. Em produção o endpoint
falha fechado (404) quando `METRICS_TOKEN` não está definido — confirme a
variável antes de investigar o Prometheus.

### MaWallIntegrationCommandBacklogOld

**Trate como SEV1 em horário de operação.** Existe comando de saída (aceite,
ack, preparo, despacho) **devido e não enviado** há mais de quatro minutos. O
iFood dá cerca de oito minutos para confirmar um pedido: passado esse prazo ele
cancela sozinho, com o cliente esperando e a cozinha eventualmente já
produzindo.

Este alerta detecta o que nenhum outro detecta: o comando que **nunca foi
tentado**. Ele fica `PENDING` com `attempts = 0`, então não aparece em contagem
de falha, de tentativa esgotada nem de dead-letter.

Ordem de trabalho:

1. Confirme se o worker da lane `outbound` está vivo (`MaWallWorkerLaneMissing`
   e `restaurant_os_background_jobs_worker_lane_active`). Sem ele, nada drena.
2. Veja `restaurant_os_integration_pending_commands` por tipo para separar
   "um pedido travado" de "a fila inteira parada".
3. Cheque `MaWallIntegrationPollingStale` e o estado das conexões: uma conexão
   `DEGRADED` continua drenando, mas uma credencial expirada faz todo envio
   falhar.
4. Não apague nem reenfileire linha do diário à mão: a `idempotencyKey` é o que
   impede pedido aceito duas vezes no parceiro.

### MaWallIntegrationPollingStale

**Trate como SEV1 em horário de operação.** Uma conexão viva está há mais de
cinco minutos sem sincronização bem-sucedida. O parceiro condiciona o status
**loja online** a um polling de no máximo trinta segundos, então na prática a
loja saiu do ar e nenhum pedido novo está entrando.

Verifique, nesta ordem: worker da lane `outbound`, credencial/segredo da
conexão, e o `lastErrorCode` da conexão na tela de Integrações. Nunca "resolva"
pausando a conexão — conexão pausada não volta a sincronizar sozinha e a loja
permanece offline.

### MaWallIntegrationConnectionDegraded

Trate como SEV2. `DEGRADED` não significa parceiro fora do ar: um guard de
paginação ou um cursor travado também degradam a conexão com o provedor
perfeitamente vivo. O ponto do alerta é que **ninguém sai de `DEGRADED`
sozinho** — a API não aceita transição manual para `ACTIVE`.

As duas únicas saídas são um **Testar conexão** com sucesso na tela de
Integrações ou uma sincronização bem-sucedida. Se o backlog de comandos também
estiver alto, trate primeiro o `MaWallIntegrationCommandBacklogOld`.

### MaWallIntegrationProbeNotReady

Trate como SEV2, e como **SEV1 se houver outro incidente aberto**. A sonda que
lê o banco e publica o estado das integrações falhou ou sumiu do scrape — ou
seja, voltamos ao silêncio que este grupo de alertas existe para acabar: o
marketplace pode parar de entregar pedido sem ninguém descobrir.

As séries são emitidas sempre, inclusive zeradas. Causas mais comuns:
`/api/metrics` deixou de ser coletado (confirme `METRICS_TOKEN` antes de
investigar o Prometheus) ou o processo da API está sem acesso ao PostgreSQL —
neste caso `MaWallDatabaseNotReady` também estará ativo.

## Incidentes de segurança, LGPD e IA

Para possível incidente de dados, siga também
[baseline LGPD](./lgpd-baseline-operacional.md#incidente-de-dados). Segurança e
jurídico determinam comunicação ao controlador, ANPD e titulares; engenharia
não promete prazo legal nem comunica exposição sem essa coordenação.

Para execução da Sinapse, siga
[execução recuperável](./ai-action-execution-runbook.md#resposta-a-incidente).
Preserve `AiActionExecution`, recomendação, auditoria e eventos. Rearme somente
após cumprir todos os gates do runbook e em canário de baixo risco.

## Postmortem

O documento não contém segredos, payloads ou PII e inclui:

1. resumo executivo e impacto mensurável;
2. início, detecção, contenção, recuperação e fim em UTC;
3. SLO/orçamento consumido e como o incidente foi detectado;
4. causa raiz baseada em evidência e fatores contribuintes;
5. o que funcionou, o que atrasou e onde faltou sinal/runbook;
6. ações corretivas com owner nominal, prazo, prioridade e teste de verificação;
7. decisão explícita sobre novos alertas, testes de regressão e fault injection.

Não use “erro humano” como causa raiz. A ação só é concluída quando o controle e
seu teste estão versionados e a evidência foi anexada sem dados sensíveis.

## Exercícios

Antes do shadow pilot, execute em homologação:

- tabletop SEV0 de cross-tenant/segredo privilegiado;
- indisponibilidade de API/PostgreSQL;
- parada de worker/Redis e recuperação do lag;
- DLQ sintética e redrive manual;
- collector/Tempo indisponível sem impacto na API;
- ação de IA interrompida antes e depois do commit de domínio.

Cada exercício gera ID, timeline, sinais observados, gaps, owners e prazo. Nada
é executado contra produção como parte do exercício.
