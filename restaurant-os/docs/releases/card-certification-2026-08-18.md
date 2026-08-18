# CARD-01 — Auditoria do cartão online no link público (2026-08-18)

Escopo: a parede `PUBLIC_CARD_ONLINE: 'BLK_CARD_001_NOT_APPROVED'` em
`config/release-capabilities.ts:122`. Aceite: `BLK-CARD-001`
(`docs/program/blockers.md:168`), cuja **evidência que fecha** tem seis itens
nomeados: *auth, capture, 3DS, refund, chargeback e settlement **homologados***.

**Resultado: ZERO dos seis itens está fechado, e isso não é uma falha desta
entrega — é o que o bloqueio diz.** `BLK-CARD-001` é
`BLOCKED_EXTERNAL_CONTRACT` com dono Owner/Payments/Legal: aprovar provedor e
modelo, KYC, 3DS, antifraude e escopo PCI é **decisão humana**, e a palavra
"homologados" nos seis itens exige credencial real contra o ambiente do PagBank.
Nenhum teste escrito neste repositório fecha um item de homologação.

O que esta entrega faz é exatamente o **"trabalho independente"** que o próprio
registro do bloqueio autoriza — *adapter token-only e fake* — e mais a costura
que o torna alcançável no dia em que a decisão for tomada: rota, política por
filial, painel do dono, separação do dinheiro e as travas que impedem o cartão
de nascer ligado por acidente.

**A capability continua DESLIGADA e continua bloqueada em produção.** Este
documento não a remove e não pede que ela seja removida.

Caminhos relativos a `services/api/src` salvo indicação.

## O que está provado (e o que cada prova vale)

Cada linha abaixo é um teste que roda hoje, sem credencial, contra o transporte
fake. Elas provam o **nosso** lado do contrato — nunca o do provedor.

### 1. O PAN não toca este servidor — a propriedade que mantém a empresa fora do PCI-DSS

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| O DTO público aceita blob, parcelas e id de 3DS — e nada mais | `public-store/dto/create-public-order.dto.ts:83` |
| O blob NÃO entra na identidade do pedido, ou seja, não é persistido no journal | `public-store/cartao-online-no-link.spec.ts:200`; a remoção: `public-store/public-order.service.ts:340` |
| Dois envios com cartões diferentes são o MESMO pedido (blob de uso único não muda a identidade) | `public-store/cartao-online-no-link.spec.ts:208` |
| Nenhuma coluna de `PaymentCharge` pode conter número, validade ou CVV | `public-store/cartao-online-no-link.spec.ts:221` (varredura no schema) |
| `cardLast4` tem CHECK no banco exigindo exatamente 4 dígitos | `prisma/migrations/20260818020000_cartao_online_no_link/migration.sql` |
| Número de cartão em qualquer campo de texto é recusado ANTES de sair do processo | `payments/pagseguro-card.contract.spec.ts:361`, `:382`, `:434` |
| PAN vazado PELO provedor não atravessa para nada nosso | `payments/pagseguro-card.contract.spec.ts:409` |
| Nenhum texto mostrado ao cliente carrega dado do portador | `payments/pagseguro-card.contract.spec.ts:489` |
| No navegador, o pacote que sai tem exatamente três campos | `apps/menu/src/state/card-tokenization.test.ts:64`; os cinco campos do portador entram na cifra: `:95` |

### 2. Duas fases — banco primeiro, provedor DEPOIS do commit

A mesma separação que `payments.controller.ts` adotou para o Pix do PDV, e pelo
mesmo motivo: uma ida à rede com transação aberta segura a conexão do Postgres e
a trava da linha pelo tempo do timeout do PSP — e o sintoma só aparece sob carga.

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| A fase 2 RECUSA partir de dentro de uma transação (assertiva, não comentário) | `payments/card-charge-lifecycle.spec.ts:132`; a guarda: `payments/payment-charges.service.ts:697` |
| A cobrança é reservada na MESMA unidade de trabalho do ticket | `public-store/public-order.service.ts:1103`; o produtor: `payments/payment-charges.service.ts:527` |
| A chave de idempotência do provedor é o id da própria cobrança | `payments/card-charge-lifecycle.spec.ts:141` |
| O fio entre as duas fases sobrevive ao replay idempotente | `public-store/cartao-online-no-link.spec.ts:279` |
| Uma cobrança viva por ticket; Pix vivo impede cobrar cartão por cima | `payments/payment-charges.service.ts:596` |

### 3. As três saídas da cobrança, e nenhuma delas mente

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| PAGO grava retrato do cartão e líquido SÓ com a taxa que o provedor mandou | `payments/card-charge-lifecycle.spec.ts:157` |
| RECUSADO é FATO gravado (`FAILED` + retrato), nunca exceção | `payments/card-charge-lifecycle.spec.ts:175`; no cliente: `payments/pagseguro-card.contract.spec.ts:520` |
| RECUSADO devolve 402 e recusa o ticket no mesmo gesto | `public-store/cartao-online-no-link.spec.ts:317` |
| DESCONHECIDO (provedor fora do ar) fica PENDING e não afirma nada | `payments/card-charge-lifecycle.spec.ts:200`; no orquestrador: `public-store/cartao-online-no-link.spec.ts:343` |
| Autorizado-sem-captura também é desconhecido, mas guarda o id para conciliar | `payments/card-charge-lifecycle.spec.ts:207` |
| Cobrança já paga ou já recusada não volta ao provedor | `payments/card-charge-lifecycle.spec.ts:227` e `:236` |
| O cliente lê SEMPRE uma constante nossa — nunca o texto do provedor, nunca a palavra "fraude" | `payments/pagseguro-card.contract.spec.ts:552`, `:575` |

### 4. O dinheiro entra no lugar certo do razão

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| Cartão liquida como `PaymentMethod.CARD_ONLINE`, e NUNCA como `PIX_ONLINE` | `payments/card-charge-lifecycle.spec.ts:254`; a escolha pelo trilho: `payments/payment-charges.service.ts:1221` |
| A nota do razão diz cartão, para o extrato do provedor bater | `payments/card-charge-lifecycle.spec.ts:273` |
| `CARD_ONLINE` fica FORA de `reconciliationMethods` (o dinheiro está no gateway) | `cash-registers/cash-registers.service.ts:68` |
| A intenção `CARD_ONLINE` vira `null` no mapa "o que receber na porta" | `public-store/public-order-inbox.service.ts:107` |
| O aceite EXIGE cobrança de cartão paga antes de materializar comida | `public-store/cartao-online-no-link.spec.ts:491` e `:500`; a trava: `public-store/public-order-inbox.service.ts:733` |
| O aceite automático do cartão só acontece DEPOIS do `paid` | `public-store/cartao-online-no-link.spec.ts:291` |

### 5. Nasce desligado, em série

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| `PUBLIC_CARD_ONLINE=true` em produção resolve `false` e é reportado | `config/release-capabilities.spec.ts:253` |
| Capability fechada faz o payload público devolver `card: null` | `public-store/public-store.controller.contract.spec.ts:240`; a política: `public-store/online-card-policy.ts:86` |
| `resolvePaymentIntent` recusa `CARD_ONLINE` por padrão, mesmo com o enum existindo | `public-store/payment-intent.spec.ts:198` |
| Filial desligada não recebe nem a chave pública no payload | `public-store/cartao-online-no-link.spec.ts:138` |
| Sem chave pública o cartão não é oferecido (não há como cifrar) | `public-store/cartao-online-no-link.spec.ts:146` |
| 3DS exigido sem sessão falha FECHADO | `public-store/cartao-online-no-link.spec.ts:154` |
| Ausência de `PAGSEGURO_CARD_3DS` vale como `required`, nunca como `off` | `public-store/cartao-online-no-link.spec.ts:167` |
| Sem `PAGSEGURO_TOKEN` a loja NEM OFERECE (em vez de 503 no último toque) | `public-store/cartao-online-no-link.spec.ts:175`; e nada sai do cliente: `payments/pagseguro-card.contract.spec.ts:919` |
| O aceite recusa ticket de cartão com a capability fechada | `public-store/public-order-inbox.service.ts:724` |

### 6. A política é do dono, e o parcelamento é conferido no servidor

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| Interruptor e parcelamento no painel, seção Pagamento | `apps/web/src/components/settings/StorefrontPanel.tsx` (bloco `payment.card`) |
| i18n nos DOIS catálogos | `apps/web/src/i18n/locales/pt-BR.ts` e `en-US.ts` (`settings.storefront.payment.card.*`) |
| Escrita da política pela API do painel | `public-store/dto/update-storefront.dto.ts` (`acceptsOnlineCard`, `cardMaxInstallments`, `cardMinInstallmentCents`) |
| Teto e piso conferidos no SERVIDOR, não só na tela | `public-store/public-order.service.ts:1614` |
| Piso por parcela corta a lista também no navegador | `apps/menu/src/state/card-form.test.ts:236`; à vista nunca some: `:252` |

## O que CONTINUA bloqueado

Nada acima substitui a homologação. A lista, item a item do aceite de
`BLK-CARD-001`:

1. **auth — NÃO homologado.** O corpo que enviamos (`/orders` com
   `charges[].payment_method.card.encrypted`) está em forma *candidata*: os
   nomes dos campos, os status (`PAID`/`AUTHORIZED`/`DECLINED`/`IN_ANALYSIS`) e
   os códigos de recusa vieram da documentação, não de uma resposta real.
2. **capture — NÃO homologado.** `captureCharge` existe e valida por centavo,
   e **ninguém o chama**: esta frente captura na autorização (`capture: true`).
   Ver "Decisões que a homologação pode reverter", item 1.
3. **3DS — NÃO homologado, e falta uma peça nossa.** O navegador sabe autenticar
   (`apps/menu/src/state/card-tokenization.ts`, `authenticateThreeDS`), mas a
   **sessão 3DS** vem de um endpoint do provedor que este repositório não
   implementa — o contrato dele só é confirmado na homologação. Consequência
   direta e deliberada: com `PAGSEGURO_CARD_3DS=required` (o padrão) e sem
   sessão, a loja **não oferece cartão**. Só `PAGSEGURO_CARD_3DS=off`, que é uma
   declaração explícita para sandbox, torna o fluxo alcançável.
4. **refund — NÃO homologado.** O trilho existe e é o MESMO do Pix
   (`refundCardCharge` delega a `cancelWithRefundProof`), e a recusa/expiração
   do ticket já enfileira `RefundIntent`. Qual das duas semânticas de `cancel` o
   provedor usa de fato continua sem resposta.
5. **chargeback — NÃO existe.** Não há webhook de contestação, não há tela, não
   há prazo de defesa e não há campo além de `threeDSStatus` (que é a prova de
   quem responde pelo prejuízo). É trabalho inteiro, não pendência de ajuste.
6. **settlement — NÃO existe, pelo mesmo motivo do Pix.** Não há endpoint de
   extrato no cliente do PagBank, então não há o outro lado da conciliação: dá
   para afirmar o que registramos, não o que o gateway depositou. No cartão isso
   dói mais que no Pix — o crédito parcelado deposita **por parcela**, e
   `settlementDate` guarda no máximo o primeiro repasse.

## Decisões que a homologação pode reverter

Escritas aqui para não virarem surpresa:

1. **Captura na hora, e não autorização + captura no aceite.** Autorizar agora e
   capturar só quando a loja aceita é melhor para o dinheiro (recusa vira
   `void`, que devolve limite na hora e não custa MDR), e exige duas coisas que
   não existem: um passo de captura dentro do caminho do aceite e o contrato de
   `/capture` e `/cancel` confirmado. Capturar na hora reusa, byte a byte, o
   ciclo que o Pix já tem provado. `payments/payment-charges.service.ts:750`.
2. **Só crédito.** Débito online exige 3DS SEMPRE (o cliente do provedor recusa
   pré-flight sem ele) e depende da sessão que não temos.
3. **Nome do portador = nome do pedido.** O nome impresso no cartão entra na
   cifra dentro do navegador e não existe deste lado; o antifraude do provedor
   recebe o nome que o cliente digitou no checkout.
4. **Retentativa depois de resposta perdida não converge sozinha.** Se o POST
   morrer entre o commit do ticket e a resposta do provedor, a cobrança fica
   `PENDING` sem `providerChargeId` — e o adapter não tem consulta por
   `reference_id` para reencontrá-la. O que protege o dinheiro nesse estado é a
   trava do aceite (comida não sai) e a expiração da cobrança; o que falta é o
   endpoint de busca por referência, que só a homologação confirma.

## Catálogo

- `config/release-capabilities.ts`: `PUBLIC_CARD_ONLINE` **permanece** em
  `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` com `BLK_CARD_001_NOT_APPROVED`, e
  depende de `PUBLIC_STOREFRONT`.
- `config/env.schema.ts`: `PAGSEGURO_CARD_PUBLIC_KEY` (opcional; ausente =
  cartão desligado) e `PAGSEGURO_CARD_3DS` (`required` por padrão).
- `prisma/migrations/20260818050000_cartao_online_politica_e_trilho`: enum
  `PaymentChargeRail` + coluna `PaymentCharge.rail` (default `PIX`, que descreve
  o passado com exatidão), CHECK que impede cobrança de cartão com QR de Pix, e
  as três colunas de política em `BranchSettings` com as faixas no banco.
- `public-store/online-card-policy.ts`: a política publicada, com falha fechada
  em todos os caminhos.
- `public-store/public-store.controller.ts:736`: a fase 2, depois do commit.
- Rota: **nenhuma rota pública nova**. O cartão viaja no `POST /s/:slug/orders`
  que já existe — a superfície anônima continua com as sete rotas declaradas em
  `auth/route-authentication-contract.spec.ts`, e o inventário de idempotência
  HTTP fecha com o MESMO `sha256`.

## Medições desta entrega

- `npx tsc --noEmit -p tsconfig.build.json` (com `tsconfig.build.tsbuildinfo`
  apagado antes): limpo. `apps/web` `tsc --noEmit`: limpo.
- Jest da API, exceto `*.integration.spec.ts`/`*.projection.spec.ts`:
  **420/421 suítes, 4652/4654 testes**. A única falha é
  `forensics.service.spec.ts`, que exige `TEST_DATABASE_URL` — ambiente, não
  defeito.
- `scripts/check-tenant-isolation.mjs`: OK — 153 modelos, 56 relações críticas
  compostas, 110 constraints.
- `scripts/check-public-store-isolation.mjs`: OK — baseline zero mantido (31
  arquivos, 84 queries).
- `scripts/check-i18n-adoption.mjs`: OK, nenhuma regressão.
- `pnpm --filter web test`: 1098/1098. `apps/menu` `node --test *.test.mjs`:
  69/69, incluindo o teto Brotli: entrada 86.182 B contra o teto de 90.112 B (3.930 B
  de folga) depois de reconstruir o `dist`.
- Gates estáticos: design (19), acessibilidade (65), segredo no front, escopo de
  tenant, specs de integração registrados, catálogo de ajuda — todos verdes.
