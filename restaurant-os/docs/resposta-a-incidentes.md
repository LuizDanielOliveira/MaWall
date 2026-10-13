# Resposta a incidentes — MaWall Restaurant OS

### MaWallCommandBudgetBurn

Trate inicialmente como **SEV2**. `operations-owner` confirma em 30 minutos.
Identifique o rótulo `journey` (pedido, pagamento ou entrega), compare as janelas
de 5 min/1 h e confira o volume de tentativas e a versão indicada. Examine
probes, logs por correlation ID e dependências; uma falha antes da API pode não
entrar no denominador. Não reenviar cobranças sem consultar a tentativa existente.

O objetivo inicial de 99,5% é disponibilidade dos comandos HTTP selecionados,
não liquidação/entrega física. Recusas 4xx ficam fora do denominador e precisam
ser inspecionadas separadamente. Baixo tráfego/série ausente é evidência
insuficiente, não aprovação. Após corrigir a causa, confirme queda na janela
curta e teste o fluxo autorizado; o silêncio do alerta sozinho não fecha o
incidente. Definição, limites e simulação: [SLO por jornada](agency-evolution/journey-slo.md).

Os ensaios locais não confirmam entrega deste alerta a uma pessoa nem seu
roteamento em homologação/produção. Mantenha os probes e o deadman existentes.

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

## Dono e prazo dentro do alerta

Às 3 da manhã a notificação precisa responder sozinha a três perguntas: **de
quem é isto**, **em quanto tempo alguém precisa assumir** e **de qual versão do
código estamos falando**. Enquanto qualquer uma delas mora só em comentário ou
só em prosa, quem foi acordado tem de ir caçar a resposta em outro lugar — que
é exatamente o momento em que ninguém tem paciência para caçar. As três são
campo nas 44 regras de `deploy/observability/prometheus/alerts.yml`.

### `owner` — de quem é (rótulo)

O vocabulário não é novo e não descreve pessoas: são os papéis de autoridade já
declarados em `roles:` do `authority.yml` do control plane, transliterados para
minúsculas com hífen. Nome de pessoa apodrece na primeira mudança de escala; o
papel sobrevive, e é a escala de plantão que diz quem o exerce hoje. O papel
também é o que diz **o que quem atende pode decidir sozinho** — é a mesma
autoridade que a seção Papéis distribui durante o incidente.

| `owner`             | Papel em `authority.yml` | Autoridade declarada                             | Alertas                                                                      |
| ------------------- | ------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------- |
| `operations-owner`  | `OPERATIONS_OWNER`       | staging, canário, alerta, rollback e incidente   | disponibilidade, frota, workers, outbox/inbox, HTTP, telemetria, integrações |
| `data-backup-owner` | `DATA_BACKUP_OWNER`      | backup/restore e mutação de dado persistido      | backup vencido, armazenamento do PostgreSQL, as duas DLQ                     |
| `security-reviewer` | `SECURITY_REVIEWER`      | autenticação, tenant, segredo, cadeia e abuso    | isolamento entre clientes e a política fail-closed de rate limit             |
| `business-owner`    | `BUSINESS_OWNER`         | oferta, preço, KPI, piloto e aceitação econômica | verdade da loja pública e a política de uso do aplicativo iFood              |

O corte entre `operations-owner` e `data-backup-owner` no PostgreSQL não é
arbitrário: armazenamento se resolve **expandindo ou recuperando dado**, que é
autoridade de dado persistido; conexões e pool se resolvem **reduzindo
concorrência ou reiniciando**, que é autoridade de operação. Redrive de DLQ cai
do lado do dado persistido pela mesma régua — e por isso nunca é automático.

### `sla` — em quanto tempo (rótulo)

O valor é a coluna **Confirmação** da tabela de Severidade e mobilização,
escolhida pela SEV que o runbook do próprio alerta já declara em `Trate como
SEVn`. É prazo de **confirmação** — alguém assumiu e está olhando —, nunca de
resolução, e continua sendo objetivo interno de mobilização, não SLA comercial.

| SEV    | `sla`               |
| ------ | ------------------- |
| `SEV0` | `5m`                |
| `SEV1` | `10m`               |
| `SEV2` | `30m`               |
| `SEV3` | `next-business-day` |

Rótulo e não anotação, de propósito: rótulo entra na série `ALERTS`, então
"quantos alertas de `sla=10m` estão abertos agora?" vira consulta, painel e
roteamento. Anotação não entra em nenhum dos três — um prazo que não é rótulo
continua não sendo mensurável, só mais bem escrito.

O `sla` é o **piso** da regra, não o teto do incidente: as promoções que cada
runbook descreve (`SEV2 e eleve para SEV1`, `SEV1 se houver outro incidente
aberto`) continuam valendo e encurtam o prazo quando se aplicam.

### `release` — de qual versão (anotação)

Anotação e **não** rótulo, de propósito: rótulo é identidade do alerta no
Alertmanager. Um SHA no rótulo faria todo alerta aberto resolver e disparar de
novo a cada deploy, e a versão — que existe para dar contexto — viraria a maior
fonte de ruído do canal. Anotação viaja na notificação sem tocar a deduplicação.

O valor sai de `restaurant_os_build_info`, publicado em `/api/metrics` pelo
mesmo `resolveBuildIdentity` que responde `/api/health/version` e
`/api/health/fleet` — o commit não é redigitado em lugar nenhum. A consulta usa
`last_over_time(...[6h])` porque o alerta que mais precisa nomear a versão é
justamente o que dispara **quando a API parou de ser coletada**: sem a janela, o
SHA sumiria no instante em que ele é mais necessário.

`release: unknown` significa build sem procedência (nenhum `APP_GIT_SHA`,
`RAILWAY_GIT_COMMIT_SHA` nem `dist/build-info.json`), nunca um commit chamado
`unknown` — a série simplesmente não é publicada quando o commit é desconhecido.
Durante um rolling deploy convivem dois SHAs e `topk(1, ...)` escolhe um; quem
denuncia a divergência entre réplicas é `MaWallFleetUnhealthy`, não este campo.

A consulta é repetida idêntica nas 44 regras em vez de sair de uma regra de
gravação compartilhada: grupos do Prometheus avaliam concorrentemente, e um
alerta sem `for:` (`Watchdog`, `MaWallTenantIsolationViolation`) poderia disparar
antes de a regra de gravação ter rodado e nomear `unknown` sem motivo. O
contrato de operações exige que as 44 cópias sejam idênticas, então mudar a
janela continua sendo uma edição só.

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

### Watchdog

**Este alerta não é um incidente. O incidente é a ausência dele.**

O `Watchdog` dispara sempre (`expr: vector(1)`, sem `for:`) e sai por rota lógica
própria, repetindo a cada 1 minuto. Ele não mede nada do MaWall. O Worker o
consome apenas como heartbeat e **não o retransmite para uma pessoa**.

Todos os outros alertas deste arquivo dependem exatamente das peças que o
Watchdog vigia. Quando elas morrem, nenhum alerta dispara — e uma caixa de
entrada silenciosa fica indistinguível da de uma noite sem incidente. O
Watchdog existe para quebrar essa ambiguidade invertendo o sinal.

#### O que o batimento prova — e o que ele NÃO prova

Leia esta tabela antes de confiar no verde. O Watchdog percorre a rota lógica
`heartbeat-watchdog`; SEV0 e warning usam `plantao-critico` e
`plantao-webhook`. Os três nomes preservam políticas de repetição diferentes,
mas seus URLs apontam ao mesmo `/alerts` autenticado do Worker.

| O batimento prova                               | O batimento NÃO prova                         |
| ----------------------------------------------- | --------------------------------------------- |
| Prometheus está avaliando o arquivo de regras   | que Discord/Telegram entrega ao telefone      |
| Alertmanager está de pé, roteando e autenticado | que uma pessoa reconheceu/escalou o incidente |
| o Worker recebeu uma chamada válida             | que a própria Cloudflare está sob SLA         |

O modo de falha concreto agora é uma rotação divergente entre URL e Bearer: o
Worker recusa 401, o contador de delivery cresce e o deadman deixa de renovar.
`MaWallAlertDeliveryFailing` cobre a falha parcial e o deadman cobre o silêncio
total; o drill humano ainda precisa provar que o canal foi lido.

#### Como o destino externo deve interpretar (heartbeat)

O endpoint apontado por `ALERT_HEARTBEAT_URL_FILE` **não** é uma caixa de
plantão: é `/alerts` do Worker externo. A regra constante renova o deadman sem
acionar o canal humano:

| Parâmetro           | Valor                          | Porquê                                                  |
| ------------------- | ------------------------------ | ------------------------------------------------------- |
| Período esperado    | 1 min                          | igual ao `repeat_interval` da rota `heartbeat-watchdog` |
| Tolerância (grace)  | 25 h                           | deadman diário definido no Worker                       |
| Ação ao **expirar** | **acorda o plantão como SEV1** | ninguém está sendo avisado de nada                      |
| Ação ao **receber** | nenhuma                        | o POST é o sinal de saúde, não um incidente             |

A sonda tem que viver **fora** desta infraestrutura. Uma sonda hospedada no
mesmo Prometheus/Railway que ela vigia morre junto com o que deveria denunciar,
e volta a produzir o silêncio que este alerta existe para acabar.

#### Se o heartbeat expirou

Trate como **SEV1**: o monitoramento está cego e qualquer outro incidente em
curso está invisível. Confirme na ordem — é do fim para o começo da corrente:

1. o Alertmanager está de pé e o `url_file` do heartbeat aponta para o destino
   certo (`amtool check-config`, log de falha de entrega);
2. o Prometheus está avaliando regras (`/api/v1/rules` responde e lista
   `mawall-dead-man-switch`);
3. o arquivo de regras foi carregado sem erro depois do último deploy;
4. só então investigue rede e o próprio provedor da sonda.

Enquanto estiver cego, **suba a vigilância manual**: confira a saúde da API,
da fila e da DLQ pelas telas operacionais antes de encerrar o plantão.

**Parede externa (BLK-ALERT-OWNER-001):** route/KV/R2 e secrets do Worker, além
do canal Discord ou Telegram, dependem das contas do dono. Código, receiver,
Bearer, testes e placeholders estão completos; sem esses valores a entrega
falha **alto** em vez de fingir que existe plantão.

### MaWallPublicOrderCancellationSpike

Trate inicialmente como **SEV2**. O sinal conta somente cancelamentos que
venceram o CAS e foram confirmados pelo cliente; retries não aumentam o
contador. Confirme a taxa no funil `created → accepted/cancelled/rejected`, a
saúde da vitrine e a coerência de preço, disponibilidade, horário e promessa.
Não procure clientes por telefone e não abra payloads em canal compartilhado.

Contenha com a menor ação reversível: pause a publicação da filial afetada se a
verdade da loja estiver incorreta; mantenha pedidos já aceitos e reconcilie cada
desfecho pelo fluxo auditado. Não apague tickets, auditoria ou outbox. Resolva
apenas depois de duas janelas de 15 minutos normais e de um pedido sintético
completo e cancelado na sandbox.

### MaWallRateLimitDependencyDenied

Trate como **SEV1**: a política fail-closed recusou uma rota de autenticação ou
mutação crítica porque o contador Redis compartilhado não estava confiável.
Confirme readiness de Redis, conectividade privada, erro sanitizado e a taxa de
5xx/503. Não mude para contador local: em múltiplas réplicas isso multiplicaria
o teto e reabriria abuso/duplicidade.

Recupere Redis, espere readiness e a métrica estabilizarem, e valide login,
refresh e um comando idempotente controlado. Não reenvie pedido cujo resultado
seja incerto com outra chave. Encerre somente após duas janelas de coleta sem
novo deny e com o monitor sintético saudável.

### MaWallExternalWatchdogDown

Trate como **SEV1** porque a segunda zona de observação deixou de ser visível ao
Prometheus. Confira primeiro a rota e o token do `/metrics`; em seguida consulte
o estado do Cron/KV no painel Cloudflare sem copiar bindings ou valores secretos.
Se a Cloudflare estiver totalmente indisponível, use a notificação nativa do
provedor ou uma sonda de terceira zona. Não conclua que API, backup e synthetic
estão saudáveis enquanto o watchdog estiver ausente.

### MaWallExternalCheckUnhealthy

Trate como **SEV1** para `api-ready`, `api-fleet`, backup ou corrupção e como
**SEV2** para uma superfície isolada. Use apenas `environment`, `check`, `status`
e o código sanitizado do Worker; não abra bodies brutos. Contenha a capacidade
afetada, valide o endpoint diretamente de outra rede e encerre só após recovery
deduplicado e duas observações saudáveis.

### MaWallBackupStaleExternal

Trate como **SEV1** e congele qualquer release. Confirme o manifest `COMMITTED`,
o HEAD/metadados do ciphertext, checksums financeiros e a idade calculada pelo
Worker. Execute backup extraordinário e restore em banco novo; nunca sobrescreva
produção. Resolva apenas após novo backup verificado e restore reconciliado.

### MaWallSyntheticStaleExternal

Trate como **SEV1**: a jornada create → track → cancel da filial sandbox não
registrou sucesso dentro do deadman diário. Confira o cron Railway, o journal
persistente, o último estágio sanitizado e a entrega do heartbeat ao Worker.
Nunca troque a idempotency key de uma tentativa incerta. Recupere/reconcilie o
journal antes de criar outra jornada e confirme tracking terminal cancelado.

### MaWallPostgresObservabilityBlind

Trate como **SEV1**: o snapshot de capacidade do PostgreSQL está ausente,
inválido ou velho, portanto storage e conexões podem se esgotar sem aviso. A
API continua emitindo a série com valor zero; ausência também dispara pelo
`or vector(0)`, então silêncio nunca é interpretado como saúde.

Confirme, nesta ordem: scrape autenticado de `/api/metrics`, valor positivo de
`DATABASE_STORAGE_LIMIT_BYTES`, acesso da API ao PostgreSQL e idade de
`restaurant_os_postgres_snapshot_age_seconds`. O probe não registra URL,
connection string, nome de banco ou mensagem bruta. Enquanto estiver cego,
acompanhe manualmente storage, `max_connections`, sessões e fila do pool no
painel do provedor. Encerre somente após dois snapshots consecutivos com
`restaurant_os_postgres_observability_ready = 1` e todos os ratios finitos.

### MaWallPostgresStorageHigh

Trate como **SEV2**. O banco permaneceu entre 80% e 90% do limite configurado
por 15 minutos. Confirme que `DATABASE_STORAGE_LIMIT_BYTES` corresponde ao
limite efetivo do plano, compare crescimento de 24 horas e sete dias e separe
dados úteis, índices, WAL/temporários do provedor e bloat. Não apague pedidos,
pagamentos, auditoria ou outbox e não execute `VACUUM FULL` em produção sem uma
janela e plano de lock.

Abra capacidade antes da projeção de esgotamento ou aplique retenção já
aprovada e auditada. Resolva apenas quando o ratio ficar abaixo de 80% durante
duas janelas de coleta e o limite configurado tiver sido reconciliado com o
painel do provedor.

### MaWallPostgresStorageCritical

Trate como **SEV1**. O uso chegou a 90% do limite e qualquer pico, migration ou
reindex pode tornar o banco somente leitura ou indisponível. Congele releases e
operações que ampliem storage, confirme um backup recente e restore verificável
e expanda o volume/plano antes de manutenção pesada. Se a expansão depender do
provedor, mantenha o freeze e vigilância humana até a confirmação externa.

Não faça exclusão ad hoc para “ganhar espaço”. Retenção só pode usar o job
versionado e preservar suas evidências. Encerre após o provedor confirmar a nova
capacidade, o ratio permanecer abaixo de 80% e um snapshot saudável refletir o
novo `DATABASE_STORAGE_LIMIT_BYTES`.

### MaWallPostgresConnectionsHigh

Trate como **SEV2**. O servidor permaneceu entre 80% e 90% de
`max_connections` por dez minutos. Compare sessões totais do servidor, sessões
do banco atual e `restaurant_os_postgres_pool_connections` nos estados
`total`, `idle` e `busy`. Verifique rollout com duas versões simultâneas,
autoscaling, jobs, consoles administrativos e transações longas antes de mudar
qualquer limite.

Não aumente o pool de cada réplica isoladamente: o orçamento é
`réplicas × pool máximo + jobs + reserva administrativa`, sempre abaixo de
`max_connections`. Resolva após duas janelas abaixo de 80% e com o orçamento de
conexões documentado para a quantidade máxima de réplicas.

### MaWallPostgresConnectionsCritical

Trate como **SEV1**. O servidor está em 90% ou mais e pode recusar readiness,
pedidos e pagamentos. Pause rollout/autoscaling, identifique o processo que
abriu as sessões e reduza concorrência na borda reversível. Encerre sessão
somente quando owner, estado e ausência de transação útil estiverem provados;
uma sessão “idle in transaction” pode carregar trabalho ainda não reconciliado.

Preserve a reserva administrativa e não reinicie todas as réplicas ao mesmo
tempo. Se o teto do plano for insuficiente, expansão do provedor é parede
externa e o incidente continua aberto. Resolva após a razão ficar abaixo de 80%
por duas janelas e o tráfego crítico completar sem recusa de conexão.

### MaWallPostgresPoolUsageHigh

Trate como **SEV2**. O pool da API de alguma réplica permaneceu acima de 80% de
`DATABASE_POOL_SIZE` por cinco minutos (`restaurant_os_postgres_pool_usage_ratio`),
ainda sem fila. É o antecedente de `MaWallPostgresPoolWaiting`: o próximo pico
(rush, rollout com duas versões, job com transação longa) transforma ocupação em
espera, e espera derruba `/health/ready` da mesma réplica — o pool é um só.
Siga o runbook [pool do Postgres saturado](./runbooks/postgres-pool-saturado.md):
confirme que é o pool e não `max_connections`, encontre a query ou transação que
segura slots em `pg_stat_activity` e contenha com a menor mudança reversível.
Não suba `DATABASE_POOL_SIZE` por réplica sem recalcular o orçamento global de
conexões. Resolva após duas janelas abaixo de 80% sem fila; se a fila aparecer,
o crítico assume.

### MaWallPostgresPoolWaiting

Trate como **SEV1**. Há requisições aguardando slot do pool da API por pelo
menos dois minutos; latência, timeouts e reinícios de readiness podem formar uma
cascata mesmo quando o servidor ainda aceita conexões. Correlacione
`restaurant_os_postgres_pool_waiting_requests`, conexões `busy`, p95 HTTP,
transações longas e o release atual. Procure vazamento de client/transaction e
consulta lenta antes de aumentar capacidade — o passo a passo, com a consulta
de `pg_stat_activity` e o orçamento de `DATABASE_POOL_SIZE`, está no runbook
[pool do Postgres saturado](./runbooks/postgres-pool-saturado.md).

Não eleve o pool além do orçamento global e não desabilite readiness. Contenha
reduzindo concorrência não crítica ou revertendo o release causador, preserve
idempotency keys de mutações incertas e reconcilie seus efeitos. Encerre depois
de duas janelas com fila zero, latência normal e nenhuma transação crítica em
estado desconhecido.

### MaWallAlertDeliveryFailing

Trate como **SEV1**. Este alerta diz que o Alertmanager tentou entregar
notificações e o destino recusou, repetidamente, nos últimos dez minutos:
`sum by (integration) (increase(alertmanager_notifications_failed_total[10m])) > 2`.
Enquanto ele estiver de pé, presuma que **alertas estão sendo perdidos** — e que
o silêncio dos outros canais não significa nada.

Ele é o par do [`Watchdog`](#watchdog), não um duplicado: o batimento prova que a
corrente está viva até a rota **dele**; este prova que os canos de plantão ainda
aceitam POST. Os dois podem estar verdes e vermelhos de forma independente.

Por isso ele sai por rota própria (`entrega-degradada`), que fala nos **dois**
canais de plantão ao mesmo tempo: mandar a notícia de "algum destino parou" por
um destino só é apostar que não foi justo aquele. Se nem assim chegar, os dois
canais caíram — e nesse caso o batimento também parou e a sonda externa alarma.

Diagnóstico, na ordem:

1. `docker compose logs alertmanager | grep -i "notify"` — a linha de falha nomeia
   o receiver e o erro (404, DNS, TLS, timeout);
2. confira o arquivo apontado por `url_file` do receiver acusado: existe dentro
   do container (`docker compose exec alertmanager ls -l /run/secrets/`), tem a
   URL certa e sem quebra de linha extra;
3. teste a URL fora do Alertmanager (`curl -i -X POST <url>`), para separar
   "config errada" de "provedor fora";
4. corrija o arquivo e recarregue (`docker compose kill -s HUP alertmanager`) —
   `url_file` é lido no envio, então **não** é preciso rebuild nem redeploy.

Enquanto o canal não voltar, **suba a vigilância manual** e trate o período como
janela cega: qualquer incidente que tenha disparado nesse intervalo não foi
notificado a ninguém e precisa ser conferido nas telas operacionais.

**Limite honesto:** o contador só anda quando há tentativa de entrega. Uma URL
errada num canal que ainda não precisou ser usado permanece invisível até o
primeiro alerta daquela gravidade. O batimento tenta a cada minuto, então a rota
do heartbeat quebrada aparece aqui em até dez minutos; a crítica só aparece
quando houver um alerta crítico — ou no drill de alerta, que é o motivo de o
drill existir.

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

Trate como SEV1, mesmo procedimento de `MaWallApiReadinessFailed`. Confirme que o probe externo
está alcançando `/api/health/ready`; o gauge interno sozinho não comprova
disponibilidade contínua.

### MaWallFleetUnhealthy

Trate como SEV1. Consulte `/api/health/fleet` com `METRICS_TOKEN` e preserve o
diagnóstico antes de reiniciar serviços. Desde 02/09/2026 a frota **não** reprova
`/api/health/ready` (a readiness julga só o próprio processo); este alerta é o
caminho para um worker ausente. A métrica
`restaurant_os_dependency_ready{dependency="fleet"}` é publicada pelo observador
em processo da API (`FleetHealthObserver`: primeira leitura ~10 s após o boot e
depois a cada 60 s, só em produção e só na API) e renovada por
`/api/health/fleet` quando a rota é chamada — ela existe sem depender de sonda
externa, então a ausência da série (`or vector(0)` na regra) significa API fora
do ar ou sem `/api/metrics` coletado, não frota incompleta. `missing`, `stale` e
`role-mismatch` indicam indisponibilidade operacional; restaure o processo e
confirme dois heartbeats. Deriva de SHA, schema ou configuração bloqueia promoção, mas não
autoriza editar o registro Redis nem enfraquecer readiness. Durante rolling
deploy, aguarde a retirada graciosa ou o TTL de 90 segundos e confirme que todas
as réplicas convergiram ao SHA completo aprovado.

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

### MaWallWorkerCriticalMissing

Trate como SEV1 imediato. A lane `critical` executa deadlines, expirações e jobs
que não podem migrar silenciosamente para a API. Preserve os logs das tentativas
de restart, confirme role `critical`, Redis e o heartbeat da instância. Corrija a
causa e faça um redeploy controlado; nunca habilite fallback inline nem declare
`mode=off` como saudável. Encerre somente com dois heartbeats válidos, fleet
verde, oldest pending em queda e canário funcional reconciliado.

### MaWallJobsSnapshotStale

Trate inicialmente como SEV1, pois o estado distribuído ficou desconhecido.
Verifique event loop da API, polling BullMQ e Redis. Um snapshot antigo nunca é
aceito como saudável.

### MaWallJobsOldestPendingHigh

Trate como SEV2 e eleve para SEV1 se a lane crítica estiver ausente ou o backlog
continuar crescendo. Identifique estado e lane do job mais antigo, confirme
heartbeats e capacidade antes de escalar réplicas. Não apague jobs no Redis e não
faça redrive sem provar idempotência. Encerre quando a idade convergir por duas
coletas e o efeito de negócio correspondente estiver reconciliado.

### MaWallSchedulerLagHigh

Trate como SEV2. Use o label `job` para localizar scheduler, lane e intervalo
esperado; compare o watermark durável e a conclusão retida no BullMQ. Verifique
event loop, Redis, leases e worker responsável. Reiniciar sem preservar a
baseline pode mascarar o atraso; encerre apenas após duas execuções dentro do
intervalo e sem nova DLQ.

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

### MaWallInboxDuplicateStorm

Trate como SEV2. A idempotência está **funcionando** — cada duplicata é uma
reentrega absorvida sem efeito colateral — mas o volume no mesmo consumidor
indica um parceiro reenviando em loop ou uma confirmação (ack) que parou de
andar, e o evento novo pode estar represado atrás das reentregas. Compare
`restaurant_os_inbox_deliveries_total` por `outcome` (`duplicate` versus
`processed`) para o consumidor do alerta: `processed` parado junto com
`duplicate` subindo significa fila represada, não só ruído do parceiro. Não
silencie a série nem desligue a deduplicação; o conserto é destravar o consumo
ou o ack do parceiro, nunca aceitar a duplicata.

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

**Sobre o `sla=10m` do rótulo.** Ele é o piso desta regra e vem do `Trate como
SEV1` acima. A tabela de severidade classifica cross-tenant como SEV0, e essa
reclassificação se aplica assim que o passo 1 der `kind=result`: a partir daí o
prazo de confirmação é de 5 minutos, não de 10. O rótulo não sabe ler o `kind`;
quem atende sabe.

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

### MaWallIfoodApplicationMisuse

**Trate como SEV1.** O iFood pune o **aplicativo** (Client ID), não a conexão:
o bloqueio de nível III corta as APIs para **todos os merchants integrados por
aquela credencial**. Este alerta diz que o uso somado das conexões que
compartilham um Client ID já está fora da política — e cada conexão sozinha
pode estar verde, porque a política tem piso de amostra e a soma cruza o corte
que nenhuma parte cruza.

O rótulo `application` é uma **impressão digital irreversível** (`app-` + 24
hex), nunca o Client ID. Para descobrir de quais conexões se trata, abra
**Integrações > Saúde** em cada filial: a resposta da rota de uso indevido traz
o mesmo `ref` no bloco `application`. O rótulo `type` diz qual condição estourou
(`ERROR_RATE_ENDPOINT`, `ACK_RATIO_LOW`, `ORDER_DETAIL_OVERREAD`,
`POLLING_TOO_FAST`, `INACTIVITY`).

Ordem de trabalho:

1. Veja `restaurant_os_ifood_application_error_rate_pct` por família para achar
   o endpoint que está puxando a taxa, e
   `restaurant_os_ifood_application_connections` para saber quantas lojas caem
   junto.
2. Compare com `restaurant_os_ifood_api_errors_24h` por conexão: normalmente
   uma conexão responde pela maior parte dos erros, e é ela que se corrige
   primeiro.
3. Não "resolva" pausando conexões: a janela da política é rolante de 24 h, e
   pausar não apaga o que já foi contado do lado do parceiro.

A violação **por conexão** não tem regra aqui de propósito: ela já vira alerta
operacional dentro do produto, com dono, tela e resolução. A da aplicação não é
coberta por inteiro lá, porque o motor de alertas agrupa por contratante e um
Client ID compartilhado entre contratantes seria medido em pedaços.

### MaWallIfoodApplicationMisuseWarning

**Trate como SEV3 em horário comercial.** É o irmão mais novo do alerta acima e
existe para chegar **antes** da punição: nada está fora da política ainda.
Enquanto ele está aceso e o `MaWallIfoodApplicationMisuse` não, há tempo de
corrigir sem que o iFood tenha contado nada contra o aplicativo.

O rótulo `type` diz o que acendeu, e são cinco condições de duas origens
diferentes:

- `ERROR_RATE_NEAR_LIMIT` (taxa passou de 70% do limite da política),
  `ACK_RATIO_NEAR_LIMIT` (ack abaixo de 97%, corte em 95%) e `INACTIVITY_NEAR`
  (60 dias parado, desativação aos 90) — faixa de aviso da política de uso
  indevido;
- `POLLING_FAILURE_STREAK` e `TOKEN_REFRESH_FAILING` — **não** são política de
  uso indevido: são dois dos quatro alertas exigidos pelo critério de
  homologação do módulo Shipping, e os dois significam loja parada agora, não
  daqui a pouco. Um `TOKEN_REFRESH_FAILING` no agregado quase sempre quer dizer
  credencial revogada ou trocada: o token é por Client ID e derruba todas as
  lojas do aplicativo de uma vez.

Ordem de trabalho:

1. `restaurant_os_ifood_application_error_rate_pct` por família mostra o
   endpoint que está subindo, e `restaurant_os_ifood_misuse_warning` por conexão
   diz **qual loja** está puxando (o agregado não aponta a origem).
2. Para `TOKEN_REFRESH_FAILING`, confira Client ID e segredo em **Integrações**
   antes de qualquer outra coisa: sem token nenhuma chamada funciona, e a
   conexão fica parada em silêncio.
3. `POLLING_FAILURE_STREAK` no agregado **mede menos, nunca mais**: qualquer
   polling respondido de qualquer conexão zera a sequência. Se ele acendeu aqui,
   o aplicativo inteiro está cego — não é ruído.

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

### MaWallRefreshReuseSpike

Trate como SEV2. Dono `security-reviewer`, confirmação em 30 minutos. O alerta exige pelo menos três eventos em dez minutos por um minuto contínuo; um retry isolado não dispara. O reuso já revoga as sessões do usuário no servidor, mas não demonstra roubo: procure a trilha `auth.refresh_reuse_detected`, sequência de logout/retry e versão do cliente no acesso administrativo autorizado. Não publique identidade ou tokens no alerta. Verifique se o cliente está reenviando refresh em paralelo antes de classificar incidente. Não reduza proteções de sessão para silenciar o sinal.

### MaWallMfaLockoutSpike

Trate como SEV2. Dono `security-reviewer`, confirmação em 30 minutos. Exige vinte recusas de MFA e três entradas em lockout em dez minutos, sustentadas por dois minutos. Tentativas durante um lockout já ativo não contam como novas entradas em lockout. A combinação é global; não afirma correlação por usuário. Consulte eventos `auth.mfa_failed` e `auth.login_failed` sob autorização, separando erro operacional, relógio TOTP e tentativa abusiva. Escale a SEV1 se houver impacto operacional relevante ou evidência de comprometimento.

Os dois alertas usam contadores por processo, com quatro rótulos fixos de evento e sem PII. `increase` deve ser calculado antes da soma para respeitar reinícios. A rota warning existente agrupa por alerta/gravidade e repete após doze horas; não há nova mensagem enviada por esta implementação. Ausência de scrape não significa zero eventos; os alertas existentes de indisponibilidade do coletor continuam necessários. Os limiares são iniciais, testados com dados sintéticos; calibrar com frequência legítima observada e registrar motivo/versão da alteração. Teste local de regra não comprova entrega ao plantão.
