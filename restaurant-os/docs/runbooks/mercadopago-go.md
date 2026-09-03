# Mercado Pago — prova ao vivo de Pix, cartão e maquininha (GO-TOOL-05)

Este é o roteiro da **Fase D** do Plano Único (02/09/2026): a rodada com dinheiro
de verdade, na filial pronta, que tira Pix online, cartão no link e maquininha
Point de "código existe, 973/973 testes verdes" para **FUNCIONA**. Sem ela não há
piloto com dinheiro.

O que sai daqui é um único arquivo, `payments-live.json`, preso ao SHA da
release, sem segredo nenhum, validado por
`pnpm check:payment-live-evidence`. O roteiro diz o que fazer, o que observar e
onde; o validador diz o que precisa sobrar escrito e recusa o resto.

Tudo o que este documento cita — rotas, telas, estados, textos — existe no
código de hoje. Onde falta cobertura, o documento diz que falta, em vez de
fingir — e distingue as duas ausências, porque elas pedem coisas diferentes:
**não implementado** (nada a observar) e **implementado e não medido em campo**
(há o que observar, e ninguém observou ainda). Chargeback/disputa saiu da
primeira e entrou na segunda em 02/09/2026; ver a seção 4.

---

## 1. Antes de começar

### 1.1 A filial pronta

Uma filial só serve para esta prova quando, no painel, **Configurações →
Conta que recebe** (`/app/settings/payment-account`) mostra **"Recebendo"** e
_não_ mostra o aviso de cartão pendente ("Esta conta recebe por Pix, mas ainda
não recebe por cartão…"). Confira pela API, autenticado na filial:

```
GET /payments/accounts/mercadopago
→ { "configured": true, "linked": true, "cardReady": true,
    "state": "ACTIVE", "environment": "production",
    "accountPublicId": "<uuid>", "accountRef": "<collector_id>", ... }
```

- `linked: true` = a conta está `ACTIVE` e tem `externalAccountRef`. Sem isso o
  Pix online nem é oferecido ao cliente (`online-pix-policy.ts`).
- `cardReady: true` = além de `linked`, a chave pública foi gravada no vínculo.
  Uma filial vinculada antes de o cartão existir tem Pix e não tem cartão —
  refaça o vínculo ("Trocar a conta que recebe", autorizando a **mesma** conta) para habilitar.
- `environment` precisa ser `production`. O ambiente é derivado do prefixo do
  token (`APP_USR-` produção, `TEST-` teste; `mercadopago-provider.registry.ts`)
  — não há chave de configuração para "fingir" produção, e sandbox não prova
  dinheiro.

Guarde `accountPublicId` (UUID) e o `Branch.id` da filial (UUID): os dois vão
para o pack. `accountRef` é o `collector_id` — endereço de recebimento, não
credencial — mas não entra no pack.

### 1.2 Variáveis de ambiente da API (Railway)

| Variável | Para quê | Sem ela |
| --- | --- | --- |
| `MERCADOPAGO_CLIENT_ID`, `MERCADOPAGO_CLIENT_SECRET` | OAuth da aplicação (vínculo por filial) | `POST …/link` responde `MERCADOPAGO_OAUTH_NOT_CONFIGURED` (503) |
| `MERCADOPAGO_REDIRECT_URI` | `callback_url` da aplicação, **byte a byte** igual ao cadastrado (o provedor recusa por barra final) | a troca do `code` falha no callback |
| `FRONTEND_URL` | obrigatória junto com `MERCADOPAGO_CLIENT_ID` (destino após o callback) | boot recusa |
| `MERCADOPAGO_WEBHOOK_URL` | `https://<api>/payments/webhooks/mercadopago`; vai em **cada cobrança** como `notification_url` (Pix, cartão e Point) | o provedor não avisa; só a varredura converge |
| `MERCADOPAGO_WEBHOOK_SECRET` | segredo da assinatura `x-signature`, gerado no painel do Mercado Pago; obrigatório junto com a URL | a rota do webhook responde **404** (default-off na superfície) |
| `PUBLIC_PIX_ONLINE=true` | libera o Pix no link público | `onlinePayment.pix = "disabled"` e o pedido `PIX_ONLINE` é recusado |
| `PUBLIC_CARD_ONLINE=true` | libera o cartão no link público | `onlinePayment.card = null` |
| ~~`TERMINAL_PAYMENTS=true`~~ **NÃO LIGUE EM PRODUÇÃO — ver aviso abaixo** | fora de produção libera a maquininha (`/payments/terminals/*` responde 404 sem isso) | painel mostra "Cobrança na maquininha ainda não está liberada nesta versão." |

> ### ⚠️ `TERMINAL_PAYMENTS=true` DERRUBA A PRODUÇÃO. Não é figura de linguagem.
>
> Esta linha esteve ERRADA neste runbook até 03/09/2026, e o erro era nosso.
> Ela mandava ligar a variável em produção. O que acontece de verdade:
>
> 1. `TERMINAL_PAYMENTS` está em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`
>    (`services/api/src/config/release-capabilities.ts:233`), com o código
>    `BLK_TEF_001_NOT_CERTIFIED`.
> 2. Em produção, capacidade dessa lista **pedida como verdadeira** vira um
>    problema de preflight — `release-capabilities.ts:454-459`. Note: o problema
>    nasce do valor PEDIDO, não do resolvido; forçar `false` depois não apaga o
>    registro.
> 3. O preflight sai com código 1 (`production-deploy-preflight.ts:556-560`).
> 4. `deploy/railway/api/railway.json` encadeia
>    `deploy:preflight:api && ... start:prod`.
>
> Resultado: **a API não sobe.** Não é a maquininha que fica indisponível — é a
> loja inteira que sai do ar, incluindo Pix e cartão, que estavam funcionando.
>
> A ordem correta, quando a maquininha for homologada, é o inverso do que
> parece: **primeiro o código, depois a variável.** Remover a entrada de
> `release-capabilities.ts:233`, virar o manifesto em
> `scripts/lib/release-candidate.mjs:152`, inverter as asserções nos testes que
> AFIRMAM a parede, publicar, e só então a variável passa a significar alguma
> coisa. Isso é trabalho de código — não é configuração que o dono liga sozinho.
| `PAYMENT_RECONCILE_ENABLED` (padrão `auto` = ligado), `PAYMENT_RECONCILE_INTERVAL_MS` (padrão 5 min) | varredura `payment.reconcile` do worker: converge PAID no provedor e pendente aqui, expira QR vencido, lista dinheiro preso | webhook perdido nunca converge sozinho |

Configuração da filial (painel): **Configurações → Loja → "Pagamento pelo
site" → Pix online** em "Oferecer" (padrão, `OFFERED`) ou "Exigir acima de um
valor" (`REQUIRED`); caixa **aberto** na filial durante a prova (a liquidação
de cobrança de comanda registra o pagamento no caixa; sem caixa, o valor vai
para a carteira da filial com o motivo "liquidado sem caixa aberto" — funciona,
mas confunde a leitura da prova).

### 1.3 Pessoas, permissões e materiais

- Um usuário do painel com `settings.manage` (vínculo e maquininha),
  `bill.payment.reverse` (estorno, reprocessar/encerrar devolução) e o
  **step-up financeiro** configurado — o estorno, o vínculo e o desvínculo pedem
  a confirmação forte dentro do próprio comando.
- Um celular com o app do banco para pagar Pix, **outro** aparelho para abrir o
  link da loja (`/pedir/<slug>`), e o computador com o painel MaWall e o painel
  do Mercado Pago (**Atividade → Pagamentos** para os IDs; **Suas integrações →
  sua aplicação → Webhooks** para as entregas de notificação).
- Cartões: (a) um cartão real do dono para o pagamento sem atrito; (b) um cartão
  que force o desafio 3DS — o desafio é decidido pelo emissor e pelo antifraude
  do provedor (`three_d_secure_mode: optional`), não por nós; um cartão nunca
  usado nesta loja, de outro emissor, aumenta a chance; (c) um cartão para a
  recusa — o mais simples é um cartão pré-pago/virtual com saldo abaixo do
  valor (`cc_rejected_insufficient_amount` → `INSUFFICIENT_FUNDS`).
- A **Point Mini** ligada, na mesma conta do Mercado Pago da filial, com
  bateria e rede.
- O **SHA publicado**, fixado antes de começar:
  `pnpm check:published-sha:strict --sha=<sha>` precisa passar. Esse SHA é o
  `candidateSha` do pack. Se a produção mudar de commit no meio da rodada, a
  prova reinicia do zero — não existe pack de dois SHAs.

### 1.4 Quanto dinheiro

Valores pequenos e **distintos** entre si (R$ 1,00, R$ 1,10, R$ 1,20…), para
que cada cobrança seja reconhecível na Atividade do provedor sem abrir uma a
uma. O estorno do piloto é sempre **total** ("O piloto aceita somente estorno
total da cobrança.") — o pack exige `refundedCents == amountCents`.

---

## 2. Como coletar os IDs sem expor segredo

| Campo do pack | De onde vem | Formato |
| --- | --- | --- |
| `internalChargeId` | `PaymentCharge.id`: na comanda, "Cobrança #<id>"; no acompanhamento do link, `payment.chargeId`; ou `GET /payments/charges` / `GET /payments/charges/:id` | UUID |
| `providerPaymentId` | `PaymentCharge.providerChargeId` = ID da operação na **Atividade** do Mercado Pago (`/v1/payments/{id}`) | numérico, 6–12 dígitos |
| `providerIntentId` | `PaymentCharge.terminalIntentId` (intenção da Point) | UUID |
| `terminalPublicId` | `GET /payments/terminals` → `publicId` da maquininha ativa | UUID |
| `refundIntentId` | resposta de `POST /payments/charges/:id/refund` → `refundIntent.id`; ou a linha em "Dinheiro preso" | UUID |
| `providerRefundId` | `RefundIntent.providerRefundId` (o `/refunds/{id}` do provedor; visível no detalhe do pagamento na Atividade) | numérico |
| `publicOrderTicketId` | id do pedido na caixa de pedidos do link (`GET /v1/storefront/orders`) | UUID |
| `webhookRequestId` | header `x-request-id` da notificação (histórico de Webhooks do provedor, quando exposto) — opcional | UUID |

**Nunca** no pack: access token, chave pública, `x-signature`, segredo do
webhook, número/validade/CVV de cartão, nome do portador, CPF, e-mail,
telefone. O validador varre toda string e recusa (`APP_USR-`, `TEST-`,
`Bearer`, `v1=…`, e-mail, CPF com dígitos verificadores válidos, número de
cartão que passa em Luhn, hexadecimal longo fora de `sha256`); chave desconhecida
em qualquer nível também reprova.

**Comprovantes** (captura de tela do painel do provedor, do painel MaWall, da
tela do cliente, foto da maquininha, resposta de API, trecho de log) ficam no
bucket de evidência; no pack entra só o `sha256sum` de cada arquivo
(`receipts[].sha256`) com o tipo (`kind`). Antes de tirar a captura, cubra
qualquer dado pessoal na tela — o hash prende a imagem ao pack, e a imagem
também é evidência que circula.

---

## 3. A matriz de casos

Doze casos, na ordem abaixo. Cada um tem: o que fazer, o que observar e onde,
o desfecho que o pack exige (`outcome`). Os quatro casos de Pix são **uma
cobrança só**, em sequência.

### Como o dinheiro anda no sistema (para saber o que está olhando)

`PaymentCharge.status`: `PENDING` → `PAID` (o provedor respondeu `approved` +
`accredited` e o valor conferiu por centavo) → `SETTLED` (o pagamento entrou
no razão: registrado na conta/caixa, ou — no pedido do link — quando o pedido
foi aceito e a cobrança migrou para a conta). Desfechos sem dinheiro:
`EXPIRED` (QR venceu), `CANCELLED` (intenção cancelada), `FAILED` (cartão
recusado, Point em erro). O motivo mora em `settleError`.

`RefundIntent.status`: `PENDING` → `PROCESSING` → `SUCCEEDED` (com `outcome`
`REFUNDED` ou `NOT_CAPTURED`), ou `RETRYING` até oito tentativas com backoff
(~8,5 min) e então `DEAD_LETTER` — que dispara o alerta crítico
`PAYMENT_REFUND_DEAD_LETTER` e só sai dali por um humano.

O webhook (`POST /payments/webhooks/mercadopago?data.id=<id>&type=payment`)
**não tem autoridade**: ele só aponta qual cobrança reconsultar; quem decide
"pago" é a consulta autenticada com a credencial da filial. Assinatura
inválida → 401 (`mercadopago_webhook_rejected` no log); assunto que não é
`payment` ou forma legada sem `data.id` → 200 ignorado; falha ao liquidar → 503
para o provedor reentregar. Não há janela de validade sobre `ts` — por decisão
— então a **réplica exata** de uma notificação é aceita e provoca só uma
reconsulta idempotente.

### 3.1 `pix-minimo` — Pix mínimo no link, webhook e liquidação

1. No segundo aparelho, abra `/pedir/<slug>`, monte um pedido de valor mínimo
   (retirada, para não depender de entrega) e escolha **"Pix"** ("O código sai
   na confirmação do pedido."). Envie.
2. Observe na tela do cliente: **"Pagamento por Pix"**, o QR e o botão
   **"Copiar código Pix"**. A API criou a cobrança `PENDING` com `expiresAt` =
   mínimo entre 30 min e a expiração do pedido; o pedido fica **retido**
   (`releasedToStoreAt = null`) e **não aparece** na caixa de pedidos até pagar.
   Anote `payment.chargeId` da resposta do acompanhamento (`GET
   /public/v1/s/<slug>/t/<token>`) — é o `internalChargeId`.
3. Pague pelo app do banco.
4. Observe, nesta ordem:
   - painel do provedor → Webhooks: a notificação `payment` entregue com
     **200** (captura = comprovante `webhook-delivery`, obrigatório);
   - tela do cliente (que consulta a cada 15 s): o chip **"Pix aprovado"**;
   - painel MaWall → caixa de pedidos: o pedido chega com **"Pix — já pago no
     link"**; aceite-o (ou deixe o aceite automático, se ligado);
   - `GET /payments/charges/:id`: `status: "SETTLED"`, `paidAt`, `settledAt`,
     `providerChargeId` preenchido.
5. Registre `providerPaymentId` (Atividade do provedor), `startedAt` (envio
   do pedido) e `finishedAt` (SETTLED). `outcome: "settled"`.

**Reprova a prova:** notificação com 401 repetido (assinatura errada —
confira o segredo, não o corpo); cobrança que fica `PAID` e não vai a
`SETTLED` depois do aceite; chip que não muda em até um minuto.

### 3.2 `pix-replay` — a mesma notificação de novo, sem segunda cobrança

1. Anote antes: `paidAt`/`settledAt` da cobrança e o total pago da conta do
   pedido.
2. Reenvie a notificação, em uma destas formas (da mais fiel para a mínima):
   - **A.** no painel do provedor (Webhooks), reenviar/simular a notificação de
     `payment` com o **`data.id` real**;
   - **B.** repetir a requisição exata com `curl` — mesma query (`data.id`,
     `type=payment`), mesmos headers `x-signature` e `x-request-id` — se o
     histórico do provedor os expuser;
   - **C.** `POST /payments/charges/:id/refresh` duas vezes (é a mesma rotina
     idempotente que o webhook chama, sem a camada de assinatura).
3. Observe: `GET /payments/charges/:id` continua `SETTLED` com o **mesmo**
   `paidAt`; o total pago da conta **não mudou**; a Atividade do provedor tem
   **um** pagamento; nenhum novo lançamento na conta. Comprovante:
   `api-response` com a cobrança antes/depois.
4. `outcome: "replayed-idempotent"`, mesmo `internalChargeId` e
   `providerPaymentId` de 3.1.

### 3.3 `pix-reconcile` — a varredura passa e não inventa nada

1. `POST /payments/charges/reconcile` (varre só a filial do operador). A
   resposta é o resumo `{ scanned, settled, stillPending, expired,
   requiresManual, prepaidAwaitingReview, failed }`.
2. Observe: a cobrança de 3.1 continua `SETTLED`; `requiresManual: 0`;
   `failed: 0`; **"Dinheiro preso"** (Extrato do gateway,
   `/app/reports/gateway`) vazio: "Nada preso. Todo dinheiro que o provedor
   confirmou está registrado no razão."
3. Comprovante: `api-response` com o resumo. `outcome: "reconciled"`. A rota
   exige `bill.payment.register`.

A varredura automática (`payment.reconcile`, a cada 5 min por padrão) faz o
mesmo para o sistema inteiro; o caso manual existe para não esperar.

### 3.4 `pix-refund` — o dinheiro volta pelo mesmo Pix

1. Na conta do pedido (detalhe da conta no painel), **"Estorno no provedor" →
   "Estornar no provedor"**, motivo com ao menos 3 caracteres; confirme o
   step-up. É `POST /payments/charges/:id/refund` `{ "reason": "…" }` →
   `{ "queued": true, "refundIntent": { "id", "status": "PENDING", … } }`.
   (Caminho alternativo: **recusar** o pedido pago na caixa de pedidos cria a
   devolução sozinho; a tela do cliente passa a "Estamos devolvendo seu
   pagamento…".)
2. Observe: o worker processa a fila (`RefundIntent` `PROCESSING` →
   `SUCCEEDED`, `outcome: "REFUNDED"`, `providerRefundId`,
   `providerRefundedCents`); na Atividade do provedor o pagamento aparece
   **devolvido**; a tela do cliente diz **"O pagamento foi devolvido pelo mesmo
   Pix."**; o extrato do banco do pagador recebe o Pix de volta.
3. Registre `refundIntentId`, `providerRefundId`, `refundedCents` (=
   `amountCents`). `outcome: "refunded"`.

### 3.5 `card-frictionless` — cartão aprovado sem desafio

1. No link, novo pedido; escolha **"Cartão de crédito"** ("Crédito pelo site.
   A confirmação sai na hora."). Os campos de número, validade e código são
   **iframes do provedor** (Secure Fields, `secure-fields.mercadopago.com`) —
   o número nunca passa pelo nosso JavaScript nem pelo servidor. Digite o
   cartão (a) e envie.
2. Observe: a cobrança nasce com o pedido (fase 1) e a conversa com o provedor
   acontece **depois** do commit (fase 2, `chargeReservedCard`); resposta
   `approved` → `PAID` com `cardBrand`, `cardLast4`, `authorizationCode`,
   `threeDSStatus`; a tela do cliente mostra o selo **"Pagamento aprovado"**;
   o pedido chega à caixa com **"Cartão — já pago no link"**; após o aceite,
   `SETTLED`.
3. Fatura do cartão: o descritor sai com o nome da loja (`statement_descriptor`).
4. `outcome: "paid"`; `threeDSStatus` como veio.

**Reprova a prova:** os três campos ficam na tela e não aceitam tecla (CSP
barrando o provedor — foi exatamente o defeito de agosto; o gate
`check-menu-browser-quality --include-conditional-online-payment` mede isso no
CI, mas a prova ao vivo mede a CSP **servida**).

### 3.6 `card-challenge-3ds` — o banco pede confirmação

1. Novo pedido com o cartão (b).
2. Observe: em vez de aprovado, a tela mostra **"Seu banco pediu uma
   confirmação"** e o botão **"Confirmar com o banco"** (o pedido carrega
   `cardChallenge.url`; o botão abre `3ds.html` da própria loja numa nova
   aba, que leva à página do emissor). Conclua o desafio no banco.
3. A tela **se atualiza sozinha** quando o pagamento entra
   ("…ela se atualiza sozinha quando o pagamento entrar."): selo "Pagamento
   aprovado"; cobrança `PAID` → `SETTLED` após o aceite; `threeDSStatus`
   preenchido.
4. `outcome: "paid-after-challenge"`.

Se o emissor **não** pedir o desafio (é decisão dele e do antifraude), tente
outro cartão/emissor. Sem um desafio real este caso não existe e o pack não
valida — melhor uma prova incompleta e honesta do que um caso inventado.

### 3.7 `card-recusa` — recusa clara, nada cobrado

1. Novo pedido com o cartão (c).
2. Observe: a tela diz **"O pagamento não foi aprovado."** e **"Nada foi
   cobrado. Confira os dados, tente outro cartão ou escolha outra forma de
   pagamento."** — sem dizer o motivo (deliberado). A cobrança fica `FAILED`
   com o marcador da recusa em `settleError` e a categoria do classificador
   (`INSUFFICIENT_FUNDS`, `CARD_DATA`, `AUTHENTICATION`, `ANTIFRAUD`,
   `CALL_ISSUER`, `GENERIC`). O pedido **não** chega à cozinha.
3. Na Atividade do provedor o pagamento aparece **rejeitado** com um id — se
   aparecer, registre-o em `providerPaymentId` (opcional aqui).
4. `outcome: "declined"`, `declineCategory` conforme o `settleError`.

### 3.8 `card-refund` — estorno do cartão

Igual a 3.4 sobre a cobrança de 3.5 **ou** de 3.6 (o pack exige que seja uma
das duas). O estorno integrado usa `POST /v1/payments/{id}/refunds` do
provedor, o mesmo para todos os trilhos. A tela do cliente diz **"O pagamento
foi devolvido pela mesma forma que você pagou."**; a fatura recebe o crédito no
prazo do emissor (não espere pelo banco para fechar o caso — o
`providerRefundId` e o `SUCCEEDED` são a prova). `outcome: "refunded"`.

### 3.9 `point-pagamento` — intenção na maquininha e pagamento

Pré-requisito: **Configurações → Maquininha da filial** com o aparelho
descoberto, pareado (com um rótulo) e **ativo** — o pareamento coloca a Point em
modo PDV (`enableRemoteOrders`). `GET /payments/terminals` mostra a linha ativa;
anote `publicId` (`terminalPublicId`).

1. No app do garçom, numa mesa com conta solicitada:
   `/waiter/tables/<mesa>/checkout` → **"Cobrar na maquininha"** → "Como o
   cliente vai pagar" (débito ou crédito; parcelas só no crédito) → o painel
   diz **"Mandando para a maquininha…"** e depois **"Peça para o cliente
   encostar o cartão"**. É `POST /payments/bills/:billId/terminal-charges`:
   cobrança `PENDING` com `terminalIntentId` e `expiresAt` de 5 min.
2. Passe o cartão na Point. O app consulta
   `POST /payments/charges/:id/terminal/refresh` → `state` percorre
   `OPEN` → `ON_TERMINAL`/`PROCESSING` → **`FINISHED`**; com `paymentId` do
   provedor a cobrança ganha `providerChargeId`, `cardBrand`, `cardLast4`,
   `authorizationCode` e liquida (`PAID` → `SETTLED`, lançamento na conta como
   crédito/débito na maquininha).
3. Comprovante: foto da maquininha (`terminal-photo`) e a conta no painel.
   `outcome: "paid"`; `providerIntentId` = `terminalIntentId`;
   `providerPaymentId` = o `paymentId` da intenção.

### 3.10 `point-cancelamento` — intenção cancelada antes do cartão

1. Nova cobrança na maquininha (outra mesa/conta); **não** passe o cartão.
2. No app, **cancelar** (`POST /payments/charges/:id/terminal/cancel`). O
   veredito vem tipado: `CANCELED` (a cobrança vira `CANCELLED`),
   `ALREADY_PAID` (o cliente já tinha passado — a cobrança liquida) ou
   `UNKNOWN` (o provedor não respondeu; a conta **não** é reaberta por conta
   própria — consulte de novo).
3. Observe: a Point volta à tela inicial; a conta continua aberta;
   `GET /payments/charges/:id` → `CANCELLED`, sem `providerChargeId`.
4. `outcome: "cancelled"`; `providerIntentId` da intenção cancelada
   (diferente da de 3.9); **sem** `providerPaymentId`.

### 3.11 `reconcile-preso` — dinheiro preso avisa, e alguém resolve

O caso "o provedor confirmou e o razão recusou" (`SETTLE_BLOCKED`, "Pago e não
registrado"), produzido de propósito:

1. Numa conta solicitada, gere um Pix integrado (**"Pix integrado (QR)"** no
   detalhe da conta = `POST /payments/bills/:billId/pix-charges`). **Não** pague
   ainda.
2. Receba a **mesma conta em dinheiro** e feche-a. A conta deixa de aceitar
   pagamento ("Conta já fechada").
3. Agora pague o QR pelo app do banco (o QR continua válido no provedor).
4. Observe: webhook → provedor `approved` → cobrança `PAID` → o registro na
   conta é **recusado** → `settleError` gravado
   (`pix_charge_paid_unsettled` no log) → alerta **crítico**
   `PAYMENT_CHARGE_STUCK` na Central de alertas (`/app/alerts`), com link para
   **Extrato do gateway → Dinheiro preso → "Pago e não registrado"** e o motivo
   na linha. A varredura (`reconcile`) lista o caso em vez de escondê-lo.
5. Resolva: **estorne** a cobrança (é dinheiro pago duas vezes) — `POST
   /payments/charges/:id/refund` aceita cobrança `PAID`. Quando a devolução
   conclui (`SUCCEEDED`/`REFUNDED`), a linha sai de "Dinheiro preso" e o alerta
   pode ser encerrado.
6. `outcome: "stuck-resolved"`, `attentionKind: "SETTLE_BLOCKED"`,
   `alertType: "PAYMENT_CHARGE_STUCK"`; comprovantes: a tela de dinheiro preso
   e o trecho de log.

### 3.12 `dlq-controlada` — a devolução morre e um humano a traz de volta

Este caso **derruba o vínculo da filial por alguns minutos**: durante a janela
o Pix online não é oferecido no link (a loja segue vendendo pelas outras
formas) e cobranças novas não nascem. Faça fora do horário de movimento, com
o dono presente.

1. Tenha uma cobrança `SETTLED` de valor mínimo (um Pix como em 3.1, já
   aceito).
2. **Desfaça o vínculo**: Conta que recebe → **"Desvincular"** (motivo
   opcional; `POST /payments/accounts/mercadopago/unlink`; step-up). A conta vai
   a `REVOKED` e a tela passa a "Vínculo revogado".
3. Peça o estorno da cobrança (3.4). O worker não consegue resolver o provedor
   da filial (`REFUND_PROVIDER_UNSUPPORTED`) e **retenta**: `RETRYING`, oito
   tentativas com backoff (~8,5 min), depois **`DEAD_LETTER`** com
   `deadLetteredAt` e o alerta crítico **`PAYMENT_REFUND_DEAD_LETTER`**.
4. Observe na Central de alertas o cartão **"O que você pode fazer"** com
   "A devolução automática tentou várias vezes e parou…", as tentativas e as
   duas saídas: **"Tentar devolver de novo"** e **"Encerrar sem devolver"**. Em
   Dinheiro preso, a linha aparece como "Devolução que não voltou" (`Morta`).
5. **Refaça o vínculo com a MESMA conta** do Mercado Pago (Conta que recebe →
   **"Vincular conta do Mercado Pago"** → autorizar no provedor → callback).
   Confira `linked: true` e `cardReady: true` de novo.
6. **"Tentar devolver de novo"** com o motivo (mínimo de 8 letras). É `POST
   /payments/refund-intents/:id/redrive` `{ "confirmation":
   "REDRIVE:REFUND:<id>", "reason": "…" }` — a confirmação é derivada do id,
   o `auditLog` é gravado antes da mutação, `attempts` volta a zero. O worker
   devolve: `SUCCEEDED`/`REFUNDED`.
7. `outcome: "dead-letter-redriven"`; `refundIntentId`; `alertType:
   "PAYMENT_REFUND_DEAD_LETTER"`; `notes` com uma linha dizendo como a DLQ foi
   induzida.

A outra saída, **"Encerrar sem devolver"** (`…/close` com `closeReason:
"SEM_CAPTURA"`, `outcome: "dead-letter-closed"`), é para o caso em que a
cobrança **nunca** foi capturada — não é o deste roteiro, mas o pack a aceita
se for o que aconteceu de verdade.

---


### 3.13 `disputa-real` — o cliente contesta no banco, e a loja responde

A disputa é a única coisa neste roteiro que **o cliente faz sem a loja**, e por
isso é o caso mais difícil de provocar de propósito. Use uma cobrança de
cartão já paga (3.5 ou 3.6) que **não** tenha sido usada no estorno de 3.8 —
uma cobrança não é devolvida e disputada ao mesmo tempo.

1. Peça ao portador do cartão de teste que abra uma **contestação** no banco
   emissor (ou, em sandbox, dispare o aviso `in_mediation` do provedor).
2. O webhook chega: a cobrança vai a **`DISPUTED`**, o razão fica intocado, e o
   alerta **`PAYMENT_CHARGE_DISPUTED`** acende. A tela do gateway lista a
   cobrança em "Atenção" com a classe `DISPUTE`, distinguindo "disputa aberta"
   de "dinheiro já saiu".
3. Responda à mediação no painel do provedor dentro do prazo. Dois desfechos,
   e o pack aceita qualquer um dos dois:
   - **`dispute-won`** — o provedor devolve `approved`: a cobrança volta a
     `SETTLED` e o alerta se resolve sozinho;
   - **`charged-back`** — o provedor confirma o chargeback: `CHARGED_BACK`,
     estorno **forçado** no razão nomeando a disputa, alerta permanece até um
     humano fechar.
4. Registre `attentionKind: "DISPUTE"`, `alertType: "PAYMENT_CHARGE_DISPUTED"`
   e o `providerPaymentId` da mesma cobrança do caso de origem.

O que este caso **não** prova: o prazo real de resposta do emissor e o valor
que ele efetivamente retira — os dois só existem com disputa de conta real, e
é por isso que o pack exige o comprovante do provedor, não só o da loja.

## 4. O que fica fora desta prova (e por quê)

- **Chargeback/disputa**: ~~o código de hoje só reconhece `charged_back` na
  consulta do provedor como "estornado" (`mercadopago.client.ts`); não há
  estado, alerta, tela nem runbook de disputa~~ — **desatualizado desde
  02/09/2026.** Os quatro passaram a existir e este parágrafo não acompanhou:

  | o que este texto negava | onde está hoje |
  |---|---|
  | estado | `DISPUTED` em `PaymentChargeStatus` (`public-order-inbox.service.ts:1474`), e as guardas de cobrança viva já o consideram (`bills.service.ts:1020` e `:1581`) |
  | alerta | `PAYMENT_CHARGE_DISPUTED` (`operational-alerts/alert.constants.ts:123`), tratado em `operational-alerts.service.ts:434` e `:985` |
  | tela | roteamento em `apps/web/src/lib/stuck-charge-link.ts:32-42` e o texto do relatório do gateway em `i18n/locales/parts/pt-BR.reports.ts:428-444` — inclusive a distinção entre "disputa aberta" e "dinheiro já saiu" |
  | runbook | `docs/runbooks/chargeback.md` |

  **O que continua verdade e é o ponto que importa:** nada disso foi medido
  contra uma disputa real de conta real. Existir código, alerta e tela não é
  evidência de campo — e o pack de prova ao vivo segue sem o caso de
  chargeback, que é o que precisa entrar. A cobertura que faltava mudou de
  lugar: era ausência de implementação, hoje é ausência de prova.
- **Estorno parcial**: o piloto recusa ("somente estorno total").
- **Entrega paga** (`createForPaidDeliveryWithin`): o cancelamento de entrega
  com cobrança viva exige estorno — a regra existe, mas a prova de campo da
  entrega é da frente DL, não desta.

---

## 5. O arquivo `payments-live.json`

Schema estrito (versão 1): chave desconhecida em qualquer nível reprova.

```json
{
  "schemaVersion": 1,
  "candidateSha": "<40 hex do SHA publicado>",
  "branchId": "<Branch.id, uuid>",
  "tenantId": "<uuid, opcional>",
  "accountPublicId": "<PaymentProviderAccount.publicId, uuid, opcional>",
  "environment": "production",
  "executedAt": "2026-09-05T21:40:00.000Z",
  "notes": "<até 600 caracteres, opcional>",
  "cases": [
    {
      "id": "pix-minimo",
      "rail": "pix",
      "outcome": "settled",
      "amountCents": 100,
      "internalChargeId": "<PaymentCharge.id, uuid>",
      "providerPaymentId": "<id numérico do Mercado Pago>",
      "publicOrderTicketId": "<uuid, opcional>",
      "webhookRequestId": "<x-request-id, uuid, opcional>",
      "startedAt": "2026-09-05T18:01:00.000Z",
      "finishedAt": "2026-09-05T18:03:20.000Z",
      "receipts": [
        { "kind": "webhook-delivery", "sha256": "<64 hex>", "label": "webhook 200 no painel do provedor" },
        { "kind": "storefront-screenshot", "sha256": "<64 hex>" }
      ]
    }
  ]
}
```

Campos por caso: `id`, `rail` (`pix|card|point`), `outcome`, `amountCents`,
`internalChargeId`, `startedAt`, `finishedAt`, `receipts[]` (obrigatórios);
`providerPaymentId`, `providerIntentId`, `providerRefundId`, `refundIntentId`,
`refundedCents`, `terminalPublicId`, `publicOrderTicketId`, `billId`,
`webhookRequestId`, `attentionKind`, `alertType`, `declineCategory`,
`threeDSStatus`, `notes` (conforme o caso). Tipos de comprovante:
`provider-screenshot`, `panel-screenshot`, `storefront-screenshot`,
`terminal-photo`, `api-response`, `log-excerpt`, `webhook-delivery`,
`bank-statement`.

| `id` | `rail` | `outcome` | exige |
| --- | --- | --- | --- |
| `pix-minimo` | pix | `settled` | `providerPaymentId`; comprovante `webhook-delivery` |
| `pix-replay` | pix | `replayed-idempotent` | mesma cobrança de `pix-minimo`; depois dele |
| `pix-reconcile` | pix | `reconciled` | mesma cobrança; depois de `pix-replay` |
| `pix-refund` | pix | `refunded` | mesma cobrança; `refundIntentId`, `providerRefundId`, `refundedCents` |
| `card-frictionless` | card | `paid` | `providerPaymentId` |
| `card-challenge-3ds` | card | `paid-after-challenge` | `providerPaymentId` |
| `card-recusa` | card | `declined` | `declineCategory` |
| `card-refund` | card | `refunded` | mesma cobrança de `card-frictionless` ou `card-challenge-3ds`; ids do estorno |
| `point-pagamento` | point | `paid` | `providerPaymentId`, `providerIntentId`, `terminalPublicId` |
| `point-cancelamento` | point | `cancelled` | `providerIntentId` (outra intenção), `terminalPublicId`; **sem** `providerPaymentId` |
| `reconcile-preso` | pix/card/point | `stuck-resolved` | `providerPaymentId`, `attentionKind`, `alertType: PAYMENT_CHARGE_STUCK` |
| `dlq-controlada` | pix/card | `dead-letter-redriven` ou `dead-letter-closed` | `refundIntentId`, `alertType: PAYMENT_REFUND_DEAD_LETTER` |
| `disputa-real` | card | `dispute-won` ou `charged-back` | mesma cobrança de `card-frictionless` ou `card-challenge-3ds` (a que não foi estornada); `attentionKind: DISPUTE`, `alertType: PAYMENT_CHARGE_DISPUTED` |

Regras cruzadas que o validador aplica: os quatro casos de Pix apontam para a
mesma cobrança e acontecem em ordem; `card-refund` estorna uma das duas
cobranças de cartão pagas; cada desfecho distinto tem a sua própria cobrança;
as duas intenções da Point são diferentes; `startedAt ≤ finishedAt ≤
executedAt`; `refundedCents ≤ amountCents`; comprovante sem repetição dentro
do caso.

### Validar

```
pnpm check:payment-live-evidence -- --file=docs/releases/evidence/payments-live-<data>.json --expect-sha=<SHA publicado> --expect-branch=<Branch.id>
```

Exit 0 com o resumo (`status: "accepted"`, SHA, filial, os doze
`id:outcome`) ou exit 1 com **todos** os problemas listados. O comando é
fail-closed: arquivo ausente, JSON com chave duplicada, caso faltando, id no
formato errado, segredo em qualquer string — tudo reprova.

### Guardar

1. Os comprovantes e o pack vão para o bucket de evidência do R2, no prefixo
   do SHA (o mesmo prefixo do gate GO: `go-promotion/<candidateSha>/`), como
   `payments-live.json` e os arquivos cujos `sha256` estão no pack.
2. A cópia sanitizada do pack (é a única forma que o validador aceita) é
   versionada em `docs/releases/evidence/payments-live-<data>.json`, junto com
   a saída do validador.
3. O veredito muda em `docs/program/current-state.md` só depois disso: Pix e
   cartão passam de "FUNCIONA · SEM PROVA AO VIVO" para **FUNCIONA**, citando o
   SHA e o pack.

---

## 6. Critério de aprovação

A prova está **aprovada** quando o validador aceita o pack contra o SHA
publicado e a filial da prova. Qualquer caso que não tenha acontecido como
descrito (o desafio 3DS que o emissor não pediu, a devolução que não voltou, o
webhook que chegou 401) é caso ausente, e caso ausente é prova incompleta — o
que se escreve no `current-state.md` é isso, com o que faltou, e não um
FUNCIONA parcial.

Se a produção mudar de SHA no meio: recomece. Se um caso reprovar por defeito
do produto: o defeito vira issue com o `internalChargeId` e o
`providerPaymentId` (nunca o segredo), a correção vira PR com teste que falha
no código atual, e a prova recomeça no SHA corrigido.
