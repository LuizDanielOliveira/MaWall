# Sinapse Chegada — ligação com a API (observar / assistir)

**Substituído na V3.** O estado atual, e onde está cada limite da §8, estão em
[`entregas-v3-2026-09-27/sinapse-chegada-v3.md`](../entregas-v3-2026-09-27/sinapse-chegada-v3.md)
(28/09/2026). Este texto fica como o registro do que existia em 26/09.

Este documento descreve o que **está** no repositório em 26/09/2026: como o dado entra no
núcleo puro da Sinapse Chegada, o que é fato e o que é previsão, onde o modo se liga, o que
fica registrado, como desligar e os limites conhecidos. O núcleo (`core-ai/routing/*` e os
cinco arquivos puros de `core-ai/arrival/*`) não lê relógio nem banco e é de outra frente; a
ligação vive em `services/api/src/core-ai/arrival/arrival*.ts`.

**Nunca automático.** Em nenhum modo este código despacha, atribui ou muda uma entrega. A
única escrita é o registro da decisão e do que o operador fez com ela.

## 1. Arquivos

| Arquivo | Papel |
| --- | --- |
| `arrival-data.service.ts` | Única camada que lê o Prisma. Traduz a filial (paradas, frota, cozinha, matriz) para a entrada do núcleo, declarando fato / previsão / ausência. |
| `arrival.service.ts` | Monta `PlanInput`, chama `planRuns`, deriva a sugestão, calcula qualidade por parada, constrói e persiste o `DecisionRecord` (com dedupe). |
| `arrival.controller.ts` + `arrival.dto.ts` | Três rotas (abaixo) e o contrato fechado com o painel. |
| `core-ai.module.ts` | Registro dos serviços e do controller. |
| `arrival.service.spec.ts`, `arrival-data.service.spec.ts` | Unitários com Prisma falso (32 casos). |
| `arrival.integration.spec.ts` | E01, E02, E03, E05, OBSERVE e isolamento por filial contra o Postgres descartável. |

## 2. Como o dado entra (por campo)

Toda consulta leva `tenantId` e `branchId` literais no `where` (`check-tenant-query-scoping`).
Nenhuma chamada ao provedor de rotas (Mapbox) acontece aqui.

| Campo do núcleo | Origem | Natureza |
| --- | --- | --- |
| Paradas candidatas | `DeliveryOrder` da filial com `status IN (PENDING, ASSIGNED)`, **menos** as agendadas fora da janela de preparo (link público: `scheduledFor − publicStorePrepMinutesMax`; canal: `resolveScheduledPreparationStart`) e as de logística do parceiro (`deliveredBy === 'IFOOD'`, a mesma regra que barra o despacho); cada exclusão é contada em `missing` (`stops:scheduled:<n>`, `stops:partner-logistics:<n>`). Acima de 300 candidatas entram as de promessa mais antiga e o resto vira `stops:truncated:<n>` | fato |
| `stop.readyAt` | Todo `KitchenTicket` do pedido em `READY`/`DELIVERED` → maior `readyAt` (`readyBasis: observed`) | **fato** |
| `stop.readyAt` | Senão, `forecastPrep` com itens (categoria do produto, estação do item ou do produto, `preparationTimeMinutes` como regra), estações (fila à frente = comandas OPEN/IN_PREPARATION de outros pedidos criadas antes; média observada por estação) e amostras dos últimos 7 dias (`startedAt → readyAt` por categoria/estação) → mediana (P50) arredondada para o minuto (`readyBasis: forecast`) | **previsão** |
| `stop.readyAt` | Sem pedido de cozinha, sem itens com categoria/estação, ou comanda pronta sem hora → `null` e `missing: stop:<id>:readyAt` (`readyBasis: unknown`) | **ausência** |
| `stop.promisedAt` | `promisedDeadlineAt` (promessa congelada) ou `promisedAt`; `null` sem promessa | fato |
| `stop.units` | soma das quantidades dos itens do pedido; senão soma de `items[].qty` do JSON; senão 1 | fato / regra |
| `courier.availableAt` | `AVAILABLE` → agora | fato |
| `courier.availableAt` | `ON_ROUTE` → `DeliveryRun.returnDueAt` da corrida aberta (`closedAt` nulo, mais recente); senão `returnDueAt` da última parada despachada não retornada | estimativa registrada pelo despacho |
| `courier.availableAt` | Sem nenhum dos dois → `null` e `missing: courier:<id>:availableAt`. **`null` nunca vira "agora"**: o entregador fica fora do plano. | ausência |
| `courier.capacityUnits` / `maxStops` | Constantes `COURIER_CAPACITY_UNITS_DEFAULT = 6`, `COURIER_MAX_STOPS_DEFAULT = 4` (não há coluna em `deliveryConfig` nem em `BranchSettings`) | regra configurada |
| Matriz de tempos | `fromHaversineEstimate` (25 km/h × sinuosidade 1,3). Quando a parada já tem `routeDurationSec` real do provedor **para a perna loja→parada** (`routeSeq` nulo ou 1, `routeSource ≠ straight`), a célula `[0][j]` vem dele via `mergeWithEstimates` e `dataQuality.matrixSource = mixed`; senão `estimate` | estimativa / misto |
| Origem | `Branch.latitude/longitude`; sem coordenadas → `plan: null` e `missing: origin` | fato / ausência |

Regras configuradas (constantes exportadas em `arrival-data.service.ts` e `arrival.service.ts`,
todas anotadas em `notes` do registro): janela de amostras 7 dias e mínimo de 20 por chave
(padrão do núcleo); paralelismo 2 por estação; fallback 15 min/unidade sem regra nem amostra;
`serviceSec = 180` e `pickupSlackSec = 120` (constantes do `capacity-evaluator`);
`timeBudgetMs = 150`; `waitAtStoreForReadyMaxSec = 900`; `returnToStore = true`.

Comanda **em preparo** ancora a previsão em `startedAt` (fato); previsão vencida não vira
passado — a prontidão fica em `≥ agora` com a nota "previsão de preparo vencida; comanda
ainda em preparo".

## 3. A sugestão (regra fechada, testada)

Corrida sugerida = **a primeira do plano** (`plan.runs[0]`).

- `DEPART_NOW`: toda parada dela tem `readyAt` (observado ou previsto) ≤ agora **e** o
  entregador está disponível agora.
- `WAIT_FOR_READY`: alguma parada ainda não está pronta — ou **não se sabe** se está
  (`readyAt` nulo entra em `waitingForStopIds`; não se afirma "pronto" sem hora) — com
  `departAt` da corrida; ou o entregador só fica disponível depois de agora
  (`waitingForStopIds` vazio, motivo nomeia o entregador).
- `NO_COURIER`: o plano não tem corrida e ao menos uma parada ficou de fora por
  `NO_COURIER` (frota vazia, ou toda ela sem hora de disponibilidade).
- Sem corrida e sem `NO_COURIER` (tudo barrado por prontidão/capacidade): `WAIT_FOR_READY`
  sem entregador, com as paradas não atribuídas.

**Motivos como códigos (desde 27/09).** Cada corrida do plano traz `reasonCodes: {code, params}[]`
paralelo a `reasons` (mesmo índice), e a sugestão traz `reasonCodes` sem repetição. Horas vão em ISO
nos params; o painel traduz e formata no fuso da filial. Códigos: `WAIT_READY`, `WAIT_COURIER`,
`COURIER_RETURN_OVERDUE`, `COURIER_AVAILABILITY_UNKNOWN`, `READY_UNKNOWN`, `ARC_MISSING`,
`STOP_UNPLACED`, `PREFIX_LOCKED`, `TIME_BUDGET`, `NO_COURIER`, `DEPART_NOW` (`ARC_ESTIMATED` reservado).
`reasons` em português continua para registro antigo e servidor anterior.

Qualidade por parada: `riskIndicator` com `profiles: []` e `observed: []` → **`UNKNOWN`** em
toda parada. Não há cadastro de perfis (limite de minutos após pronto, incompatibilidades) no
schema, e nada é inventado; a nota fica em `dataQuality.notes` do registro.

## 4. Onde o modo se liga

Variável de ambiente **`SINAPSE_ARRIVAL_MODE`** lida via `ConfigService`
(`ArrivalService.resolveMode`): exatamente `ASSIST` liga o modo assistir; qualquer outro
valor — inclusive ausência — é `OBSERVE`. Não existe `AUTO`.

- **OBSERVE**: calcula e **registra** a decisão (com a sugestão que não foi mostrada, para
  medir depois se ela acertaria), mas devolve `suggestion: null` e `hints: []`.
- **ASSIST**: devolve a sugestão à doca e as dicas à cozinha; o operador registra o que fez.

Não há chave por filial: o `FeatureFlagsService` só aceita as chaves tipadas em
`feature-flags.constants.ts` (outra frente). Ver FOLLOWUPS.

## 5. Rotas (contrato fechado com o painel)

Guards: `JwtAuthGuard` + `PermissionGuard` + `ReleaseCapabilityGuard` (`DELIVERY_ENABLED`).

- `GET /delivery/sinapse/departures` — `delivery.view`. Resposta
  `{ mode, basedOnNow, computedAt, expiresAt, decisionId, plan, suggestion, stops, missing }`
  conforme `SinapseDeparturesResponseDto`. `stops[].id` e `runs[].stops[].id` são
  `DeliveryOrder.id`; **não** viajam nome, telefone, endereço nem `customerId`.
  `decisionId` é o `AiDecisionLog.id`.
- `POST /delivery/sinapse/decisions/:decisionId/action` — `delivery.dispatch`; body
  `{ action: 'ACCEPTED'|'OVERRIDDEN'|'IGNORED', overrideReason? }` (obrigatório em
  `OVERRIDDEN`, ≤ 200). 200 `{ decisionId, operatorAction, overrideReason }`; 404 quando a
  decisão não é da filial. Idempotência: **REQUIRED**, `execution: 'http'`, escopo
  `sinapse.arrival.decision-action` — o cliente envia `Idempotency-Key`.
- `GET /kitchen/departure-hints` — `kitchen.queue.view`. `{ basedOnNow, expiresAt, hints[] }`
  derivado do mesmo plano: `readyBy = departAt − pickupSlackSec`; `blocking` marca a parada
  cuja prontidão prevista é a mais tardia da corrida **e** segura a saída (é posterior a
  `max(agora, availableAt do entregador)`). Só em ASSIST; em OBSERVE, `hints: []`.

**Aceitar reserva, não aloca (desde 27/09).** `ACCEPTED` roda sob trava consultiva por filial:
plano expirado responde 409 `SINAPSE_PLAN_EXPIRED` (`expiredAt` no corpo) sem gravar; parada que já
está na corrida sugerida de outra decisão aceita e ainda válida responde 409
`SINAPSE_STOPS_ALREADY_ACCEPTED` (`acceptedDecisionId`, `stopIds`); `ACCEPTED` repetido devolve o mesmo
corpo; `OVERRIDDEN`/`IGNORED` liberam a reserva. Aceitar continua sem despachar nem atribuir.

Sem parada candidata, sem origem ou sem matriz: `plan: null`, `suggestion: null`,
`decisionId: null`, `expiresAt = now + PLAN_TTL_SEC`, e nada é gravado.

## 6. O que fica registrado

`AiDecisionLog` com `decisionType = 'sinapse.arrival.run_plan'`, `decidedBy = 'sinapse.arrival'`
na criação e `decisionData` = o `DecisionRecord` inteiro (`kind: RUN_PLAN`, `mode`,
`inputsDigest`, `recommendation: { plan (sem alternativas), suggestion }`, `alternatives`,
`reasons`, `dataQuality` com `missing`, `notes`, contagem de `readyBasis` e de entregadores
sem hora). Só ids, horas e números: as coordenadas entram no **digest** (mudam a resposta) e
nunca no registro; `redactPii` remove chaves de dado pessoal por construção. Os specs
verificam que nenhuma chave de PII e nenhum valor de nome/telefone/endereço/coordenada
aparece no JSON persistido.

**Dedupe**: se o último registro da filial tem o mesmo `inputsDigest` e ainda não expirou
(`PLAN_TTL_SEC = 120 s`), ele é reutilizado (mesmo `decisionId`, sem nova linha). O digest
não contém o relógio; as previsões vêm arredondadas ao minuto, então a mesma pergunta dentro
do mesmo minuto tem o mesmo digest.

A ação do operador entra por `withOperatorAction` e carimba `decidedBy` com o usuário.
Repetir a mesma ação devolve o mesmo estado; uma ação diferente depois é a última palavra.

## 6-bis. Custo por chamada (desde 27/09)

- Amostras de preparo e médias por estação em cache **por filial e por processo**, TTL de 60 s
  (`PREP_STATS_CACHE_TTL_MS`); só o TTL invalida; leitura em voo compartilhada; falha não fica em
  cache. A fila ativa da cozinha continua lida a cada chamada.
- `departures` e `departureHints` da mesma filial compartilham a mesma computação; o registro
  reutilizável (mesmo `inputsDigest`, dentro do TTL do plano) é procurado **antes** de planejar.
- Teto de 300 paradas candidatas (`MAX_CANDIDATE_STOPS`), com o excedente em `missing`.

## 7. Como desligar (rollback)

1. **Modo**: deixar `SINAPSE_ARRIVAL_MODE` ausente ou em `OBSERVE` — a doca e a cozinha não
   veem sugestão; o registro continua (é observabilidade, não ação).
2. **Remover do sistema**: apagar `ArrivalController`, `ArrivalDataService` e `ArrivalService`
   de `core-ai.module.ts` (três linhas), e as três linhas do inventário de autoridade e o
   `+1` do inventário de idempotência. Nenhuma migração: o módulo só lê tabelas existentes e
   grava em `AiDecisionLog`, que já existia.

## 8. Limites conhecidos

- Matriz por **estimativa geodésica** (simétrica; não sabe de mão única). Só a perna
  loja→parada medida no pedido melhora a célula `[0][j]`. Não há API de matriz no
  `RoutingProvider` e este código não chama o provedor.
- **Sem perfis de qualidade** cadastrados: `quality` é sempre `UNKNOWN`.
- Paralelismo por estação, capacidade e paradas por corrida são **constantes**, não cadastro.
- Amostras de preparo por **ticket** (duração do ticket atribuída a cada categoria dos itens),
  não por item; com menos de 20 amostras por chave vale a regra `preparationTimeMinutes`, e
  sem regra o fallback de 15 min rotulado como tal.
- Modo por **ambiente**, não por filial.
- Cache e computação compartilhada valem por processo: com várias instâncias da API, cada uma tem o
  seu. A reserva de `ACCEPTED` pode ser mais rígida que o necessário: uma decisão que só estende outra
  já aceita recebe 409 até a primeira expirar (≤ 120 s) ou ser dispensada.
- A resposta HTTP é recalculada a cada chamada; em dedupe, o `decisionId` devolvido é o do
  registro anterior (mesmo digest), enquanto `computedAt`/`expiresAt` são os da chamada
  atual.
- Entrega criada sem pedido de cozinha (`orderId` nulo) nunca tem prontidão e não aparece
  nas dicas da cozinha.

## 9. Validação executada

Ver o relatório da frente (typecheck, unit `core-ai/arrival`, integração `arrival.integration`,
lint budget, `check-tenant-query-scoping`, `check-scientific-language`, quatro inventários).
