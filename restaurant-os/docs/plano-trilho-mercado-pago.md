# Trilho de pagamento no Mercado Pago — o que foi feito e o que falta

> Documento de passagem, escrito em 26/08/2026. Serve para continuar o trabalho
> numa sessão sem contexto nenhum. Todo número aqui foi **medido por execução**
> contra as contas e o banco de produção; nada veio de documentação, e onde vier
> está dito.

---

## 1. Estado agora

`main` em **`f4875ba0`**. Fleet convergida, API servindo o código novo:

| verificação | resultado |
|---|---|
| commit servido pela API | `f4875ba0d63f` |
| `/api/health/live` · `/api/health/ready` | 200 · 200 |
| `/api/payments/accounts/mercadopago/callback` | **302** (era 404) |
| `POST /api/payments/webhooks/mercadopago` | **401** — vivo, recusando sem assinatura |
| api, worker, worker-analytics, worker-outbound, kafka-consumer | `SUCCESS` |
| web, menu | `SKIPPED` no SHA final, `SUCCESS` em `70938831` — a última correção não tocou front |

**O Pix ainda não cobra ninguém**, e é de propósito:

```
PUBLIC_PIX_ONLINE = false                          # chave-mestra desligada
publicOrderOnlinePixMode = DISABLED (13 de 13)     # e por filial também
PaymentProviderAccount = 0 linhas                  # nenhuma filial vinculou conta
```

As 5 migrações aplicaram em produção. O schema está pronto; falta ligar.

---

## 2. O defeito que originou tudo

`pagseguro.client.ts` lia `PAGSEGURO_TOKEN` do ambiente, e `tenantId` **não
aparecia nele uma só vez**. Toda cobrança Pix de toda filial de todo cliente
creditaria a mesma conta bancária — a do dono do MaWall.

O que torna esse defeito perigoso não é o tamanho: é a **ausência de sintoma**.
O QR nasce, o cliente paga, a comanda fecha, nenhum teste falha, nada fica
vermelho no painel. Só o extrato bancário conta, meses depois.

---

## 3. As decisões, e as medições que as sustentam

### Provedor: Mercado Pago, em tudo

Medido em 25/08/2026 contra as contas reais de produção:

| pergunta | PagBank | Asaas | **Mercado Pago** |
|---|---|---|---|
| API de produção aceita o token | `403 ACCESS_DENIED` | `200` | **`200`** |
| Gera QR Pix hoje | não | sim | **`201`, copia-e-cola de 152 chars** |
| Boleto por API | — | sim | **`201`, linha digitável** |
| Homologação para começar | 4 dias úteis, **por serviço** | não precisa | **não precisa** |
| Dinheiro cai na conta de quem | **do dono, para todo restaurante** | do dono | **do restaurante** |
| Assinatura recorrente por Pix | — | `200 ACTIVE` | **`400`** — só cartão em arquivo |
| Devolve taxa, líquido e data de repasse | **não** | — | **sim** |
| Nota de qualidade da integração | — | — | **75/100, aprovada** |

**O canário que fechou a decisão:** R$ 0,01 pago do **Banco do Brasil** liquidou
`approved/accredited`, valor integral, `money_release_date` no mesmo segundo da
aprovação. Isso refuta por execução a linha da documentação do split — *"não são
permitidas transferências de instituições financeiras externas"* — para este
caminho. A **taxa não foi medida** (0,99% de um centavo arredonda para zero).

**A última linha da tabela vale mais do que parece.** `PaymentCharge.feeCents` e
`settlementDate` vivem nulos desde sempre, e o próprio schema declara que isso
*"torna impossível FECHAR O MÊS"*. O Mercado Pago manda os dois na consulta do
pagamento — a conciliação D+1 que travava PX-01/PX-02 deixou de ser impossível
por ausência de dado.

### Mensalidade: cartão principal, com Pix e boleto

Decisão do dono, revisada duas vezes em 25/08. A versão final é **cartão
principalmente, Pix e boleto disponíveis, qualquer cartão de crédito (não só
empresarial)**.

Isso obrigou a porta de cobrança a ganhar um terceiro desfecho — ver §5.

### Nota fiscal: depois

Decisão do dono: só depois que o pagamento inteiro funcionar. O repositório tem
**zero** emissor: `NuvemFiscalAdapter` está em `SHADOW_READ_ONLY`, o único
`FiscalEmitter` registrado é o `DisabledFiscalEmitter` que lança, e não há uma
ocorrência de "NFS-e" ou "ISSQN" em código, schema ou docs. É construção em
qualquer cenário, e é a onda **W5**.

Uma correção conceitual que importa: **nota fiscal não depende da forma de
pagamento.** O que dispara a nota é a *venda*, não o pagamento.

---

## 4. O que foi construído

14 commits, **65 arquivos, 5.925 linhas**. `5d957b55` → `f4875ba0`.

| commit | o que fecha |
|---|---|
| `316a8de8` `e947008b` | A régua de inadimplência e os seis caminhos que a inverteriam |
| `d5ecc202` | Porta, adapter do MP, `PaymentProviderAccount`, webhook assinado |
| `b5f4c032` | OAuth de um clique, com o `state` que impede o sequestro de filial |
| `a845d01d` | As duas redes de segurança que faltavam |
| `b8909cce` | A emissão passa a sair da conta da filial |
| `7b4ac69c` | As duas etapas do gate que a tabela nova reprovou |
| `1c18c621` | O relógio da régua, que não existia |
| `2033da54` | A porta aprende a dizer "esperando" |
| `684c1a5b` | O estorno do Mercado Pago |
| `ea216c84` | O transporte HTTP que derrubou cinco serviços no boot |

### Arquivos-chave

```
services/api/src/payments/
  pix-online-provider.port.ts        a porta; SEM fallback, por construção
  mercadopago.client.ts              adapter Pix; NÃO tem ConfigService
  mercadopago-provider.registry.ts   resolve credencial POR FILIAL
  mercadopago-oauth.service.ts       vínculo de um clique
  mercadopago-oauth-state.ts         o state assinado
  mercadopago-webhook-authenticity.ts   HMAC fail-closed, sem válvula de escape
  refund-intent.service.ts           estorno, agora com caminho do MP

services/api/src/commercial/
  billing-charge.port.ts             AWAITING_PAYMENT + BillingChargeArtifact
  subscription-lifecycle.service.ts  a régua + trava anti-reemissão
  subscription-lifecycle.monitor.ts  o relógio

services/api/src/integrations/
  http-transport.module.ts           extraído para quebrar o ciclo de DI

services/api/src/grafo-de-injecao.spec.ts   compila o Nest de verdade
```

### Migrações aplicadas em produção

```
20260825120000_regua_de_inadimplencia_limited_e_agendada
20260825120100_regua_de_inadimplencia_invariantes
20260825140000_conta_que_recebe_por_filial          (PaymentCharge.accountRef)
20260825140100_conta_de_recebimento_por_filial      (PaymentProviderAccount)
20260825170000_cobranca_esperando_o_pagador         (cobrança em voo na fatura)
```

---

## 5. Os defeitos encontrados — a parte mais útil deste documento

Todos foram achados **caçando**, não por teste falhando. Todos tinham gate verde
em cima.

### O gatilho de 180 dias

`IntegrationConnection` tem um gatilho (`advance_integration_connection_revisions`)
que rebaixa a conexão para `DRAFT` a cada troca de `secretRef`. Correto para
sincronizar pedidos; fatal para credencial que gira sozinha.

O token do OAuth vence em 180 dias. A renovação gravaria em `secretRef`, o
gatilho rebaixaria a linha, e o Pix da filial pararia **meio ano depois do
vínculo** com a mensagem *"esta filial nunca vinculou uma conta"* — o oposto da
verdade.

**Solução:** tabela própria `PaymentProviderAccount`, sem cursores, sem execuções,
sem gatilho.

### As duas redes de segurança, ausentes ao mesmo tempo

Uma cobrança paga chega ao razão por dois caminhos independentes: o webhook
(rápido) e a varredura de stuck-paid (lenta, não depende de aviso). O desenho
aceita que **um** falhe.

1. `reconcileStuckCharges` abria com `if (!this.pagseguro.enabled()) return` e
   filtrava `provider: 'pagseguro'`. Sem token do PagBank — que é o destino — a
   varredura inteira virava no-op, devolvendo zeros indistinguíveis de "varri e
   não achei nada".
2. `settleFromWebhook` engolia a falha num `logger.warn` e o controller respondia
   `200`. Para o provedor isso é "entregue": ele risca a notificação e não
   reenvia.

Juntos: cliente paga, aviso chega, liquidação falha por um soluço de banco, e
não sobra ninguém para tentar de novo.

### As buscas que criariam cobrança dupla

Três `findFirst` de "cobrança ativa deste alvo" filtravam `provider: 'pagseguro'`.
Uma cobrança viva do Mercado Pago ficaria **invisível**, o sistema concluiria que
não há nenhuma, e criaria outra. O cliente veria **dois QR válidos para a mesma
conta**.

A identidade de "cobrança ativa" é o alvo mais o status. Quem emitiu não entra
nela.

### O dinheiro sem caminho de volta

Cinco pontos bloqueavam o estorno de uma cobrança do Mercado Pago. O pior beco:
cancelar entrega paga não encontrava a cobrança (SQL com provider cravado), caía
em `DELIVERY_CANCEL_REQUIRES_REFUND` e mandava estornar pelo caixa — onde outra
trava recusava. O operador ficava **sem nenhuma saída**.

E um quinto que não dizia nada: `providerEnabled()` perguntava só ao PagBank, e o
worker inteiro morria **em silêncio** sem o token dele.

### A mentira no razão

A nota de liquidação gravava `"Pix integrado PagSeguro"` em **toda** linha,
inclusive nas do Mercado Pago. Não quebra nada, não aparece em teste, e custa uma
tarde de quem tentar casar a nota com o extrato.

### O `tick()` órfão

`SubscriptionLifecycleService.tick()` não era chamado por nenhum agendador. A
régua inteira era código correto que **nunca acontecia**. Medido em produção:
15 assinaturas, **zero faturas, zero pagamentos** — nunca se cobrou ninguém.

O mesmo padrão existe em `RetentionService` (LGPD), que também está órfão.

### O que derrubou cinco serviços

`PaymentsModule` ganhou providers que injetam `INTEGRATION_HTTP_TRANSPORT`, mas
importava só `[AuthModule, BillsModule]`. O Nest falha ao montar o grafo **antes
de existir logger** — `node dist/main` saiu com código 1, mudo, em cinco serviços.

**5.334 testes verdes não pegaram, e o gate fechou 39/39 sobre o defeito.** Motivo
estrutural: todo spec constrói os serviços à mão com `new`, o que pula a pergunta
"o container consegue montar isto?". Até os specs que leem o `AppModule` liam
*metadado*.

`grafo-de-injecao.spec.ts` fecha isso e vale para qualquer módulo daqui em diante.

---

## 6. O que falta

### Código — 6 blocos

| # | bloco | tamanho | observação |
|---|---|---|---|
| 1 | **Tela do vínculo** | pequeno | `grep mercadopago apps/web/src` = zero. O servidor está pronto, o botão não existe. **Caminho crítico** |
| 2 | **Cartão no navegador** (MercadoPago.js V2 + Secure Fields) | médio | Destrava PDV e garçom juntos. É o que mantém o PAN fora do servidor (PCI). Hoje o cartão usa cifra do PagBank em 12 referências, 5 arquivos |
| 3 | **Pix no garçom** + **link público só online** | pequeno | Garçom só tem `PIX_EXTERNAL` (anotar Pix que aconteceu fora). Backend já serve |
| 4 | **Adapter da mensalidade** | grande | Cartão via `/preapproval`, Pix/boleto avulso. Mais tabela tenant→cliente MP, webhook assinado da assinatura, reconciliador |
| 5 | **LGPD** | médio | Zero rotas de direitos; `RetentionService` órfão; IPs em claro. Trava `ONB-SELF-001` |
| 6 | **Maquininha Point** | hardware | `BLOCKED_HARDWARE` no cartório. Única peça com parede física |

### Do dono — 4 itens

1. **Autorizar o vínculo OAuth uma vez por filial** — depende do bloco 1.
2. **Virar 4 chaves** quando o resto estiver de pé: `PUBLIC_STORE_ENABLED`,
   `PUBLIC_STOREFRONT`, `PUBLIC_PIX_ONLINE`, `PIX_CHARGE_RECONCILER_ENABLED`.
   `PUBLIC_PIX_ONLINE` só resolve `true` com storefront ligado — duas chaves em
   série.
3. **A maquininha Point** — o aparelho.
4. **Conferir a conciliação D+1** depois da primeira cobrança real, centavo a
   centavo. É critério de reversão escrito antes.

As 5 variáveis do Mercado Pago **já estão no Railway** (feito em 26/08).

### Estado do W1 (12 capabilities)

| capability | estado | trava |
|---|---|---|
| MAIL-001 | `PRODUCTION_PROVEN` | — |
| INT-KERNEL, SEC-VAULT, QA-PROVIDER, OFF-SYNC, INT-CURSOR, INT-PROVIDER-MANIFEST | `CI_PROVEN` | precisam de **re-lavra** no SHA novo |
| ONB-ASSISTED-001 | `LOCALLY_PROVEN` | restaurante parceiro (do dono) |
| PAY-PIX-PILOT-001 | `UNPROVEN` | falta **uma cobrança real em produção** |
| BILL-SAAS-001 | `UNPROVEN` | bloco 4 |
| ONB-SELF-001 | `UNPROVEN` | blocos 4 e 5 |
| EDGE-PRINT-FOUNDATION-001 | `UNPROVEN` | impressora — **fora de escopo por decisão do dono** |

O W1 **não é, na maior parte, sobre pagamento**. Pagamento é a parte mais perto
de pronta.

---

## 7. Armadilhas deste repositório

Custaram tempo hoje. Leia antes de mexer.

- **CRLF.** A cópia de trabalho é CRLF, o repositório guarda LF. Regex ancorado
  em `\n` falha localmente e passa no CI. Já reprovou o gate dizendo que um tipo
  "não existia" quando ele existia.
- **O shell come aspas e crases.** `node -e` inline com crases dentro de template
  literal produz comentário com buraco no meio, e já quebrou um `Prisma.sql`.
  **Escreva scripts em arquivo.**
- **Quebra que não aplica.** Ao verificar uma prova vermelha, confira que a
  quebra *entrou*. Uma tentativa hoje errou a indentação por dois espaços, os
  testes seguiram verdes, e isso quase virou "prova verificada".
- **`git add -A` com agente de escrita vivo** já commitou a quebra deliberada de
  um refutador. Adicione por caminho explícito.
- **Worktree** nasce sem `node_modules`; junction faz o `pnpm` de dentro apagar o
  install real. Rode os gates no checkout principal.
- **Schema e migrações têm um dono por vez.** Duas migrações em paralelo colidem
  no timestamp e produzem drift que o gate não pega — só o `migrate deploy`.
- **Suítes de integração pulam em silêncio** sem `TEST_DATABASE_URL` apontando
  para um banco descartável `mawall_test_<run-id>`.

### Catracas que qualquer mudança nova vai encontrar

```
services/api/src/auth/route-authentication-contract.spec.ts       rota pública precisa de motivo ≥40 chars
services/api/src/domain-events/http-idempotency-route-inventory.spec.ts   inventário fixado com sha256
services/api/prisma/tenant-isolation.contract.json                modelo novo precisa de classificação
scripts/check-tenant-query-scoping.mjs                            baseline não pode subir
scripts/check-i18n-adoption.mjs                                   comentário no front NÃO leva acento
```

---

## 8. Receitas

```bash
# Node exato que o gate exige (v22.23.1) precisa estar primeiro no PATH
pnpm gate:local            # 39 etapas, ~8 min

# API sem as suítes que exigem Postgres descartável
cd services/api && pnpm exec jest --testPathIgnorePatterns "integration.spec"

# O grafo de injeção (pega falha de boot que o gate não pega)
cd services/api && pnpm exec jest --testPathPatterns "grafo-de-injecao"
```

Ferramentas de diagnóstico ficaram no scratchpad da sessão (`estado-da-frota.mjs`,
`converge-fleet.mjs`, `porque-falhou.mjs`, sondas do Mercado Pago e do Asaas).
Nenhuma imprime segredo.

---

## 9. Segurança — regra permanente

`Access Token`, `Client Secret` e `Assinatura secreta` **nunca** em print, nunca
em chat. Só do painel direto para arquivo local. `Client ID`, `Public Key` e
chave Pix podem circular.

Isso já foi violado uma vez nesta sessão (a assinatura do webhook apareceu num
print) e a chave foi rotacionada.
