# Mapa do backend: Point legado (payment-intents) e vínculo da Point Mini

Leitura feita em 15/10/2026 no worktree `C:\Users\Luiz\Documents\GitHub\MaWall\.claude\worktrees\plano-fiscal\restaurant-os`, ramo `feat/nota-fiscal-maquininha`. O código foi lido em `ae74ffc3`. O HEAD passou a `18848999` durante a leitura, mas esse commit só muda `docs/releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md`.

Todos os caminhos abaixo são relativos a `restaurant-os/`, e `api/` quer dizer `services/api/src/`. **NÃO MEDIDO** marca o que não conferi, ou o que só o provedor responde. Nada foi rodado: não rodei teste, gate nem servidor.

Arquivos lidos inteiros:
- `mercadopago-point.client.ts` (373 linhas)
- `point-terminal.port.ts` (278)
- `mercadopago-point.registry.ts` (123)
- `payment-terminals.service.ts` (460)
- `payment-terminals.controller.ts` (154)
- `payments.controller.ts` (639)
- `mercadopago-webhook.controller.ts` (253)
- `mercadopago-webhook-authenticity.ts` (188)
- `card-machine-payments.service.ts` (491)
- `mercadopago-card-machine.client.ts` (267)
- as duas migrações da maquininha

Em `payment-charges.service.ts` (6060 linhas) li inteiros os trechos 1-330, 1000-1660, 1930-2570, 3313-3330, 3660-3730, 3895-4005 e 4160-5243, além de 5700-6060. Fora disso, só passei por grep.

---

## 1. O adaptador legado: `api/payments/mercadopago-point.client.ts`

### 1.1 Funções, endpoints e corpos

Constantes:
- `BASE_URL = https://api.mercadopago.com` e `POINT = …/point/integration-api` (`:57-58`).
- Modos `PDV` e `STANDALONE` (`:68-70`).

| Função | Linhas | HTTP e URL | Corpo | Sucesso | Erro |
|---|---|---|---|---|---|
| `listDevices()` | 134-175 | `GET {POINT}/devices?limit=50&offset=0` | — | `devices[]` vira `{id, label: modelo antes de "__", acceptsRemoteOrders: operating_mode==='PDV'}`; item sem id é pulado | não-2xx: `recusa('MERCADOPAGO_POINT_DEVICES_FAILED')`; sem array: `MERCADOPAGO_POINT_DEVICES_MALFORMED` (retentável) |
| `enableRemoteOrders(id)` | 177-187 | `PATCH {POINT}/devices/{id}` | `{operating_mode:'PDV'}` | void | `recusa('MERCADOPAGO_POINT_MODE_FAILED')` |
| `disableRemoteOrders(id)` | 189-199 | `PATCH {POINT}/devices/{id}` | `{operating_mode:'STANDALONE'}` | void | idem |
| `createIntent(input)` | 201-242 | `POST {POINT}/devices/{deviceId}/payment-intents` | ver o bloco abaixo | `retrato(...)` | valor não inteiro ou ≤0: `MERCADOPAGO_POINT_INVALID_AMOUNT` antes da rede (`:202-209`); não-2xx: `recusa('MERCADOPAGO_POINT_INTENT_FAILED')`; corpo sem id: `…_INTENT_MALFORMED` |
| `consultIntent(intentId)` | 244-261 | `GET {POINT}/payment-intents/{intentId}` | — | `retrato(...)` | 404: `MERCADOPAGO_POINT_INTENT_NOT_FOUND` (NÃO retentável); outro não-2xx: `recusa('…_CONSULT_FAILED')`; sem id: `…_CONSULT_MALFORMED` |
| `cancelIntent({deviceId,intentId})` | 269-309 | `DELETE {POINT}/devices/{id}/payment-intents/{intentId}` | — | 2xx: `CANCELED`; 409: `ALREADY_PAID`; 404: `CANCELED` | exceção de transporte: `UNKNOWN`; qualquer outro status: `UNKNOWN`. **Nunca lança.** |

Corpo do `createIntent`:

```
{ amount: <CENTAVOS inteiros>,
  additional_info: { external_reference: <charge.id>, print_on_terminal: <bool> },
  payment: { type: 'debit_card'|'credit_card', installments: debit?1:n,
             installments_cost: 'seller' } }
```

O cabeçalho `X-Idempotency-Key: <charge.id>` só vai no POST (`:125-132`, `:214`).

- **Cabeçalhos** (`:125-132`): `Authorization: Bearer <token da filial>`, `Content-Type`, `Accept`. `X-Idempotency-Key` só quando recebe a chave, e só o `createIntent` passa uma.
- **Estados** (`:80-100`): o mapa fechado é OPEN, ON_TERMINAL, PROCESSING, FINISHED, CANCELED, `ABANDONED`→CANCELED e ERROR. Estado fora dele lança `MERCADOPAGO_POINT_UNKNOWN_STATE` (retentável).
- **Retrato** (`retrato`, `:311-357`):
  - `intentId = id`;
  - `paymentId = payment.id` (número ou texto);
  - `paidCents = amount` só se for inteiro, em centavos e sem conversão;
  - `card.brand = payment.payment_method_id`;
  - `card.last4 = payment.card.last_four_digits` (só 4 dígitos);
  - `card.authorizationCode = payment.authorization_code`;
  - `declineReason` é sempre `null` (`:347-355`).
- **Recusa** (`recusa`, `:359-372`):
  - 401/403 viram `pointUnavailable('ACCOUNT_REVOKED')` (`PointTerminalUnavailableError`);
  - o resto vira `IntegrationAdapterError(code, "Provedor recusou com HTTP n (mpCode)")`, retentável se 5xx ou 429;
  - o corpo do provedor não é ecoado, só `body.error`.
- `notificationUrl` existe na credencial montada pelo registry (`mercadopago-point.registry.ts:76-81`), mas **o cliente Point nunca o lê**: grep sem ocorrências no arquivo. Nenhum webhook por intenção é pedido.
- O cabeçalho do próprio arquivo diz "O QUE FOI MEDIDO: nada" (`:24-33`): o mapeamento foi escrito contra o contrato publicado.

### 1.2 A porta: `api/payments/point-terminal.port.ts`

- `PointIntentInput` (`:58-102`): `deviceId`, `amountCents`, `kind credit|debit`, `installments`, `externalReference`, `idempotencyKey`, `printReceipt`.
- `PointIntentState` (`:119-120`): seis estados, sem `UNKNOWN`.
- `PointIntentSnapshot` (`:122-145`) e `PointCancelVerdict` com três valores (`:157`).
- `PointDevice` (`:160-174`): `{id, label, acceptsRemoteOrders}`.
- `PointTerminalProvider` (`:176-212`): `listDevices`, `enableRemoteOrders`, `disableRemoteOrders`, `createIntent`, `consultIntent`, `cancelIntent`.
- `PointUnavailableReason` tem sete valores (`:214-231`) e frases do servidor em `POINT_UNAVAILABLE_MESSAGES` (`:245-261`).
- `PointTerminalRegistry` (`:274-278`): `for(scope)` e `availableFor(scope)`.

### 1.3 O registry: `api/payments/mercadopago-point.registry.ts`

- `for()` (`:58-83`): `resolverContaDoMercadoPago` com a credencial OAuth da filial. `MercadoPagoAccountError` vira `pointUnavailable(reason)`, e outros erros sobem crus. O ambiente vem de `ambienteDoToken`.
- O `for()` **não exige** maquininha pareada (`:4-17`).
- `availableFor()` (`:94-118`) pede conta ACTIVE com `credentialRef` e `externalAccountRef`, mais um `PaymentTerminal` ativo.
- **Nenhuma rota consome `availableFor()`.** O grep de `pointTerminals.` fora de spec só acha `payment-charges.service.ts:2062`. A tela do garçom decide mostrar o botão só pela capability (`apps/web/src/waiter/routes/WaiterCheckout.tsx:407-413`, `canOfferTerminalCharge`).
- A resolução da conta pode renovar o token (`mercadopago-provider.registry.ts:216-225`, `refresher.freshAccount`). Não medi quando isso vai à rede (NÃO MEDIDO).

### 1.4 O transporte

Não existe dublê no código de produção. O módulo injeta `RateLimitedHttpTransport(CircuitBreakerHttpTransport(FetchHttpTransport))` (`api/integrations/http-transport.module.ts:34-44`):

- **Timeout:** 10 s por padrão (`api/integrations/adapters/fetch-http.transport.ts:26`). O cliente Point não passa `timeoutMs`.
- **Disjuntor:** a chave é o HOST. Cinco falhas seguidas abrem por 20 s, e **só bloqueia GET** (`circuit-breaker-http.transport.ts:11-20, 56-99`). Pix, cartão, Point e Mini dividem `api.mercadopago.com`.
- **Limitador de leitura:** 30 de capacidade e 10/s por (host, faixa) no processo (`rate-limited-http.transport.ts:15-16`).

`FakeMercadoPagoTransport` existe **só dentro** de `api/payments/terminal-charge-lifecycle.integration.spec.ts:1240-1278`:
- tem cinco rotas nomeadas: `criarIntencao`, `consultarIntencao`, `cancelarIntencao`, `criarPagamento` e `consultarPagamento` (`:1209-1238`);
- uma rota sem roteiro rejeita (`:1260-1270`);
- não cobre `devices` nem `PATCH`.

---

## 2. O caminho da cobrança: `api/payments/payment-charges.service.ts`

### 2.1 Entrada HTTP

`POST /payments/bills/:billId/terminal-charges` (`api/payments/payments.controller.ts:374-430`):
- permissão `bill.payment.register`;
- `@RequireIdempotency({scope: MONEY_COMMAND_SCOPES.createTerminalCharge})`, ou seja `payment.terminal-charge.create`, com `execution` de domínio (`:167`);
- o DTO `CreateTerminalChargeDto` (`:63-90`) tem `amountCents ≥1`, `kind credit|debit`, `installments` de 1 a 12 opcional e `billSplitId` UUID opcional;
- **não há campo para escolher o aparelho.**

Fase 1, no kernel (`runCriticalBranchCommand`): a `executePrecondition` recusa com 409 "Cartao na maquininha indisponivel neste momento" quando `!release.TERMINAL_PAYMENTS` (`:408-414`). Só roda em execução nova: um replay COMPLETED pula a checagem. O handler é `reserveTerminalChargeWithin(tx, …)`.

Fase 2, depois do commit: `sendTerminalIntent(user, chargeId)` (`:429`).

### 2.2 Fase 1: `reserveTerminalChargeWithin` (`:2086-2230`)

1. `requireBranch`. Sem filial dá 400 "Usuario sem filial ativa." (`:6054-6059`).
2. `maquininhaAtiva` (`:1968-2013`) lê o `PaymentTerminal` com `active: true` da filial.
   - Sem linha: 503 `NO_TERMINAL_PAIRED`.
   - `acceptsRemoteOrders=false`: 503 `TERMINAL_NOT_ACCEPTING`.
   - Em seguida chama `resolveTerminalProvider` (`:2051-2069`), que abre a credencial e devolve provider, environment e accountRef **do token**. Isso roda DENTRO da transação do kernel e pode renovar o token (§1.3).
3. Valor inteiro >0. Débito com parcelas ≠1 dá 400 (`:2114-2117`). Parcelas de 1 a 12 (`:2118-2124`).
4. `travarContaEApurarSaldo` (`:1389-1531`):
   - `lockBillForUpdate`;
   - a conta precisa estar `PAYMENT_REQUESTED|PARTIALLY_PAID`;
   - calcula o saldo devido por parte ou fora das partes;
   - limita ao saldo da conta;
   - `assertPaymentReservationCapacity` com as reservas vivas de outros alvos.
5. Valor maior que o devido dá 400 (`:2135-2139`).
6. **Uma cobrança viva por alvo** (`:2150-2199`). A busca é por `(tenant, branch, bill, billSplitId)` com `status ∈ LIVE_PAYMENT_CHARGE_STATUSES`, que são PENDING, PAID e DISPUTED (`:261-279`), **sem filtrar provedor nem trilho**.
   - DISPUTED: 409 de contestação.
   - Trilho ≠ TERMINAL: 409 "outra forma de pagamento".
   - Valor diferente: 409.
   - Tipo ou parcelas diferentes: 409 "Cancele-a antes de trocar".
   - Igual em tudo: **devolve o mesmo `chargeId`** e não cria linha.
7. Cria a linha (`:2201-2228`):
   - provider, environment e accountRef vêm do provedor resolvido;
   - `rail: TERMINAL`, `amountCents`, `installments`;
   - `terminalDeviceId` vem da linha ativa, com o aparelho escolhido dentro da trava;
   - `terminalKind`, `status PENDING`, `createdBy`;
   - `expiresAt = agora + 5 min` (`TERMINAL_EXPIRES_MIN = 5`, `:223`).

A guarda irmã do Pix (`reservePixChargeWithin:1617-1621`) recusa um Pix por cima de uma cobrança TERMINAL viva.

### 2.3 Fase 2: `sendTerminalIntent` (`:2245-2306`)

- Dentro de transação ambiente lança `Error('PAYMENT_TERMINAL_INTENT_INSIDE_TRANSACTION')` (`:2256-2258`).
- Linha que não é PENDING: devolve o retrato sem rede (`:2264-2268`).
- Já tem `terminalIntentId`: delega para `refreshTerminalCharge` (`:2269-2271`), que converge sem criar.
- `resolveTerminalProvider`, depois `exigirMesmaConta` (`:3313-3330`). Conta diferente dá 409 `TERMINAL_ACCOUNT_CHANGED`; ambiente diferente dá 409 `TERMINAL_ENVIRONMENT_CHANGED`.
- `createIntent` com `deviceId` vindo de `aparelhoDaCobranca`. Se `terminalDeviceId` for nulo dá 503 `NO_TERMINAL_PAIRED` (`:2030-2037`).
  - Os outros campos: `amountCents` em centavos, `kind`, `installments`, `externalReference = idempotencyKey = charge.id` e `printReceipt: true` fixo.
- **Sem try/catch.** Qualquer erro do provedor sobe (ver §2.13).
- Grava só `terminalIntentId` (`:2295-2304`) e devolve o retrato com o estado vivo.

### 2.4 Poll: `refreshTerminalCharge` (`:2321-2390`)

Entra por `POST /payments/charges/:id/terminal/refresh`: `bill.payment.register`, `@SkipHttpIdempotency PROVIDER_CONVERGENCE` e **sem** parede de release (`payments.controller.ts:440-449`).

- Sem intenção, ou fora de PENDING: devolve o retrato, sem rede e sem tentar criar a intenção (`:2329-2331`).
- `consultIntent` (sem try/catch).
- `FINISHED` **e** `paymentId`: grava `providerChargeId = paymentId`, `cardBrand`, `cardLast4` e `authorizationCode` (`:2340-2354`), depois chama `settleIfPaid(comPagamento)`. Quem decide "pago" é a consulta do pagamento, não a intenção.
- `ERROR` vira `FAILED` com `settleError='TERMINAL_DECLINED:GENERIC'`, porque `declineReason` é sempre nulo. `CANCELED` vira `CANCELLED` (`:2359-2386`).
- Qualquer outro estado não grava nada (`:2388-2389`). Inclui **`FINISHED` sem `paymentId`**, que volta como `state: FINISHED, settled:false` sem nada gravado.

### 2.5 `settleIfPaid` no trilho TERMINAL (`:4200-4212` e `4367-5052`)

- O envelope é `runWithTenantScope(source:'provider-webhook')`.
- **Desvio da maquininha** (`:4506-4533`): `PENDING ∧ rail TERMINAL ∧ terminalIntentId ∧ !providerChargeId` chama `convergirIntencaoAbandonada`. A quarta condição evita uma recursão infinita (`:4510-4529`).
- **Pendência declarada (caso b)** (`:4535-4568`): só comentário, sem código.
- **Reserva abandonada** (`:4570-4616`): `CANCELLED|FAILED|!providerChargeId` não consulta nada. `PENDING` sem `providerChargeId` e com `expiresAt` vencido vira `EXPIRED` por CAS (`status PENDING`, `providerChargeId null`).
- **Provedor autoritativo** (`resolveAuthoritativeProvider`, `:1194-1304`):
  - para `mercadopago` com trilho ≠ CARD, **o TERMINAL cai no ramo do PIX** (`:1275-1302`) e consulta `GET /v1/payments/{id}` pelo cliente Pix, **sem** conferir `accountRef`. Só o ramo CARD confere (`:1251-1254`);
  - registry ausente ou que lança devolve `null`; a linha fica como está, com o log `pix_charge_without_authoritative_provider` (`:4652-4670`);
  - ambiente da linha diferente do provedor: fica como está (`:4672-4682`).
- **Consulta** (`mercadopago.client.ts:331-408`): `paid` só quando `status==='approved' && status_detail==='accredited'`. `paidCents`, `feeCents` (soma das taxas) e `money_release_date` vêm do pagamento. Sem `expected`, **não confere `external_reference` nem `collector_id`** (a conferência `:356-379` só vale quando `expected` é passado, como no estorno).
- **Disputa** (`:4726-4743`): DISPUTED/CHARGED_BACK por `dispute`.
- **Não pago** (`:4757-4787`): se `expiresAt` venceu, a linha está PENDING e sem marcador de valor, vira `EXPIRED`.
  - Isso vale também para a linha TERMINAL que já tem `providerChargeId` (FINISHED, mas o pagamento não está `approved/accredited`) e cujos cinco minutos, contados **da reserva**, já passaram.
  - `EXPIRED` não é terminal neste método: um aviso `payment` posterior encontra a linha por `providerChargeId` e pode levá-la a PAID (não há guarda de status antes da consulta).
- **Valor** (`:4810-4851`): `recusaDeValor` divergente ou ilegível deixa a linha PENDING com o marcador `PAGSEGURO_AMOUNT_*` e dispara o alerta `PAYMENT_CHARGE_STUCK`.
- **PAID** (`:4853-4910`): `paidAt`, `feeCents`, `netCents` (só se a taxa veio) e `settlementDate`.
- **Razão** (`:4948-5030`):
  - `lancamentoDoTrilho(TERMINAL, terminalKind)` dá `CARD_TERMINAL_DEBIT|CREDIT`, e o `terminalKind` ausente vira crédito (`:145-164`);
  - chama `bills.registerPayment(settlementActor, …, 'payment-charge:{id}')` com `note: "Debito na maquininha Mercado Pago (<paymentId>)"` e `walletReason`, que manda para a carteira quando não há caixa aberto.
- **SETTLED** (`:5031-5040`).
- **Falha do razão** (`:5041-5051`): `markSettleFailure` grava `settleError = <tipo do erro>` só se a linha ≠ SETTLED (`:5073-5102`) e dispara `avisarDinheiroPreso` (`OperationalAlert CRITICAL PAYMENT_CHARGE_STUCK`, `:5151-5198`). A linha fica **PAID com `settleError`**.

### 2.6 Cancelar: `cancelTerminalCharge` (`:2403-2488`)

Entra por `POST /payments/charges/:id/terminal/cancel`: `bill.payment.register`, `@SkipHttpIdempotency` e sem parede (`payments.controller.ts:463-472`).

- `PAID|SETTLED`: veredito `ALREADY_PAID`, sem tocar no aparelho (`:2429-2434`).
- **Linha que não é PENDING, ou PENDING sem `terminalIntentId`: veredito `CANCELED` SEM ESCREVER NADA** (`:2435-2442`). A linha PENDING sem intenção continua PENDING e segura a conta até a varredura vencê-la. Isso dá cinco minutos de `expiresAt`, mais até cinco de intervalo, mais o grace de 60 s.
- `cancelIntent` devolve um de três vereditos:
  - `ALREADY_PAID` chama `refreshTerminalCharge`, que liquida (`:2453-2457`);
  - `CANCELED` vira `CANCELLED` (`:2459-2474`);
  - `UNKNOWN` deixa a linha PENDING (`:2476-2487`).

### 2.7 Vencer e convergir: `convergirIntencaoAbandonada` (`:4236-4365`)

Só é alcançada a partir de `settleIfPaidWithinTenant` com PENDING, intenção viva e sem pagamento.

1. Registry indisponível: devolve a linha intocada (`:4239-4253`).
2. `consultIntent` sem try/catch. O erro sobe e a varredura o conta como `failed`.
3. `FINISHED + paymentId` grava o pagamento e o cartão e chama `settleIfPaid`. `ERROR|CANCELED` vira `FAILED|CANCELLED` (`:4259-4295`).
4. Ainda dentro do prazo: não faz nada (`:4297-4301`).
5. Prazo vencido: **cancela no provedor antes de vencer** (`:4310-4313`).
   - `ALREADY_PAID`: reconsulta uma vez sem recursão. Se FINISHED com pagamento, liquida; senão a linha fica PENDING (`:4315-4351`).
   - `UNKNOWN`: mantém a linha (`:4352`).
   - `CANCELED`: `EXPIRED` por CAS (`:4354-4364`).
- Não há guarda de ambiente nem de conta nesta função. Ela roda antes da guarda de ambiente de `settleIfPaidWithinTenant`.

### 2.8 Varredura `payment.reconcile`

- **Agendamento:** `background-jobs.types.ts:162-168` usa a lane Critical, prioridade 15, padrão de 5 min, `PAYMENT_RECONCILE_ENABLED=auto`. O processador está em `background-job.processor.ts:413-433`, com `reconcileStuckCharges({scope:'SYSTEM_SWEEP'})` seguido de `refundIntents.processDue(50)`.
- **`reconcileStuckCharges`** (`:5792-5989`):
  - o MP entra se qualquer um dos três registries existir (`:5823-5827`);
  - `graceMs` de 60 s e `limit` de 25 (máximo 100), ordenado por `updatedAt asc`.
- **O WHERE** (`:5833-5903`):
  - `providerChargeId≠null` com PENDING|PAID;
  - DISPUTED;
  - **`providerChargeId=null ∧ PENDING ∧ expiresAt<now`**, que é o único ramo onde a TERMINAL com intenção viva e sem pagamento entra, e só depois do prazo;
  - SETTLED com marcador de estorno;
  - CHARGED_BACK com `CHARGEBACK_UNSETTLED`.
- A busca do sistema roda em `runWithSystemScope('payment-reconciliation-sweep')` (`:5991-6005`). Cada item roda em `runWithTenantScope` e chama `settleIfPaidWithinTenant(locator,{recoverPublicCard,recoverDispute})`.
- O resumo vai para `settled`, `expired`, `requiresManual` (PAID com `settleError`, marcador de valor, DISPUTED…), `stillPending` ou `failed` (`:5938-5986`).
- A varredura **não olha EXPIRED, CANCELLED nem FAILED.**
- Varredura manual: `POST /payments/charges/reconcile`, que chama `reconcileForUser` com `graceMs 0` (`payments.controller.ts:605-614`, `service :6008-6016`).

### 2.9 Órfãs

- **Caso (a)**, `createIntent` nunca chamado (a fase 2 falhou antes da rede, ou o processo caiu entre as fases): a linha fica PENDING sem intenção nem pagamento, e o ramo de reserva abandonada a vence localmente. Está correto.
- **Caso (b)**, `createIntent` chegou ao provedor e a resposta se perdeu (timeout de 10 s, 5xx tardio, corpo fora do contrato, ou erro no `update` de `:2295-2304`):
  - a linha fica idêntica à do caso (a), vence localmente em cinco minutos e **o aparelho pode continuar cobrando**;
  - a mitigação existente é o operador tocar de novo, porque o mesmo `chargeId` reenvia o mesmo `X-Idempotency-Key`. O comentário em `:4549-4552` registra isso, e o comportamento do provedor num POST repetido é NÃO MEDIDO;
  - pendência declarada em `:4535-4568`.
- **Pagamento órfão:** se o cliente pagou numa intenção cuja linha venceu, o dinheiro está na conta MP sem cobrança. Nada o procura: não há busca por `external_reference` para TERMINAL. Ele só aparece:
  - como candidato da Mini, se o pagamento vier sem `external_reference` (§7);
  - no D+1, como `UNMATCHED_NO_CHARGE` (`settlement/settlement-matcher.ts:453-458`, por inferência).

### 2.10 settleError e dinheiro preso

- **PAID com `settleError`**: o razão recusou. A varredura relê e retenta pela mesma chave a cada 5 min (o ramo PAID com `providerChargeId`). Conta como `requiresManual`, com o alerta `PAYMENT_CHARGE_STUCK`.
- O **poll da tela** com PAID devolve o retrato `FINISHED, settled:false` sem rede (`:2329-2331`). A tela fica consultando para sempre. **`TerminalChargeView` não tem campo de atenção nem de `settleError`** (`:1034-1048`).
- **FAILED** usa o marcador `TERMINAL_DECLINED:GENERIC`.

### 2.11 Estados e transições do trilho TERMINAL

Campos tocados no PaymentCharge:
- `rail=TERMINAL`, `terminalDeviceId`, `terminalKind`, `installments`, `expiresAt`;
- `terminalIntentId`;
- `providerChargeId` (id do PAGAMENTO), `cardBrand`, `cardLast4`, `authorizationCode`;
- `status`, `paidAt`, `feeCents`, `netCents`, `settlementDate`, `settledAt`, `settleError`;
- `disputedAt`, `chargedBackAt`, `disputeDetail`.

| De | Evento | Para | Onde |
|---|---|---|---|
| — | reserva | PENDING (sem intenção) | 2201-2228 |
| PENDING (sem intenção) | `createIntent` OK | PENDING com `terminalIntentId` | 2295-2304 |
| PENDING (sem intenção) | prazo vencido (varredura ou poll) | EXPIRED | 4597-4614 |
| PENDING (sem intenção) | cancelar | **sem mudança** (veredito CANCELED) | 2435-2442 |
| PENDING (com intenção) | FINISHED com pagamento | PENDING com `providerChargeId`, depois `settleIfPaid` | 2339-2357, 4259-4276 |
| PENDING (com intenção) | ERROR / CANCELED / ABANDONED | FAILED / CANCELLED | 2359-2386, 4278-4295 |
| PENDING (com intenção) | cancelar: CANCELED / ALREADY_PAID / UNKNOWN | CANCELLED / liquida / sem mudança | 2448-2487 |
| PENDING (com intenção, vencida) | varredura cancela: CANCELED / ALREADY_PAID / UNKNOWN | EXPIRED / liquida ou fica / fica | 4303-4364 |
| PENDING (com pagamento) | pago e valor confere | PAID, depois SETTLED; ou PAID com `settleError` | 4853-5051 |
| PENDING (com pagamento) | valor diverge ou ilegível | PENDING com marcador `PAGSEGURO_AMOUNT_*` | 4810-4851 |
| PENDING (com pagamento) | não pago e vencido | EXPIRED | 4769-4785 |
| EXPIRED (com pagamento) | aviso `payment` e pago | PAID, depois SETTLED (sem guarda contra isso) | 4652-5040 |
| SETTLED | aviso `payment` com disputa ou estorno | DISPUTED / CHARGED_BACK | 4726-4743, 5239+ |
| SETTLED | estorno operacional | RefundIntent (§2.15) | 5713-5779 |

O retrato derivado (`retratoDaMaquininha`, `:2503-2560`):
- PAID|SETTLED dão FINISHED, FAILED dá ERROR e CANCELLED|EXPIRED dão CANCELED;
- com intenção dá ON_TERMINAL, sem intenção dá OPEN;
- `settled` só vale em SETTLED;
- **`deviceLabel = terminalDeviceId` cru** (`:2550`), e não o apelido.

### 2.12 Idempotência, em camadas

1. **Recibo HTTP** do kernel em `terminal-charges`, escopo `payment.terminal-charge.create` (`money-command-scopes.ts:41`). O replay devolve o mesmo `chargeId`.
2. **Convergência na fase 2**: com intenção, faz refresh em vez de criar (`:2269-2271`). Mesmo alvo, tipo e valor reaproveitam a linha (`:2190-2198`).
3. **Provedor**: `X-Idempotency-Key = charge.id` no POST da intenção.
4. **Razão**: a chave derivada `payment-charge:{id}` (`:5029`). `bills.registerPayment` só aceita outra entrada para um alvo com cobrança viva se a chave for exatamente essa; caso contrário dá 409 `PIX_CHARGE_ACTIVE` (`api/bills/bills.service.ts:1709-1742`).
5. **CAS** nas expirações (`status PENDING ∧ providerChargeId null`). `markSettleFailure` só grava se a linha ≠ SETTLED.
6. `refresh`, `cancel` e `reconcile` são `SkipHttpIdempotency PROVIDER_CONVERGENCE`. `discover` é `READ_ONLY_POST`. `pair`, `activate` e `unpair` são `RequireIdempotency execution:'http'` (`payment-terminals.controller.ts:108-153`).

### 2.13 De onde vem cada 500 genérico

Não há filtro global para `IntegrationAdapterError` nem para `PointTerminalUnavailableError`. O grep de `@Catch` e de `APP_FILTER` só acha `delivery/courier-portal-not-found.filter.ts` e `partner-api/partner-problem-details.filter.ts`. Erro que não é `HttpException` vira o 500 padrão do Nest.

| Rota | Origem | Erro que sobe |
|---|---|---|
| `terminal-charges`, fase 1 | `registry.for`, erro que não é `MercadoPagoAccountError` (cofre, Prisma, rede no refresh) | relançado cru (`mercadopago-point.registry.ts:69-74`, `payment-charges.service.ts:2063-2067`) |
| `terminal-charges`, fase 2 | `createIntent`: `INTENT_FAILED` (4xx ou 5xx), `INTENT_MALFORMED`, `UNKNOWN_STATE`, transporte (`deadline`, `transportFailed`). O POST não é barrado pelo disjuntor, que só barra GET. **401/403 viram `PointTerminalUnavailableError(ACCOUNT_REVOKED)` e também saem como 500**, porque só a abertura do registry é traduzida | `:2283-2293` sem catch |
| `terminal-charges`, fase 2 | `prisma.paymentCharge.update` depois do `createIntent` | `:2295`, e gera a órfã (b) |
| `terminal-charges`, fase 2 | `Error('PAYMENT_TERMINAL_INTENT_INSIDE_TRANSACTION')` | de propósito, `:2256-2258` |
| `terminal/refresh` | `consultIntent`: 404 `INTENT_NOT_FOUND`, `CONSULT_FAILED`, `MALFORMED`, `UNKNOWN_STATE`, `CIRCUIT_OPEN` (GET bloqueado), timeout, 401/403 | `:2337` sem catch |
| `terminal/refresh` | `settleIfPaid` com `pix.consultCharge`: `MERCADOPAGO_CHARGE_NOT_FOUND` (404, por exemplo com a conta trocada), `CONSULT_FAILED`, `MALFORMED` | `:2355` e `mercadopago.client.ts:341-351` |
| `terminal/cancel` | só pelo `ALREADY_PAID`, que chama `refreshTerminalCharge` (linha acima); `cancelIntent` nunca lança | `:2453-2456` |
| `pair` e `activate` | P2002 do índice parcial numa corrida de dois pareamentos (NÃO MEDIDO) | `payment-terminals.service.ts:204-286` |

Em `discover`, `pair`, `activate` e `unpair`, os erros do provedor viram 503 `POINT_TERMINAL_UNAVAILABLE` com `reason` e `providerCode` (`payment-terminals.service.ts:398-441`).

### 2.14 Estorno e disputa no trilho TERMINAL

- `refundSettledCharge` (`:5713-5779`): `ESTORNAVEIS` inclui `mercadopago`, o valor tem de ser inteiro, ≤ o cobrado e com motivo ≥3 caracteres. Grava um RefundIntent com outbox; a rota está em `payments.controller.ts:534-547` (`bill.payment.reverse` mais step-up `payment.charge.refund`). Na prática só o **estorno total** passa (o cabeçalho de `:5708-5712` diz "O piloto aceita somente estorno total").
- **Execução** (`refund-intent.service.ts:1538-1693`):
  - usa o **registry do PIX** e exige `accountRef` e `environment` iguais aos da linha;
  - `consultCharge(providerChargeId, {referenceId: charge.id, amountCents})` exige `external_reference === charge.id` no `/v1/payments/{id}` (`mercadopago.client.ts:356-379`);
  - depois faz `POST /v1/payments/{id}/refunds` com `{amount: reais}` e a chave `refund-intent:{id}` (`mercadopago.client.ts:587-620`);
  - para o Point legado, **que o pagamento herde `external_reference = charge.id` da intenção é NÃO MEDIDO**. Se não herdar, o estorno vira `MERCADOPAGO_REFUND_PAYMENT_UNVERIFIED` (retentável) até cair em dead-letter.
- **Chargeback**: o tópico `topic_chargebacks_wh` chama `settleFromChargebackNotice`, que encontra a cobrança por `providerChargeId` (o id numérico do pagamento). Para TERMINAL funciona **se** `providerChargeId` for o id do `/v1/payments`.
- **Nenhum spec** exercita estorno, disputa ou chargeback com `rail: TERMINAL`. O grep de `PaymentChargeRail.TERMINAL` nos specs de estorno, disputa e chargeback dá zero.

---

## 3. Modelos Prisma, migrações, índices, CHECKs e isolamento

### 3.1 Modelos (`api/../prisma/schema.prisma`)

- **`PaymentChargeStatus`** (`:4557-4575`): PENDING, PAID, SETTLED, EXPIRED, CANCELLED, FAILED, DISPUTED, CHARGED_BACK.
- **`PaymentChargeRail`** (`:4593-4607`): PIX, CARD, TERMINAL.
- **`PaymentMethod`** tem `CARD_TERMINAL_CREDIT/DEBIT` (`:277-278`), separado de `CREDIT_MACHINE/DEBIT_MACHINE` (`:163-164`, os manuais e os da Mini).
- **`PaymentCharge`** (`:4642-4831`):
  - colunas da maquininha `terminalIntentId`, `terminalDeviceId` e `terminalKind` (texto, nulo, `:4749-4784`);
  - campos do cartão `cardBrand`, `cardLast4`, `installments`, `threeDSStatus` e `authorizationCode` (`:4728-4747`);
  - `@@unique([tenantId, branchId, id])` e **`@@unique([provider, providerChargeId])`**;
  - índices `(tenant, branch, billId)`, `(…, publicOrderTicketId)`, `billSplitId`, `(…, status)` e `(…, accountRef)`.
  - **Não há índice em `terminalIntentId`.**
- **`PaymentProviderAccount`** (`:8577-8664`): `@@unique([tenantId, branchId, provider])` dá uma conta MP por filial. `credentialRef` é um ciphertext com escopo, e `environment` vem do prefixo do token.
- **`PaymentTerminal`** (`:8677-8730`):
  - campos `publicId`, `provider`, `deviceId`, `label`, `acceptsRemoteOrders` (retrato), `active`, `lastSeenAt` e `createdBy`;
  - `@@unique([provider, deviceId])` (aparelho em uma filial só) e `@@index([tenantId, branchId, active])`.
  - **Não guarda** loja ou caixa do MP, modelo nem modo real; o rótulo do modelo só existe no `label` do `discover`.
- **`CardMachineReceipt`** (`:5069-5104`): um por pagamento (`paymentId`) e `@@unique([provider, providerPaymentId])`. Liga ao `ExternalPaymentRecord` por FK composta e guarda `cardType`, bandeira, últimos 4 dígitos, parcelas (≤48), autorização, taxa, líquido, liberação, `approvedAt` e `liveMode`.

### 3.2 Migrações

- **`20260826160000_maquininha_pareada_por_filial/migration.sql`**:
  - `ALTER TYPE "PaymentChargeRail" ADD VALUE 'TERMINAL'` e `PaymentMethod` mais `CARD_TERMINAL_CREDIT/DEBIT`, irreversíveis;
  - as três colunas na `PaymentCharge`;
  - `CREATE TABLE "PaymentTerminal"` com índices únicos `publicId`, `(tenantId,id)` e `(provider,deviceId)`, mais o índice `(tenantId,branchId,active)`;
  - **o índice parcial `PaymentTerminal_one_active_per_branch ON (tenantId, branchId) WHERE active`**;
  - as FKs para `Tenant` e `(tenantId,branchId)→Branch`, com `VALIDATE CONSTRAINT` explícito para o contrato de isolamento.
- **`20261015140000_card_machine_receipt/migration.sql`**: a tabela, os índices, as FKs com escopo e o CHECK `CardMachineReceipt_shape_check`:
  - `provider='mercadopago'`, id numérico e `cardType` em credit|debit|prepaid;
  - `last4 ^[0-9]{4}$`, parcelas de 1 a 48 e valor >0;
  - os três `VALIDATE`.
- **CHECKs antigos da `PaymentCharge`** que valem para TERMINAL:
  - `PaymentCharge_exactly_one_target`: `billId` XOR `publicOrderTicketId` (`20260810210000_loja_publica_confiavel:68-80`);
  - `PaymentCharge_amount_money01_check`: valor de 1 a 100.000.000 (`20260812044000…:126-128`, validado em `20260826140000…:94`);
  - `PaymentCharge_cardLast4_pci_check` e `PaymentCharge_installments_check ≥1` (`20260818020000_cartao_online_no_link:99-106`).
- Uma divergência histórica: a migração original `20260718055413_payment_charge_pagseguro:41-44` criou as FKs da `PaymentCharge` com `ON DELETE CASCADE`, e o schema hoje declara `Restrict` (`schema.prisma:4817-4820`). Não conferi se uma migração posterior trocou (NÃO MEDIDO; não afeta a maquininha).

### 3.3 Contrato de isolamento (`prisma/tenant-isolation.contract.json`, versão 17)

- `PaymentCharge`, `PaymentProviderAccount`, `PaymentTerminal` e `CardMachineReceipt` estão em `scopeClasses.branchRequired` (`:50-170`; linhas 72, 132, 137).
- `criticalRelations` tem `PaymentTerminal.branch→Branch` (`:1497-1510`), `CardMachineReceipt.branch` e `CardMachineReceipt.payment` (`:1844-1871`). A `PaymentCharge` só aparece como alvo de `PaymentSettlementEntry` (`:508`). As arestas da própria `PaymentCharge` não estão listadas.
- `requiredValidatedConstraints` tem `PaymentTerminal_tenantId_branchId_fkey` (`:2024`) e as três do `CardMachineReceipt` (`:2076-2078`).
- **Escopos de sistema** usados (`api/database/tenant-context.service.ts`):
  - `payment-webhook-lookup` (`:55-61`), donos `lookupWebhookCharge` e `settleFromChargebackNotice`;
  - `payment-reconciliation-sweep` (`:91-94`);
  - `terminal-pairing` (`:167`), dono `PaymentTerminalsService.pair`;
  - `payment.reconcile` na lista de jobs de fundo (`:304`).
- **Um novo lookup por id de order precisa entrar na allowlist** do `payment-webhook-lookup`.
- `tenant-lifecycle.service.ts:252` lista `PaymentTerminal` (não lido em detalhe).

---

## 4. Webhook do Mercado Pago

Arquivos: `api/payments/mercadopago-webhook.controller.ts` e `mercadopago-webhook-authenticity.ts`.

- **Rota** `POST /payments/webhooks/mercadopago`:
  - `@PublicRoute`, `@NonCookieMutation`, `@Throttle 120/min`, `@RateLimitFailClosed` e `@SkipHttpIdempotency SIGNED_CALLBACK` (`:90-118`);
  - lê `data.id`, `type` e `topic` da **query**, e o corpo só para o `user_id` do chargeback.
- **Liga e desliga**: sem `MERCADOPAGO_WEBHOOK_SECRET` a rota dá 404 (`:133-135`). Sem `data.id` responde 200 e ignora, cobrindo o IPN legado (`:155-166`).
- **Assinatura** (`authenticity.ts:79-135`):
  - o cabeçalho `x-signature: ts=…,v1=…` e `x-request-id`;
  - o manifesto `id:<data.id em minúsculas>;request-id:<x-request-id>;ts:<ts>;`, e um par ausente sai inteiro;
  - HMAC-SHA256 hex com `timingSafeEqual`;
  - **sem janela de replay** de propósito (`:34-39`);
  - contador de vereditos em memória (`:144-170`);
  - falha dá 401 (`:175-183`).
- **Tópicos tratados**:
  - `topic_chargebacks_wh|chargebacks` chama `settleFromChargebackNotice(id, 'mercadopago', user_id)`; `RETRY` vira 503 (`:208-230`);
  - `payment` chama `settleFromWebhook(id, 'mercadopago')`; `RETRY` vira 503 (`:232-251`);
  - **todo o resto, inclusive `order`, `merchant_order` e `point_integration_wh`, dá 200 e é ignorado** (`:232`).
- **Por que o webhook não ajuda o Point legado hoje**:
  - `lookupWebhookCharge` (`payment-charges.service.ts:3954-3977`) busca `provider='mercadopago' ∧ (id=data.id ∨ providerChargeId=data.id)`;
  - antes de o poll ou a varredura gravar `providerChargeId`, o aviso `payment` (com o id numérico) não acha nada e responde 200; o provedor dá o aviso por entregue;
  - **a liquidação do Point depende de poll (3 s na tela) ou da varredura (5 min, só depois do prazo)**.
- **Como entraria o tópico `order`** (o desenho; os campos do aviso são NÃO MEDIDO):
  1. Um ramo `assunto === 'order'` no controller, antes do `if (assunto !== 'payment')`. A assinatura já cobre ids alfanuméricos, porque o manifesto põe o id em minúsculas (`authenticity.ts:85`).
  2. Um lookup novo por **id da order**, em `terminalIntentId` ou numa coluna nova, sob `runWithSystemScope('payment-webhook-lookup')`. O dono novo entra em `tenant-context.service.ts:55-61`. Vale um índice em `terminalIntentId`: hoje não há.
  3. **O corpo nunca decide.** A reconsulta autenticada `GET /v1/orders/{id}` é feita com a credencial da filial dona e converge por um método irmão de `convergirIntencaoAbandonada`, idempotente pela mesma chave `payment-charge:{id}`.
  4. `RETRY` vira 5xx, como hoje. O MP reentrega a cada 15 min sem 200/201 (fatos-externos E9).
  5. `settleFromWebhook` com `viaWebhook` tem de continuar sendo o único caminho que reconsulta uma linha SETTLED (disputa).

---

## 5. Rotas, permissões, flags e inventários

### 5.1 Rotas

| Rota | Permissão | Idempotência | Parede de release |
|---|---|---|---|
| `GET /payments/terminals` (painel) | `settings.view` | — | não |
| `POST /payments/terminals/discover` | `settings.manage` | skip `READ_ONLY_POST` | **sim**, 404 se `!TERMINAL_PAYMENTS` |
| `POST /payments/terminals/pair` (DTO `deviceId ^[A-Za-z0-9_-]{4,128}$`, `label` de 1 a 40) | `settings.manage` | `payment.terminal.pair` (http) | **sim** |
| `POST /payments/terminals/:publicId/activate` | `settings.manage` | `payment.terminal.activate` (http) | **sim** |
| `DELETE /payments/terminals/:publicId` (desparear) | `settings.manage` | `payment.terminal.unpair` (http) | não, a saída nunca tranca |
| `POST /payments/bills/:billId/terminal-charges` | `bill.payment.register` | `payment.terminal-charge.create` (domínio) | sim, 409 na `executePrecondition` |
| `POST /payments/charges/:id/terminal/refresh` | `bill.payment.register` | skip `PROVIDER_CONVERGENCE` | não |
| `POST /payments/charges/:id/terminal/cancel` | `bill.payment.register` | skip `PROVIDER_CONVERGENCE` | não |
| `GET /payments/card-machine/availability` (Mini) | `bill.payment.register` | — | não |
| `GET /payments/bills/:billId/card-machine-candidates` (Mini, throttle 30/min) | `bill.payment.register` | — | não |
| `POST /payments/bills/:billId/card-machine-payments` (Mini) | `bill.payment.register` | `payment.card-machine.register` (domínio) | não |

Fontes:
- terminais: `payment-terminals.controller.ts:23-153`; a parede `exigirTrilhoLigado` está em `:88-93`;
- cobrança: `payments.controller.ts:244-472`.

Não existem rotas para:
- consultar "a cobrança viva desta conta" para reidratar a tela. A conta traz `paymentCharges` com `id, provider, rail, status, amountCents, settleError, cardBrand, cardLast4, paidAt, settledAt` (`bills.service.ts:3386-3410`), mas **sem `terminalKind`, `installments`, `terminalDeviceId` nem estado ao vivo**;
- dizer se a filial tem Point pronta (`availableFor` sem rota);
- escolher o aparelho por cobrança.

### 5.2 Flags

- `TERMINAL_PAYMENTS` está em `api/config/release-capabilities.ts`:
  - booleano global com `safeDefault false` (`:24`);
  - `BETA_BLOCKED_CONDITIONAL_CAPABILITIES.TERMINAL_PAYMENTS = 'BLK_TEF_001_NOT_CERTIFIED'` (`:305-315`);
  - em `NODE_ENV=production` resolve `false` sempre (`:724-729`);
  - configurado `true` em produção, o preflight registra o problema `BLK_TEF_001_NOT_CERTIFIED` (`:836-841`).
- A porta humana `CARD_TERMINAL_*` no registro manual também é recusada sem a flag (`bills.service.ts:1492-1500`).
- O BLK-TEF-001 está em `docs/program/blockers.md:848-857`: `BLOCKED_HARDWARE` e "venda, cancelamento, queda, retomada e settlement em hardware real".
- `TEF_*` (SiTef) não governam o Point (medição anterior, `maquininha-medido.md`).
- A Mini **não tem flag**: funciona hoje com OAuth ativo.

### 5.3 Inventários que citam as rotas

- `api/auth/route-authority-inventory.spec.ts:200, 474-475, 486, 902, 904, 907-908, 917-919`.
- `api/domain-events/http-idempotency-route-inventory.spec.ts:105-124` (texto do `+7`), `:595, 604, 610` (skips) e `:761-768` (escopos).
- `api/domain-events/financial-http-command-proof.spec.ts:135-141`: a terminal-charge tem prova em `terminal-charge-lifecycle.integration.spec.ts`. Em `:150-156` a Mini tem prova em `card-machine-payment.integration.spec.ts`. Em `:231, 246` ficam os skips de refresh e cancel.
- `api/domain-events/money-command-scopes.ts:30-53`.
- Os escopos `payment.terminal.pair|activate|unpair` só aparecem no controller. O inventário diz "+4 REQUIRED", com o comentário em `http-idempotency-route-inventory.spec.ts:110-121`.

---

## 6. Testes existentes e o que provam

| Arquivo | Casos | Prova |
|---|---|---|
| `api/payments/terminal-charge-lifecycle.integration.spec.ts` (1513 linhas, Postgres real; controller, serviço e kernel reais; só o transporte é dublê) | 22: um laço de 4 em `:230-266` mais 18 nomeados entre `:317` e `:1145` | produção bloqueia `credit/debit` antes do journal, com a flag `false` e `true`; a fase 1 sem rede grava aparelho e trilho; DISPUTED recusa; a fase 2 dentro de transação é recusada; duplo toque com recibo particionado cria UMA intenção; FINISHED no débito e no crédito parcelado dão um lançamento `CARD_TERMINAL_*`; refresh duplo e concorrente (`:539-540`) lança uma vez; cancelamento CANCELED, ALREADY_PAID, UNKNOWN e cobrança já liquidada; débito com parcelas recusado; Pix vivo bloqueia maquininha e o inverso; troca de débito por crédito recusada; aparelho de outro dono (`TERMINAL_CLAIMED_ELSEWHERE`); sem pareamento dá 503; modo autônomo dá 503; intenção em centavos e pagamento em reais com `feeCents 135` |
| `api/payments/maquininha.adapter-proof.spec.ts` (458 linhas; transporte dublê próprio, `transporte(...)`) | 23 `it` mais um `it.each` de 7 estados (`:238-249`), 30 casos ao todo | centavos inteiros na ida e na volta; os 7 estados mapeados, com `ABANDONED` virando CANCELED; valor inválido não sai; débito com 1 parcela; `installments_cost seller`; a referência viaja; o token é o da filial; estado desconhecido lança; intenção ≠ pagamento; PAN vira null; sem id é retentável; cancelamento 200, 409, 404 e rede; modo PDV; item ilegível; rótulo do modelo; PATCH PDV e STANDALONE; 401 é revogado; sem eco do corpo |
| `api/payments/payment-terminals.reconcile.spec.ts` | 6 | `discover` reconcilia modo e `lastSeenAt`; erros viram 503 com `PROVIDER_UNREACHABLE` ou `ACCOUNT_REVOKED`; apelido limitado a 40 |
| `api/payments/payment-terminals.release-wall.spec.ts` | 3 | 404 em `discover`, `pair` e `activate`; painel e `unpair` passam; com a flag ligada, as rotas chegam ao serviço |
| `api/payments/payment-terminals.unpair.spec.ts` | 4 | volta ao STANDALONE antes de apagar; falha do provedor apaga a linha e diz `failed`; conta revogada; 404 |
| `apps/web/src/lib/point-terminal-contract.test.mjs` | 16 | motivos com frase nos dois catálogos; `ALREADY_PAID` é sucesso; cobrança viva bloqueia o manual; o garçom não decide "pago"; a maquininha só aparece com autoridade do servidor; modo autônomo |
| `apps/web/src/lib/point-terminal-panel.behavior.test.mjs` | 11 | confirmação ao reativar ou trocar; a parede esconde procurar e reativar; retrato do servidor; tradução; teto do apelido; radiogroup; progresso por aparelho |
| `apps/web/src/lib/point-terminal-unpair.behavior.test.mjs` e `point-terminal-panel-contract.test.mjs` | 3 + 1 | desfecho do `unpair`; faixa da parede |
| `api/payments/card-machine-payment.integration.spec.ts` (Mini, Postgres) | 3 | candidato, registro de débito com comprovante e replay sem dobrar com o provedor fora (`:181-302`, que exclui pagamento com `external_reference`); crédito, e o mesmo pagamento nunca prova duas contas; valor, conta ou status errado não registram nada |
| `api/payments/mercadopago-card-machine.client.spec.ts` | 9 | leitura do pagamento, quatro dígitos, taxa só em creditado, busca sem chave, ilegível é retentável, 401, 404 e 5xx, crivo |

**O que NÃO tem teste para TERMINAL** (grep):
- `reconcileStuckCharges` e `convergirIntencaoAbandonada` (o lifecycle não chama a varredura);
- webhook;
- `createIntent` falhando, órfã (b), reidratação e terminal ocupado;
- estorno, disputa e chargeback;
- D+1;
- multi-aparelho;
- a tela do garçom montada;
- a convivência Mini mais Point (pagamento da Point oferecido como candidato).

---

## 7. O vínculo da Mini e as cobranças de maquininha com tela

Arquivos: `api/payments/card-machine-payments.service.ts` e `mercadopago-card-machine.client.ts`.

- **O fluxo** (`:1-19`): o caixa cobra na Mini pelo app do MP.
  - `listCandidates` (`:191-242`) faz `GET /v1/payments/search` de aprovados nos últimos 30 min, mais 2 min de folga (`:43-45, 196-207`; cliente `:192-226`, limite 50, sem chave).
  - O crivo é `cardMachineRejection` (`:110-165`): conta = `collector_id`; `live_mode` e BRL; `approved/accredited`; tipo de cartão; valor exato; janela.
  - Até 5 candidatos (`:53`).
- **A exclusão de cobranças do próprio MaWall** tem duas defesas, só na listagem:
  1. `!payment.externalReference` (`:218-224`): qualquer pagamento com `external_reference` some.
  2. `alreadyTaken` (`:435-460`): ids que já estão em `CardMachineReceipt` **ou** em `PaymentCharge.providerChargeId` do tenant.
- **`prepareLink`** (`:250-304`), que decide o registro: relê `/v1/payments/{id}` e aplica o crivo (janela de 12 h, `:51`) e o `alreadyTaken`. **Não confere `externalReference`.**
- **O registro** (`registerLinkedWithin`, `:313-409`) passa por `bills.registerPaymentWithinCommand` com `DEBIT_MACHINE` ou `CREDIT_MACHINE` (pré-pago conta como débito, `:84-90`). Na mesma transação cria o `CardMachineReceipt` (P2002 vira 409 `ALREADY_LINKED`) e a auditoria `payment.card_machine.linked`.
- **A convivência com a cobrança TERMINAL, cenário por cenário:**
  - **Cobrança TERMINAL viva** (PENDING/PAID/DISPUTED) no mesmo alvo: o registro da Mini é barrado com 409 `PIX_CHARGE_ACTIVE`, porque a guarda de `registerPaymentInternal` só aceita a chave `payment-charge:{id}` (`bills.service.ts:1709-1742`).
  - **Pagamento TERMINAL já liquidado**: tem `providerChargeId` e cai no `alreadyTaken`. Não aparece e não registra.
  - **Janela entre a aprovação na Point e o poll gravar `providerChargeId`**: a exclusão depende só de o `/v1/payments` trazer `external_reference = charge.id`. **NÃO MEDIDO** no legado (`additional_info.external_reference`) e NÃO MEDIDO nas Orders. Mesmo aparecendo como candidato, o registro fica barrado pela guarda da cobrança viva enquanto ela estiver PENDING.
  - **Órfã (b)**, ou TERMINAL que venceu com o cliente tendo pago: se o pagamento vier sem `external_reference`, ele aparece como candidato. Mesmo com `external_reference`, o `prepareLink` aceita um id digitado, porque não confere a referência. O dinheiro é "resgatado" como `DEBIT_MACHINE`/`CREDIT_MACHINE`, fora do trilho `CARD_TERMINAL_*`: o valor fica certo, mas o trilho do relatório e a conciliação ficam errados.
  - `pointOfInteractionType` é lido (`client.ts:124, 152`) **e não é usado** em lugar nenhum. Poderia separar a Mini da Point Smart (os valores de `point_of_interaction.type` por aparelho são NÃO MEDIDO).
- **D+1**: o `settlement-matcher` só casa `PaymentCharge.providerChargeId` (`settlement/settlement-matcher.ts:348-349`). Pagamento da Mini (`CardMachineReceipt`) tende a `UNMATCHED_NO_CHARGE` (`:453-458`, por inferência; sem teste).

---

## 8. O que muda ao trocar para a API de Orders, ponto a ponto

Os fatos externos vêm de `scratchpad/fatos-externos.md`, linhas E7 a E11. **Os nomes exatos de campos das Orders abaixo são NÃO MEDIDO**: nem a documentação nem o simulador foram lidos nesta tarefa.

| Ponto | Hoje (legado) | Com Orders (type point) | Mudança necessária |
|---|---|---|---|
| Criar | `POST /point/integration-api/devices/{id}/payment-intents`, **centavos inteiros**, `additional_info.external_reference`, `X-Idempotency-Key` | `POST /v1/orders` com `type:'point'`, `external_reference` único, valor **em reais com 2 casas (texto)**, `X-Idempotency-Key`, aparelho dentro do corpo, `expiration_time` (padrão 15 min, de 30 s a 3 h) | adaptador novo; **a unidade se inverte** (centavos para reais); os testes de unidade (`adapter-proof :87-153`, `lifecycle :1145`) precisam ser reescritos; mandar `expiration_time` igual ao `expiresAt` local para o aparelho e a linha morrerem juntos |
| Consultar | `GET /point/integration-api/payment-intents/{id}` | `GET /v1/orders/{id}` | adaptar `retrato`; **o id numérico do `/v1/payments`** tem de sair da order (NÃO MEDIDO se ela o expõe; as transações da order podem ter id próprio). Sem ele, a liquidação, o estorno, o chargeback e o D+1 (que dependem de `providerChargeId` numérico) quebram |
| Estados | 6 (`OPEN…ERROR`, `ABANDONED`→CANCELED) | `created`, `at_terminal`, `processed`, `canceled`, `refunded`, `expired`, `failed`, `action_required` | mapa fechado novo; **`action_required`** (o aparelho pede conferência e a API não muda mais o estado) é a "queda" do BLK-TEF-001: precisa de estado durável (marcador em `settleError`, para não acrescentar valor de enum irreversível), tela de conferência e ramo de varredura; `expired` vira EXPIRED; `refunded` passa pelo caminho de disputa ou estorno; `failed` vira FAILED |
| Cancelar | `DELETE …/payment-intents/{id}` com 200, 409 e 404 | `POST /v1/orders/{id}/cancel`; em `at_terminal` só na Smart 1/2, com **202** (vale o webhook) | o veredito ganha "cancelamento pedido" assíncrono, porque 202 não quer dizer cancelado; a linha fica PENDING até o webhook ou a consulta; o 409 de corrida perdida tem de ser re-medido |
| Estorno | `RefundIntent` com `POST /v1/payments/{id}/refunds` pelo cliente Pix, exigindo `external_reference = charge.id` no pagamento | `POST /v1/orders/{id}/refund`, total, até 90 dias | decidir se estorno de pagamento de order por `/v1/payments/{id}/refunds` é aceito pelo MP (NÃO MEDIDO). Se não for, `resolveMercadoPagoRefund` precisa de um ramo por trilho, porque hoje só usa o registry do Pix (`refund-intent.service.ts:1559-1584`) |
| Listar aparelhos | `GET /point/integration-api/devices?limit=50` | `GET /terminals/v1/list` | adaptar `listDevices`; avaliar se loja e caixa do MP passam a ser colunas do `PaymentTerminal` (E7: "um aparelho por caixa"); paginar além de 50 |
| Modo PDV | `PATCH /point/integration-api/devices/{id}` com `operating_mode` | `PATCH /terminals/v1/setup`, **mais reiniciar o aparelho** (E7) | `enable/disableRemoteOrders` deixam de ter efeito imediato; `acceptsRemoteOrders=true` gravado no `pair` (`payment-terminals.service.ts:266, 280`) passa a mentir até o reinício; o painel precisa do estado "aguardando reinício" |
| Webhook | só `payment` e chargebacks; o Point fica de fora | tópico `order` (processed, canceled, refunded, action_required, failed, expired) com `x-signature` | ramo novo (§4) e lookup por id de order; o poll da tela vira apoio e não única fonte |
| Varredura | só pega TERMINAL sem pagamento depois de vencida (`:5859-5863`) | idem, mais `action_required`, mais "cancelamento pedido" | ramos novos no WHERE e em `settleIfPaidWithinTenant`; a órfã (b) fica tratável: `expiration_time` faz o provedor também matar a order; a busca por `external_reference` nas orders é NÃO MEDIDO |
| Modelo | `terminalIntentId`, `terminalDeviceId`, `terminalKind`; uma ativa por filial (índice parcial) | o id da order cabe em `terminalIntentId` sem migração (só muda o significado); multi-aparelho por tela ou caixa | **migração nova** para remover ou trocar `PaymentTerminal_one_active_per_branch` (nunca editar a de 26/08), mais índice em `terminalIntentId`, mais as colunas de loja e caixa se o MP exigir; o contrato de isolamento ganha as constraints novas validadas |
| Rotas | aparelho implícito (a ativa); sem reidratação; sem disponibilidade | cobrança de TODAS as telas (mesa/PDV, balcão, caixa, Conta, garçom) | DTO com `terminalPublicId` opcional; `GET` da cobrança viva da conta (com `kind`, parcelas, aparelho e estado); rota de disponibilidade (`availableFor`); throttle no refresh; os quatro inventários (§5.3) atualizados juntos |
| Erros | 500 genérico (§2.13) | — | traduzir na fase 2, no refresh e no cancel para 503/409 com `code` (o padrão de `noProvedor/traduzida`, `payment-terminals.service.ts:415-441`), para a tela mostrar o aviso no próprio elemento |
| Mini | exclusão por `external_reference` | idem | usar `point_of_interaction.type` e/ou conferir `external_reference` também no `prepareLink`; medir se o pagamento da order traz `external_reference` |
| Nota fiscal (E4) | cartão da TERMINAL só do retrato da intenção (`payment.authorization_code`, NÃO MEDIDO); `settleIfPaid` não relê o cartão do pagamento | NFC-e `tpIntegra=1` exige `cAut` e o CNPJ da credenciadora | garantir que bandeira, autorização e NSU venham da order ou do pagamento e fiquem gravados antes da nota; a nota lê `PaymentCharge` (TERMINAL) **e** `CardMachineReceipt` (Mini) |

---

## 9. Riscos, do mais caro ao mais barato

1. **A unidade se inverte.** O legado manda centavos inteiros e as Orders recebem reais em texto. O código e os testes foram escritos para que "centavos" fosse a única unidade certa (`mercadopago-point.client.ts:9-22`, `point-terminal.port.ts:68-81`). Reaproveitar o adaptador sem inverter cobra 100× a mais ou a menos, sem exceção.
2. **O id do pagamento.** Liquidação (`/v1/payments/{id}`), estorno, chargeback (`settleFromChargebackNotice` por `providerChargeId`) e D+1 (`SOURCE_ID`) dependem do id numérico em `providerChargeId`, com `@@unique([provider, providerChargeId])`. Se a order só expuser o id da transação, metade do módulo deixa de achar a cobrança. Medir no simulador antes de escrever.
3. **O estorno de TERMINAL nunca foi exercitado.** Ele exige `external_reference = charge.id` no `/v1/payments` (`mercadopago.client.ts:362`) e usa `/v1/payments/{id}/refunds`. Com as Orders, pode exigir `/v1/orders/{id}/refund` e o caminho cai em dead-letter.
4. **`action_required` não existe no código.** É a queda no meio da cobrança, com o cliente segurando o cartão, e é o que fecha o BLK-TEF-001. Sem estado, tela e varredura, a cobrança fica PENDING e é vencida localmente (ou cancelada no provedor) sem um humano conferir.
5. **Órfã (b) e o cancel que não cancela.** Uma linha PENDING sem intenção não é fechada pelo cancel (`:2435-2442`) e segura a mesa entre cinco e onze minutos. Uma resposta perdida no POST vence a linha com o aparelho talvez cobrando (`:4535-4568`). Mitigação: o `expiration_time` da order igual ao prazo local, mais o marcador de tentativa de armar (coluna nova, migração nova).
6. **500 genérico em toda falha do provedor** na fase 2, no refresh e no cancel (§2.13), inclusive conta revogada (401/403). Isso quebra a regra "aviso no próprio elemento, no máximo 2 linhas", e a tela não distingue "tente de novo" de "revincule".
7. **O webhook não liquida o Point.** O aviso `payment` chega antes de o poll gravar `providerChargeId`, recebe 200 e é descartado (`:3954-3977`). Sem o tópico `order`, a cobrança só fecha com a tela aberta, ou cinco minutos depois do prazo pela varredura.
8. **Uma maquininha ativa por filial** (índice parcial) contra "cobrar de todas as telas" e "um aparelho por caixa". A escolha do aparelho hoje é implícita (`maquininhaAtiva`), e a troca de ativa no meio do turno muda o destino de todas as telas.
9. **Disjuntor e limitador compartilhados.** O poll de 3 s × N mesas consome o orçamento de leitura do processo (30 de capacidade, 10/s) do host `api.mercadopago.com`, dividido com Pix, cartão online e Mini de todos os tenants. Cinco falhas de leitura seguidas abrem o circuito por 20 s para todos. Com webhook, o poll pode ficar mais lento.
10. **Liquidação TERMINAL pelo registry do Pix sem conferir a conta** (`:1275-1302`, contra o CARD em `:1251-1254`). Uma conta revinculada consulta com o token novo, recebe 404 e dá `failed` eterno na varredura e 500 no refresh.
11. **Pago e não lançado, mais FINISHED sem `paymentId`.** A tela fica consultando para sempre (`:2329-2331`, `:2388-2389`), e o `TerminalChargeView` não tem campo de atenção.
12. **EXPIRED pode virar PAID** por aviso `payment` tardio (sem guarda de status). Se a mesa já foi paga de outro jeito, o resultado é PAID com `settleError` (excedente), ou seja, dinheiro duplicado que exige estorno. O cenário não tem teste nem tela.
13. **Mini contra Point Smart.** A exclusão só na listagem e por `external_reference` (NÃO MEDIDO), com `prepareLink` sem conferir a referência e `pointOfInteractionType` ignorado. Um pagamento de cobrança integrada órfã pode virar `DEBIT_MACHINE`.
14. **PATCH de setup com reinício.** `acceptsRemoteOrders=true` é gravado no `pair` antes de o aparelho reiniciar. "Pronta para cobrar" fica verde com o aparelho ainda STANDALONE. Ignorar em silêncio é o pior sintoma, segundo o próprio código (`mercadopago-point.client.ts:60-67`).
15. **Escopo OAuth.** A URL de autorização não pede `scope` (`mercadopago-oauth.service.ts:316-327`). Não está medido se o token OAuth de terceiro comanda terminais pelas Orders.
16. **A fase 1 pode ir à rede dentro da transação.** `maquininhaAtiva` passa por `registry.for` e depois por `freshAccount` (`:2005`; `mercadopago-provider.registry.ts:216-225`). NÃO MEDIDO quando renova; o padrão é o mesmo do Pix.
17. **D+1**: crédito parcelado vira `DUPLICATE_RELEASE` (`settlement-matcher.ts:438-456`) e a Mini fica sem casamento. Nenhum teste de D+1 TERMINAL.
18. **NFC-e.** `cAut`, bandeira e NSU da TERMINAL dependem do retrato da intenção ou da order (NÃO MEDIDO). Faltando, a nota é rejeitada (391).
19. **Tirar a parede é uma mudança em muitos arquivos.** `TERMINAL_PAYMENTS` em produção é recusado pelo preflight (`release-capabilities.ts:836-841`). A lista de specs e scripts a mexer está em `maquininha-medido.md`. A liberação "por filial" pedida no Apêndice A não existe: a flag é global (`:24`).
20. **Lacuna de testes.** Varredura, webhook, falha de criação, órfã, estorno, disputa e chargeback, multi-aparelho e a convivência com a Mini estão sem nenhum caso (§6). O `FakeMercadoPagoTransport` mora dentro de um spec e não cobre `devices` nem setup.
21. **`deviceLabel` mostra o número de série cru** (`:2550`), e não o apelido que o lojista deu.

## 10. NÃO MEDIDO (consolidado)

- **No provedor:**
  - comportamento do POST repetido com o mesmo `X-Idempotency-Key` (legado e Orders);
  - se `FINISHED` equivale a `approved/accredited`;
  - se o pagamento herda `external_reference`;
  - o 409 no DELETE;
  - o efeito do PATCH sem reinício;
  - taxa e liberação no parcelado;
  - permissão OAuth para Point;
  - os campos exatos de `POST /v1/orders` e da resposta (id numérico do pagamento, cartão, autorização);
  - corpo e query do aviso `order`;
  - busca de orders por `external_reference`;
  - `point_of_interaction.type` da Mini contra a Smart.
- **No código:**
  - quando `freshAccount` vai à rede;
  - P2002 do índice parcial numa corrida de pareamento;
  - FK CASCADE contra Restrict da `PaymentCharge` em migração posterior;
  - `tenant-lifecycle.service.ts:252`;
  - o resto de `payment-charges.service.ts` fora dos trechos citados no topo.
