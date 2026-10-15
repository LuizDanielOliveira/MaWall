# Cobrança SaaS do MaWall: o que existe, o Mercado Pago, a NFS-e e a margem

Lido em 15/10/2026, no worktree `plano-fiscal` (ramo `feat/nota-fiscal-maquininha`). O código foi só lido, nada foi editado. Os caminhos são relativos a `restaurant-os/`. Marcações usadas: **NÃO ACHADO** (procurei e não encontrei), **INFERÊNCIA** (conclusão minha, sem fonte que a afirme) e **NÃO MEDIDO** (exige leitura de produção ou do painel do dono).

---

## 0. Resumo

1. O motor de cobrança está quase todo pronto e desligado. Tem catálogo de planos com versões e limites, assinatura por conta, fatura, pagamento, recibo de webhook, medição de uso, régua de inadimplência de D+1 a D+60, adaptador real do Mercado Pago (cartão salvo, Pix e boleto), webhook assinado por HMAC, reconciliador e e-mail de fatura.
2. Faltam quatro peças, e sem elas nenhum restaurante consegue pagar:
   - nenhum código grava o meio de pagamento do restaurante (`SaasBillingCustomer`);
   - o restaurante não vê a fatura nem o QR do Pix;
   - a cobrança no cartão salvo manda o `card_id` como se fosse token;
   - o Pix e o boleto saem com o e-mail do próprio MaWall como pagador.
3. O preço é fixo por conta, igual ao valor do plano. Cobrar "R$ X por filial" exige mudar o código. Hoje só existem dois planos, ambos de R$ 0.
4. A parede `BLK-BILLING-001` continua `BLOCKED_DECISION` e fora do escopo W1: `release-scope-w1.json` só aceita `BILLING_LIFECYCLE_ENABLED=false`.
5. Mercado Pago:
   - A API de Assinaturas (`/preapproval`) cobra o cartão sozinha: até 4 novas tentativas em 10 dias e cancelamento depois de 3 parcelas recusadas.
   - O "Pix Automático" pela API do Mercado Pago **NÃO ACHADO** na documentação oficial; precisa ser perguntado ao Mercado Pago.
   - As tarifas oficiais não abriram (HTTP 403). As fontes secundárias falam em Pix de 0% a 0,99%, cartão de 3,99% a 4,99% e boleto a R$ 3,49.
6. NFS-e da mensalidade:
   - O MaWall presta serviço (ISS municipal, item 1.05 ou 1.03 da LC 116; quem confirma é o contador).
   - Os planos Retail da Focus **não** incluem NFS-e. O plano Solo (R$ 94,90/mês) inclui.
   - O Emissor Nacional do governo é gratuito, e no Simples Nacional ele se torna obrigatório (a data mudou em 2026; confirmar).
7. Custo variável por restaurante (INFERÊNCIA): NFC-e de R$ 58 a R$ 85 por mês a 900 notas, tarifa do Mercado Pago de R$ 0 a R$ 25 sobre R$ 490, IA de R$ 8 a R$ 150 conforme o modelo, Mapbox perto de zero e Railway marginal pequena. O risco da margem é o teto de IA do plano de teste: R$ 50 por dia, até R$ 1.500 por mês.

---

## Frente A. O código do MaWall que cobra os restaurantes

### A1. Modelos (Prisma, `services/api/prisma/schema.prisma`)

| Modelo / enum | Linha | O que guarda |
| --- | --- | --- |
| `enum SubscriptionStatus` | 515-535 | `TRIAL`, `ACTIVE`, `PAST_DUE` (D+1), `LIMITED` (D+15), `SUSPENSION_SCHEDULED` (D+25), `SUSPENDED` (D+30), `CANCELLED` (D+60). Os comentários registram a régua aprovada em 25/08/2026. |
| `enum BillingInvoiceStatus` / `BillingPaymentStatus` / `BillingEventStatus` | 664-683 | Fatura DRAFT/OPEN/PAID/VOID/UNCOLLECTIBLE; pagamento PENDING/SUCCEEDED/FAILED/REFUNDED |
| `Plan`, `PlanVersion` (`monthlyPriceCents`), `PlanEntitlement` (capability, limite) | 6607-6649 | Catálogo versionado |
| `TenantSubscription` | 6651-6693 | Uma assinatura por conta: período, `trialEndsAt`, `graceEndsAt`, `suspensionScheduledFor`, `dunningAttempts`, `nextChargeAt`, `creditCents`, `externalProvider/Reference` |
| `SubscriptionOverride` | 6695-6716 | Exceção de limite por conta, com motivo, autor e validade |
| `BillingInvoice` | 6718-6779 | Fatura com `chargeAttempts` que só cresce e cobrança Pix/boleto pendente (`pendingChargeId`, `pendingChargeExpiresAt`, `pendingChargeArtifact`) |
| `BillingPayment`, `BillingEventReceipt` | 6781-6820 | Pagamento e idempotência dos eventos do provedor |
| `UsageEvent`, `UsageBucket`, `UsageReservation` | 6822-6880 | Medição de uso por métrica e período, com reserva |
| `SaasBillingCustomer` + `SaasBillingCustomerStatus` + `SaasBillingMethod` | 8556-8643 | O meio de pagamento do restaurante **para o MaWall**: `customer_id` e `card_id` do Mercado Pago (o `card_id` selado com AAD por conta), `externalSubscriptionRef` (preapproval), `defaultMethod` CARD/PIX/BOLETO. Na linha 8601: "decisão do dono em 25/08/2026 foi cartão PRINCIPALMENTE, com Pix e boleto disponíveis". |

### A2. Planos semeados

`prisma/migrations/20260714120000_onda3_commercial_integration_platform/migration.sql`:

- `LEGACY_FULL` v1, R$ 0, tudo liberado (linhas 1039-1046);
- `FOUNDATION_TRIAL` v1, R$ 0, 30 dias (linhas 1077-1122), com limites como `branches.max = 1` e `ai.cost.daily.cents = 5000` (linha 1105).

O provisionamento usa `DEFAULT_TRIAL_PLAN_CODE = 'FOUNDATION_TRIAL'` e `DEFAULT_TRIAL_DAYS = 30` (`services/api/src/commercial/commercial-provisioning.service.ts:8-9`).

**Não existe plano pago.** A troca de plano responde `503 BILLING_PRICE_CATALOG_EMPTY` (`subscription-lifecycle.service.ts:618`).

### A3. Estados e régua (`services/api/src/commercial/subscription-lifecycle.service.ts`)

- Degraus definidos nas linhas 79-98: novas tentativas em D+1, D+3 e D+5 (`DUNNING_RETRY_OFFSETS_DAYS`), alerta forte em D+7, `LIMITED` em D+15, aviso com data em D+25, `SUSPENDED` em D+30 e `CANCELLED` em D+60.
- O `tick()` (linha 380) faz, em ordem:
  1. processa cancelamentos (759);
  2. abre ciclos de 30 dias, inclusive o fim do teste (866-1020; `BILLING_CYCLE_DAYS = 30` em `commercial.types.ts:13`);
  3. cobra (1023);
  4. promove a `LIMITED` (1114), agenda a suspensão (1132) e suspende (1261).
- **O valor da fatura é o preço fixo do plano** (`const priceCents = subscription.planVersion.monthlyPriceCents`, linha 912). Não se multiplica por filial nem soma uso.
- Acesso: `subscription-access.ts`. `LIMITED` e `SUSPENSION_SCHEDULED` continuam liberando a operação (linhas 73-82 e 239-240). `SUSPENDED` bloqueia (177-178). A loja pública e os canais respeitam o bloqueio por `public-store/store-account-gate.ts` e `integrations/channel-account-gate.ts`.

### A4. Provedor, webhook, reconciliação e e-mail

- **Porta de cobrança**: `billing-charge.port.ts`. Fica em `disabled`, `fake` ou `mercadopago` conforme o `useFactory` de `commercial.module.ts:103-120`.
- **Adaptador do Mercado Pago** (`mercadopago-billing-charge.provider.ts`, de 26/08):
  - `charge()` (145-163) escolhe o meio pelo `defaultMethod` da conta.
  - Cartão em arquivo: `POST /v1/payments` com `token: cliente.cardId` e `payer.type=customer` (286-323).
  - Pix ou boleto avulso: `payment_method_id: 'pix' | 'bolbradesco'`, com validade de 24 h (325-360).
  - `getCharge` busca por `external_reference`. `refund` chama `/v1/payments/{id}/refunds`.
- **Webhook**: `POST /billing/webhooks/mercadopago` (`mercadopago-billing-webhook.controller.ts:53-199`).
  - Rota pública (`@PublicRoute`), autenticada por HMAC-SHA256 sobre id, request-id e ts.
  - Responde 404 quando não há segredo configurado.
  - Só trata o tópico `payment` e devolve sempre 200.
  - Quem decide "pago" é `convergePendingCharge` (`subscription-lifecycle.service.ts:1607`), que consulta o provedor de novo.
- **Reconciliador**: `billing-invoice-reconciler.monitor.ts` (fila `saas-billing-reconciliation-sweep`, linha 206).
- **Ingestão manual** (super-admin, com step-up): `POST /platform/billing/:provider/events/:eventId` (`billing-platform.controller.ts:16`), pelo provedor `manual-sandbox` (`billing-provider.ts:26`).
- **E-mail**: `billing-notifications.service.ts:164-177`, modelo `billing-invoice` com nome, número, valor e vencimento. O próprio arquivo diz que o aviso de D+25 "merece template próprio" e que isso continua parede (linhas 28-33).

### A5. Rotas

| Rota | Quem | Arquivo |
| --- | --- | --- |
| `GET /commercial/entitlements`, `/subscription`, `/usage` | `settings.manage` | `commercial.controller.ts:10-37` |
| `POST /commercial/subscription/cancellation`, `/cancellation/revoke`, `/plan-change` | `tenant.manage` | `subscription-self-service.controller.ts:52-114`; tela em `apps/web/src/components/commercial/SubscriptionSelfService.tsx` |
| `GET/POST/PATCH /platform/tenants/:id/commercial/subscription`, `/reactivate`, `/overrides`, `GET /platform/commercial/plans` | super-admin | `commercial-platform.controller.ts:24-240` |
| `GET /platform/tenants/:id/commercial/billing` (faturas), `POST .../billing/reconcile` | super-admin | `billing-platform.controller.ts:27-32`; tela em `apps/web/src/components/platform/PlatformTenantPanels.tsx:1152-1169` |
| `POST /billing/webhooks/mercadopago` | público, HMAC | `mercadopago-billing-webhook.controller.ts:63-82` |

### A6. Chaves (`services/api/src/config/env.schema.ts`)

| Chave | Linha | Padrão | Regra |
| --- | --- | --- | --- |
| `BILLING_LIFECYCLE_ENABLED` | 1084 | `false` | Ligada em produção, exige `BILLING_CHARGE_PROVIDER=mercadopago` (2290-2315). Ligada com `disabled`, reprova (2276-2288). |
| `BILLING_CHARGE_PROVIDER` | 1085-1087 | `disabled` | Aceita `disabled`, `fake` ou `mercadopago` |
| `MERCADOPAGO_SAAS_ACCESS_TOKEN` | 1105 | — | Obrigatória com `mercadopago` (1950-1968). É o único token global legítimo, porque quem recebe é o MaWall. |
| `MERCADOPAGO_SAAS_WEBHOOK_URL` / `_SECRET` | 1107-1117 | — | URL https; a URL sem o segredo reprova |
| `BILLING_LIFECYCLE_TICK_INTERVAL_MS` | 1126-1130 | 1 h | Mínimo de 60 s |
| `SELF_SIGNUP_ENABLED` | 1076 | `false` | Em produção, exige e-mail e cobrança definidos (BLK-BILLING-001) |

### A7. Estado da parede e da capability

- **`BLK-BILLING-001`** (`docs/program/blockers.md:821-832`):
  - escopo W1 `OUT_OF_SCOPE`, estado `BLOCKED_DECISION` (Business/Finance);
  - destrava `BILL-SAAS-001` e `ONB-SELF-001`;
  - ação humana: "aprovar provider, planos, limites, dunning, nota e suspensão com Finance/Legal";
  - evidência que fecha: "subscription, invoice, webhook e reconciliação em sandbox/piloto".
- **Escopo W1**: `docs/releases/release-scope-w1.json:234` aceita só `"false"` ou `null` para `BILLING_LIFECYCLE_ENABLED`. As linhas 203 ("cobrança SaaS automática", OUT) e 359-360 dizem o mesmo.
- **`BILL-SAAS-001`**: **NÃO ACHADO** como registro próprio em `docs/program/` (só aparece citada na parede e nos comentários do código). Pela regra do `blockers.md` (linhas 31-37), segue `UNPROVEN` neste candidato.
- **`BLK-PRICING-001`** (1164-1182) e **`BLK-SELF-SERVICE-001`** (1212-1225) estão em `BLOCKED_DECISION`. A segunda depende da primeira.

### A8. Defeitos e lacunas medidos (por que hoje ninguém consegue pagar)

| # | Achado | Prova |
| --- | --- | --- |
| D1 | **Nenhum código grava `SaasBillingCustomer`**. O único acesso de produção é a leitura no adaptador, e não há rota nem tela para o restaurante cadastrar cartão, Pix ou boleto. | `grep saasBillingCustomer.(create\|upsert\|update)` = 0 fora dos testes; leitura em `mercadopago-billing-charge.provider.ts:552`; zero ocorrências em `apps/web/src` |
| D2 | **Cartão salvo cobrado com `card_id` no campo `token`.** A documentação do Mercado Pago manda primeiro `POST /v1/card_tokens {"card_id": ...}` e então `POST /v1/payments` com o token novo e `point_of_interaction.type = "SUBSCRIPTIONS"`. Provável recusa por token inválido (INFERÊNCIA; não testado contra o sandbox). | `mercadopago-billing-charge.provider.ts:310`; [recurring charges (legacy), lida em 15/10/2026](https://www.mercadopago.com.br/developers/en/docs/automatic-payments/recurring-charges-legacy.md) |
| D3 | **Pix e boleto saem com o e-mail do MaWall como pagador.** `payerEmail` vem sempre `null`, e o fallback é `financeiro@mawall.com.br`. O boleto registrado precisa de nome, CPF/CNPJ e endereço do pagador (INFERÊNCIA pela regra do boleto registrado). | `mercadopago-billing-charge.provider.ts:348` e `:593` |
| D4 | **O restaurante não vê a fatura nem o código de pagamento.** O e-mail não leva o Pix copia-e-cola nem a linha digitável. As faturas só aparecem no console do super-admin. | `billing-notifications.service.ts:169-177`; `PlatformTenantPanels.tsx:1152-1169`; nenhuma rota de fatura para a conta em `commercial.controller.ts` |
| D5 | **Preço fixo por conta.** "R$ 490 por filial" não é representável sem planos por faixa ou sem quantidade × preço. | `subscription-lifecycle.service.ts:912` |
| D6 | **Catálogo vazio de planos pagos.** | migração 20260714120000, linhas 1039-1122; `subscription-lifecycle.service.ts:618` |
| D7 | **Fim do teste sem meio cadastrado vira inadimplência.** Com a chave ligada, cada conta em teste sem `SaasBillingCustomer` recebe a fatura no `trialEndsAt`, a cobrança falha com `INVALID_REQUEST` (não retentável) e a conta entra na régua até D+30, sem aviso prévio de "cadastre o cartão" (INFERÊNCIA pela leitura de `openDueCycles` e `clienteDoTenant`). | `subscription-lifecycle.service.ts:866-1020`; `mercadopago-billing-charge.provider.ts:557-565` |
| D8 | **Webhook só trata `payment`.** Para usar a API `/preapproval` faltariam os tópicos de assinatura. | `mercadopago-billing-webhook.controller.ts` (`assunto !== 'payment'`) |
| D9 | **Sem NFS-e da mensalidade.** O plano fiscal de 15/10 a deixa fora. | `docs/releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md:270` |
| D10 | **Teto de IA do teste: R$ 50 por dia por conta**, até cerca de R$ 1.500 por mês. Cabe em teste, mas não em plano pago de R$ 490. | migração 20260714120000, linha 1105 |
| D11 | **Os termos do piloto de 25/09 estão velhos.** Citam a NFC-e "via Nuvem Fiscal" (hoje é a Focus) e "`AI_MODE=read-only`... sem provedor" (desde 12/10 é `confirm` com o Claude). | `termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md:156` e `:187` |
| D12 | **Os planos das contas de produção não foram lidos.** | **NÃO MEDIDO** (leitura de produção exige autorização) |

---

## Frente B. Mercado Pago, obrigações e custo

### B1. Assinaturas do Mercado Pago (API `/preapproval`), lidas em 15/10/2026

- A [visão geral das Assinaturas](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/overview) diz que a assinatura pode ser criada "com ou sem plano associado". Ela lista como meios "dinheiro em conta, Pix, cartão de crédito ou débito, linha de crédito, boleto" e promete "tentativas automáticas se uma cobrança for recusada".
- A página [com pagamento autorizado](https://www.mercadopago.com.br/developers/en/docs/subscriptions/integration-configuration/subscription-no-associated-plan/authorized-payments) traz:
  - um exemplo com `card_token_id` e `status: authorized`;
  - uma cobrança pequena de validação do cartão;
  - a primeira parcela cobrada cerca de 1 h depois da criação;
  - parcela recusada com até **4 novas tentativas numa janela de 10 dias**;
  - **cancelamento automático depois de 3 parcelas recusadas**.
  - A página não diz quais meios entram nesse fluxo; o exemplo é só de cartão.
- A página comercial de [Assinaturas](https://www.mercadopago.com.br/ferramentas-para-vender/assinaturas) cita cartão (Visa, Mastercard, Amex, Hipercard, Elo) e saldo. **Não menciona Pix, Pix Automático nem boleto.**
- A modalidade "[com pagamento pendente](https://www.mercadopago.com.br/developers/en/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments)" cria a assinatura sem meio de pagamento, que depois é definido por link ou por `PUT /preapproval/{id}`.
- **INFERÊNCIA**: o caminho documentado de recorrência com cobrança automática é o cartão. Pix e boleto, nesse produto, parecem ser pagos a cada ciclo pelo próprio pagador.

### B2. Cobrança automática em cartão salvo ("pagamentos automáticos")

- O [guia legado de cobranças recorrentes](https://www.mercadopago.com.br/developers/en/docs/automatic-payments/recurring-charges-legacy.md) descreve o fluxo:
  1. `GET /v1/customers/{id}/cards`;
  2. `POST /v1/card_tokens {"card_id": ...}`, sem CVV;
  3. `POST /v1/payments` com `payer.type=customer` e `point_of_interaction: {type: "SUBSCRIPTIONS", transaction_data: {subscription_id, subscription_sequence, invoice_period, billing_date}}`.
- O primeiro pagamento ou a validação passa pelo Checkout Transparente ou pelos Bricks, com CVV.
- A [introdução do produto](https://www.mercadopago.cl/developers/en/docs/automatic-payments/introduction) diz que ele é "exclusivo" e manda falar com o time comercial. **INFERÊNCIA**: a conta do MaWall pode precisar ser habilitada.
- Existe uma versão nova sobre a API de Orders: [visão geral](https://www.mercadopago.com.br/developers/en/docs/automatic-payments-orders/overview).
- O [guia de recuperação](https://www.mercadopago.com.br/developers/pt/docs/automatic-payments/recurring-charges/retry-recurring-payments.md) separa as recusas pelo `status_detail`:
  - **temporárias**: `cc_rejected_insufficient_amount` (tentar de novo em 24, 48 e 72 h, de preferência nos dias 1-5 ou 15-20 do mês), `cc_rejected_other_reason` (uma vez em 24 h), `cc_rejected_max_attempts` (no dia seguinte) e `time_out` (5 a 15 min);
  - **permanentes**, em que o cliente precisa trocar o cartão: `cc_rejected_card_disabled`, `bad_filled_*`, `high_risk`, `blacklist`;
  - `cc_rejected_call_for_authorize`: não tentar de novo até o cliente falar com o banco.
- **Comparação com o MaWall**: a régua tenta em D+1, D+3 e D+5, sem olhar o `status_detail`. A classificação do adaptador lê `retryable` e `failureClass`, não o código do Mercado Pago. Vale mapear os códigos acima: uma recusa permanente deve pedir troca de cartão no mesmo dia, sem gastar as três tentativas (INFERÊNCIA).

### B3. Pix Automático

- O Banco Central lançou o Pix Automático em 16/06/2025, e ele seria obrigatório para todas as instituições a partir de 13/10/2025. Fonte secundária: [Nexforce](https://nexforce.ai/blog/pix-automatico-pagamentos-recorrentes-saas).
- O Mercado Pago o anuncia para empresas no [blog](https://www.mercadopago.com.br/blog/pix-automatico-gestao-assinaturas-receita-recorrente), sem descrever a API.
- A API de recebedor do Mercado Pago **NÃO FOI ACHADA** na documentação oficial. Um [relato de desenvolvedor](https://github.com/Georlan/sistema-gourmet-bistro/issues/603) diz que `/preapproval` leva ao checkout hospedado e que foi preciso pedir ao suporte a habilitação da API de Pix Automático.
- **Pergunta ao Mercado Pago**: a conta do MaWall pode receber por Pix Automático via API? Com qual endpoint, quais webhooks e qual tarifa?

### B4. Tarifas para o MaWall receber a mensalidade

As páginas oficiais de tarifas responderam HTTP 403 em 15/10/2026. Os números abaixo são de fontes secundárias e **precisam ser conferidos na tela de tarifas da conta Mercado Pago do MaWall**.

| Meio | Valor | Fonte |
| --- | --- | --- |
| Pix | 0% para a maioria; 0,49% para CNPJ novo a partir de R$ 15 mil/mês (busca, página não aberta); 0,99% em vendas online e assinatura numa tabela sem data | [Mercado Pago, blog](https://www.mercadopago.com.br/blog/quanto-custa-receber-pagamentos-via-pix-e-codigo-qr); [Tecnoblog](https://tecnoblog.net/responde/como-receber-pelo-mercado-pago-produtos-ou-servicos/) |
| Cartão de crédito | Na página de Assinaturas: "crédito na hora 4,49%, débito na hora 4,99%, 30 dias 3,99%". A mesma página mostra "9,99% + IVA", que parece ser de outro país (INFERÊNCIA). O Tecnoblog dá 4,99% na hora, 4,49% em 14 dias e 3,99% em 30 dias. | [Assinaturas](https://www.mercadopago.com.br/ferramentas-para-vender/assinaturas); Tecnoblog |
| Boleto | R$ 3,49 por boleto, com recebimento em 3 dias (tabela sem data) | Tecnoblog |

Exemplo sobre R$ 490 (INFERÊNCIA): Pix de R$ 0 a R$ 4,85; cartão de R$ 19,55 a R$ 24,45; boleto R$ 3,49.

### B5. A NFS-e que o MaWall emite para cada restaurante

- **Quem emite**: a Mawall Tecnologia LTDA, CNPJ 68.980.106/0001-32 (`termos-do-piloto...:23`), como prestadora de serviço. O imposto é o ISS do município da sede, de 2% a 5%.
- **Código de serviço**: o SaaS costuma cair no item 1.05 da lista da LC 116 (licenciamento ou cessão de uso de software); alguns municípios usam o 1.03. Fontes: [Tributo Devido](https://tributodevido.com.br/portal/tributacao-no-simples-nacional-para-licenciamento-e-assinatura-de-software/) e [Agilize](https://agilize.com.br/artigos/?p=4180). **A decisão é do contador.**
- **No Simples Nacional**: o software cai no Anexo III (6% inicial) se o Fator R for de 28% ou mais; abaixo disso, no Anexo V (15,5% inicial). Mesma fonte.
- **Sede, regime tributário e CNAE do MaWall: NÃO ACHADO.** O endereço da sede está "[preencher]" no rascunho dos termos.
- **Padrão nacional**: a LC 214/2025 exige NFS-e no padrão nacional a partir de 01/01/2026 ([Simtax](https://simtax.com.br/nfs-e-padrao-nacional-2026/)).
- **Prazo do Simples**: a Resolução CGSN 189/2026 marcava 01/09/2026 para o Simples emitir só pelo Emissor Nacional. Segundo [Meu Contador Online](https://www.meucontadoronline.com.br/blog/nfs-de-padrao-nacional/), a Resolução CGSN 191/2026, de 04/08/2026, adiou para **01/11/2026**. É fonte única; confirmar com o contador.
- **Como emitir (opções)**:

| Opção | Custo | Para quando |
| --- | --- | --- |
| Emissor Nacional (web ou app), à mão | gratuito ([gov.br/nfse](https://www.gov.br/nfse/pt-br/nt-2023-001-obrigatoriedade-da-nfs-e-nacional-para-o-mei.pdf)) | Até cerca de 20 clientes: uma nota por mês por restaurante leva poucos minutos (INFERÊNCIA) |
| API do Emissor Nacional | gratuita; exige certificado A1 do MaWall, mTLS e assinatura XMLDSIG ([manual v1.2, out/2025](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-emissor-publico-api-sistema-nacional-nfs-e-v1-2-out2025.pdf/@@download/file)) | Automatizar sem fornecedor; dá mais trabalho de desenvolvimento |
| Focus NFe, plano **Solo** | R$ 94,90/mês: 1 CNPJ, 100 documentos, R$ 0,11 cada extra, NFS-e incluída ([preços, lidos em 15/10](https://focusnfe.com.br/precos/)). A Focus atende a NFS-e Nacional ([página](https://focusnfe.com.br/produtos/nfse-nacional/)). | Mesma API que já vai ser usada na NFC-e |

**Atenção**: os planos **Retail e Retail+ (NFC-e) não incluem NFS-e**, segundo a mesma página de preços. A NFS-e do MaWall pela Focus exige um segundo plano.

### B6. Custo variável do MaWall por restaurante (para a margem)

Todos os valores são INFERÊNCIA a partir das tabelas citadas. O câmbio é o de referência do código, US$ 1 = R$ 5 (`services/api/src/core-ai/common/ai-cost.ts:3`).

| Item | Base | Por restaurante/mês |
| --- | --- | --- |
| **NFC-e (Focus), plano Retail com 1 CNPJ** | R$ 62,90 com 500 NFC-e + R$ 0,055 cada extra ([preços](https://focusnfe.com.br/precos/)) | 900 notas (30/dia) = **R$ 84,90**; 300 notas = R$ 62,90 |
| **NFC-e (Focus), plano Retail+ com CNPJs ilimitados** | R$ 657,90 com 9.000 NFC-e + R$ 0,065 cada extra | A 900 notas por restaurante: 10 restaurantes = R$ 65,79; 20 = R$ 62,15; 50 = R$ 59,96; limite de R$ 58,50 |
| **NFS-e da mensalidade** | Emissor Nacional R$ 0, ou Focus Solo R$ 94,90 para até 100 notas | R$ 0 a R$ 0,95 (até 100 clientes) |
| **Tarifa do Mercado Pago sobre a mensalidade** | B4 | Sobre R$ 490: R$ 0 a R$ 24,45 |
| **IA (Claude)** | Tabela do código, verificada em 09/10/2026: Opus 5.5 a US$ 4 por milhão de tokens de entrada, US$ 0,20 em cache e US$ 20 de saída; Haiku 5.5 a US$ 0,10 / 0,10 / 0,50 (`ai-cost.ts:53-70`). O modelo rápido padrão é `claude-opus-5-5` (`anthropic-messages.adapter.ts:155`). | Cerca de 20 mil tokens de entrada (80% em cache) e 1.500 de saída por interação, a 20 interações por dia: Opus por volta de **R$ 150**, Haiku por volta de **R$ 8**. O teto do teste é R$ 50/dia (D10). |
| **Mapbox** | Gratuito até 50 mil carregamentos de mapa web, 100 mil geocodificações temporárias e 100 mil rotas por mês. A geocodificação **permanente** custa US$ 5 por mil, sem cota grátis ([preços](https://www.mapbox.com/pricing)). | ~900 pedidos de delivery por mês cabem na cota grátis até ~50 restaurantes = R$ 0. Se a política de geocodificação (BLK-MAPBOX-001) virar "permanente", ~R$ 22 por 900 consultas. |
| **Railway** | Pro US$ 20 por workspace; US$ 20 por vCPU/mês, US$ 10 por GB de RAM/mês, US$ 0,15 por GB de volume/mês, US$ 0,05 por GB de saída ([preços](https://railway.com/pricing)) | Custo quase todo fixo (API, 4 workers, painel, loja, cardápio, Postgres, Redis, Redpanda). O marginal por restaurante é pequeno: +1 GB de banco = R$ 0,75/mês; 5 GB de saída = R$ 1,25. **Fatura atual NÃO MEDIDA** (página Usage da Railway). |
| **Imposto sobre a receita** | Simples, Anexo III com 6% inicial ou Anexo V com 15,5% inicial | Sobre R$ 490: R$ 29 a R$ 76 |

**Exemplo de margem** a R$ 490 por filial com Pix, Focus Retail+ e 10 ou mais clientes, IA no Haiku e imposto pelo Anexo III: R$ 490 − 66 (NFC-e) − 0 (Pix) − 8 (IA) − 29 (imposto) − ~5 (Railway marginal) ≈ **R$ 382 (cerca de 78%)**, antes do custo fixo de Railway, suporte e onboarding.

No pior caso (Focus Retail com 1 CNPJ, cartão, IA no Opus e Anexo V): R$ 490 − 85 − 24 − 150 − 76 − 5 ≈ **R$ 150 (cerca de 31%)**.

**A alavanca é a IA e o modelo padrão** (INFERÊNCIA).

### B7. Proposta de caminho de cobrança (o dono decide)

Pela regra "1 dia ou horas para começar":

1. **v1, mensalidade por Pix avulso mensal.** O código já existe (`cobrarAvulso`). Falta mostrar o QR e o copia-e-cola no painel e no e-mail (D4) e usar o dono da conta como pagador (D3). Para o restaurante, é o meio que ele já usa no dia a dia, sem cadastrar cartão. A tarifa vai de 0% a 0,99%.
2. **v2, cartão.** Há dois caminhos:
   - (a) corrigir o adaptador (D2) e criar o cadastro pelos Bricks (D1), mantendo a régua própria do MaWall;
   - (b) trocar por `/preapproval`, em que o Mercado Pago tenta de novo e cancela sozinho. Isso conflita com a régua aprovada em 25/08 (D+30 para suspender, D+60 para cancelar), porque o Mercado Pago cancela depois de 3 parcelas recusadas.

   Recomendação: **(a)**, porque preserva a régua aprovada.
3. **v3, Pix Automático**, quando o Mercado Pago confirmar a API (B3).

---

## O que falta para cobrar no MaWall

### Parte 1. Trabalho de código (a sessão faz, sem depender do dono)

1. **Cadastro do meio de pagamento** (D1): rota `POST /commercial/subscription/payment-method` e tela no painel "Assinatura".
   - Pix: grava `defaultMethod=PIX` e o e-mail e CNPJ do pagador.
   - Cartão: tokeniza pelos Bricks com a chave pública do MaWall, cria o customer e o card no Mercado Pago e sela o `card_id`.
   - Escreve `SaasBillingCustomer` como `ACTIVE`.
2. **Corrigir a cobrança no cartão** (D2): criar o token a partir do `card_id` com `POST /v1/card_tokens` e enviar `point_of_interaction` do tipo `SUBSCRIPTIONS`. Prova no sandbox do Mercado Pago.
3. **Pagador correto no Pix e no boleto** (D3): usar o titular da conta, com e-mail e CNPJ; para o boleto, nome e endereço. Sem fallback para o e-mail do MaWall.
4. **Fatura visível para o restaurante** (D4): rota `GET /commercial/invoices` e um cartão no painel com valor, vencimento, QR, copia-e-cola e estado. O e-mail `billing-invoice` (versão 2) leva o copia-e-cola e um link para o painel.
5. **Aviso antes do fim do teste** (D7): avisos em D-7 e D-3 ("cadastre como vai pagar"). Na virada, uma conta sem meio cadastrado fica em estado próprio, sem entrar na régua como inadimplente.
6. **Preço por filial** (D5): na fatura, `quantidade de filiais ativas × preço` (campo de quantidade na `PlanVersion` ou cálculo no `openDueCycles`), com prorrata na filial nova. Só depois da decisão do item 9.
7. **Mapear o `status_detail`** do Mercado Pago na régua (B2): recusa permanente pede troca de cartão na hora; recusa temporária segue a régua.
8. **Templates de D+25 e de suspensão**, e o teto de IA por plano pago (D10). A medição de NFC-e emitidas entra em `UsageEvent` para acompanhar a margem.
9. **Migração com o plano pago** (D6), assim que o dono fixar o preço.
10. **NFS-e da mensalidade** (D9): começar à mão no Emissor Nacional, com uma lista mensal "a faturar" gerada pelo MaWall; automatizar (Focus Solo ou API nacional) depois de cerca de 20 clientes.
11. **Prova que fecha a parede**: assinatura, fatura, webhook e reconciliação no sandbox do Mercado Pago (a evidência pedida pela `BLK-BILLING-001`), com a atestação local.
12. **Atualizar os termos do piloto** (D11): Focus no lugar da Nuvem Fiscal, IA `confirm` com o Claude, e a Anthropic na lista de suboperadores.

### Parte 2. O que depende do dono

1. **Preço e oferta** (BLK-PRICING-001):
   - valor;
   - por filial ou por conta;
   - taxa de implantação (sim ou não);
   - se a NFC-e está incluída e até quantas notas;
   - o que acontece acima do limite de IA.

   A referência não aprovada é R$ 490 por filial/mês + R$ 1.500 (`docs/prova-operacional-90-dias.md:92-103`).
2. **Meio de cobrança** (B7): v1 por Pix mensal, ou cartão primeiro como na decisão de 25/08. E se a régua de 25/08 (D+30 para suspender, D+60 para cancelar) continua valendo.
3. **Mercado Pago, com a conta e o CNPJ do MaWall**:
   - perguntar ao comercial se dá para receber por Pix Automático via API e se o produto "pagamentos automáticos" (cartão salvo sem CVV) precisa de habilitação;
   - conferir as tarifas na tela da conta;
   - gerar o token de produção para a mensalidade e o segredo do webhook.
4. **Railway**: depois do código e da prova no sandbox, configurar `MERCADOPAGO_SAAS_ACCESS_TOKEN`, `MERCADOPAGO_SAAS_WEBHOOK_URL`, `MERCADOPAGO_SAAS_WEBHOOK_SECRET`, `BILLING_CHARGE_PROVIDER=mercadopago` e, por último, `BILLING_LIFECYCLE_ENABLED=true`. Antes disso, decidir que a cobrança entra no escopo (o W1 proíbe; `release-scope-w1.json:234`).
5. **Contador**:
   - regime tributário do MaWall (Simples? qual anexo, qual Fator R);
   - município da sede e alíquota do ISS;
   - item 1.05 ou 1.03 e CNAE;
   - prazo do Emissor Nacional para o Simples (01/11/2026?);
   - certificado A1 do MaWall, se for usar a API.
6. **Jurídico**:
   - termos de uso ou contrato SaaS com a régua de inadimplência escrita;
   - DPA com o endereço da sede;
   - aviso de privacidade publicado.
7. **Piloto** (BLK-DESIGN-PARTNERS-001): aceitar ou ajustar os termos de 25/09 (piloto de R$ 0 por 90 dias) e nomear de 3 a 5 restaurantes e um sponsor.
8. **Leituras que só o dono autoriza**: plano e estado das contas de produção (D12), fatura atual da Railway e gasto da Anthropic.
