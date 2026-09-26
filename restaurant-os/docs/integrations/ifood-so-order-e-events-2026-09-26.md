# iFood só com Order e Events: posse da loja sem o módulo Merchant (26/09/2026)

> Substitui o plano de 25/09 (`ifood-merchant-probe-fallback-PLANO-2026-09-25.md`).
> O que está aqui **foi implementado** na API nesta data; a web tem entrega
> paralela sobre o mesmo contrato (nomes de campo e códigos abaixo são fixos).

## 1. O fato que mudou o desenho

O aplicativo de produção `MaWall PDV — Homologação` foi aprovado em 22/09/2026
com escopo **Order e Events**; o módulo **Merchant não está homologado**
(`docs/releases/evidence/ifood-portal-observation-2026-09-25.json`). A lista de
chamadas permitidas em produção (`ifood-production-policy.ts`,
`assertIfoodOrdersRequest`) já era só token, polling, acknowledgment, `GET`
do pedido e ações do pedido. A **única** dependência do Merchant era o
diagnóstico do **Verificar acesso**: `GET /merchant/v1.0/merchants`, que prova
a posse da loja (INT-IFOOD-001) e é a única porta para a conexão sair de
`DRAFT`.

Sem o módulo, esse `GET` responde 403/404 e a loja nunca ficaria viva — mesmo
com a autorização aprovada no Portal do Parceiro. O plano de 25/09 propunha
um polling de diagnóstico para provar posse por evento; **não foi por aí**: a
regra "204 nunca vira posse" tornava o desfecho inconclusivo na maioria dos
casos, e a decisão de quem é a loja continuaria dependendo de um evento que só
existe com a loja aberta. O desenho implementado é mais curto e mais honesto:
**a posse passa a ser atestada pelo dono, com dispensa auditada, e confirmada
pela primeira leitura de eventos.**

## 2. O que a API faz agora

### 2.1 Verificar acesso (`POST /integrations/connections/:publicId/test`)

| `GET /merchants` respondeu | Código (`lastErrorCode` e `code` no 502) | Conexão                                  |
| -------------------------- | ---------------------------------------- | ---------------------------------------- |
| 401 no token               | `IFOOD_AUTH_FAILED` (inalterado)         | `DRAFT`                                  |
| **403 ou 404**             | **`IFOOD_MERCHANT_MODULE_REFUSED`**      | **`DRAFT`**                              |
| 2xx sem a loja na lista    | `IFOOD_MERCHANT_NOT_OWNED` (inalterado)  | `DRAFT`                                  |
| 5xx / 429                  | `IFOOD_MERCHANT_PROBE_FAILED` (inalt.)   | `DRAFT` (viva: `DEGRADED`)               |
| 2xx com a loja             | `ok: true`                               | `ACTIVE` (produção: `DRAFT` até o grant) |

- O 403/404 é recusa **por módulo**, não por posse: código próprio, não
  repetível, sem sonda de catálogo. O corpo do parceiro entra só resumido por
  `describeProviderError` (mensagem curta) na frase do erro; o corpo bruto
  nunca viaja para o log nem para o painel.
- O desfecho da sonda fica gravado **fora** do `lastErrorCode` (que o polling
  limpa a cada rodada boa): colunas `ifoodMerchantProbe` e
  `ifoodMerchantProbeAt` em `IntegrationConnection` (migration
  `20260926120000_ifood_merchant_probe_waiver`, só `ADD COLUMN` nulo e
  `CHECK`; zero findings na política de migrations do candidato).
- Uma conexão **viva** cuja sonda já era `MODULE_REFUSED` (ativada pelo grant
  com dispensa, ou reativada pelo polling) não é derrubada por um novo
  Verificar acesso com a mesma recusa: só a sonda e a hora são registradas.
  A **primeira** recusa por módulo numa conexão viva (a linha legada, com a
  sonda nula porque a migration cria a coluna vazia) segue a regra geral e
  a deixa `DEGRADED` com esse `lastErrorCode` — e o grant dela passa a
  exigir a dispensa (§2.3).

### 2.2 DTO da conexão (`GET /integrations/connections`, `PATCH`, `POST`)

- `merchantProbe`: `"OWNED" | "MODULE_REFUSED" | "NOT_OWNED" | "FAILED" | "UNKNOWN"`
  — derivado do último Verificar acesso que chegou à sonda (`UNKNOWN` =
  nunca sondado; falha antes da sonda, como 401, não altera).
- `merchantAuthorizationConfirmedAt`: instante da primeira leitura de eventos
  com sucesso (200 ou 204 no `GET events:polling`) **depois** de um grant com
  dispensa; `null` antes disso e para conexões cuja posse veio da lista.

### 2.3 Grant com dispensa (`POST /platform/tenants/:tenantId/integrations/branches/:branchId/connections/:publicId/ifood-production-grants`)

Campo novo opcional no corpo: `merchantProbeWaiver: { reason: string }`
(motivo com **20 a 2000** caracteres).

- A rota **repete o diagnóstico**. A recusa por módulo (502
  `IFOOD_MERCHANT_MODULE_REFUSED`) deixa de interromper: `issue()` decide
  sobre a linha travada, com a regra abaixo. Qualquer outra recusa
  (credencial, posse, instabilidade) continua interrompendo como hoje.
- `issue()` aceita a dispensa **só** quando a sonda da conexão foi recusada
  por módulo (`lastErrorCode` ou sonda gravada `MODULE_REFUSED`) — no
  rascunho `DRAFT` ou na conexão viva que a rota acabou de sondar —, sempre
  junto de `merchantAuthorizationEvidence` (obrigatória como antes). Fora
  desse estado: **400 `IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE`**.
- Nesse estado **sem** a dispensa: 400 `IFOOD_MERCHANT_WAIVER_REQUIRED`. A
  única exceção é a **renovação** de uma conexão viva sob grant que **já tem**
  a dispensa gravada (sem isso o app sem o módulo nunca renovaria o grant
  de 30 dias): a dispensa existente continua no grant e vai para a trilha da
  renovação, e a conexão fica como está (`DEGRADED` por
  `IFOOD_MERCHANT_NOT_AUTHORIZED` só volta a `ACTIVE` pela próxima leitura
  boa do polling, §2.4). Sair do `DRAFT` é sempre ato explícito: um rascunho
  exige a dispensa mesmo com grant vivo dispensado.
- Ao aceitar a dispensa: a conexão vai a **`ACTIVE`** com `lastErrorCode`
  limpo (o mesmo efeito que o Verificar acesso positivo teria), a dispensa
  fica no grant (`merchantProbeWaiverReason`, `merchantProbeWaiverAt`) e na
  trilha de auditoria (`ifood.production.granted`/`renewed`,
  `metadata.merchantProbeWaiver`). Uma dispensa nova numa renovação substitui
  a anterior e zera `merchantAuthorizationConfirmedAt` até a próxima leitura.
- Quadro do console (`GET .../integrations/ifood-production-grants`): cada
  conexão ganha `merchantProbe` e `merchantAuthorizationConfirmedAt`; o grant
  vivo ganha `merchantProbeWaiver: { reason, grantedAt } | null`.

### 2.4 Confirmação pela primeira leitura e o 403 do polling

- Rodada de polling com **200 ou 204** numa conexão com grant vivo **com
  dispensa** desta revisão: `merchantAuthorizationConfirmedAt` é gravado uma
  vez (o `UPDATE` exige `null`; repetir é no-op). Conexão sem dispensa nunca
  recebe a coluna.
- **403** no `GET events:polling` de uma conexão cuja sonda é
  `MODULE_REFUSED`: o adapter lança `IFOOD_MERCHANT_NOT_AUTHORIZED` (a loja
  não autorizou o app no Portal do Parceiro); o run falha e a conexão vai a
  `DEGRADED` com esse `lastErrorCode`. Conexões sem esse desfecho continuam
  no `IFOOD_EVENT_POLL_FAILED` de sempre.

### 2.5 Padrão do piloto (autoridade)

Nenhum endpoint novo: a web chama o `PUT /integrations/connections/:publicId/authority`
existente com o corpo fixo do padrão (a venda é nossa; abrir o pedido aqui;
abrir comanda quando o pedido chega; nota fiscal desligada) e `reason`
"Padrão do piloto".

## 3. O roteiro do dono (8 passos)

1. **Segredos, chaves desligadas.** `IFOOD_PLATFORM_CLIENT_ID` e
   `IFOOD_PLATFORM_CLIENT_SECRET` no serviço API; `IFOOD_PRODUCTION_GRANT_KEY`
   nos cinco serviços backend (ver `ifood-orders-production-activation.md`).
2. **Cadastrar a conexão:** iFood → Nova conexão, com o `merchantId` real da
   loja (o mesmo do Portal do Parceiro).
3. **Verificar acesso.** O esperado com o app atual é
   `IFOOD_MERCHANT_MODULE_REFUSED`; a conexão fica em rascunho. Se vier
   `IFOOD_AUTH_FAILED`, a credencial está errada; se vier `NOT_OWNED`, o
   módulo Merchant apareceu e a loja não é dessa credencial — parar.
4. **Autorizar o app na loja.** No Portal do Parceiro **da loja real**
   (conta do restaurante), aprovar a solicitação de acesso do app de
   produção. Loja de teste não aprova app de produção (§5).
5. **Ligar as chaves** `IFOOD_ORDERS_ENABLED=true` e
   `INTEGRATION_SYNC_ENABLED=true` nos cinco serviços; manter `IFOOD_ENABLED`,
   `INTEGRATION_WRITES_ENABLED` e os webhooks em `false`.
6. **Preparar os pedidos reais:** aplicar o padrão do piloto na autoridade e
   vincular os itens do cardápio do iFood aos produtos.
7. **Grant com a dispensa** (super-admin, step-up): corpo do grant de sempre
   mais `merchantProbeWaiver.reason` (≥ 20 caracteres) e
   `merchantAuthorizationEvidence` apontando para a aprovação do passo 4. A
   conexão fica `ACTIVE` e o polling começa.
8. **Acompanhar a primeira leitura.** `merchantAuthorizationConfirmedAt`
   preenchido = o iFood aceitou o polling da loja. `DEGRADED` com
   `IFOOD_MERCHANT_NOT_AUTHORIZED` = voltar ao passo 4 (a loja não autorizou
   o app); depois de aprovar, Verificar acesso não é necessário — a próxima
   rodada do polling reativa a conexão.

## 4. O que continua sendo regra do iFood (e não do MaWall)

- **A loja autoriza o app no Portal do Parceiro.** Nenhuma chamada da API
  cria ou aprova essa autorização; o grant com dispensa só registra que o
  dono a viu e se responsabiliza por ela.
- **Só há pedido com a loja aberta no app do iFood.** Um polling em 204 prova
  que o parceiro aceitou a leitura, não que há venda: a loja precisa estar
  aberta (horário e status no app do parceiro) para receber pedido.
- **Sem o módulo Merchant, nada de status/pausa/horários da loja** pela API:
  esses recursos continuam fora do escopo aprovado.
- O piloto continua preso a grant por loja com validade de até 30 dias e às
  chaves de release; catálogo, financeiro, avaliações, logística e webhook
  seguem fechados.

## 5. Observações do Portal em 26/09/2026

Registradas em `docs/releases/evidence/ifood-portal-observation-2026-09-26.json`:

- a solicitação de acesso do app de produção ao merchant
  `fa4a61bf-5696-433d-bb98-da89842904c3` (cadastro sob o CNPJ do dono) ficou
  em **"Aguardando Ativação"** e não aparece para aprovar no Portal do
  Parceiro;
- o Portal do Parceiro da loja de teste "Teste - luiz-daniel-de-olive" só
  enxerga o app **"Teste (C)"** ("Aplicativo exclusivo para testes... Não é
  possível alterar módulos nem solicitar acesso a outros merchants"): loja de
  teste **não aprova** app de produção, e `authorizedMerchantIds` do manifesto
  de prontidão continua vazio.

## 6. Provas

- `ifood.adapter.spec.ts`: 403/404 → `MODULE_REFUSED` (sem corpo bruto), 401 e
  5xx/429 inalterados; polling 403 com e sem sonda `MODULE_REFUSED`; 204 segue
  página vazia.
- `integration-connections.service.spec.ts`: `MODULE_REFUSED` mantém `DRAFT`
  e grava a sonda; recusa conhecida numa conexão viva não a derruba; a
  listagem expõe os dois campos do contrato.
- `ifood-production-grants-waiver.spec.ts` (inclusive a conexão viva cuja
  sonda acabou de ser recusada: sem dispensa e sem grant dispensado é
  `WAIVER_REQUIRED`; a renovação sob grant dispensado não toca a conexão),
  `ifood-production-grants-overview.spec.ts`,
  `integrations-platform.controller.spec.ts`,
  `integrations-connection-test.controller.spec.ts`.
- `ifood-merchant-waiver.integration.spec.ts` (Postgres real): `DRAFT` com
  `MODULE_REFUSED` → grant sem dispensa recusado → grant com dispensa →
  `ACTIVE` → polling 204 confirma uma vez → polling 403 degrada com
  `IFOOD_MERCHANT_NOT_AUTHORIZED` e a renovação não reativa; a linha legada
  viva (sonda nula) → 403 → `DEGRADED` → grant sem dispensa recusado → com
  dispensa, `ACTIVE`; e conexão sem dispensa nunca recebe a confirmação.
