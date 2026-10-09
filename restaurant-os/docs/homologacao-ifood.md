# Homologação iFood — dossiê módulo a módulo

> Escrito em 29/08/2026. **Este arquivo não repete o runbook.** Existem dois
> documentos e eles têm papéis diferentes:
>
> | Documento | Responde |
> | --- | --- |
> | `docs/ifood-homologacao-runbook.md` (22/08) | **Como passar**: o passo a passo do wizard do módulo Order, o roteiro de ensaio no sandbox, o checklist de ambiente, o webhook. É o que se lê **no dia**. |
> | **este arquivo** | **O que existe, e onde**: módulo por módulo, o que a homologação cobra, a âncora REAL no código, o que é do dono, a ordem entre os módulos e as evidências a guardar. É o que se lê **antes de abrir o chamado** e quando alguém pergunta "isso está construído?". |
>
> Quando os dois divergirem, o runbook manda no procedimento e este arquivo
> manda no inventário. **Não há IDs `IFD-*` neste repositório** — quem procurar
> por eles não acha nada. As âncoras verdadeiras são as chaves de prontidão
> (`homologation_order`, `homologation_logistics`, `homologation_financial`,
> `client_secret_rotation`), os nomes de migration (`homologation_wave1`,
> `logistica_reversa_ate_a_origem`), os `ProviderCommandType` e os paths do
> adapter. Todas estão citadas abaixo com arquivo e linha.

## 0. Pré-condições que valem para TODOS os módulos

| Pré-condição | Onde vive | O que fazer |
| --- | --- | --- |
| Conta **Profissional (CNPJ)** no Portal do Desenvolvedor | — (do dono) | Sem ela nenhum módulo é homologado. |
| App de **teste** separado do app de produção | — (do dono) | Order **não pode** ser adicionado a app existente: exige app novo + homologação. |
| `NODE_ENV` ≠ `production` no ambiente do ensaio | `services/api/src/config/production-deploy-preflight.ts:344` | Em produção o stop-ship `INT_01_NOT_CERTIFIED` desliga `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED` e **não existe poller**. Homologa-se em local ou staging no mesmo SHA. |
| Header `x-request-homologation: true` (só Financial) | Emissão: `services/api/src/integrations/adapters/ifood.adapter.ts:869`. Parede: `services/api/src/config/production-deploy-preflight.ts:352-358` | Ligado por `IFOOD_FINANCIAL_HOMOLOGATION_HEADER=true` no `.env` do ensaio. **O preflight de produção o PROÍBE** (`FINANCIAL_HOMOLOGATION_HEADER_IN_PRODUCTION`), e a parede é própria — continua valendo depois da certificação. Motivo: com o header o iFood responde dado SINTÉTICO, e a tela financeira inteira mentiria para o dono com carimbo de extrato real. |
| Rotação do `clientSecret` | `services/api/src/integrations/integration-production-readiness.ts:505` (`client_secret_rotation`) | O segredo é rotacionado no Portal e **não pode ser lido de volta por API nenhuma**. Depois de rotacionar, atualizar a credencial da conexão em Integrações **na mesma janela** — senão o polling cai com 401 no meio da sessão. |
| Merchant **piloto** (loja de teste) com uma ÚNICA conexão pollando | `services/api/src/integrations/integration-production-readiness.ts:135` (`connection_active`) | Duas conexões no mesmo merchant disputam o ack e duplicam pedidos. |
| Catálogo **publicado** (não só vínculos manuais) | `services/api/src/integrations/integration-production-readiness.ts:211` (`catalog_published`) | O pedido de teste usa itens do catálogo da loja de teste. |

Ordem entre os módulos (a mesma do runbook §0, repetida aqui só como índice):
**1º Order** (é o que libera produção) → **2º Catalog + Merchant** →
**3º Financial + Review** → **Shipping/Logistics só se aplicável**.

---

## 1. Order (+ Events) — wizard self-service

**O que a homologação testa.** Conectividade (polling ≥30 s com
`x-polling-merchants`, ack de todos os eventos), receber, confirmar (≤8 min do
`createdAt`), cancelar com motivo do catálogo **dinâmico**, despachar e concluir.
Relatório na hora; **1 tentativa por app a cada 4 h**.

**Onde está no código.**

| Passo | Âncora |
| --- | --- |
| Comandos do ciclo | `ProviderCommandType.ACCEPT_ORDER`, `START_PREPARATION`, `DISPATCH_ORDER`, `REQUEST_CANCELLATION`, `READY_TO_PICKUP` — enum em `services/api/prisma/schema.prisma`, migration `20260731170000_homologation_wave1` |
| Segurança de reenvio | `services/api/src/integrations/provider-command-journal.ts:109-115` — os cinco são `REQUIRES_CONFIRMATION`: confirmar/despachar/cancelar duas vezes é o efeito que o diário existe para impedir |
| Rotas da tela | `services/api/src/integrations/channel-orders.controller.ts` — `POST :id/accept`, `:id/reject`, `:id/cancel`, `:id/reopen`, `:id/ready` (286), `:id/dispatch` (308), `GET :id/cancellation-reasons` (233) |
| Resposta ao cancelamento do CLIENTE | `channel-orders.controller.ts:327` e `:338`; comandos `ACCEPT_CONSUMER_CANCELLATION`/`DENY_CONSUMER_CANCELLATION` (migration `20260822160100_consumer_cancellation_commands`) |
| Item de prontidão | `services/api/src/integrations/integration-production-readiness.ts:477` (`homologation_order`) |

**O que é do dono.** Abrir o wizard (Portal > Homologação > Nova homologação),
escolher o app de teste, a loja de teste e **Polling** (não Webhook: exige URL
pública HTTPS), e executar os 8 passos. `autoAcceptOrders` **desligado** na
conexão durante o wizard.

**Evidências a guardar.** O relatório do wizard em `docs/releases/`; o
`ProviderCommandJournal` da sessão (uma linha `SUCCEEDED` por comando, com
`providerRef`); print da comanda impressa.

---

## 2. Catalog — chamado + reunião com analista

**O que a homologação testa.** Publicação do cardápio pela **UI final** (curl
isolado cancela a reunião), limites do parceiro respeitados antes do PUT, o
reflexo de pausar/reabrir item **em até 2 s** — e, no mesmo módulo, os dois
critérios do **complemento**: alterar o *status* e o *preço* de uma opção sem
republicar o cardápio.

**Onde está no código.**

| Item | Âncora |
| --- | --- |
| Publicação | `services/api/src/integrations/catalog-publication.controller.ts:70` (preview) e `:86` (publish) |
| O "86" que atravessa a porta | `services/api/src/integrations/channel-availability.service.ts` — `propagate` (269) escreve `PAUSE_CATALOG_ITEM`/`RESUME_CATALOG_ITEM` **na mesma transação** da causa; `drainNow` (907) escoa **depois do commit** |
| A exigência dos 2 s | `services/api/src/integrations/integration-sync.service.ts:253-260` (registro do dreno imediato) — a varredura roda a cada 5 s, então quem muda disponibilidade tem de chamar `drainNow` |
| Gatilho MANUAL (cardápio) | `services/api/src/products/products.service.ts:455-493` |
| Gatilho AUTOMÁTICO (estoque) | `services/api/src/inventory/stock.service.ts:597-651` — **corrigido em 29/08/2026**: propagava na transação e nunca escoava; o 86 do estoque saía até 3× mais devagar que o da tela |
| Preço sem republicar | `ProviderCommandType.UPDATE_CATALOG_ITEM_PRICE` (migration `20260822113000_catalog_item_price_command`) |
| **O "86" do COMPLEMENTO** (03/09/2026) | `PATCH .../options/status` e `.../options/price` no adapter — `OPTION_STATUS_PATH` (`ifood.adapter.ts:832`), `OPTION_PRICE_PATH` (`:834`), `patchOptionStatus` (`:3059`), `patchOptionPrice` (`:3141`). Comandos `PAUSE_CATALOG_OPTION`/`RESUME_CATALOG_OPTION`/`UPDATE_CATALOG_OPTION_PRICE` (migration `20260903120000_o_86_do_complemento`) |
| Gatilho do complemento | `services/api/src/modifier-groups/modifier-groups.service.ts:228` (`updateModifier`) chama `propagateOption` (`channel-availability.service.ts:580`) e `propagateOptionPrice` (`:709`), e escoa com `drainNow`. Na tela: botão de pausar/retomar da opção em `apps/web/src/components/modifiers/ModifierGroupsCenter.tsx` |
| **O lote é assíncrono** (03/09/2026) | `settleCatalogBatch` (`ifood.adapter.ts:2905`) consulta `GET /catalog/v2.0/merchants/{merchantId}/batch/{batchId}` (`CATALOG_BATCH_PATH`, `:840`) até `COMPLETED`. O 2xx do PATCH/PUT é **aceite**, não aplicação: lote recusado vira `PERMANENT`, lote não confirmado vira `UNKNOWN` — e sem `SUCCESS` a publicação **não grava `publishedAt`** |

**O que é do dono.** Abrir chamado (Suporte > Chamados > Homologação) e
demonstrar **pela tela**: publicar, pausar um item e mostrar o reflexo na loja
do parceiro, alterar preço, **pausar um complemento** (a opção some de todos os
itens que a carregam, sem republicar) e **alterar o preço de um complemento**.

**Evidências.** Vídeo/print da publicação; o relatório de publicação; o diário
com `PAUSE_CATALOG_ITEM SUCCEEDED` e o carimbo de tempo entre a ação na tela e
o `respondedAt` (é o número dos 2 s); a linha `PAUSE_CATALOG_OPTION SUCCEEDED`
com o `providerRef` terminando no `batchId` do lote confirmado — é ele que
prova que o parceiro **aplicou**, e não apenas recebeu.

---

## 3. Merchant — chamado + checklist de endpoints

**O que a homologação testa.** `GET /merchants`, `GET /merchants/{id}`, status,
interrupções e horários de funcionamento.

**Onde está no código.** `services/api/src/integrations/channel-merchant.controller.ts`:
`GET .../merchant/status` (123), `.../merchant/profile` (142),
`.../merchant/interruptions` (154), `POST` (164) e `DELETE` (185) de
interrupção, `.../merchant/opening-hours` (202).

**O que é do dono.** Chamado + percorrer o bloco "Cadastro no iFood" da tela da
conexão com o analista.

---

## 4. Financial — formulário + CNPJ + reunião

**O que a homologação testa.** **TODAS** as seis APIs: Sales, Financial Events,
Reconciliation, On-Demand, Settlement, Anticipation. Integração parcial =
rejeição.

**Onde está no código.**

| API | Path no adapter | Rota da tela |
| --- | --- | --- |
| Sales (janela ≤ 8 dias) | `FINANCIAL_SALES_PATH` — `ifood.adapter.ts:842` | `GET /integrations/connections/:publicId/finance/sales` |
| Financial Events (≤ 33 dias) | `FINANCIAL_EVENTS_PATH` — `ifood.adapter.ts:828` | `.../finance/events` |
| Reconciliation (mês) | `FINANCIAL_RECONCILIATION_PATH` — `:844` | `.../finance/reconciliation` |
| On-Demand | `FINANCIAL_ON_DEMAND_PATH` — `:846` | `POST .../finance/reconciliation/on-demand` + `GET` do status |
| Settlements | `FINANCIAL_SETTLEMENTS_PATH` — `:848` | `.../finance/settlements` |
| Anticipations | `FINANCIAL_ANTICIPATIONS_PATH` — `:850` | `.../finance/anticipations` |

Controlador: `services/api/src/integrations/channel-finance.controller.ts`.
Item de prontidão: `integration-production-readiness.ts:493`
(`homologation_financial`).

**CORREÇÃO DE 29/08/2026 — a tela estava trancada.**
`@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')` estava na **classe** do
controlador, e a capability nasce `false` (ela exige
`INTEGRATION_WRITES_ENABLED=true` **e** `INTEGRATION_SYNC_ENABLED='true'`,
`services/api/src/config/release-capabilities.ts`). Efeito: os **oito GETs** de
relatório respondiam **404** em qualquer ambiente sem escrita de integração —
inclusive no ambiente do ensaio, se alguém esquecesse uma das duas variáveis. A
reunião do Financial é feita **pela tela**, e a tela é leitura. A exigência foi
movida para o único **POST** (conciliação sob demanda), que cria artefato do
lado do parceiro. Provado em
`services/api/src/integrations/channel-finance.controller.spec.ts`.

**O que é do dono, em ordem.**
1. Preencher o **formulário** do módulo Financial no Portal (exige CNPJ).
2. Abrir o chamado e agendar a reunião.
3. Antes da reunião: ligar `IFOOD_FINANCIAL_HOMOLOGATION_HEADER=true` no
   ambiente do ensaio e rodar o roteiro de §4b do runbook.
4. Depois da homologação: **desligar** o header. Em produção ele é barrado pelo
   preflight, mas o ambiente de ensaio é o do dono.

**Evidências.** Print de cada bloco da aba Financeiro com dados; o CSV exportado;
o `requestId` de uma conciliação sob demanda com o `downloadPath` resolvido.

---

## 5. Review — chamado + checklist

**O que a homologação testa.** Ler avaliações, responder em nome da loja,
política e prazo de edição. Pede avaliações **recentes** (2–3 dias antes).

**Onde está no código.** `services/api/src/integrations/channel-reviews.controller.ts`;
comando `ProviderCommandType.ANSWER_REVIEW` (migration
`20260801090000_reviews_and_shipping`), classificado `REPLAY_SAFE` em
`provider-command-journal.ts:99` porque o parceiro aceita **uma** resposta por
avaliação.

---

### 5.1 Consulta ao vivo — o caminho da homologação (09/10/2026)

A tela antiga de avaliações lê o **espelho** no nosso banco: sem filtro de
data, com teto de 50 por página no iFood, detalhe só de avaliação já espelhada
e validações que barravam o texto antes de chegar ao parceiro. Nenhum cenário
do checklist rodava de ponta a ponta (tela → nossa API → iFood). Por isso
existe a **Consulta ao vivo no iFood**, logo abaixo da lista na aba Avaliações
da conexão:

| Cenário | Tela | Rota nossa | Chamada ao iFood |
| --- | --- | --- | --- |
| Listar com filtros | Período (De/Até), Por página (10/20/50), Buscar no iFood, Anteriores/Próximas | `GET /api/channel-reviews/live?dateFrom&dateTo&page&pageSize` | `GET /review/v2.0/merchants/{m}/reviews?page&pageSize&addCount=true&dateFrom&dateTo` |
| Detalhe | "Ler detalhe no iFood" na linha, ou "ID da avaliação no iFood" + Abrir | `GET /api/channel-reviews/live/:externalId` | `GET .../reviews/{id}` |
| Responder | Responder → Publicar no iFood (síncrono) | `POST /api/channel-reviews/live/:externalId/answer` | `POST .../reviews/{id}/answers` com `{"text"}` |
| Logs | Bloco "Requisições ao iFood" → Atualizar / Baixar JSON | `GET /api/channel-reviews/live/request-log` | — |

Regras que esta tela respeita de propósito:

- **Quem valida é o iFood.** O contador avisa da regra de 10 a 300
  caracteres, mas deixa enviar; a janela de 90 dias também vai ao parceiro. A
  recusa dele volta na tela com HTTP, código e mensagem originais, e fica no
  log. Só texto vazio (ou acima de 2000) para no nosso lado.
- **Resposta publicada deixa rastro**: linha do espelho respondida (quando
  existe), `ANSWER_REVIEW SUCCEEDED` em Comandos enviados e auditoria
  `channel.review.answered` com `via: live`.
- **Log**: as últimas 200 requisições do módulo Review por conexão, em
  memória da API (some num redeploy), com método, caminho com query, status,
  duração, id de rastreio do iFood quando vier, corpo do POST e erro. A cópia
  durável é a linha `ifood_review_request` no log do serviço `api-homologacao`
  da Railway. **Baixar o JSON logo depois de cada cenário** — é a evidência.

Roteiro sugerido, com avaliações recentes na loja de teste:

1. Buscar os últimos 7 dias com 10 por página; depois 50 por página; depois
   página 2 (se houver). Mostrar o total do iFood na linha de resumo.
2. Período maior que 90 dias → mostrar a recusa do iFood na tela.
3. Ler o detalhe de uma avaliação pela linha e pelo campo de id.
4. Responder com menos de 10 caracteres → recusa do iFood na tela.
5. Responder com texto válido → "Resposta publicada no iFood"; ler o detalhe
   de novo e mostrar a resposta publicada.
6. Responder de novo a mesma avaliação → 409 "já respondida".
7. Baixar o JSON do log e anexar ao chamado junto com o print das telas.

## 6. Logistics — só se formos operador logístico

**O que a homologação testa.** Critérios de **integradora logística que entrega
em nome do lojista**: `excludeHeartbeat`, a escada
`assignDriver > goingToOrigin > arrivedAtOrigin > dispatch > arrivedAtDestination`
e o código de entrega (`verifyDeliveryCode`). Sessão de ~45 min com acesso
remoto; reprovar custa **15 dias**.

Texto oficial no repo: `integration-production-readiness.ts:485`
(`homologation_logistics`).

**Onde está no código.**

| Degrau da escada | `ProviderCommandType` | Path (`ifood.adapter.ts:1150`) | Gatilho automático |
| --- | --- | --- | --- |
| assignDriver | `REPORT_DRIVER_ASSIGNED` | `/logistics/v1.0/orders/{id}/assignDriver` | `DeliveryOrder.assignedAt` |
| goingToOrigin | `REPORT_GOING_TO_ORIGIN` | `.../goingToOrigin` | **NENHUM** — ver abaixo |
| arrivedAtOrigin | `REPORT_ARRIVED_AT_ORIGIN` | `.../arrivedAtOrigin` | `DeliveryOrder.assignedAt` |
| dispatch | `REPORT_DISPATCHED` | `.../goingToDestination` | `DeliveryOrder.dispatchedAt` |
| arrivedAtDestination | `REPORT_ARRIVED_AT_DESTINATION` | `.../arrivedAtDestination` | `DeliveryOrder.arrivedAt` |

Os dois degraus da ORIGEM entraram em **29/08/2026** (migration
`20260829120000_logistica_reversa_ate_a_origem`). Antes disso a escada tinha
três degraus e os dois do meio **não existiam nem para emissão manual** — a
sessão do módulo reprovaria na sequência.

Reporter: `services/api/src/integrations/channel-logistics-reporter.service.ts`
(chamado por `integration-sync.service.ts:656`). Código de coleta e de entrega:
`channel-orders.controller.ts:363` (`validate-pickup-code`) e `:390`
(`verify-delivery-code`).

### 6.1 O degrau que a casa NÃO reporta sozinha — e como reportá-lo na sessão

`goingToOrigin` significa "o entregador está a caminho da LOJA". **A frota
própria não tem essa perna**: `DeliveryStatus.ASSIGNED` é, no próprio schema,
*"atribuído a um entregador, ainda na loja"*, e `CourierStatus.AVAILABLE` é
*"disponível na loja"* (`services/api/prisma/schema.prisma`, enums
`DeliveryStatus` e `CourierStatus`). Não existe coluna em `DeliveryOrder` que
registre uma viagem até a própria loja, e derivar o degrau de `assignedAt`
mandaria ao cliente do iFood um trajeto que nunca aconteceu. Por isso ele
**existe** (enum, path do adapter, `supportedCommands`, classificação de replay)
e **não tem gatilho**.

`arrivedAtOrigin` é o contrário: no instante do `assignedAt` o entregador
**está** na loja pela definição dos dois enums acima — é leitura de estado real,
não invenção. Sai automaticamente, logo depois do `assignDriver`.

**Como reportar `goingToOrigin` durante a sessão** (o comando é `REPLAY_SAFE` e
o adapter o declara suportado, então ele atravessa o diário como qualquer
outro):

1. Achar o vínculo do pedido de teste: `connectionId`, `merchantRef` e
   `externalId` em `ChannelOrderLink`.
2. Inserir a linha no `ProviderCommandJournal` com
   `type = 'REPORT_GOING_TO_ORIGIN'`, `status = 'PENDING'`,
   `requestedBy = 'homologacao-logistics'` e o `idempotencyKey` derivado de
   (conexão, merchant, pedido externo, tipo) — a função é
   `deriveCommandIdempotencyKey` em
   `services/api/src/integrations/provider-command-journal.ts:299`.
3. O escoamento do scheduler entrega em ≤5 s. Conferir o desfecho na aba
   **Saúde** da conexão.
4. Ordem importa: emitir **depois** do `assignDriver` e **antes** do
   `arrivedAtOrigin` daquele pedido. Se o parceiro recusar o `arrivedAtOrigin`
   automático por falta do `goingToOrigin`, a reclamação vem descrita no
   `lastError` do diário (o adapter mapeia 4xx para `PERMANENT` com o texto do
   parceiro) — e é essa a evidência de que a ordem precisa ser forçada.

**A PROVAR.** `goingToOrigin` e `arrivedAtOrigin` **nunca foram exercitados
contra o sandbox**: os nomes vêm da doc do parceiro (são, aliás, os
DOCUMENTADOS — `goingToDestination`, que usamos há mais tempo, é o inverso:
responde 202 e não está na doc). Os três degraus antigos têm 202 medido na sonda
de 31/07/2026.

### 6.2 Cadastro do entregador é PRÉ-CONDIÇÃO da sessão

O parceiro exige `workerPhone` com **9 a 13 dígitos** no `assignDriver` (400
`InvalidParameter` fora da faixa — provado por sonda em 31/07 e reconfirmado no
sandbox em 22/08 com um cadastro `"123"`).

Até 29/08/2026 o reporte montava `workerPhone: null` quando o `Courier` não
tinha telefone e mandava assim mesmo; o adapter derrubava o campo fora de faixa
em vez de derrubar a chamada, e o resultado era uma recusa do parceiro no
diário **que ninguém lia**. Agora o report do assign **nasce `ABANDONED` com
motivo em português** nomeando o entregador e o conserto
(`channel-logistics-reporter.service.ts`, `assignReportBlockReason`). Os demais
degraus continuam saindo — calar "saiu para entrega" e "chegou" por causa do
cadastro deixaria o cliente sem rastreio nenhum.

**Antes da sessão:** conferir que TODO entregador ativo tem telefone com 9 a 13
dígitos em Entregadores. Corrigir o cadastro **não** reabre sozinho o report já
abandonado (a chave de idempotência é a mesma): a reemissão deliberada é por
`attemptEpoch`, como documentado em `provider-command-journal.ts:299`.

---

## 7. Shipping (Sob Demanda) — opcional

Processo padrão por chamado. Já construído:
`services/api/src/integrations/channel-shipping.controller.ts`, comandos
`REQUEST_DRIVER` / `CANCEL_DRIVER_REQUEST` — os dois `REQUIRES_CONFIRMATION`
(`provider-command-journal.ts:125-126`) porque mobilizam gente e custam corrida.

---

## 8. Sequência de evidências a coletar (vale para qualquer módulo)

1. **Antes**: print do painel de prontidão (`GET /api/integrations/readiness`)
   com os itens verdes, e o SHA do ambiente.
2. **Durante**: para cada ação, a linha do `ProviderCommandJournal` —
   `type`, `status`, `providerRef`, `respondedAt`. É o recibo durável: ele
   grava a intenção **antes** do fio e o desfecho depois.
3. **Depois**: o relatório do Portal (ou a ata da reunião) salvo em
   `docs/releases/`, com o nome do módulo e a data.
4. **Para liberar produção**: PR que remove `IFOOD_ENABLED` e
   `INTEGRATION_WRITES_ENABLED` de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`
   (`services/api/src/config/release-capabilities.ts`) **anexando** o relatório
   em `docs/releases/int01-certification-<data>.md`. Sem o anexo o preflight
   continua certo em recusar.
