# Kernel de integracoes — mapa de arquitetura (INT-KERNEL-001)

Mapa curto do que o kernel oferece, do que cada adapter REUTILIZA vs DUPLICA,
e de onde ficam as duas protecoes transversais (kill switch e rate limit).
Atualizado em 2026-08-07.

## As primitivas do kernel

| Primitiva            | Onde mora                                                                                                                       | O que garante                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conexao              | `IntegrationConnection` (schema) + `integration-connections.service.ts`                                                         | ciclo de vida (DRAFT/ACTIVE/DEGRADED/PAUSED/DISCONNECTED), `secretRef`/`webhookSecretRef` com revisoes, `context()` para adapters                                |
| Matriz de autoridade | `IntegrationAuthorityPolicy` + `integration-authority.ts` (pura) + `integration-authority-policy.service.ts` (escrita auditada) | quem manda em que: espelho vs efeitos locais vs comando no provedor; default restritivo (omissao = espelho)                                                      |
| Kill switch          | `integration-kill-switch.ts` (pura) + `integration-kill-switch.service.ts` (409 tipado)                                         | decisao UNICA provider x capability x tenant = status vivo E autoridade concedida, com motivo auditavel                                                          |
| Diario de comandos   | `ProviderCommandJournal` + `provider-command-journal.ts`                                                                        | uma intencao/um envio: idempotencia por `(connectionId, idempotencyKey)`, REJECTED != FAILED, UNKNOWN -> `requiresReconciliation`, backoff com relogio injetavel |
| Inbox/outbox         | `src/domain-events` (inbox/outbox/quarentena/redrive) + `IntegrationWebhookReceipt` (`src/webhooks`)                            | dedupe de ingestao, raw-body HMAC, quarentena de poison                                                                                                          |
| Mapping              | `IntegrationMapping` + sugestoes                                                                                                | vinculo produto externo <-> produto local por conexao                                                                                                            |
| Reconciliacao        | `integration-reconciliation.service.ts` (+`IntegrationReconciliationIssue`)                                                     | timeout pos-efeito e divergencia viram caso durvel, nunca silencio                                                                                               |
| Transporte HTTP      | `adapters/fetch-http.transport.ts` -> `circuit-breaker-http.transport.ts` -> `rate-limited-http.transport.ts`                   | prazos absolutos, teto de resposta, disjuntor por host (so leitura), token bucket + Retry-After por host x lane                                                  |
| Contratos            | `contracts/integration-adapter.ts` + `contracts/canonical-contract.ts`                                                          | a interface unica de adapter e o registro canonico validado                                                                                                      |
| Harness de prova     | `test/provider-harness` + `test/fixtures/providers` (QA-PROVIDER-001)                                                           | fake programavel UNICO (`ScriptedTransport`), goldens com hash, matriz generica de falha (`describeProviderContract`)                                            |

## O que cada adapter reutiliza vs duplica

| Adapter                          | Reutiliza                                                                                                                                              | Duplica / particular                                                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ifood.adapter.ts` (4.8k linhas) | transporte injetado (`INTEGRATION_HTTP_TRANSPORT`), secret resolver, contrato canonico, `CommandOutcome`, matriz do harness (`ifood.contract.spec.ts`) | cache de token OAuth proprio (`tokenCache` + `tokenRequests`); fallback `new FetchHttpTransport()` quando o DI falta; 14 comandos suportados; parsing de merchant/shipping/reviews que so existe aqui |
| `nuvem-fiscal.adapter.ts`        | idem (transporte, secrets, contrato)                                                                                                                   | SEGUNDA copia do cache de token OAuth (mesmo desenho do iFood, codigo separado); somente leitura (`fiscal-documents`)                                                                                 |
| `csv-br-pos.adapter.ts`          | contrato canonico; paginacao por offset identica a do fixture                                                                                          | `CsvSourceLoader` proprio; nao anunciado em producao (sem loader seguro)                                                                                                                              |
| `fixture-br-pos.adapter.ts`      | contrato canonico; e o adapter de REFERENCIA da matriz (`fixture-br-pos.contract.spec.ts`)                                                             | falhas injetadas via config (sem I/O); nunca satisfaz baseline de producao                                                                                                                            |

Duplicacao conhecida e tolerada por ora: o cache de token OAuth existe em DUAS
copias (iFood e Nuvem Fiscal). Extrair um `OAuthTokenCache` compartilhado e o
proximo passo natural do kernel — registrado como followup, nao feito aqui.

## Kill switch: o guard unico (provider x capability x tenant)

`resolveKillSwitch({status, policy}, capability)` e a UNICA definicao de "pode
produzir efeito". Capabilities: `MIRROR`, `MATERIALIZE_ORDER`, `STOCK_EFFECTS`,
`KITCHEN_TICKETS`, `BILLING`, `FISCAL`, `COMMAND_PROVIDER`. A decisao compoe:

1. STATUS da conexao — vivo = ACTIVE/DEGRADED (`LIVE_CONNECTION_STATUSES`,
   definicao unica, compartilhada com o webhook);
2. MATRIZ de autoridade — `resolveAuthority` sobre a linha ORDER da conexao
   (ausencia = espelho: omissao nunca produz efeito).

Pontos de decisao (quem consulta, antes de qual efeito):

| Ponto                                                                  | Efeito protegido                                                                                                                                                                                       | Como consulta                                                                                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `drainProviderCommands` (integration-sync.service.ts)                  | TODO comando enfileirado no diario — aceite, preparo, despacho, cancelamento. E o funil unico: pause ou rebaixamento de politica congela ate comando JA PENDING, com leitura FRESCA de status+politica | `loadKillSwitchInput` + `resolveKillSwitch('COMMAND_PROVIDER')`; bloqueado = retorna sem tocar o diario; fila PENDING represada gera warn `ProviderCommandDrain` com o motivo auditavel |
| `linkChannelOrders` (materializacao)                                   | pedido local, comanda, estoque, conta, fiscal                                                                                                                                                          | `effectAuthorityDecision({status, policy})` na MESMA transacao (status entrou no select)                                                                                                |
| webhook (`integration-provider-webhook.service.ts`)                    | ingestao anonima por `publicId`                                                                                                                                                                        | filtro `status in LIVE_CONNECTION_STATUSES` na resolucao da assinatura; efeitos a jusante passam pela materializacao acima                                                              |
| `ChannelMerchantService` (pausar loja, reabrir, horarios)              | escrita direta no provedor                                                                                                                                                                             | `IntegrationKillSwitchService.assert('COMMAND_PROVIDER')` -> 409 `INTEGRATION_EFFECT_BLOCKED` com motivo auditavel                                                                      |
| `ChannelOrderReviewService.respondDispute` (aceitar/recusar reembolso) | escrita direta no provedor, com DINHEIRO na ponta                                                                                                                                                      | funcoes puras + `integrationEffectBlocked` -> mesmo 409; antes do claim e da rede (o `partnerAdapter` nao filtra status, o gate cobre)                                                  |
| `ChannelShippingService.request` (Sob Demanda: chamar entregador)      | escrita direta no provedor, frete pago pela casa                                                                                                                                                       | funcoes puras + `integrationEffectBlocked` -> mesmo 409, antes da reserva; `partner()` ja filtrava status, a matriz entrou aqui                                                         |

Decisoes de desenho que importam:

- ENFILEIRAR nao e efeito: os pontos que gravam intencao no diario
  (`channel-order-progress`, `channel-order-review`) continuam gravando durante
  um pause — o kill switch age no FUNIL (drain). Pause = "segura", nao "esquece".
- O ack de eventos do pull (`ACKNOWLEDGE_EVENTS` dentro do ciclo) e parte do
  ESPELHO, nao do comando: sem ack o parceiro reentrega para sempre. Ele roda
  sob a eleicao de conexao viva do proprio sync, nao sob `COMMAND_PROVIDER`.
- Leituras nunca passam pelo guard: painel aberto durante um pause continua
  VENDO a loja; so nao consegue muda-la.
- `ChannelShippingService.cancel` NAO passa pelo guard DE PROPOSITO: cancelar
  o entregador e a porta de SAIDA de um efeito ja mobilizado, e trancar a
  saida durante um pause/rebaixamento deixaria a corrida viva sem ninguem
  daqui conseguir dispensa-la. Assimetria consciente, documentada no codigo.
- `validatePickupCode`/`verifyDeliveryCode` (channel-order-review) tambem NAO
  passam pelo guard: sao a CONCLUSAO de uma entrega ja em curso — barrar a
  verificacao do codigo deixaria o entregador parado no balcao de uma loja
  pausada. Sao escrita no provedor, entao a decisao e revisitavel; hoje e
  deliberada e esta na lacuna (3) abaixo.
- CONEXAO MIGRADA (runbook): a escrita da matriz nasceu com o kernel, entao
  conexao antiga NAO tem linha de politica — e ausencia e restritiva. Ate
  alguem gravar ASSISTED_WRITE/SOR, o drain segura TODO comando (inclusive o
  "86" de catalogo) como PENDING; o sinal e o warn "comandos represados por
  autoridade" do `ProviderCommandDrain` + a metrica de idade de comando devido
  (`IntegrationObservabilityService`).
- `catalog-publication.service.ts` consulta o guard desde 03/09/2026
  (INT-IFOOD-003). Ele mantem o gate proprio de status
  (`assertConnectionPublishable`, anterior ao kernel) porque a mensagem de
  "reative a conexao" e mais util que a generica, e SOMA a ele o
  `COMMAND_PROVIDER` do kernel — publicar cardapio e escrita no provedor.
  `preview` faz a mesma pergunta sem recusar: o impedimento sai em
  `connectionBlockers` e derruba `publishable`, para o operador ver antes de
  percorrer o ritual de confirmacao.

## Transporte: as tres camadas

```
adapter -> RateLimitedHttpTransport -> CircuitBreakerHttpTransport -> FetchHttpTransport
```

- `FetchHttpTransport`: prazos absolutos, teto de bytes, erros tipados
  (`INTEGRATION_HTTP_*`), cabecalhos de resposta em minusculas.
- `CircuitBreakerHttpTransport`: disjuntor POR HOST, assimetrico (so barra
  GET); 5 falhas seguidas abrem, 20s de janela, meia-abertura com sondagem.
- `RateLimitedHttpTransport` (novo): token bucket POR HOST x LANE (GET =
  leitura, resto = comando). Orcamento local so barra LEITURA (mesma
  assimetria); 429 + Retry-After embarga a lane INTEIRA (a ordem veio do
  provedor), com teto de 5min. O erro sai `retryable: true` E
  `neverDispatched: true` — e a FLAG, nao o retryable, que autoriza TRANSIENT
  no diario (um timeout em voo tambem e retryable e la o efeito e
  desconhecido). `commandOutcomeFromError` e o mapa unico usado pelos catch
  dos comandos do adapter E pelo catch do drain (cobre adapter futuro sem
  catch proprio): `neverDispatched` -> TRANSIENT, o resto -> UNKNOWN.
- O limiter fica POR FORA do disjuntor: bloqueio local nao conta como falha
  de provedor.

## Prova (fault matrix)

- Matriz generica por adapter: `describeProviderContract` (harness) — happy,
  duplicate, reorder, timeout, 401, 429, 5xx, poison, schema drift. Exemplos:
  `fixture-br-pos.contract.spec.ts` (minimo), `ifood.contract.spec.ts`
  (completa sobre `ScriptedTransport`).
- Matriz do kernel: `integration-kill-switch.spec.ts` (PAUSED congela o funil;
  policy downgrade congela comando JA enfileirado; ausencia de politica e
  restritiva; fila represada emite o warn com motivo; catch do drain grava
  TRANSIENT para erro pre-flight) e `rate-limited-http.transport.spec.ts`
  (orcamento, recarga, 429/Retry-After em segundos e HTTP-date, embargo por
  lane, teto; teste COMPOSTO adapter iFood sobre o limiter provando que o
  comando barrado pre-flight sai TRANSIENT, nunca UNKNOWN).
- Regra do harness: silencio nao e verde — cenario sem caso exige
  justificativa explicita, e goldens tem hash em `test/fixtures/providers`.
- Fixture nao e homologacao: tudo aqui prova o contrato LOCAL; maturidade
  externa continua exigindo sandbox real do parceiro.

## Lacunas conhecidas (followups, nao feitos aqui)

1. `OAuthTokenCache` compartilhado (desduplicar iFood/Nuvem Fiscal).
2. Lane do rate limit por capability mais fina que read/write exige o chamador
   anotar a requisicao (`HttpRequest` ganhar um hint) — decidir se vale.
3. `validatePickupCode`/`verifyDeliveryCode` (channel-order-review) escrevem
   no provedor SEM guard e SEM filtro de status na resolucao da conexao
   (`partnerAdapter` usa `findFirst` cru). Hoje deliberado (conclusao de
   entrega em curso — ver decisao acima), mas a resolucao sem status merece
   revisao: conexao DISCONNECTED ainda tenta o parceiro e degrada por erro de
   credencial, nao por decisao.
4. `runCommand` do adapter iFood mapeia QUALQUER `IntegrationAdapterError`
   retryable para TRANSIENT — inclusive timeout de transporte em voo, que o
   proprio doc do metodo promete como UNKNOWN. Decidir se o mid-flight
   `INTEGRATION_HTTP_DEADLINE_EXCEEDED` deve preservar a duvida ali tambem
   (REQUEST_DRIVER repete com a mesma chave, entao o custo hoje e baixo).
5. Evidence pack same-SHA (depende de PGM-EVIDENCE-001).
