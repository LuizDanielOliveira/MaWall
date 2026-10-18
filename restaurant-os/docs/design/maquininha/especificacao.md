# Cobrança na maquininha: especificação final (Mini por vínculo + Smart/Pro pela API de Orders)

> **Revisão de 15/10/2026 (regra 8 do dono):** o garçom vai à mesa só com a maquininha. O caminho escolhido é envio para a Smart pelo caixa ou ao pedir a conta, o modo novo **Conta na Mesa**, a Mini sem nada a mais, e o SmartApp só depois do Mercado Pago. As seções que isso muda estão em [`especificacao-v2.md`](especificacao-v2.md), que vence esta onde as duas divergirem. As pesquisas estão em [`pesquisas/`](pesquisas/).

Síntese de 15/10/2026. Base: desenho **resiliência** (vencedor nos dois juízes), com enxertos de **experiência** (motion, célula única, Trânsito/Fôlego, `.maq-fly`, plano B "Procurar pagamento na conta") e de **velocidade** (polegar fixo, guarda de 300 ms, resolução de aparelho com o "por quê", contexto numa chamada só, chave de consulta sob o prefixo `bill`, fallback do webhook por `external_reference`, Mini sem perguntar débito/crédito). Todos os erros apontados pelos juízes foram conferidos no código e corrigidos (tabela em §0.3).

Worktree `plano-fiscal`, ramo `feat/nota-fiscal-maquininha`, HEAD `18848999` (o código é o de `ae74ffc3`). Caminhos relativos a `restaurant-os/`. `api/` = `services/api/src/`, `web/` = `apps/web/src/`.

Marcas: `arquivo:linha` sem marca = conferido nesta síntese; `(mapa X §n)` = veio dos mapas e não foi reconferido; **NÃO MEDIDO** = só o provedor, o aparelho ou uma execução respondem.

Os mapas citados como `(mapa X §n)` estão em [`mapas/`](mapas/): `point-legado.md`, `orders-api.md`, `telas.md`, `motion.md` e `guardrails.md` (leituras de 15/10/2026 sobre o HEAD `ae74ffc3`).

---

## Resumo para o dono (uma página)

**O que muda para você, em uma frase:** em qualquer tela onde hoje você registra um cartão (mesa, garçom no celular, Vender no balcão, Caixa e Conta), aparece um bloco "Cobrar no cartão" que é o mesmo em todas as telas, e o sistema passa a provar com o Mercado Pago que o cartão foi aprovado, em vez de só anotar.

**Hoje, com a sua Point Mini:**
1. Você escolhe o cartão e toca **"Cobrar R$ 54,00 na Mini"**. Não precisa dizer se é débito ou crédito: o sistema descobre sozinho pelo pagamento.
2. O bloco mostra o valor grande (no celular, com o botão "Copiar 54,00" para colar no app do Mercado Pago) e um desenho da Mini com ondas que pulsam três vezes e param.
3. Você cobra na Mini pelo app do Mercado Pago, como já faz.
4. **O MaWall procura sozinho** na sua conta do Mercado Pago, a cada 6 segundos nos primeiros 2 minutos e depois a cada 15 segundos até 10 minutos. Quando acha um cartão aprovado com o mesmo valor, o botão vira **"Usar Visa •••• 1234"** no mesmo lugar onde o seu dedo já estava.
5. Um toque e está pago, com comprovante (bandeira, final do cartão e autorização). O valor "voa" do desenho da maquininha até o "Pago", o número rola, e a mesa fica pronta para liberar.
6. Se apareceram dois cartões iguais, ele mostra os dois e você confere o final com o cliente. Se você cobrou outro valor por engano, existe "Cobrou outro valor?". Nada é registrado sem o seu toque.

**Amanhã, com uma Point Smart 2 ou Pro 3 (precisa comprar uma; a Mini não aceita envio de valor):**
1. Você toca **"Cobrar R$ 54,00 na Salão 1"** e o valor aparece sozinho na tela da maquininha. Débito já vem escolhido (é o padrão de hoje); crédito é um toque a mais.
2. O bloco mostra em que pé está: "Enviado", "Na maquininha: aproxime o cartão", "Aprovado". O cliente encosta o cartão e a tela do MaWall muda sozinha, em todas as telas abertas ao mesmo tempo.
3. Recusado, cancelado ou sem sinal: a frase diz o que fazer em no máximo duas linhas, no próprio bloco, sem janelinha que some.
4. Se a internet do celular cair, se você der F5 ou trocar de celular, a cobrança continua e reaparece quando você volta à mesa. Duas pessoas cobrando a mesma conta não cobram duas vezes.
5. Se a maquininha pedir "confira", o MaWall pergunta "Aprovou?" e **vai buscar a prova no Mercado Pago antes** de dar a conta por paga ou de liberar a mesa. Ninguém declara "pago" na palavra.
6. Várias maquininhas por filial, cada uma com apelido ("Salão 1", "Balcão"). O sistema escolhe sozinho a certa (a que está com você, a do seu posto, a última que você usou) e mostra o porquê no chip.

**O que fica com você no fim:** aprovar o desenho das telas antes do código; criar as contas de teste no Mercado Pago (para treinarmos com uma maquininha virtual); comprar uma Smart 2 ou Pro 3; fazer a bateria real com valores pequenos e estorno; autorizar a liberação filial por filial. Lista completa em §9.

---

## 0. Bases da síntese

### 0.1 As seis ideias que seguram o desenho

1. **A chave nasce antes da rede.** A linha `PaymentCharge` grava `terminalDispatchedAt` antes do `POST /v1/orders`. O `id` da linha é o `X-Idempotency-Key` e o `external_reference`. Resposta perdida: repete o **mesmo POST, mesmo corpo canônico, mesma chave**, só por 90 s depois do envio e nunca depois de um pedido de cancelamento. Depois disso a linha fecha como "não confirmado" e a vigia procura o dinheiro.
2. **O corpo do aviso nunca decide e a consulta tem dono.** Webhook, tela e varredura chamam a mesma `convergeTerminalOrder(chargeId)`, que só vai ao provedor se ganhar o **CAS de consulta no banco** (`terminalSyncedAt`, no máximo uma leitura a cada 3 s por cobrança, valendo entre réplicas). A transição é aplicada por CAS (`status = PENDING`) e é monotônica.
3. **A dúvida tem estado, tela e dono humano, e o humano nunca declara "pago" nem "não pago" sem busca.** "Aprovou" e "Não aprovou" disparam a mesma busca do pagamento no Mercado Pago. Achou: liquida (a verdade do provedor vence a palavra). Não achou: "Aprovou" mantém a dúvida; "Não aprovou" libera a conta e arma a vigia de 24 h.
4. **Um componente só, `CardTerminalCharge`, em todas as telas.** A Mini e a Smart são dois "aparelhos" do mesmo seletor e terminam na mesma coreografia de aprovado. O estado sobrevive a F5, a troca de celular e a duas telas na mesma conta (a segunda **adota** a cobrança viva).
5. **O polegar não se move.** Cada superfície tem uma célula única de altura fixa (`.maq-slot`) onde o botão, o cartão vivo e o recado se trocam no lugar, e o botão primário só aceita toque `--ros-duration-arm` (300 ms) depois de cada troca.
6. **O movimento conta a história do dinheiro e o infinito para.** Trânsito: na Smart o valor viaja da conta até a tela do glifo; na Mini o pagamento volta do glifo até a conta. Fôlego: a espera humana respira três vezes e para; só a espera de rede gira, e só dentro do botão.

### 0.2 Conferido no código nesta síntese

| Fato | Onde |
| --- | --- |
| O garçom já começa em débito, 1 parcela | `web/waiter/routes/WaiterCheckout.tsx:355-356` |
| O DTO da cobrança não tem default de tipo, de propósito | `api/payments/payments.controller.ts:68-75` |
| Candidatos da Mini: 30/min por chamador | `payments.controller.ts:255-256` |
| A parede da cobrança é `release.TERMINAL_PAYMENTS` na precondição | `payments.controller.ts:408-414` |
| `executePrecondition` pode ser assíncrona | `api/domain-events/critical-command.ts:29` |
| `lancamentoDoTrilho`: tudo que não é `'debit'` vira `CARD_TERMINAL_CREDIT` | `api/payments/payment-charges.service.ts:145-164` |
| Prazo local de 5 min | `payment-charges.service.ts:223` |
| `TerminalChargeView` atual | `payment-charges.service.ts:1025-1048` |
| Reuso da viva compara `terminalKind` e `installments` | `payment-charges.service.ts:2190-2198` |
| Cancelar PENDING sem intenção devolve `CANCELED` sem escrever | `payment-charges.service.ts:2435-2442` |
| `deviceLabel` é o id cru | `payment-charges.service.ts:2550` |
| `consultCharge` com `expected` exige `external_reference === expected.referenceId` | `api/payments/mercadopago.client.ts:331-379` |
| A Mini tira o tipo do próprio pagamento | `api/payments/card-machine-payments.service.ts:84-90` |
| A listagem da Mini exclui pagamento com `externalReference`; `prepareLink` não confere | `card-machine-payments.service.ts:218-224, 250-304` |
| A guarda de cobrança viva barra **qualquer** registro no alvo, inclusive o vínculo da Mini, exceto a chave `payment-charge:{id}` | `api/bills/bills.service.ts:1709-1742` |
| `flyTo` cria `span.ros-fly`; duração e curva literais | `web/ui/fly-to.ts:14, 32, 56` |
| `.ros-fly` só existe em `sell.css`; o único chamador é o Vender | `web/components/sell/sell.css:733`, `web/components/sell/SellCenter.tsx:506` |
| Migrações: 0 arquivos com `TIMESTAMPTZ`, 122 com `TIMESTAMP(3)`; 0 `@db.Timestamptz` no schema | `services/api/prisma/migrations/*`, `schema.prisma` |
| `User` tem `@@unique([tenantId, id])` | `schema.prisma`, model `User` |
| `PaymentTerminal` tem `@@unique([tenantId, id])` e `@@unique([provider, deviceId])` | `schema.prisma`, model `PaymentTerminal` |
| `PaymentCharge.terminalDeviceId` é texto (o id do aparelho no MP), sem FK | `schema.prisma`, model `PaymentCharge` |
| O classificador de migração aceita `CREATE UNIQUE INDEX … ON … WHERE` | `scripts/lib/migration-rollback.mjs:383-385` |
| Precedente de índice parcial com enum: `'OPEN'::"TableSessionStatus"` | `prisma/migrations/20260713143000_core_operational_integrity/migration.sql:17, 28` |
| `billKeys` começa por `"bill"`; `payment.*` invalida as chaves de conta | `web/realtime/realtime-query-router.ts:16-26, 159` |
| Evento com `payment` vai às salas `bill.view` e `cash_register.view` | `api/realtime/realtime.service.ts:242-244` |
| Teto global comentado: 100 req/min por IP (valor efetivo NÃO MEDIDO) | `api/app.module.ts:87` |
| Tokens de motion e espelho JS | `web/design-system/v2/tokens.css:307-361`, `web/design-system/v2/motion-config.ts:1-32` |
| `LOCALE_PARTS` e `withLocalePart` aceitam lista de partes | `web/i18n/index.ts:33, 340-351` |
| A busca da Mini hoje é de um disparo | `web/components/billing/CardMachineLinkPicker.tsx:103-115` |
| Háptica: `confirm`, `success`, `warning`, `error` | `web/lib/haptics.ts:8-15` |
| `Button` com `state: idle|loading|success` | `web/ui/components/Button.tsx:26, 40, 67` |
| Pontos que citam `TERMINAL_PAYMENTS` no código | `api/config/env.schema.ts:200`, `api/config/build-identity.ts:218`, `api/config/release-capabilities.ts:24, 127, 315, 682, 984`, `api/journey/journey-harness.ts:649`, `api/payments/payment-terminals.controller.ts:92`, `payments.controller.ts:409`, `bills.service.ts:1495` |

### 0.3 Erros dos desenhos e como esta especificação os corrige

| Erro apontado | Correção nesta especificação |
| --- | --- |
| "3-4 toques hoje" superestimado (o débito já é padrão) | O ganho na Smart é outro: o envio pelo aparelho certo sem escolher, o polegar fixo e o "Liberar mesa" no mesmo lugar. Débito continua padrão (1 toque); crédito é 1 toque a mais (§1.2) |
| Omitir `default_type` contraria o DTO e abre Pix/vale | `default_type` vai **sempre** (`debit_card` ou `credit_card`). Mesmo assim, tipo inesperado vira `METHOD_UNMAPPED` e não `CARD_TERMINAL_CREDIT` calado; `lancamentoDoTrilho` passa a usar o tipo **real** do pagamento (S60). "O cliente escolhe na maquininha" fica como decisão do dono (D-2e), só depois de S60 provado |
| Coalescência em memória por processo | CAS de consulta no banco: `UPDATE … SET "terminalSyncedAt" = now() WHERE … AND "terminalSyncedAt" < now() - interval '3 seconds'` (§6.2) |
| Cadências que ignoram o realtime e a Mini a 3 s por 15 min | Cadência função de fase **e** de `realtimeConnected` (§2.2). A Mini: 6 s × 20, depois 15 s até 10 min, só na aba visível, só na tela que armou (52 buscas no máximo, abaixo de 30/min) |
| `TIMESTAMPTZ` fora da convenção | Todas as colunas novas são `TIMESTAMP(3)` (122 migrações usam assim; 0 usam `TIMESTAMPTZ`) |
| FK de `holderUserId` marcada NÃO MEDIDO | Existe: `User @@unique([tenantId, id])`. FK composta com `VALIDATE` |
| Cartão otimista antes da rede contradiz "nenhum cartão nasce" | Não há cartão otimista: o feedback do toque é Peso + Brasa + `loading` no próprio botão; o cartão nasce da resposta. Recusa antes ou durante o envio = Coreografia I, sem cartão |
| 48 × 50 cenários | A matriz tem ids estáveis S01-S83 e um arquivo `docs/design/maquininha/cenarios.json` com a catraca |
| "Aprovou sem prova" deixa PENDING e trava o "Outro meio" | Nenhuma fase PENDING oferece "Outro meio". Em dúvida, as saídas são "Conferir de novo" e "Não aprovou" (que busca e só então libera) |
| DISPATCHING segura aparelho e alvo por ~35 min | Repetição só por 90 s depois do envio; a linha que não confirmou fecha como `EXPIRED` (`TERMINAL_EXPIRED:UNCONFIRMED`) com vigia de 30 min. Aparelho e alvo ficam livres ~100 s depois do toque (S27) |
| Pergunta débito/crédito na Mini | Não pergunta. O tipo vem de `paymentMethodForCard` (`card-machine-payments.service.ts:84-90`) |
| Remover o cliente legado aumenta o raio | O legado fica, escolhido por `PaymentTerminal.apiVersion` (`LEGACY` × `ORDERS`); `TERMINAL_PAYMENTS` continua trancada |
| Índice parcial com enum (NÃO MEDIDO no classificador) | Medido: o classificador aceita (`migration-rollback.mjs:383-385`); o predicado usa a forma com cast do precedente (`'PENDING'::"PaymentChargeStatus"`) |
| `terminalId` FK paralela ao `terminalDeviceId` | Não há coluna nova de aparelho: o índice "uma viva por aparelho" usa `terminalDeviceId`, que é o id do MP e é único globalmente (`PaymentTerminal @@unique([provider, deviceId])`) |
| `terminalPhase` gravada ao lado do `status` | A fase é **derivada** por `terminalPhaseOf(row)`, nunca gravada |
| A Mini só sob demanda | Busca automática ancorada no momento em que o operador abriu o modo, mais "Já cobrei" (30 min), mais "Cobrou outro valor?" |
| Cartão de 15,5 rem fixo no garçom cobre metade da conta | Folha `.maq-dock` acima de `.wt-actions-fixed`, até `46dvh`, recolhível numa pílula de 56 px (§4.3) |
| Cancelar PENDING sem intenção não escreve | Corrigido: RESERVED cancela local; DISPATCHING cancela com `UNCONFIRMED_DISPATCH` e vigia (S49) |
| `deviceLabel` cru | A view traz `device: { publicId, label, family, serialTail }` |
| `flyTo` sem estilo fora do Vender | `flyTo(from, to, { className })` e `.maq-fly` declarado em `card-terminal.css` (§7.3) |
| "Não aprovou" libera sem procurar | "Não aprovou" busca primeiro, na mesma requisição; achou aprovado → liquida (S54) |
| `expected = { amountCents, collectorId }` não existe | `consultCharge` ganha o modo `referenceId: null` **só** para o trilho de Orders, quando a ligação pagamento ↔ cobrança já foi provada pelo `GET /v1/orders/{id}`; continuam conferidos conta, ambiente, moeda e valor; `external_reference` presente e diferente reprova (§6.5) |
| Índice prende o aparelho em `processed` com marcador de valor | O predicado do índice é `terminalOrderStatus IS NULL OR IN ('created','at_terminal')` |
| A precondição `TERMINAL_PAYMENTS` barraria toda cobrança Orders | A precondição olha o protocolo do aparelho: `LEGACY` → `TERMINAL_PAYMENTS`; `ORDERS` → `TERMINAL_ORDERS` (+ grant em produção, PK-20) (§6.13) |
| O aviso que chega antes do id gravado se perde | Fallback por `external_reference` com reconsulta autenticada da order (S28) |
| Reenvio tardio da órfã sem corte | Corte em 90 s depois de `terminalDispatchedAt` (§2.1, constante `TERMINAL_DISPATCH_RETRY_CUTOFF_MS`) |
| Vencimento de SEND_UNKNOWN por campo nulo | O vencimento local da linha sem resposta usa `terminalDispatchedAt` (que sempre existe nessa fase) |
| Chave de cancelamento fixa | Chave por tentativa: `mw-cancel-<chargeId>-<n>`, com `terminalCancelAttempts` (S48). NÃO MEDIDO no provedor; caso no PK-01 |
| Cadência da tela abaixo da coalescência | Cadências ≥ 3 s, iguais ou acima do CAS (§2.2) |
| Fora do escopo dos desenhos: TERMINAL na varredura com conta trocada | `resolveAuthoritativeProvider` ganha o ramo TERMINAL com conferência de `accountRef` (S62) |

---

## 1. Conceito: um fluxo, dois tipos de aparelho

### 1.1 O modelo mental do operador

O operador não escolhe "API" nem "trilho": escolhe **onde o cliente vai passar o cartão**. O chip do aparelho (`.maq-chip`) mostra um só, já escolhido, com o motivo; um toque abre a lista (`CardTerminalDevicePicker`).

| Item da lista | De onde vem | Como cobra | Quem decide "pago" |
| --- | --- | --- | --- |
| Smart/Pro pareada ("Salão 1 · Smart …3324") | `PaymentTerminal` com `apiVersion = 'ORDERS'`, `inService`, `operatingMode = 'PDV'`, sem reinício pendente, filial liberada | O MaWall manda a order; o aparelho acende sozinho | Order `processed` mais pagamento `approved/accredited` com valor, conta e ambiente certos, lido no Mercado Pago |
| "Point Mini · pelo app" (implícita) | Conta do Mercado Pago da filial ativa (`GET /payments/card-machine/availability`, hoje) | O operador cobra na Mini pelo app do MP | Pagamento aprovado na conta da filial, valor exato, vinculado por um toque (`card-machine-payments.service.ts`) |
| "Registrar sem vínculo" | Métodos manuais `DEBIT_MACHINE`/`CREDIT_MACHINE` | Fora do bloco | O operador (anotação; continua na conferência do caixa) |

**Regra de escolha** (função pura `resolveTerminalForCharge`, em `api/payments/terminal-device-resolution.ts`; a API devolve pronta em `suggested`):

| Ordem | Regra | `why` (vai para o chip, chave `cardTerminal.why.*`) |
| --- | --- | --- |
| 1 | A cobrança viva desta conta | `LIVE` ("em uso nesta conta") |
| 2 | Escolha explícita nesta cobrança (`terminalPublicId` no POST) | `CHOSEN` |
| 3 | Posse: `holderUserId = eu` e `heldAt` há menos de 12 h | `HELD_BY_ME` ("com você") |
| 4 | Posto desta tela: `station` (localStorage `ros-maq:station:{branchId}`) | `STATION` ("nesta tela") |
| 5 | Posto da superfície: `homeSurface` (`waiter`/`table` → `FLOOR`, `sell` → `COUNTER`, `cash`/`billing` → `CASH`) e sem posse de outro | `SURFACE` ("do salão", "do balcão", "do caixa") |
| 6 | O último aparelho que eu usei nas últimas 12 h nesta filial | `LAST_USED` ("a última que você usou") |
| 7 | O único pronto | `ONLY` (sem subtítulo) |
| 8 | O escolhido está ocupado: o próximo livre da mesma regra | `FREE_SIBLING` ("a Salão 1 está ocupada") |
| 9 | Nenhuma Smart pronta e Mini disponível | `MINI` (abre direto no modo Mini; **é o caso do dono hoje**) |
| 10 | Empate | `null`: o chip vira a fileira de escolha; escolher grava a posse (o operador escolhe uma vez por turno) |

Aparelho com posse de **outra** pessoa só entra no empate, com o rótulo "com Maria". Posse é preferência, não trava.

### 1.2 Passo a passo: Smart/Pro

1. **Abrir "Receber".** O bloco já está pronto, sem spinner: valor = restante do alvo certo (`billPaymentTargets(bill)[0]`, `web/components/billing/payment-balances.ts:17-33`, mapa-telas §0), chip "● Salão 1 · com você", tipo **Débito** já escolhido (o padrão de hoje, `WaiterCheckout.tsx:355`), CTA "Cobrar R$ 54,00 na Salão 1". O contexto vem de **uma** chamada, `GET /payments/bills/:billId/card-terminal`.
2. **Crédito** (se for): um toque no chip "Crédito". Na **Pro 2/3**, aparece "Parcelas" (1x a 12x, `select` nativo; vai como `default_installments` com `installments_cost: "seller"` só quando > 1). Na **Smart**, a linha "Parcelas: o cliente escolhe na maquininha".
3. **Tocar o CTA.** Peso + Brasa no ponto do dedo, origem lida no clique (`readRecentPressOrigin`), `Button state="loading"` (a única rotação do fluxo).
4. **Resposta (201).** O cartão vivo nasce do botão na mesma célula; o valor viaja até a tela do glifo (Trânsito). "Enviado para Salão 1 / Ela vai tocar em instantes".
5. **O aparelho pega** (`at_terminal`, visto pela consulta). As ondas respiram 3 vezes e param. "Na Salão 1: aproxime o cartão / Débito · R$ 54,00 · há 0:12". O tempo é texto; o pavio só nos últimos 30 s.
6. **Aprovado.** Risco do ✓ na tela do glifo, "Aprovado / Visa •••• 1234 · aut. 123456", o valor volta até "Pago" e o restante rola. O cartão segura `--ros-duration-hold` (1400 ms) **por trás de um botão já armado**:
   - conta quitada: o slot primário vira "Liberar mesa" (garçom/mesa), "Finalizar" (Conta/Caixa) ou "Nova venda" (Vender), armado em +300 ms;
   - sobra saldo: "Cobrar próxima · João · R$ 32,00", pré-selecionado e **sem** envio automático.
7. **Qualquer outro final** (recusado, cancelado, vencido, conferir, falta lançar) fica no cartão com o motivo em ≤ 2 linhas e as ações no lugar. Nada some sozinho quando há decisão.

### 1.3 Passo a passo: Point Mini

1. O chip mostra "● Point Mini · pelo app". **Não há escolha de débito/crédito**: o tipo vem do pagamento.
2. Tocar **"Cobrar R$ 54,00 na Mini"**. Sem rede: o cartão vivo nasce do botão no modo `link_waiting` e grava `armedAt` em `localStorage` (`ros-maq:mini:{billId}:{billSplitId|whole}`, em try/catch). Mostra o valor grande, o botão "Copiar 54,00" (só com `navigator.clipboard` e ponteiro grosso), o glifo da Mini com as ondas (3×) e "Cobre R$ 54,00 na Mini / Pelo app do Mercado Pago".
3. **Busca automática** (`GET /payments/bills/:billId/card-machine-candidates?amountCents=5400&since=<armedAt−60s>`): a cada 6 s por 2 min, depois a cada 15 s até 10 min, só com a aba visível e só na tela que armou.
4. **Achou um** (aprovado depois de `armedAt − 60 s`, valor exato, não usado): o candidato sobe saindo do glifo (Trânsito ao contrário) e o slot primário vira **"Usar Visa •••• 1234"** (armado em +300 ms). Um toque registra com comprovante e roda a **mesma** coreografia de aprovado da Smart, com o ponto saindo da linha do candidato até "Pago".
5. **Achou dois ou mais:** a lista em fila; o primário fica inerte com "Toque no do cliente"; a linha 2 diz "Confira o final do cartão com o cliente".
6. **"Já cobrei":** força a busca agora e alarga para 30 min (o crivo de hoje).
7. **10 min sem nada:** "Nenhum cartão de R$ 54,00 / Procure de novo ou cobre outro valor", com "Procurar de novo" e "Cobrou outro valor?" (busca `anyAmount=1`: menor = pagamento parcial; maior = crachá "acima da conta", desabilitado).
8. **Nunca registra sem toque.** Vínculo automático quando inequívoco é decisão do dono (D-2f), desligado por padrão.

### 1.4 O que é igual nos dois (a promessa)

- Mesmo bloco, mesmas fases finais, mesmas frases de aprovado, mesmo comprovante ("Visa •••• 1234 · aut. 123456", formato de `cardMachine.receipt`, `pt-BR.ts:2156`, mapa-telas §0.5).
- Mesma trava: com cobrança Smart viva, o registro manual da tela fica bloqueado **na tela** com "Há uma cobrança na maquininha / Conclua ou cancele antes de registrar", antes do 409 do servidor.
- Mesma reidratação: abrir a conta mostra o que está vivo, pronto, sem animar ("Retomado").
- "Registrar sem vínculo" nunca é escondido; só fica bloqueado com cobrança Smart viva no mesmo alvo.
- Plano B quando a Smart cai ou vai para o modo avulso (STANDALONE, o paliativo do MP quando a API cai, mapa-orders-api §4): o bloco mostra o motivo e oferece **"Procurar pagamento na conta"**, que é o fluxo da Mini com o crivo da Mini e comprovante (S79).

---

## 2. Máquinas de estado

### 2.1 Servidor: a linha `PaymentCharge` (`rail = TERMINAL`, `terminalProtocol = 'orders'`)

**Fase derivada**, nunca gravada: `terminalPhaseOf(row, now)` em `api/payments/terminal-charge-machine.ts` (puro). O `status` continua no enum que existe (`PaymentChargeStatus`); o retrato do provedor fica em colunas TEXT com CHECK (§6.3), porque valor de enum novo é achado bloqueante da política beta (mapa-guardrails §2.4).

| Fase | `status` | `terminalIntentId` (id da order) | `terminalOrderStatus` | Outras marcas |
| --- | --- | --- | --- | --- |
| `RESERVED` | PENDING | null | null | `terminalDispatchedAt` null |
| `DISPATCHING` | PENDING | null | null | `terminalDispatchedAt` preenchido, `now < dispatchedAt + 90 s` |
| `QUEUED` | PENDING | `ORD…` | `created` | — |
| `ON_DEVICE` | PENDING | `ORD…` | `at_terminal` | — |
| `CANCEL_REQUESTED` | PENDING | `ORD…` | `created`/`at_terminal` | `terminalCancelRequestedAt` preenchido |
| `REVIEW` | PENDING | `ORD…` | `action_required` | `terminalReviewVerdict` null |
| `REVIEW_SEARCHING` | PENDING | `ORD…` | `action_required` | verdict `approved_on_device`, `providerChargeId` null |
| `PROVIDER_SILENT` | PENDING | `ORD…` | `created`/`at_terminal` | `now > terminalProviderExpiresAt + 90 s` e consulta falhando |
| `AMOUNT_HELD` | PENDING | `ORD…` | `processed` | `settleError` `PAGSEGURO_AMOUNT_*` (classe `AMOUNT_UNVERIFIED` existente, mapa-guardrails §6) |
| `PAID` (transitória) | PAID | `ORD…` | `processed` | — |
| `POST_BLOCKED` | PAID | `ORD…` | `processed` | `settleError` preenchido (`SETTLE_BLOCKED`; inclui `TERMINAL_METHOD_UNMAPPED:*`, `TERMINAL_ACCOUNT_CHANGED`, `TARGET_ALREADY_PAID`) |
| `SETTLED` | SETTLED | `ORD…` | `processed` | — |
| `DECLINED` | FAILED | `ORD…` | `failed` | `settleError = TERMINAL_DECLINED:<status_detail>` |
| `CANCELLED` | CANCELLED | `ORD…`/null | `canceled`/null | `settleError = TERMINAL_CANCELED:API`, `:TERMINAL`, `:LOCAL` ou `:UNCONFIRMED_DISPATCH` |
| `NOT_SENT` | CANCELLED | null | null | `settleError = TERMINAL_NOT_SENT:<BUSY_EXTERNAL|MIN_AMOUNT|INSTALLMENTS|OTHER_OWNER|REVOKED|NOT_READY|REJECTED>` |
| `EXPIRED` | EXPIRED | `ORD…`/null | `expired`/null | `settleError = TERMINAL_EXPIRED:PROVIDER` ou `:UNCONFIRMED` |
| `RELEASED` | CANCELLED | `ORD…` | `action_required` | verdict `not_approved_on_device`; `terminalWatchUntil = +24 h` |
| `LATE_PAYMENT` | CANCELLED/EXPIRED/FAILED | qualquer | qualquer | `settleError` começa por `TERMINAL_LATE_PAYMENT`; `providerChargeId` gravado |
| `REFUNDED` | SETTLED | `ORD…` | `refunded` | `RefundIntent` concluído, ou compensação de estorno externo |
| `DISPUTED`/`CHARGED_BACK` | os existentes | | | por `providerChargeId` numérico (mapa-point-legado §2.14) |

`settleError` em linha FAILED/CANCELLED/EXPIRED é marcador de **motivo**. A fila de atenção já filtra por status (`payment-attention.query.ts:74-111`, mapa-guardrails §6), então não colide com "dinheiro preso"; `LATE_PAYMENT` ganha classe própria (§6.9).

**Transições.** Gatilho: **T** toque (rota autenticada), **W** webhook `order`, **C** consulta pela tela (`refresh`), **V** varredura `payment.reconcile` (5 min), **S** o servidor na mesma requisição. Toda transição de PENDING é `updateMany` com `WHERE status = 'PENDING' AND id = … AND tenantId/branchId` e conta `count`; a função pura `terminalTransition(row, snapshot)` devolve `{ update, then: 'settle'|'none'|'watch' }` e recusa regressão por **posto** (`created` 0 < `at_terminal` 1 < `action_required` 2 < finais 3) e por `terminalOrderVersion` (nunca diminui; INFERÊNCIA do provedor, mapa-orders-api §5).

| # | De | Evento | Para | Gatilho | Tempo / guarda |
| --- | --- | --- | --- | --- | --- |
| 1 | — | reserva no kernel (`reserveTerminalChargeWithin` adaptado) | RESERVED | T | uma viva por alvo (existe) + uma viva por aparelho (índice novo, P2002 → 409 `TERMINAL_BUSY`); **sem rede dentro da transação**: aparelho, conta e ambiente vêm do banco (`PaymentProviderAccount`), a credencial só abre no despacho (risco 16 do legado) |
| 2 | RESERVED | `UPDATE terminalDispatchedAt = now(), terminalDispatchAttempts = 1` (CAS `status = PENDING ∧ terminalDispatchedAt IS NULL`), commitado **antes** do POST | DISPATCHING | S | fora da transação do kernel |
| 3 | DISPATCHING | POST 201: grava `terminalIntentId`, `terminalOrderStatus = created`, `terminalProviderExpiresAt` | QUEUED | S | CAS `terminalIntentId IS NULL` |
| 4 | DISPATCHING | POST sem resposta (timeout 10 s, 5xx, 500 `idempotency_validation_failed`, transporte, corpo ilegível) | DISPATCHING | S | a resposta HTTP é **201 com `phase: DISPATCHING`**, nunca 500 |
| 5 | DISPATCHING | POST **idêntico** (mesmo corpo canônico, mesma chave) devolve a order | QUEUED / ON_DEVICE / final | C, V | só nos instantes `TERMINAL_DISPATCH_RETRY_AT_MS` (2, 5, 10, 20, 40, 60, 90 s depois de `terminalDispatchedAt`), só se `now < dispatchedAt + 90 s` e `terminalCancelRequestedAt IS NULL`; cada tentativa incrementa `terminalDispatchAttempts` por CAS (uma réplica por tentativa) |
| 6 | DISPATCHING | a janela de 90 s fechou sem resposta (a tentativa das 90 s falhou, ou V depois disso) | EXPIRED (`:UNCONFIRMED`), `terminalWatchUntil = now + 30 min` | C, V | **solta aparelho e alvo**; nenhum POST depois disso; a vigia procura o dinheiro (#28) |
| 7 | DISPATCHING | POST `409 already_queued_order_for_terminal` | NOT_SENT:BUSY_EXTERNAL | S | não chegou ao aparelho |
| 8 | DISPATCHING | POST 400 de regra (`minimum_amount_not_met`, `invalid_installments_*`, `missing_installments_cost`) | NOT_SENT:MIN_AMOUNT / :INSTALLMENTS | S | idem |
| 9 | DISPATCHING | POST 401 / 403 `forbidden_checking_terminal_owner` | NOT_SENT:REVOKED / :OTHER_OWNER | S | 403 marca o aparelho `inService = false` |
| 10 | DISPATCHING | POST 400 de corpo (`required_properties`…) ou `409 idempotency_key_already_used` | NOT_SENT:REJECTED + alerta | S | só acontece com defeito no corpo canônico (`IDEMPOTENCY_CONFLICT`) |
| 11 | QUEUED | GET mostra `at_terminal` | ON_DEVICE | C, V | **não há webhook de `at_terminal`** (mapa-orders-api §5) |
| 12 | QUEUED/ON_DEVICE/CANCEL_REQUESTED | `processed` | PAID → SETTLED | W, C, V | grava `providerChargeId = reference_id`, cartão, `cardPaymentType`, parcelas; `settleIfPaid` (§6.5) |
| 13 | QUEUED/ON_DEVICE | `failed` + `status_detail` | DECLINED | W, C, V | — |
| 14 | QUEUED/ON_DEVICE | `canceled` (`canceled_by_api`/`canceled_on_terminal`) | CANCELLED (`:API`/`:TERMINAL`) | W, C, V | — |
| 15 | QUEUED/ON_DEVICE | `expired` | EXPIRED (`:PROVIDER`) | W, C, V | **só o provedor vence uma linha com order** |
| 16 | QUEUED/ON_DEVICE | consulta falhando e `now > terminalProviderExpiresAt + 90 s` | PROVIDER_SILENT (fase derivada; continua PENDING) + atenção | V | nunca vence localmente; consulta de novo em cada varredura |
| 17 | RESERVED | cancelar | CANCELLED (`:LOCAL`) | T | corrige `payment-charges.service.ts:2435-2442` (hoje responde CANCELED sem escrever) |
| 18 | DISPATCHING | cancelar | CANCELLED (`:UNCONFIRMED_DISPATCH`), `terminalWatchUntil = now + 30 min` | T | grava `terminalCancelRequestedAt` antes; **nunca** repete o POST depois |
| 19 | QUEUED | cancelar → 200 | CANCELLED (`:API`) | T | `terminalCancelRequestedAt` gravado antes do POST |
| 20 | ON_DEVICE (Smart) | cancelar com `x-allow-cancelable-status: at_terminal` → 202 | CANCEL_REQUESTED | T | só vale o desfecho por W ou C |
| 21 | ON_DEVICE (Pro, ou 409 `cannot_cancel_order`) | cancelar | ON_DEVICE com `cancelHint = 'ON_DEVICE'` na view | T | a tela vira instrução |
| 22 | CANCEL_REQUESTED | `processed` | PAID → SETTLED | W, C | tom verde "o cliente pagou antes" |
| 23 | CANCEL_REQUESTED | `canceled` | CANCELLED | W, C | — |
| 24 | QUEUED/ON_DEVICE | `action_required` | REVIEW | W, C | alerta se ninguém responder em 2 min |
| 25 | REVIEW | "Aprovou" (`review`, verdict `approved_on_device`) | busca (#27); achou: PAID → SETTLED; não achou: REVIEW_SEARCHING | T | grava verdict, autor e hora; auditoria |
| 26 | REVIEW / REVIEW_SEARCHING | "Não aprovou" (`review`, verdict `not_approved_on_device`) | busca (#27); achou: PAID → SETTLED ("O Mercado Pago confirmou"); não achou: RELEASED, `terminalWatchUntil = now + 24 h` | T | o autor fica gravado; a busca roda **na mesma requisição**, fora da transação, antes do comando |
| 27 | (busca de prova) | 1º `GET /v1/orders/{id}` → `reference_id`; 2º `GET /v1/payments/search?external_reference=<chargeId>` (NÃO MEDIDO se existe para order); 3º crivo da Mini (valor exato, conta, `live_mode`, janela `dispatchedAt − 60 s` até agora, não usado, sem `external_reference` ou com o nosso) | — | S | o 3º passo só **sugere**: aceito automático só com um único candidato e `external_reference` igual ao `chargeId`; senão vira atenção `TERMINAL_REVIEW` com a lista para o gerente |
| 28 | EXPIRED:UNCONFIRMED / CANCELLED:UNCONFIRMED_DISPATCH / RELEASED, `now < terminalWatchUntil` | vigia acha pagamento aprovado | LATE_PAYMENT (status não muda; grava `providerChargeId` e `settleError = TERMINAL_LATE_PAYMENT`) + alerta | V, W | **nunca liquida sozinho** (corrige o "EXPIRED vira PAID", risco 12 do legado) |
| 29 | DECLINED / CANCELLED / EXPIRED (qualquer) | aviso tardio `processed` | LATE_PAYMENT | W, V | idem |
| 30 | LATE_PAYMENT | "Lançar nesta conta" (alvo ainda deve ≥ valor) | PAID → SETTLED pela chave `payment-charge:{id}` | T (`bill.payment.register` + gerente) | rota `late-payment/adopt`, KERNEL_OWNED |
| 31 | LATE_PAYMENT | "Estornar R$ X" | estorno pela order, sem lançamento | T (`bill.payment.reverse` + step-up) | rota `late-payment/refund` |
| 32 | PAID | o razão recusa | POST_BLOCKED | S | a varredura retenta a cada 5 min (existe); a tela oferece "Tentar lançar" |
| 33 | PAID | `PAYMENT_TARGET_RECONCILIATION_REQUIRED` (conta já paga, `bills.service.ts:1860-1880`) | POST_BLOCKED (`TARGET_ALREADY_PAID`) | S | "Estornar R$ X" |
| 34 | SETTLED | estorno pelo MaWall (`POST /v1/orders/{id}/refund`) | REFUNDED | T + W | até 90 dias; só total |
| 35 | SETTLED | `order.refunded` sem pedido nosso | REFUNDED pela compensação de estorno externo | W, V | reaproveita `REFUND_UNSETTLED_PREFIX` (`REFUND_IN_FLIGHT`); detalhe NÃO MEDIDO para TERMINAL |
| 36 | qualquer | aviso com versão ou posto menor que o gravado | sem mudança | W | descartado depois da consulta |

**Constantes** (`api/payments/terminal-charge-machine.ts`, uma por linha, comentário sem acento):

| Constante | Valor | Por quê |
| --- | --- | --- |
| `TERMINAL_ORDER_TTL` | `"PT5M"` | o mesmo prazo de hoje (`payment-charges.service.ts:223`), agora imposto pelo provedor |
| `TERMINAL_SYNC_MIN_INTERVAL_MS` | 3000 | CAS de consulta: 1 GET por cobrança a cada 3 s, com qualquer número de telas e réplicas |
| `TERMINAL_DISPATCH_RETRY_AT_MS` | `[2000, 5000, 10000, 20000, 40000, 60000, 90000]` | repetição do POST idêntico |
| `TERMINAL_DISPATCH_RETRY_CUTOFF_MS` | 90000 | depois disso, um POST que **criasse** a order acenderia o aparelho tarde |
| `TERMINAL_UNCONFIRMED_WATCH_MS` | 1800000 | vigia de pagamento órfão depois de envio não confirmado ou cancelado em DISPATCHING |
| `TERMINAL_RELEASE_WATCH_MS` | 86400000 | vigia depois do "Não aprovou" |
| `TERMINAL_WATCH_SYNC_EARLY_MS` / `_LATE_MS` | 300000 / 3600000 | a vigia consulta a cada varredura nos primeiros 30 min e de hora em hora depois |
| `TERMINAL_REVIEW_ALERT_MS` | 120000 | `action_required` sem resposta humana |
| `TERMINAL_STALE_SYNC_MS` | 60000 | a varredura pega PENDING/orders sem consulta há mais de 60 s |
| `TERMINAL_PROVIDER_SILENT_GRACE_MS` | 90000 | depois de `terminalProviderExpiresAt`, sem desfecho: atenção, nunca vencimento local |
| `TERMINAL_CANCEL_PENDING_ALERT_MS` | 180000 | 202 sem desfecho |
| `TERMINAL_QUEUED_HINT_MS` / `_STUCK_MS` | 15000 / 45000 | dicas "ainda não pegou" e "está ligada e com sinal?" (a view devolve `hint`) |
| `TERMINAL_HOLD_MAX_MS` | 43200000 | posse vale 12 h (um turno) |

### 2.2 Cliente: a fase do bloco (`web/lib/card-terminal-phase.js`, puro, `node --test`)

`phaseFromView(view, local)` converte a view; `nextPhase(prev, event)` aplica eventos locais; `pollDelayMs(phase, msInPhase, realtimeConnected)` dá o intervalo; `motionBeat(prevRevision, revision, visible)` diz se anima (§7.2).

| Fase do cliente | Vem de | Slot primário (`.maq-cta`) | Secundárias (≤ 2) | Consulta (`pollDelayMs`) com socket / sem | `role` |
| --- | --- | --- | --- | --- | --- |
| `hidden` | contexto `enabled: false` | — (o bloco não monta) | — | — | — |
| `idle` | sem cobrança viva | **Cobrar R$ X na <apelido>** | chip Débito/Crédito; "Registrar sem vínculo" | — | — |
| `blocked` | bloqueio local (S16-S19) | desabilitado com motivo ao lado | a ação do motivo ("Usar R$ 30,00") | — | `alert` |
| `sending` | toque, POST em voo | o mesmo botão em `loading` | — | — | `aria-busy` |
| `dispatching` | DISPATCHING | inerte "Confirmando…" | Cancelar | 3 s / 3 s | `status` |
| `queued` | QUEUED | inerte | Cancelar · Outra maquininha (após 15 s) | 3 s até 15 s, depois 5 s / igual | `status` |
| `on_device` | ON_DEVICE | inerte | Cancelar (Smart) **ou** a instrução (Pro) | 10 s / 5 s | `status` |
| `cancelling` | CANCEL_REQUESTED | inerte | — | 3 s / 3 s | `status` |
| `review` | REVIEW | **Aprovou na maquininha** | Não aprovou | nenhuma (só W e o toque) | `alert` |
| `review_searching` | REVIEW_SEARCHING | **Conferir de novo** | Não aprovou | nenhuma | `alert` |
| `silent` | PROVIDER_SILENT | **Conferir agora** | — | nenhuma (V cuida) | `alert` |
| `approved` | PAID visto ao vivo | o próximo passo, armado em +300 ms | — | 2 s até 20 s, depois para | `status` |
| `settled` | SETTLED | "Liberar mesa" / "Finalizar" / "Nova venda" / "Cobrar próxima · R$ Y" | — | — | `status` |
| `attention` | POST_BLOCKED / AMOUNT_HELD | **Tentar lançar** ou **Estornar** (com permissão) | Chamar gerente | nenhuma | `alert` |
| `declined` | DECLINED | **Cobrar de novo R$ X** | Outro meio | — | `alert` |
| `cancelled` | CANCELLED | **Cobrar de novo R$ X** | Outro meio | — | `status` |
| `expired` | EXPIRED | **Cobrar de novo R$ X** | Outro meio | — | `status` |
| `released` | RELEASED | **Cobrar de novo R$ X** | Outro meio | — | `status` |
| `not_sent` | NOT_SENT ou recusa 4xx/503 antes de nascer | o CTA volta a `idle` com o motivo **sob** o botão | a ação do motivo | — | `alert` |
| `link_waiting` | Mini armada | inerte "Procurando na sua conta…" | Já cobrei · Copiar 54,00 | `miniPollDelayMs`: 6 s × 20, depois 15 s até 10 min | `status` |
| `link_suggested` | 1 candidato | **Usar Visa •••• 1234** | Não é este | pausa | `status` |
| `link_choosing` | ≥ 2 candidatos ou "Já cobrei" | inerte "Toque no do cliente" | Procurar de novo | pausa | `status` |
| `link_none` | 10 min sem nada | **Procurar de novo** | Cobrou outro valor? | — | `status` |
| `link_linking` | toque num candidato | o candidato em `loading` | — | — | `aria-busy` |

Banda transversal `connection`: `online` | `lost` (o `fetch` falhou ou `navigator.onLine = false`) | `stale` (a view veio com `connection: 'stale'`). Muda só a linha de estado (S33, S34).

Origem `origin`: `self` (este navegador criou) ou `other` (adotou uma viva). Com `other`, a linha de estado mostra "enviada por Ana há 0:40" (`createdByName` na view) e a háptica não toca (só no celular do autor).

**Celebração única:** `celebratedChargeIds`, um `Set` em memória por montagem do hook. Reidratar um SETTLED nunca celebra (anti-padrão 8, mapa-motion §10).

**Fases que nunca oferecem "Outro meio":** todas as que deixam a linha PENDING (`dispatching`, `queued`, `on_device`, `cancelling`, `review`, `review_searching`, `silent`) e `attention`. Motivo: a guarda `bills.service.ts:1709-1742` recusaria. Prova: PH "[S53] nenhuma fase PENDING oferece outro meio".

---

## 3. Matriz de cenários (83)

Convenções:
- **Tela**: texto exato pt-BR; L1 em negrito ≤ 40 caracteres, L2 ≤ 44. Cabe em 2 linhas a 360 px por estimativa; a medida real no navegador é aceite do PK-21.
- **Motion**: letras das coreografias da §7.4; háptica entre parênteses (só no celular do autor).
- **Prova**: arquivo e o id `[Sxx]` no nome do caso. A catraca `apps/web/src/lib/card-terminal-scenario-coverage.contract.test.mjs` (nasce no PK-07) reprova se um `Sxx` de `docs/design/maquininha/cenarios.json` cujo pacote dono já está em `docs/design/maquininha/pacotes-concluidos.json` não tiver teste com `[Sxx]` no nome.
- API: **ADP** `mercadopago-point-orders.client.spec.ts`, **MAQ** `terminal-charge-machine.spec.ts`, **RES** `terminal-device-resolution.spec.ts`, **TOL** `terminal-order-lifecycle.integration.spec.ts`, **TOR** `terminal-order-recovery.integration.spec.ts`, **TOV** `terminal-order-review.integration.spec.ts`, **CTX** `card-terminal-context.integration.spec.ts`, **WH** `mercadopago-webhook.controller.spec.ts`, **MINI** `card-machine-payment.integration.spec.ts`. Web: **PH** `card-terminal-phase.test.mjs`, **CTC** `card-terminal-charge.behavior.test.mjs`, **CTM** `card-terminal-mini.behavior.test.mjs`, **SURF** `card-terminal-surfaces.behavior.test.mjs`, **MOT** `card-terminal-motion-contract.test.mjs`.

### 3.1 Caminho feliz e variações (Smart)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S01 | Débito na Smart, aprovado | reserva → dispatch → 201 `created` → C `at_terminal` → W `processed` → GET order + `/v1/payments/{ref}` → SETTLED `CARD_TERMINAL_DEBIT` | **Na Salão 1: aproxime o cartão** / Débito · R$ 54,00 · há 0:12 → **Aprovado** / Visa •••• 1234 · aut. 123456 | A → B → C (`confirm` no envio, `success` no aprovado) | TOL [S01]; CTC [S01]; PH [S01] |
| S02 | Crédito 3x | Pro: `default_installments: 3`, `installments_cost: "seller"`; Smart: sem parcela no corpo, o cliente escolhe no aparelho; as parcelas reais voltam no pagamento | **Na Salão 1: aproxime o cartão** / Crédito · o cliente escolhe as parcelas | igual S01 | ADP [S02] (corpo por família); TOL [S02] |
| S03 | Aprovado e a conta quitou | `onSettled(bill)`; slot vira "Liberar mesa"/"Finalizar"/"Nova venda" armado em +300 ms | **Conta quitada** / R$ 54,00 no cartão | C + bloco "Conta quitada" na mola; foco não é roubado | CTC [S03]; SURF [S03] |
| S04 | Conta dividida, parte A paga | pré-seleciona a próxima parte (`billPaymentTargets`), **sem** enviar | **Próxima parte: João · R$ 32,00** / Toque para cobrar na Salão 1 | `maq-next-in` depois do hold | PH [S04]; SURF [S04] |
| S05 | Duplo toque no CTA | o `Button` em `loading` engole; o recibo HTTP devolve o mesmo `chargeId` | (nada novo) | um voo só | TOL [S05]; CTC [S05] |
| S06 | Duas telas, mesmo valor e tipo | a reserva devolve o mesmo `chargeId` (`payment-charges.service.ts:2190-2198`); a 2ª tela vê `origin: other` | **Já está na Salão 1** / Enviada por Ana há 0:40 | H (pronto, sem voo) | TOL [S06]; CTC [S06] |
| S07 | Duas telas, valor ou tipo diferente | 409 `TERMINAL_CHARGE_ACTIVE` com `liveCharge`; a 2ª tela **adota** a viva | **Outra cobrança está na Salão 1** / R$ 54,00 débito · cancele para trocar | troca no lugar (`.ds-btn-content`) (`warning`) | TOL [S07]; CTC [S07] |

### 3.2 Aparelho e bloqueios antes do envio

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S08 | Aparelho preferido ocupado, irmão livre | `resolveTerminalForCharge` → `FREE_SIBLING` | chip: **Salão 2** · a Salão 1 está ocupada | J no chip | RES [S08]; CTX [S08] |
| S09 | Empate (duas livres, sem posse nem posto) | `suggested: null`; a fileira abre; escolher chama `hold` | **Qual maquininha?** / A escolha vale até o fim do turno | fileira em fila (`--ros-stagger`) | RES [S09]; CTC [S09] |
| S10 | Ocupada por cobrança do MaWall | P2002 do índice `PaymentCharge_one_live_order_per_device` → 409 `TERMINAL_BUSY` `{ busy: { chargeId, billLabel, elapsedSec } }` antes da rede | **Salão 1 ocupada · Mesa 4** / Use outra maquininha ou espere | I (`error`) | TOL [S10]; CTC [S10] |
| S11 | Ocupada por order fora do MaWall | 409 `already_queued_order_for_terminal` → NOT_SENT:BUSY_EXTERNAL | **Salão 1 tem outra cobrança na tela** / Finalize ou cancele na maquininha | I (`error`) | ADP [S11]; TOL [S11] |
| S12 | Fora do PDV ou reinício pendente | contexto `readiness: NEEDS_RESTART | NOT_PDV`; a reserva recusa 503 `TERMINAL_NOT_READY` | **Salão 1 precisa reiniciar** / Desligue e ligue a maquininha | chip em aviso, sem envio | CTX [S12]; CTC [S12] |
| S13 | Conta MP desconectada (401) | NOT_SENT:REVOKED; refresh e cancel → 503 `TERMINAL_ACCOUNT_REVOKED` | **Mercado Pago desconectado** / Chame o gerente para reconectar | I (`error`) | ADP [S13]; TOL [S13] |
| S14 | Aparelho de outra conta (403) | NOT_SENT:OTHER_OWNER; `inService = false` | **Esta maquininha é de outra conta** / O gerente corrige em Recebimento | I (`error`) | ADP [S14]; TOL [S14] |
| S15 | Parcelado abaixo do mínimo | 400 `minimum_amount_not_met` → NOT_SENT:MIN_AMOUNT | **Parcelado não aceito neste valor** / Cobre à vista ou em menos parcelas | I; parcelas voltam a 1x com `RollingNumber` | ADP [S15]; CTC [S15] |
| S16 | Valor acima do restante | `blocked(OVER_REMAINING)` sem rede (o servidor também recusa, mapa-point-legado §2.2 passo 5) | **Acima do que falta (R$ 30,00)** / Ajuste o valor para cobrar | anel de perigo no campo, uma volta | PH [S16]; CTC [S16] |
| S17 | O restante mudou com a tela aberta | `blocked(REMAINING_CHANGED)`; o CTA desarma 300 ms | **O restante mudou para R$ 30,00** / Toque Usar R$ 30,00 para cobrar | `RollingNumber` no valor | PH [S17]; CTC [S17] |
| S18 | Conta dividida sem parte | `blocked(SPLIT_REQUIRED)`; usa `effectiveBillSplitId` | **Escolha de quem é a parte** / A maquininha cobra uma parte por vez | — | CTC [S18] |
| S19 | Pix online vivo na mesma conta | `blocked(OTHER_CHARGE_LIVE)` | **Há um Pix aguardando nesta conta** / Cancele o Pix para usar a maquininha | — | TOL [S19] (migrado do legado); CTC [S19] |
| S20 | Filial sem liberação | contexto `enabled` Smart falso, `reason: BRANCH_NOT_RELEASED`; a Mini continua | (a Smart não aparece) | — | CTX [S20]; SURF [S20] |
| S21 | Sem `bill.payment.register` | contexto 403; o bloco não monta | (nada) | — | CTX [S21]; SURF [S21] |

### 3.3 Envio, espera e retomada

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S22 | Order em `created` por 15 s (aparelho sem rede) | view `hint: DEVICE_NOT_PICKED`; aos 45 s `DEVICE_STUCK` | **A Salão 1 ainda não pegou** / Aperte Atualizar na maquininha → **Ela está ligada e com sinal?** / Cancele e use outro meio | tela do glifo a 0,55; ponto respira 3× (`warning` uma vez) | PH [S22]; TOL [S22] |
| S23 | Espera longa em `at_terminal` | nada; tempo como texto | linha: há 2:04 · vence 20:47 | **zero quadros** depois do 3º ciclo | MOT [S23]; bench PK-21 |
| S24 | Faltam 30 s para vencer | pavio com `animation-delay` negativo calculado contra `serverNow` | linha: vence em 0:30 | `maq-fuse` | CTC [S24] |
| S25 | Provedor fora no POST (5xx, timeout) | DISPATCHING; resposta **201** com a fase; repete em 2, 5, 10… s | **Confirmando com o Mercado Pago…** / Não cobre de novo ainda | o cartão nasce; nada gira no cartão | TOR [S25]; ADP [S25] |
| S26 | Resposta perdida, order criada | a repetição com a mesma chave devolve a order → QUEUED/ON_DEVICE | (passa para "Na Salão 1: aproxime…") | `playOperationalChange`, sem repetir o voo | TOR [S26] (dublê grava no 1º POST e dá timeout; no 2º devolve a mesma); ADP [S26] (corpo byte a byte) |
| S27 | 90 s sem resposta nenhuma | EXPIRED:UNCONFIRMED; vigia 30 min; aparelho e alvo livres | **Não confirmamos o envio** / Se aparecer na maquininha, cancele lá | F em âmbar (`warning`) | TOR [S27] |
| S28 | Webhook chega antes de o id ser gravado | lookup por `terminalIntentId` falha → fallback por `external_reference` do corpo, **só** se `rail = TERMINAL ∧ terminalIntentId IS NULL`; reconsulta `GET /v1/orders/{data.id}` e confere `external_reference = charge.id` e `terminal_id`; grava o id por CAS | (invisível) | — | WH [S28]; TOR [S28] |
| S29 | Webhook repetido | convergência idempotente: CAS não acha PENDING; razão pela chave `payment-charge:{id}` | — | nenhum | WH [S29]; TOL [S29] (2 avisos → 1 lançamento) |
| S30 | Webhook fora de ordem | a consulta decide; posto e versão monotônicos | — | — | MAQ [S30] (tabela inteira estado × evento, inclusive proibidos); WH [S30] |
| S31 | Webhook nunca chega | tela por C; sem tela, V pega PENDING sem consulta há 60 s | (telas normais) | — | TOR [S31] |
| S32 | Assinatura inválida | 401 (existe); nada muda | — | — | WH [S32] |
| S33 | GET 5xx ou circuito aberto em `at_terminal` | refresh devolve a view do banco com `connection: 'stale'`, `syncedAgoSec`; **nunca 500** | **Sem resposta do Mercado Pago** / A cobrança segue na maquininha | linha de estado em aviso | TOR [S33]; CTC [S33] |
| S34 | A rede do celular cai | `connection: lost`; a consulta pausa; volta com `online` + realtime | **Sem internet neste aparelho** / A cobrança continua na maquininha | linha em aviso; ao voltar, `playOperationalChange` | PH [S34]; CTC [S34] |
| S35 | F5 / reabrir a mesa | o contexto traz `live` → fase em rebase → a consulta retoma | **Na Salão 1: aproxime o cartão** / Retomado · há 1:04 | H (kicker "Retomado" estático por 6 s) | SURF [S35] (cada tela); CTC [S35] |
| S36 | Garçom sai da mesa ou troca de celular | `WaiterShell` lê `GET /payments/terminal-charges/live?mine=1` | pílula: **Mesa 7 · R$ 54,00 na Salão 1** / há 0:42 · toque para abrir | pílula sobe só na criação | SURF [S36]; CTX [S36] |
| S37 | Aprovado com o app fechado | W liquida; evento realtime invalida | ao voltar: **Conta quitada** (estático) | **sem** celebração | TOL [S37]; PH [S37] (`celebratedChargeIds`) |
| S38 | Aba oculta durante a mudança | `motionBeat(…, visible=false)` = não anima; salto ≥ 3 revisões toca só o verbo final | (estado final) | rebase ou verbo final | PH [S38] |

### 3.4 Recusa, cancelamento, vencimento

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S39 | `rejected_by_issuer` | DECLINED | **Recusado pelo banco** / Peça outro cartão ou outro meio | D (`error`) | MAQ [S39]; CTC [S39] |
| S40 | `insufficient_amount` / `amount_limit_exceeded` | DECLINED | **Saldo ou limite insuficiente** / Peça outro cartão ou outro meio | D (`error`) | MAQ [S40]; PH [S40] |
| S41 | `card_disabled` / `high_risk` / `required_call_for_authorize` | DECLINED (frase neutra, sem jargão de antifraude) | **Este cartão não passou** / Peça outro cartão ou outro meio | D (`error`) | MAQ [S41]; PH [S41] |
| S42 | `max_attempts_exceeded` / `bad_filled_card_data` / `processing_error` / `invalid_installments` / desconhecido | DECLINED | **Senha ou leitura do cartão falhou** / Cobre de novo com o cartão inserido | D (`error`) | MAQ [S42]; PH [S42] (todo `status_detail` documentado tem frase) |
| S43 | Cancelar em `created` | `terminalCancelRequestedAt` → `POST …/cancel` → 200 → CANCELLED:API | **Cobrança cancelada** / Nada foi cobrado | E (`confirm`) | ADP [S43]; TOL [S43] |
| S44 | Cancelar em `at_terminal` na Smart | 202 → CANCEL_REQUESTED → W `canceled` | **Cancelando na Salão 1…** → **Cobrança cancelada** / Nada foi cobrado | ondas recolhem; E no fim (`confirm`) | ADP [S44]; TOL [S44] |
| S45 | Cancelar em `at_terminal` na Pro (409 `cannot_cancel_order`) | continua ON_DEVICE com `cancelHint: ON_DEVICE`, `device.family: PRO` | **Cancele na própria maquininha** / Segure o botão vermelho e confirme | o botão vira texto; risco âmbar no `.maq-glyph-key` (`warning`) | ADP [S45]; CTC [S45] |
| S46 | Corrida: cancelamento pedido, cliente pagou | `processed` vence → SETTLED | **O cliente pagou antes de cancelar** / Visa •••• 1234 · aut. 123456 | C sem o voo de celebração (`success`) | TOL [S46]; CTC [S46] |
| S47 | Cancelado no aparelho | W `canceled_on_terminal` → CANCELLED:TERMINAL | **Cancelada na maquininha** / Cobre de novo ou use outro meio | E (`warning`) | WH [S47]; TOL [S47] |
| S48 | A resposta do cancelamento se perde | fica CANCEL_REQUESTED; o 2º toque usa `mw-cancel-<id>-<n+1>` | **Cancelando na Salão 1…** / Aguarde a maquininha confirmar | ponto respira 3×; nada gira no cartão | TOR [S48] |
| S49 | Cancelar em DISPATCHING | CANCELLED:UNCONFIRMED_DISPATCH; vigia 30 min; nunca repete o POST | **Envio cancelado** / Se aparecer na maquininha, cancele lá | E em âmbar (`warning`) | TOR [S49] |
| S50 | Venceu (`order.expired`) | EXPIRED:PROVIDER | **A maquininha não recebeu o cartão** / Cobre de novo quando o cliente puder | F: pavio em zero, valor riscado (`warning`) | TOL [S50]; WH [S50] |

### 3.5 Conferência (`action_required`)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S51 | `action_required` | REVIEW; atenção `TERMINAL_REVIEW` | **Confira na tela da maquininha** / Ela mostrou aprovado? | G: "?" no glifo, anel âmbar respira 3× (`warning`) | TOV [S51]; CTC [S51] |
| S52 | "Aprovou" e o pagamento existe | busca (#27) acha → SETTLED | **Procurando o pagamento…** → **Aprovado** / Visa •••• 1234 · aut. 123456 | botão em `loading`; depois C | TOV [S52] |
| S53 | "Aprovou" e nada achado | REVIEW_SEARCHING; a varredura continua procurando por 24 h | **Ainda não achamos o pagamento** / Confira de novo ou toque Não aprovou | G | TOV [S53]; PH [S53] (nenhuma fase PENDING oferece outro meio) |
| S54 | "Não aprovou", mas o MP diz aprovado | a busca acha → SETTLED (a verdade do provedor vence) | **O Mercado Pago confirmou: aprovado** / Visa •••• 1234 · aut. 123456 | C sem voo (`success`) | TOV [S54] |
| S55 | "Não aprovou" e nada achado | RELEASED; vigia 24 h; achado depois → LATE_PAYMENT | **Conta liberada** / Se o pagamento aparecer, o gerente vê | E neutro (`confirm`) | TOV [S55] (com e sem pagamento tardio) |
| S56 | REVIEW sem resposta há 2 min | alerta `PAYMENT_TERMINAL_REVIEW` (CRITICAL) com ramo em `inspect` que resolve sozinho | (Caixa e Central) **Mesa 4 espera conferência** / Salão 1 · R$ 54,00 · há 2 min | ponto da faixa respira 3× | TOV [S56]; spec de alerta no molde `estorno-morto-fecha-o-alerta.spec.ts` |

### 3.6 Dinheiro que chegou com problema

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S57 | Aprovado, o razão recusou | POST_BLOCKED; varredura retenta; view `attention: SETTLE_BLOCKED`; **a consulta para** | **Aprovado no cartão · falta lançar** / Toque Tentar lançar ou chame o gerente | ✓ verde fica + crachá âmbar (`warning`) | TOR [S57]; CTC [S57] |
| S58 | A conta já estava paga por outro meio | `TARGET_ALREADY_PAID`; "Estornar R$ 54,00" exige `bill.payment.reverse` + step-up | **Conta já estava paga** / Estorne R$ 54,00 no cartão do cliente | G (`warning`) | TOR [S58] |
| S59 | Valor pago difere | AMOUNT_HELD (`AMOUNT_UNVERIFIED`); não lança | **Valor no cartão difere do cobrado** / O gerente confere antes de lançar | G (`warning`) | TOL [S59] |
| S60 | Tipo inesperado (`voucher_card`, `qr`, `account_money`) | PAID + `TERMINAL_METHOD_UNMAPPED:<tipo>` → POST_BLOCKED; nunca vira `CARD_TERMINAL_CREDIT` | **Pago com outro meio na maquininha** / O gerente lança e confere | G (`warning`) | MAQ [S60]; TOL [S60] |
| S61 | Caixa fechado | `walletReason` → carteira (existe); a view traz `postedTo: 'wallet'`; aviso antes de enviar | antes: **Caixa fechado** / O cartão entra na carteira da filial → depois: **Aprovado** / Lançado na carteira · caixa fechado | sem extra | TOL [S61]; CTC [S61] |
| S62 | Conta do MP trocada entre envio e pagamento | conferência de `accountRef` → POST_BLOCKED `TERMINAL_ACCOUNT_CHANGED` | **Pago em outra conta do Mercado Pago** / O gerente confere antes de lançar | G (`warning`) | TOR [S62] |
| S63 | Pagamento tardio depois de final | LATE_PAYMENT + alerta `PAYMENT_TERMINAL_LATE`; ações por permissão | (Caixa) **Pagamento chegou depois · Mesa 4** / R$ 54,00 · lance na conta ou estorne | linha chega com `data-operational-change` | TOR [S63]; TOV [S63] (adopt e refund) |
| S64 | Chargeback de pagamento da Smart | `topic_chargebacks_wh` → `settleFromChargebackNotice` por `providerChargeId` (existe) | (Conta) pílula "Contestado" | atenção `DISPUTE` (existe) | TOL [S64] (1º teste de disputa com `rail: TERMINAL`) |
| S65 | Estorno total pela Conta | `RefundIntent` com ramo TERMINAL/orders → `POST /v1/orders/{id}/refund`, chave `refund-intent:{id}`; `425`, `428`, `409 refund_period_exceeded`, `409 refund_in_progress` traduzidos | **Estorno pedido** / O Mercado Pago confirma em instantes | padrão de estorno da Conta | ADP [S65]; TOL [S65] |
| S66 | Estorno feito no aparelho ou no painel | W `order.refunded` → compensação + alerta informativo | (Conta) **Estornado na maquininha** / Lançamento compensado | — | TOR [S66] |

### 3.7 A conta muda com cobrança viva

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S67 | Desconto ou taxa de serviço com cobrança TERMINAL viva | guarda nova no caminho de desconto/taxa (ponto exato NÃO MEDIDO; o PK-10 localiza) → 409 `TERMINAL_CHARGE_LIVE_LOCK` | **Cancele a cobrança na maquininha** / Depois mude a conta | o botão que provocou fica, motivo embaixo | TOL [S67] |
| S68 | Item cancelado com cobrança armada | 409 existente (`orders.service.ts:3049-3058`, desenho resiliência) | **Cobrança na maquininha em curso** / Conclua ou cancele antes do item | — | teste existente; SURF [S68] |
| S69 | Gorjeta: valor acima do restante | o campo recusa antes do envio (o servidor recusa cartão acima do restante) | **Cartão cobra só o que falta** / Gorjeta no cartão ainda não existe | campo em perigo, sem tremor | PH [S69] |
| S70 | Parte A na Smart, parte B no Pix | alvos diferentes não se travam; o mesmo alvo trava | (chip da parte) **Na Salão 1** | ponto vivo no chip da parte | TOL [S70] |

### 3.8 Point Mini e plano B

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S71 | Mini, caminho feliz | busca automática; candidato depois de `armedAt − 60 s` → slot "Usar Visa •••• 1234"; um toque → `registerCardMachinePayment` | **Cobre R$ 54,00 na Mini** / Pelo app do Mercado Pago → **Achamos: Visa débito •••• 1234** / Aprovado às 20:41 · toque Usar | K (Trânsito inverso) → C (`confirm` ao achar, `success` ao registrar) | CTM [S71]; MINI [S71] |
| S72 | Dois pagamentos iguais | lista os dois; o primário fica inerte | **2 cartões de R$ 54,00** / Confira o final do cartão com o cliente | candidatos em fila | CTM [S72] |
| S73 | Mini cobrada com valor **menor** | "Cobrou outro valor?" → `anyAmount=1` → candidato com `amountCents` e `fitsRemaining`; registra o valor do pagamento | **Achamos R$ 45,00 (faltam R$ 9,00)** / Usar e cobrar o resto depois | diferença em âmbar | MINI [S73]; CTM [S73] |
| S74 | Mini cobrada com valor **maior** | candidato com crachá "acima da conta", desabilitado | **R$ 64,00 é mais que a conta** / Estorne no app e cobre de novo | crachá em perigo | MINI [S74]; CTM [S74] |
| S75 | O mesmo pagamento em duas mesas | `CardMachineReceipt` único → 409 `ALREADY_LINKED` | **Este pagamento já foi usado** / Escolha outro ou registre sem vínculo | linha sai (`ExitPresence`) | MINI [S75] |
| S76 | Pagamento de cobrança integrada aparece | a listagem exclui `external_reference` (existe); `prepareLink` passa a **recusar** pagamento cujo `external_reference` casa com uma `PaymentCharge` do tenant | (não aparece; id digitado recusado) **Este pagamento é de cobrança integrada** / O gerente resolve na fila de atenção | — | MINI [S76] |
| S77 | 10 min sem nada | `link_none` | **Nenhum cartão de R$ 54,00** / Procure de novo ou cobre outro valor | ponto para | CTM [S77] |
| S78 | F5 com a Mini armada | relê `armedAt` do `localStorage`; outro aparelho não tem: "Já cobrei" lista 30 min | **Cobre R$ 54,00 na Mini** / Retomado · procurando há 1:10 | H | CTM [S78] |
| S79 | Smart indisponível (fora do ar, STANDALONE) e conta MP ativa | o motivo fica no bloco + "Procurar pagamento na conta" (fluxo da Mini) | **Salão 1 fora do modo integrado** / Cobre nela e procure o pagamento aqui | J para o glifo da Smart com a linha da Mini | CTC [S79] |

### 3.9 Plataforma, acessibilidade, desempenho

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S80 | Aparelho virtual (sandbox) | bandeja `.maq-sim`: Aprovar débito · Aprovar crédito 2x · Recusar · Cancelar no aparelho · Expirar · Pedir conferência → `POST …/terminal/simulate` → `POST /v1/orders/{id}/events`; 404 fora do sandbox | chip: **Virtual** · teste | a coreografia real | TOL [S80]; CTC [S80] |
| S81 | Movimento reduzido | estados finais idênticos; pavio vira texto; sem voo | textos iguais | Silêncio (§7.5) | MOT [S81]; gate de navegador |
| S82 | Modo leve (Mac do dono) | nenhuma regra com `backdrop-filter`; nenhum `infinite` além do `ds-spin` | — | — | MOT [S82]; `pnpm bench:web:mac-intel` (zero quadros) |
| S83 | Teclado e leitor de tela | foco fica no botão que disparou; `role="status"` nas fases, `role="alert"` em recusa e conferência; o foco só vai à ação primária se já estava dentro do cartão | — | — | CTC [S83] |

---

## 4. Telas

### 4.1 Um componente, cinco superfícies

**Arquivos novos** em `web/components/billing/card-terminal/`:

| Arquivo | Papel |
| --- | --- |
| `CardTerminalCharge.tsx` | O bloco: `.maq-slot` com o idle (chip, tipo, parcelas, CTA), o cartão vivo e o recado |
| `CardTerminalChargeLazy.tsx` | `lazy(withLocalePart("cardTerminal", () => import("./CardTerminalCharge")))` + `Suspense` com o esqueleto da **mesma altura**, sem shimmer (`.maq-skeleton`). É o que as cascas importam |
| `CardTerminalLive.tsx` | O cartão vivo (cabeça, valor, frase falada, estado, pavio, ações, comprovante, bandeja de simulação) |
| `CardTerminalGlyph.tsx` | O glifo SVG `viewBox="0 0 48 64"`, `stroke="currentColor"` 1,5, sem gradiente; variantes `smart`, `pro`, `mini`, `virtual`; camadas `.maq-glyph-body`, `.maq-glyph-screen`, `.maq-glyph-content` (valor, ondas, ✓, ✕, ?, !), `.maq-glyph-key` (botão vermelho da Pro), `.maq-glyph-waves` |
| `CardTerminalDevicePicker.tsx` | Chip + fileira `.maq-devices` (prontos, ocupados com "Mesa 12 · R$ 48,00", indisponíveis com motivo, Mini no fim); "Ficar com esta" (hold) e "Usar sempre nesta tela" (station) |
| `CardTerminalMini.tsx` | O modo Mini (`link_*`): valor grande, Copiar, candidatos `.maq-candidates` |
| `CardTerminalLiveStrip.tsx` | `variant="pill"` (garçom) e `variant="strip"` (Caixa: "Na maquininha agora") |
| `use-card-terminal-charge.ts` | O hook: contexto, reidratação, consulta, realtime, ações, `celebratedChargeIds`, `seenRevision` |
| `use-card-machine-candidates.ts` | A busca da Mini (cadência, `since`, `anyAmount`), extraída de `CardMachineLinkPicker.tsx:103-115` |
| `card-terminal-motion.ts` | Coreografias WAAPI atrás de `motionAllowed(el)` (aba visível, sem movimento reduzido, elemento na tela); tokens por `readDurationToken`/`readEasingToken` (`ui/flip.ts:270-285`, mapa-motion §1.4) |
| `card-terminal.css` | A folha única, importada pelo componente (viaja com o chunk; nunca no entry) |
| `index.ts` | Exporta só o `CardTerminalChargeLazy`, o `CardTerminalLiveStrip` e os tipos |

**Puros**, testáveis por `node --test`: `web/lib/card-terminal-phase.js` (`phaseFromView`, `nextPhase`, `pollDelayMs`, `motionBeat`, `resolveLiveTerminalCharge`, `queuedHint`, `cancelPlan(family, phase)`, `installmentsMode(family)`, `declineCopyKey(statusDetail)`, `phaseTone`, `phaseActions`), `web/lib/card-terminal-mini.js` (`miniPollDelayMs`, `suggestCandidates(list, armedAt)`), `web/lib/card-terminal-copy.js` (motivo → chave i18n por superfície; `pointUnavailableTextKey` de `lib/point-terminal.js` passa a aceitar `"card-terminal"`).

**Props:**

```ts
type CardTerminalSurface = "waiter" | "table" | "billing" | "sell" | "cash";
<CardTerminalChargeLazy
  surface={surface}
  billId={bill.id}
  billSplitId={effectiveBillSplitId}   // nunca o cru (defeito 1, mapa-telas §1)
  amountCents={amountCents}            // o que esta tela vai cobrar
  remainingCents={remaining}           // teto; acima: S16
  kind={kindFromTile}                  // mesa: vem do azulejo; demais: chips internos
  blocked={localBlock}                 // { reason, values } ou null
  flyFrom={totalRef}                   // de onde o valor sai (Transito)
  paidTarget={paidRef}                 // onde o ponto pousa no aprovado
  primarySlot={ctaSlotEl}              // portal para o slot fixo do hospedeiro (garcom, Vender celular)
  layout="sheet" | "lane" | "inline" | "row"
  onSettled={(bill) => ...}            // rele a conta, monta o recibo
  onPaidInFull={() => ...}             // "Liberar mesa" / "Finalizar" / "Nova venda"
  onLiveChange={(live) => ...}         // trava o registro manual da tela
  onManual={() => ...}                 // abre a anotacao manual da casca
/>
```

**Regras para todas as telas:**
- **Sem toast.** O componente não importa `toast` e não recebe `onNotify` (MOT prova).
- **Célula única de altura fixa** `.maq-slot { display: grid; grid-template-areas: "stack"; min-block-size: var(--maq-slot-h); }`, filhos com `grid-area: stack`. Idle, vivo e recado trocam em cross-fade, **sem `height` animado**. Todas as fases cabem na altura porque as frases têm ≤ 2 linhas e as ações ≤ 2.
- O **recado** (`.maq-note`) mora fora dos ramos vivo/idle (molde `WaiterCheckout.tsx:2207-2223`, mapa-motion §7) e só some quando o operador escolhe outro meio ou cobra de novo.
- `onLiveChange(true)` troca o botão de registrar da casca pela frase "Há uma cobrança na maquininha / Conclua ou cancele antes de registrar".
- O registro manual só aparece **depois** de o contexto responder (antes, botão em `loading` curto), o que evita o 409 de M-e.
- Alvo de toque: `min-block-size: 44px` literal em todo botão da folha (a densidade compacta baixa `--ros-control-md` para 38 px, mapa-motion §1.3); botão primário `size="lg"` (48 px) no celular.

### 4.2 Reidratação (todas as telas)

1. A casca monta `CardTerminalChargeLazy` assim que a conta está na tela (não espera o toque). O chunk e a parte `cardTerminal` chegam juntos (`withLocalePart`).
2. Enquanto o chunk não chega: esqueleto da mesma altura (`.maq-skeleton`: botão desenhado sem texto em `--ros-surface-soft`, **sem** `ds-skeleton-pulse`, que é infinito).
3. `GET /payments/bills/:billId/card-terminal?surface=…&station=…` (query key `["bill", billId, "card-terminal", surface]`, invalidada pelo prefixo `bill` a cada `bill.*`/`payment.*`, `realtime-query-router.ts:16-26, 159`). Com `live`: o cartão aparece **pronto**, sem entrada, kicker "Retomado" por 6 s, e um `refresh` (coalescido) é pedido.
4. `recent` (a última cobrança morta há < 2 min) devolve o recado final depois do F5 ("Recusado pelo banco" continua para quem recarregou).
5. Mini: `armedAt` do `localStorage` reabre `link_waiting` com "procurando há m:ss".
6. Viva em **outra** parte: o chip da parte ganha o ponto vivo, e a parte atual segue livre.

### 4.3 Garçom (`web/waiter/routes/WaiterCheckout.tsx`, celular 360-430 px)

- **Onde:** a seção `<section className="wt-panel wt-terminal">` (`WaiterCheckout.tsx:2184-2432`, mapa-telas §1) sai. O bloco entra no mesmo lugar (depois do Pix, antes da observação) com `layout="sheet"`, e o **slot primário é o botão do `.wt-actions-fixed`** (`:1600, :2523`) por portal (`primarySlot`), enquanto o método escolhido for Débito/Crédito e o contexto oferecer Smart ou Mini. Os azulejos `DEBIT_MACHINE`/`CREDIT_MACHINE` de `METHODS` (`:89-95`) ganham um ponto de 6 px no canto no tom da prontidão.
- **360-390 px:** em coluna. Chip do aparelho em pílula de 44 px ("● Salão 1 · com você"); chips Débito e Crédito (2 × 48 px, o trilho de 3rem de `waiter-v3.css:3248-3265`); parcelas como `select` nativo só na Pro com crédito; o CTA é o botão do rodapé fixo, a toda a largura menos 2 × 16 px, `min-block-size: 3rem`.
- **Ao enviar: "a barra vira o cartão".** O cartão vivo sobe como folha `.maq-dock` presa acima de `.wt-actions-fixed`: FLIP do retângulo do botão do rodapé para o da folha (só `transform`, `--ros-duration-drawer` + `--ros-ease-drawer`), conteúdo em fila depois. Altura máxima `46dvh`; o puxador `.maq-dock-handle` (44 px de alvo) recolhe para uma **pílula de 56 px** (`transform: translateY(calc(100% - 56px))`, mesma mola). A folga da página (`.wt-checkout-page`, `waiter-v3.css:1925-1927`) cresce pela variável `--maq-dock-reserve`.
- Enquanto a cobrança vive, as ações da folha **substituem** a CTA de registrar: só um primário ao alcance do polegar.
- **≥ 40rem:** a folha vira um cartão inline de 28rem, centrado.
- **Pílula viva fora do checkout:** `WaiterShell.tsx` monta `CardTerminalLiveStrip variant="pill"` (`GET /payments/terminal-charges/live?mine=1`, query key `["bill", "terminal-live", "mine"]`, realtime + 10 s com aba visível). Sobre a barra inferior: "Mesa 7 · R$ 54,00 na Salão 1 · 0:42"; toque → `/waiter/tables/:id/checkout`.
- **i18n:** `withLocalePart(["waiter", "cardTerminal"], …)` no carregador do garçom (`app/App.tsx:45`).
- **Defeitos corrigidos de passagem** (mapa-telas §1): `effectiveBillSplitId`; bloqueio por `remainingChanged` e `amountCents > remaining`; erro dentro do bloco, nunca no slot geral; reidratação; saída para "falta lançar"; apelido no lugar do id; `splitRemainingCents` passa a `payment-balances.ts:4-13`; háptica `confirm` no envio (hoje `success`, `WaiterCheckout.tsx:942`, mapa-motion §6).

### 4.4 Mesa / PDV (`web/components/table-action/PaymentPanel.tsx`)

- **Gatilho:** no cartão de ação, entre "Gerar QR Pix" e `paypanel-register` (`PaymentPanel.tsx:1684-1686`, mapa-telas §2): o bloco em `layout="lane"` com só o CTA ("Cobrar R$ 54,00 na Salão 1") e o chip numa linha acima, aparecendo com o azulejo Débito/Crédito escolhido. **Sem fileira nova de controles**: o tipo vem do azulejo; as parcelas (Pro + crédito) aparecem no cartão vivo em `choosing` antes de "Enviar".
- **Cartão vivo** na faixa `.paypanel-live` (`:929-1016`): `@container paycol` < 600 px empilha abaixo do cartão de ação; ≥ 600 px segunda faixa; ≥ 800 px a terceira faixa (o lugar desenhado para "a espera da maquininha"). Teto de **300 px** (`--maq-slot-h: 17rem`) dentro do orçamento de ~515 px (mapa-motion §7). Glifo 56×74 à esquerda, texto à direita. Nenhum `@media` novo (`table-operation-design.test.mjs:814`).
- **Mini:** sem Smart pronta, o mesmo gatilho diz "Cobrar R$ 54,00 na Mini"; o `CardMachineLinkPicker` sai da faixa (substituído pelo modo Mini do bloco).
- **Sem toast:** as mensagens do fluxo **não** passam por `onNotify` (`TableOperationModal.tsx:2569-2573`).
- **Nomes:** `TERMINAL_METHODS`/`terminalMethod`/`terminalWaiting` continuam sendo os manuais; o código novo usa `cardTerminal*`.
- A barra de progresso, já que o pacote mexe ali, passa de `width` para `transform: scaleX` (`payment-panel.css:232-238`).
- **Teclado (desktop):** com aparelho pronto, o CTA é o primeiro foco do cartão de ação; `Enter` cobra.

### 4.5 Conta (`web/components/billing/BillDetailPanel.tsx`)

- Na folha "Receber", dentro de `.bil-pix` ao lado do `PixChargeButton` (`:1253-1262`), `layout="inline"`; o cartão vivo fica **dentro** da folha, que já rola (`billing-v2.css:2157-2166`). `--maq-slot-h: 16rem`.
- `RegisterPaymentForm` recebe `disabled` com o motivo visível enquanto a cobrança vive.
- **Larguras:** > 80rem o cartão ocupa a largura do livro (540 px); ≤ 80rem livro 24-26rem com glifo 48×64; ≤ 64rem uma coluna.
- **Recibo:** a linha nova do histórico chega com `data-operational-change` uma vez; o recibo `.bil-rc` rola o "Pago"; a barra `bil-progress-track i` passa de `inline-size` para `scaleX` (`billing-v2.css:1342-1348`).

### 4.6 Vender (`web/components/sell/SellCenter.tsx`)

- Em `.sell-receive` (`:928-977`), **acima** do `RegisterPaymentForm`, como bloco primário quando há Smart ou Mini; o formulário manual recolhe em "Outra forma de pagamento" (`details` com seta que gira 90° em `--ros-duration-fast`).
- **Continuidade da cena:** "Registrar venda" segura o sucesso 1,4 s (`SellCenter.tsx:249-253`); o Trânsito do envio sai do **total da sacola** (`flyFrom` = o `RollingNumber` do total, `:1179`): o item voou para o total, e o total voa para a maquininha.
- **≤ 760 px:** o cartão vivo vira a folha `.maq-dock` acima da `.sell-bar` (`sell.css:913`), e o slot primário é o botão da barra. **≥ 1024 px:** na sacola, abaixo do total.
- Reidratação: `lastSale` não traz `paymentCharges` (`:220-223`); o contexto lê pela `billId`.
- Aprovado e quitado: o slot vira "Nova venda" (venda de balcão inteira: montar + 2 toques).

### 4.7 Caixa (`web/components/cash/PendingBillsPanel.tsx` e `CashCenter.tsx`)

- **Primeiro** botão rápido "Cartão" na linha expandida `.cash-pending-methods` (`QUICK_METHODS`, `:36-41`, mapa-telas §5): um toque cobra o restante do alvo. O cartão vivo ocupa a própria linha (`layout="row"`, `--maq-slot-h: 13rem`, glifo 40×54 à esquerda, ações à direita), em `@container` da linha.
- Props novas: `onCardTerminalSettled(billId)` (o `CashCenter` faz o que `settlePendingBill` faz, `:527-569`) e o alvo por `billPaymentTargets`.
- **Faixa "Na maquininha agora"** (`CardTerminalLiveStrip variant="strip"`) no topo: todas as cobranças vivas da filial (`GET /payments/terminal-charges/live`), com `review`, `attention`, `silent` e `LATE_PAYMENT` primeiro. Toque abre a conta. É onde S56 e S63 aparecem para quem resolve.
- O CSS novo vai na folha do componente com tokens `--ros-*`; o legado `styles.css` (que só encolhe) não é tocado.
- `StuckChargesSection` (`GatewayPanel.tsx:272`) ganha as classes novas (§6.9).

### 4.8 Delivery

Fora desta versão: a baixa do delivery é registro depois do fato (mapa-telas §6). Fica anotado, sem código.

### 4.9 Tabela de larguras

| Superfície | Largura | Glifo | Cartão vivo | Slot primário | `--maq-slot-h` |
| --- | --- | --- | --- | --- | --- |
| Garçom | 360-430 px | 44×58 | `.maq-dock` acima do rodapé | botão do `.wt-actions-fixed` | folha até `46dvh` |
| Garçom | ≥ 40rem | 56×74 | cartão inline 28rem | idem | 15rem |
| Mesa | `paycol` < 600 px | 48×64 | empilha | lugar do gatilho | 17rem |
| Mesa | `paycol` ≥ 800 px | 56×74 | faixa 3 | idem | 17rem |
| Conta | folha Receber | 48-56 | na folha | botão do bloco | 16rem |
| Vender | ≤ 760 px | 44×58 | `.maq-dock` acima da `.sell-bar` | botão da barra | folha |
| Vender | ≥ 1024 px | 56×74 | na sacola | botão do bloco | 16rem |
| Caixa | linha | 40×54 | na linha | 1º rápido | 13rem |

### 4.10 Texto (parte preguiçosa `cardTerminal`, pt-BR e en-US)

Arquivos `web/i18n/locales/parts/pt-BR.cardTerminal.ts` e `en-US.cardTerminal.ts`; `"cardTerminal"` em `LOCALE_PARTS` (`web/i18n/index.ts:33`) e em `I18N_NAMESPACES` (`scripts/lib/journey-smoke-contract.mjs:150-156`). As chaves `cardMachine.*` do núcleo (`pt-BR.ts:2141-2157`) migram para `cardTerminal.mini.*` no PK-15 (devolve bytes ao núcleo).

| Grupo | Chaves |
| --- | --- |
| Ações | `cardTerminal.cta.{send, sendMini, sendNext, again, otherMethod, manual, cancel, approved, notApproved, checkAgain, checkNow, retrySettle, refund, callManager, releaseTable, finish, newSale, useRemaining, pickOther, useCandidate, notThis, alreadyCharged, searchAgain, otherAmount, copyAmount, copied, searchAccount, restarted, seeCharge}` |
| Chip e motivo | `cardTerminal.chip.{device, mini, virtual, busy, choose, holdMine, stationAlways}`; `cardTerminal.why.{LIVE, CHOSEN, HELD_BY_ME, STATION, SURFACE_FLOOR, SURFACE_COUNTER, SURFACE_CASH, LAST_USED, FREE_SIBLING, heldBy}` |
| Tipo | `cardTerminal.kind.{debit, credit}`, `cardTerminal.installments.{preset, device}` |
| Fases | `cardTerminal.phase.{DISPATCHING, QUEUED, QUEUED_SLOW, QUEUED_STUCK, ON_DEVICE, CANCEL_REQUESTED, CANCEL_ON_DEVICE_PRO, CANCEL_ON_DEVICE_SMART, REVIEW, REVIEW_SEARCHING, PROVIDER_SILENT, APPROVED, APPROVED_WALLET, PAID_BY_RACE, CONFIRMED_ANYWAY, SETTLE_BLOCKED, TARGET_ALREADY_PAID, AMOUNT_HELD, METHOD_UNMAPPED, ACCOUNT_CHANGED, CANCELED, CANCELED_ON_TERMINAL, UNCONFIRMED, UNCONFIRMED_CANCEL, EXPIRED, RELEASED, LATE_PAYMENT, OFFLINE, STALE, ADOPTED, PAID_IN_FULL, NEXT_PART}.{title, line}`; `cardTerminal.resumed` |
| Recusas | `cardTerminal.decline.{rejected_by_issuer, insufficient_amount, amount_limit_exceeded, card_disabled, high_risk, required_call_for_authorize, max_attempts_exceeded, bad_filled_card_data, processing_error, invalid_installments, generic}.{title, line}` (PH falha se um `status_detail` documentado ficar sem frase) |
| Indisponível / bloqueio | `cardTerminal.unavailable.{NOT_PDV, NEEDS_RESTART, TERMINAL_BUSY, BUSY_EXTERNAL, OTHER_OWNER, ACCOUNT_REVOKED, PROVIDER_DOWN, MIN_AMOUNT, INSTALLMENTS, BRANCH_NOT_RELEASED}.{title, line}`; `cardTerminal.blocked.{OVER_REMAINING, REMAINING_CHANGED, SPLIT_REQUIRED, OTHER_CHARGE_LIVE, MANUAL_BLOCKED_BY_TERMINAL, CASH_CLOSED}.{title, line}` |
| Mini | `cardTerminal.mini.{waiting, found, many, none, below, above, taken, integrated, resumed}.{title, line}` |
| Tempo e a11y | `cardTerminal.time.{elapsed, expiresAt, expiresIn}`; `cardTerminal.a11y.{sent, approved, declined, review, pill}`; `cardTerminal.receipt`, `cardTerminal.receiptNoAuth` |
| Simulador | `cardTerminal.sim.{title, approveDebit, approveCredit2, decline, cancelOnDevice, expire, review}` |
| Faixa e pílula | `cardTerminal.strip.{title, empty, review, attention, late}`, `cardTerminal.pill.{line, open}` |

Os textos pt-BR são os da §3 (L1 ≤ 40, L2 ≤ 44); `card-terminal-copy-lines.test.mjs` prova os limites em pt-BR e en-US.

---

## 5. Aparelhos

### 5.1 Pareamento: Configurações > Recebimento (`web/components/settings/PointTerminalPanel.tsx`, redesenhado)

Assistente de seis passos para Smart/Pro, um cartão por aparelho (`.pt-device`), cada passo retomável, progresso em pontos que acendem em fila (`--ros-stagger`):

1. **Conta do Mercado Pago:** "Conectada · Restaurante X" (o OAuth que existe). Pré-requisito.
2. **Procurar maquininhas:** `POST /payments/terminals/discover` lê `GET /terminals/v1/list` paginado de 50 em 50 até `paging.total`. Cada linha mostra o prefixo do tipo ("Point N950"), o **final do serial** ("…3324") e o modo. O mapa tipo → nome comercial é NÃO DOCUMENTADO: o passo 3 pergunta.
3. **Qual é esta maquininha e onde fica:** "Smart" ou "Pro" (grava `family`; a sugestão pelo prefixo é só dica, nunca regra), apelido (1-40) e posto (Salão / Balcão / Caixa / Qualquer → `homeSurface`).
4. **Caixa no Mercado Pago:** o MaWall cria, se faltar, a loja da filial (`POST /users/{user_id}/stores`, uma por filial; o endereço com coordenadas vem da filial, NÃO MEDIDO onde mora) e **um caixa por aparelho** (`POST /v2/pos`, `external_id = "mw" + publicId sem hífens`, ≤ 40, `X-Idempotency-Key`). Frase: "Na maquininha, entre com a conta e escolha o caixa 'MaWall · Salão 1'".
5. **Ativar cobrança pelo MaWall:** `PATCH /terminals/v1/setup` com `PDV`, um por requisição, **fora de transação** (rota `execution: 'domain'`, achado 2 de mapa-guardrails §9). Grava `modeRequestedAt`. Estado **"Reinicie a maquininha"** com o glifo e o "power" pulsando 3×. Erros no próprio passo: `403 store_pos_not_found` → volta ao passo 4 com "Falta escolher o caixa na maquininha"; `412` → "Este caixa já tem outra maquininha integrada".
6. **Conferir:** "Já reiniciei" → `POST /payments/terminals/:publicId/verify` relista e só com `operating_mode = PDV` grava `inService = true`, `modeCheckedAt`, limpa `modeRequestedAt`. Pílula verde com anel de brasa uma volta: "Salão 1 pronta para cobrar". Opcional, só em produção: "Cobrar R$ 1,00 e estornar" (decisão D-2d).

### 5.2 Várias maquininhas por filial

- **Sem DROP de índice.** `PaymentTerminal_one_active_per_branch` passa a significar "aparelho **padrão** da filial" (o comentário do schema muda; a coluna `active` fica). Dropar seria `drop-*`, achado bloqueante (mapa-guardrails §2.4).
- **`inService`** (default `false`): pode receber cobrança Orders; várias por filial. Só o `verify` liga.
- **`apiVersion`** (`LEGACY` default, `ORDERS` nas novas): o legado continua com o cliente de `payment-intents`, escolhido por esta coluna (`mercadopago-point.registry.ts` decide).
- A trava de uso é **por aparelho**: o índice parcial único em `PaymentCharge` (§6.3).
- Ações por aparelho: Renomear, Posto, Tornar padrão, Tirar de serviço (recusa 409 com cobrança viva: "Salão 1 está cobrando agora / Espere terminar para tirar de serviço"), Desparear (volta ao STANDALONE, existe).

### 5.3 Qual aparelho cada operador usa

- `PaymentTerminal.holderUserId` + `heldAt`: **"Ficar com a Salão 1"**. `POST /payments/terminals/:publicId/hold` grava; `DELETE …/hold` solta; segurar outro solta o anterior na mesma transação. Vale 12 h. Sobrevive à troca de celular. É preferência, não trava.
- Escolher na fileira grava a posse: o operador escolhe uma vez por turno.
- **Posto da tela** (`ros-maq:station:{branchId}` no `localStorage`, try/catch): "Usar sempre nesta tela" para o desktop do caixa e o tablet do balcão.
- Ordem: a tabela da §1.1.

### 5.4 Modo PDV e plano B

- `operatingMode` é **reflexo**, atualizado no `discover`, no `verify` e na cobrança (recusa de modo, código NÃO DOCUMENTADO, grava `UNDEFINED` e tira o aparelho de pronto).
- `modeRequestedAt` + `operatingMode ≠ PDV` → `readiness: NEEDS_RESTART` (corrige o risco 14: "pronta" verde antes do reinício).
- Quando o MP cai, o paliativo do provedor é STANDALONE + reinício + cobrança avulsa (mapa-orders-api §4). A tela mostra o motivo e "Procurar pagamento na conta" (S79). Configurações mostra "Salão 1 está em modo avulso" com "Voltar ao integrado" (refaz o passo 5).

### 5.5 Simulador

- Com credencial de teste (`environment = 'sandbox'`, `ambienteDoToken`), o passo 2 oferece **"Usar a maquininha virtual"**: `POST /payments/terminals/sandbox` pareia `NEWLAND_N950__SBX0000001` com `family = 'SMART'`, apelido "Virtual", sem loja/caixa, `inService = true`.
- No cartão vivo de cobrança desse aparelho, com `settings.manage`: a bandeja `.maq-sim` (Aprovar débito · Aprovar crédito 2x · Recusar · Cancelar no aparelho · Expirar · Pedir conferência), cada uma `Button size="sm"` com o selo "Teste" → `POST /payments/charges/:id/terminal/simulate` → `POST /v1/orders/{id}/events`. A rota responde 404 fora do sandbox ou fora do aparelho virtual.
- É como o dono vê e aprova a coreografia inteira sem comprar uma Smart, e a prova de vídeo do PR.

### 5.6 Fica para depois

Cadastrar a Mini com apelido e posto (várias Minis); vínculo automático da Mini (D-2f); Smart no motoboy.

---

## 6. Backend

### 6.1 Adaptador de Orders (arquivos novos; o legado fica)

**`api/payments/point-orders.money.ts`** (primeiro arquivo, testes antes): `centsToReaisString(5400) === "54.00"`; `reaisStringToCents("54.00") === 5400` e `("54") === 5400`; recusa `"54.0"`, `"54,00"`, `"1e3"`, negativos, `NaN`; propriedade de ida e volta para 1…100.000.000 (risco 1: a unidade se inverte).

**`api/payments/point-orders.port.ts`:**

```ts
export type PointOrderStatus = 'created'|'at_terminal'|'processed'|'failed'|'canceled'|'expired'|'action_required'|'refunded';
export type PointOrderSnapshot = {
  orderId: string;                 // ORD + 26
  status: PointOrderStatus;
  statusDetail: string | null;
  version: number | null;          // data.version (inferencia)
  externalReference: string;
  terminalId: string | null;
  expiresAt: string | null;
  payment: {
    transactionId: string;         // PAY...
    referenceId: string | null;    // id numerico do /v1/payments
    amountCents: number;
    paidCents: number | null;
    methodId: string | null;       // visa, debmaster...
    methodType: string | null;     // debit_card | credit_card | prepaid_card | voucher_card | qr | ...
    installments: number | null;
    last4: string | null;
  } | null;
};
export type PointCancelOutcome = 'CANCELED'|'CANCEL_REQUESTED'|'CANCEL_ON_DEVICE'|'ALREADY_FINAL'|'UNKNOWN';
export type PointRefundOutcome = 'REFUND_REQUESTED'|'NOT_YET_ENABLED'|'INSUFFICIENT_BALANCE'|'PERIOD_EXCEEDED'|'IN_PROGRESS'|'ALREADY_REFUNDED'|'UNKNOWN';
export interface PointOrdersProvider {
  createOrder(i: CreatePointOrder): Promise<PointOrderSnapshot>;
  getOrder(orderId: string): Promise<PointOrderSnapshot>;
  cancelOrder(i: { orderId: string; idempotencyKey: string; atTerminal: boolean }): Promise<PointCancelOutcome>;
  refundOrder(i: { orderId: string; idempotencyKey: string }): Promise<PointRefundOutcome>;
  listTerminals(page: { offset: number }): Promise<{ terminals: PointTerminalRow[]; total: number }>;
  setOperatingMode(terminalId: string, mode: 'PDV'|'STANDALONE'): Promise<void>;
  ensureStore(i: EnsureStore): Promise<{ storeId: string }>;
  ensurePos(i: EnsurePos): Promise<{ posId: string }>;
  searchPaymentsByExternalReference(ref: string): Promise<PointPaymentHit[]>;
  simulate(orderId: string, event: PointSimulatedEvent): Promise<void>; // so sandbox
}
```

**`api/payments/mercadopago-point-orders.client.ts`:**
- `buildPointOrderBody(charge, device)`, **puro e canônico** (chaves em ordem fixa, testado byte a byte):

```json
{ "type": "point", "external_reference": "<charge.id>", "expiration_time": "PT5M",
  "description": "MaWall <filial> <mesa ou conta>",
  "transactions": { "payments": [ { "amount": "54.00" } ] },
  "config": { "point": { "terminal_id": "<deviceId>", "print_on_terminal": "seller_ticket|no_ticket" },
              "payment_method": { "default_type": "debit_card|credit_card",
                                  "default_installments": 3,
                                  "installments_cost": "seller" } },
  "integration_data": { "platform_id": "<MERCADOPAGO_PLATFORM_ID, opcional>" } }
```

  `default_installments` e `installments_cost` só com crédito > 1 **e** `family = 'PRO'`; `description` ≤ 150, sem PII; `print_on_terminal` de `PaymentTerminal.printOnTerminal`.
- Cabeçalhos: `X-Idempotency-Key = charge.id` no create; `mw-cancel-<chargeId>-<n>` no cancel (com `x-allow-cancelable-status: at_terminal` só em `family = 'SMART'` e fase ON_DEVICE); `refund-intent:<id>` no refund.
- `PointOrderError.kind`: `BUSY_EXTERNAL` (409 queued), `OTHER_OWNER` (403), `REVOKED` (401), `MIN_AMOUNT`, `INSTALLMENTS` (5 códigos), `REJECTED` (400 de corpo), `IDEMPOTENCY_CONFLICT` (409 key used), `NOT_FOUND`, `CANNOT_CANCEL`, `TRANSIENT` (5xx, `500 idempotency_validation_failed`, transporte, corpo ilegível). O corpo do provedor nunca é ecoado.
- Fixtures em `services/api/test/fixtures/providers/mercadopago/orders/`: `create-201.json`, `get-created.json`, `get-at_terminal.json`, `get-processed-debit.json`, `get-processed-credit-3x.json`, `get-failed-rejected_by_issuer.json`, `get-action_required.json`, `get-canceled-on-terminal.json`, `get-expired.json`, `cancel-202.json`, `cancel-409.json`, `refund-201.json`, `webhook-order-processed.json`, `terminals-list.json`; manifesto por `check-provider-goldens.mjs --write`. Copiadas da referência; regravadas pelo simulador no PK-01/PK-21.
- `api/payments/mercadopago-point-orders.registry.ts` no molde de `mercadopago-point.registry.ts`; `for()` **nunca** dentro da transação do kernel.
- Dublê compartilhado `api/payments/testing/fake-mercadopago-orders.transport.ts` com rotas nomeadas (`criarOrder`, `consultarOrder`, `cancelarOrder`, `estornarOrder`, `listarTerminais`, `setup`, `criarLoja`, `criarCaixa`, `buscarPagamentos`, `consultarPagamento`, `simular`); rota sem roteiro rejeita; modo "cria e perde a resposta" para S26.

### 6.2 Convergência: um método, quatro portas

`api/payments/card-terminal-orders.service.ts` (arquivo próprio, para não inchar as 6060 linhas de `payment-charges.service.ts`; ganchos mínimos lá):

```ts
convergeTerminalOrder(
  locator: { tenantId: string; branchId: string; chargeId: string },
  opts: { force: boolean; source: 'webhook' | 'screen' | 'sweep' | 'review' },
): Promise<TerminalChargeView>
```

1. **CAS de consulta:** `prisma.paymentCharge.updateMany({ where: { id, tenantId, branchId, status: { in: ['PENDING','PAID'] }, OR: force ? undefined : [{ terminalSyncedAt: null }, { terminalSyncedAt: { lt: now − 3 s } }] }, data: { terminalSyncedAt: now } })`. `count = 0` devolve a view do banco, sem rede.
2. **DISPATCHING:** se chegou um instante de `TERMINAL_DISPATCH_RETRY_AT_MS`, `now < dispatchedAt + 90 s` e `terminalCancelRequestedAt IS NULL`, incrementa `terminalDispatchAttempts` por CAS e repete o POST idêntico; passou da janela: transição 6.
3. **Com order:** `getOrder` → `terminalTransition(row, snapshot)` → aplica por CAS.
4. **`processed`:** grava `providerChargeId = payment.referenceId`, `cardBrand`, `cardLast4`, `installments`, `cardPaymentType` e chama `settleIfPaid` (§6.5).
5. **Saída:** toda transição aplicada emite realtime (§6.8) e auditoria; erro do provedor vira view com `connection: 'stale'`; `REVOKED` vira 503 com `code`.

`onOrderNotice(orderId, hint)` (webhook): lookup por `(provider, terminalIntentId)`; sem achado e com `hint.externalReference` → linha `id = hint` com `rail = TERMINAL ∧ terminalProtocol = 'orders' ∧ terminalIntentId IS NULL`, `getOrder(orderId)` com a credencial da filial dona, confere `external_reference = charge.id` e `terminal_id = charge.terminalDeviceId`, grava o id por CAS e converge (S28).

### 6.3 Migração nova (nunca editar antiga)

Pasta `services/api/prisma/migrations/20261016120000_maquininha_orders_retomada/migration.sql` (timestamp maior que `20261015140000_card_machine_receipt`). Um `ALTER TABLE … ADD COLUMN` por comando; nenhum comentário com a expressão de adicionar coluna; cada `ADD CONSTRAINT … NOT VALID` seguido de `VALIDATE CONSTRAINT`; sem `DROP`, `DO`, função, enum novo ou escrita de dado; **todo carimbo é `TIMESTAMP(3)`**.

```sql
-- PaymentCharge: retrato da order, marcas de retomada, dado do cartao para a nota
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalProtocol" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalOrderStatus" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalOrderDetail" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalOrderVersion" INTEGER;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalDispatchedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalDispatchAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalCancelRequestedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalCancelAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalSyncedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalProviderExpiresAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalReviewVerdict" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalReviewedBy" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalReviewedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalWatchUntil" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalSurface" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "cardPaymentType" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "cardAcquirerReference" TEXT;
ALTER TABLE "PaymentCharge" ADD CONSTRAINT "PaymentCharge_terminal_order_shape_check" CHECK (
  ("terminalProtocol" IS NULL OR "terminalProtocol" = 'orders')
  AND ("terminalOrderStatus" IS NULL OR "terminalOrderStatus" IN
       ('created','at_terminal','processed','failed','canceled','expired','action_required','refunded'))
  AND ("terminalOrderDetail" IS NULL OR char_length("terminalOrderDetail") <= 64)
  AND ("terminalDispatchAttempts" BETWEEN 0 AND 16)
  AND ("terminalCancelAttempts" BETWEEN 0 AND 16)
  AND ("terminalReviewVerdict" IS NULL OR "terminalReviewVerdict" IN ('approved_on_device','not_approved_on_device'))
  AND ("terminalSurface" IS NULL OR "terminalSurface" IN ('WAITER','TABLE','SELL','BILLING','CASH'))
  AND ("cardPaymentType" IS NULL OR "cardPaymentType" ~ '^[a-z_]{1,32}$')
  AND ("cardAcquirerReference" IS NULL OR char_length("cardAcquirerReference") <= 64)
) NOT VALID;
ALTER TABLE "PaymentCharge" VALIDATE CONSTRAINT "PaymentCharge_terminal_order_shape_check";
CREATE UNIQUE INDEX "PaymentCharge_provider_terminalIntentId_key"
  ON "PaymentCharge"("provider", "terminalIntentId") WHERE "terminalIntentId" IS NOT NULL;
CREATE UNIQUE INDEX "PaymentCharge_one_live_order_per_device"
  ON "PaymentCharge"("tenantId", "branchId", "terminalDeviceId")
  WHERE "rail" = 'TERMINAL'::"PaymentChargeRail" AND "status" = 'PENDING'::"PaymentChargeStatus"
    AND "terminalDeviceId" IS NOT NULL AND "terminalProtocol" = 'orders'
    AND ("terminalOrderStatus" IS NULL OR "terminalOrderStatus" IN ('created','at_terminal'));
CREATE INDEX "PaymentCharge_terminal_orders_sweep_idx"
  ON "PaymentCharge"("tenantId", "branchId", "status", "terminalSyncedAt") WHERE "terminalProtocol" = 'orders';
-- PaymentTerminal: varias por filial, protocolo, modo real, loja e caixa do MP, posse
ALTER TABLE "PaymentTerminal" ADD COLUMN "inService" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentTerminal" ADD COLUMN "apiVersion" TEXT NOT NULL DEFAULT 'LEGACY';
ALTER TABLE "PaymentTerminal" ADD COLUMN "family" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "homeSurface" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "operatingMode" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "modeRequestedAt" TIMESTAMP(3);
ALTER TABLE "PaymentTerminal" ADD COLUMN "modeCheckedAt" TIMESTAMP(3);
ALTER TABLE "PaymentTerminal" ADD COLUMN "providerStoreId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "providerPosId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "providerPosExternalId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "printOnTerminal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentTerminal" ADD COLUMN "holderUserId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "heldAt" TIMESTAMP(3);
ALTER TABLE "PaymentTerminal" ADD CONSTRAINT "PaymentTerminal_orders_shape_check" CHECK (
  "apiVersion" IN ('LEGACY','ORDERS')
  AND ("family" IS NULL OR "family" IN ('SMART','PRO'))
  AND ("homeSurface" IS NULL OR "homeSurface" IN ('FLOOR','COUNTER','CASH'))
  AND ("operatingMode" IS NULL OR "operatingMode" IN ('PDV','STANDALONE','UNDEFINED'))
  AND ("providerPosExternalId" IS NULL OR "providerPosExternalId" ~ '^[A-Za-z0-9]{1,40}$')
  AND (("holderUserId" IS NULL) = ("heldAt" IS NULL))
) NOT VALID;
ALTER TABLE "PaymentTerminal" VALIDATE CONSTRAINT "PaymentTerminal_orders_shape_check";
ALTER TABLE "PaymentTerminal" ADD CONSTRAINT "PaymentTerminal_tenantId_holderUserId_fkey"
  FOREIGN KEY ("tenantId", "holderUserId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "PaymentTerminal" VALIDATE CONSTRAINT "PaymentTerminal_tenantId_holderUserId_fkey";
CREATE INDEX "PaymentTerminal_tenantId_branchId_inService_idx" ON "PaymentTerminal"("tenantId", "branchId", "inService");
-- Mini: referencia do adquirente para a nota
ALTER TABLE "CardMachineReceipt" ADD COLUMN "acquirerReference" TEXT;
ALTER TABLE "CardMachineReceipt" ADD CONSTRAINT "CardMachineReceipt_acquirerReference_check"
  CHECK ("acquirerReference" IS NULL OR char_length("acquirerReference") <= 64) NOT VALID;
ALTER TABLE "CardMachineReceipt" VALIDATE CONSTRAINT "CardMachineReceipt_acquirerReference_check";
-- Liberacao por filial (usada pelo PK-20)
CREATE TABLE "TerminalOrdersGrant" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL,
  "reason" TEXT NOT NULL, "evidenceRef" TEXT NOT NULL,
  "grantedBy" TEXT NOT NULL, "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL, "revokedAt" TIMESTAMP(3), "revokedBy" TEXT,
  CONSTRAINT "TerminalOrdersGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TerminalOrdersGrant_tenantId_id_key" ON "TerminalOrdersGrant"("tenantId", "id");
CREATE INDEX "TerminalOrdersGrant_tenantId_branchId_revokedAt_idx" ON "TerminalOrdersGrant"("tenantId", "branchId", "revokedAt");
ALTER TABLE "TerminalOrdersGrant" ADD CONSTRAINT "TerminalOrdersGrant_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "TerminalOrdersGrant" VALIDATE CONSTRAINT "TerminalOrdersGrant_tenantId_branchId_fkey";
ALTER TABLE "TerminalOrdersGrant" ADD CONSTRAINT "TerminalOrdersGrant_shape_check" CHECK (
  char_length("reason") BETWEEN 3 AND 500 AND char_length("evidenceRef") BETWEEN 3 AND 300
  AND "expiresAt" > "grantedAt"
) NOT VALID;
ALTER TABLE "TerminalOrdersGrant" VALIDATE CONSTRAINT "TerminalOrdersGrant_shape_check";
```

Cuidados:
- A FK de `Branch(tenantId, id)` precisa de chave candidata; o molde `PaymentTerminal_tenantId_branchId_fkey` já usa (mapa-point-legado §3.2).
- `holderUserId` com `ON DELETE RESTRICT`: NÃO MEDIDO se usuário é apagado ou só desativado. O PK-04 procura `user.delete(`/`deleteMany` em `api/users`; se houver apagamento, o serviço de usuários solta o `hold` antes.
- `schema.prisma`: os campos novos como `DateTime?` sem `@db.Timestamptz`; o comentário de `active` passa a "aparelho padrão"; `@@unique([tenantId, id])` em `TerminalOrdersGrant`.
- `tenant-isolation.contract.json`: `TerminalOrdersGrant` em `branchRequired`; `criticalRelations` + `PaymentTerminal.holder → User` e `TerminalOrdersGrant.branch → Branch`; `requiredValidatedConstraints` com as quatro FKs/CHECKs novas.
- LGPD: nenhum nome casa com `phone|email|cpf|cnpj|birth|postal|latitude|longitude|address|document|taxid` (`retention-policy.spec.ts:587-645`, mapa-guardrails §2.5). O CNPJ da credenciadora **não** vira coluna: constante `MERCADOPAGO_ACQUIRER_TAX_ID = '10573521000191'` no trilho fiscal (fatos-externos E4).

### 6.4 Rotas

| Rota | Permissão | Idempotência | Notas |
| --- | --- | --- | --- |
| `GET /payments/bills/:billId/card-terminal?surface&station` (nova) | `bill.payment.register` | — | `CardTerminalContext` (abaixo); só banco, sem provedor |
| `POST /payments/bills/:billId/terminal-charges` (muda) | `bill.payment.register` | `payment.terminal-charge.create` (domínio, existe) | DTO + `terminalPublicId?: UUID`, `surface?`. `kind` continua obrigatório. Resposta `201 TerminalChargeView` inclusive em DISPATCHING e NOT_SENT. 409 `TERMINAL_CHARGE_ACTIVE` `{ liveCharge }`; 409 `TERMINAL_BUSY` `{ busy }`; 503 `TERMINAL_NOT_READY` `{ reason }`; 503 `TERMINAL_ACCOUNT_REVOKED`; 404 `TERMINAL_BRANCH_NOT_ALLOWED` (PK-20). Precondição por protocolo (§6.13) |
| `GET /payments/charges/:id/terminal` (nova) | `bill.payment.register` | — | view do banco |
| `POST /payments/charges/:id/terminal/refresh` (muda) | `bill.payment.register` | skip `PROVIDER_CONVERGENCE` (existe) | `convergeTerminalOrder(force:false)`; nunca 500; `@Throttle 40/60s` |
| `POST /payments/charges/:id/terminal/cancel` (muda) | `bill.payment.register` | skip `PROVIDER_CONVERGENCE` (existe) | grava `terminalCancelRequestedAt` antes; RESERVED cancela local; DISPATCHING → `UNCONFIRMED_DISPATCH` |
| `POST /payments/charges/:id/terminal/review` (nova) | `bill.payment.register` | `payment.terminal-charge.review` (domínio) | `{ verdict }`; busca fora da transação e antes do comando; KERNEL_OWNED com prova TOV |
| `POST /payments/charges/:id/terminal/late-payment/adopt` (nova) | `bill.payment.register` | `payment.terminal-charge.adopt-late` (domínio) | só LATE_PAYMENT com alvo devendo ≥ valor; KERNEL_OWNED |
| `POST /payments/charges/:id/terminal/late-payment/refund` (nova) | `bill.payment.reverse` + step-up `payment.charge.refund` | `payment.terminal-charge.refund-late` (domínio) | estorno da order sem lançamento; KERNEL_OWNED |
| `POST /payments/charges/:id/terminal/simulate` (nova) | `settings.manage` | skip `PROVIDER_CONVERGENCE` | 404 fora do sandbox; `{ status, payment_method_type?, installments?, payment_method_id?, status_detail? }` |
| `GET /payments/terminal-charges/live` (nova) | `bill.payment.register` | — | `?mine=1` (criadas por mim ou no aparelho que seguro); até 50; review, attention, silent e late primeiro |
| `POST /payments/terminals/:publicId/hold` / `DELETE …/hold` (novas) | `bill.payment.register` | `payment.terminal.hold` / `payment.terminal.release` (http, sem rede) | segurar outro solta o anterior |
| `PATCH /payments/terminals/:publicId` (nova) | `settings.manage` | `payment.terminal.update` (http) | apelido, posto, `family`, `printOnTerminal`, padrão, `inService: false` (recusa com viva) |
| `POST /payments/terminals/:publicId/pos` (nova) | `settings.manage` | `payment.terminal.pos.create` (domínio) | `ensureStore` + `ensurePos` |
| `POST /payments/terminals/:publicId/setup` (nova) | `settings.manage` | `payment.terminal.setup` (domínio) | PATCH no aparelho **fora** de transação |
| `POST /payments/terminals/:publicId/verify` (nova) | `settings.manage` | `payment.terminal.verify` (domínio) | relista; só PDV liga `inService` |
| `POST /payments/terminals/sandbox` (nova) | `settings.manage` | `payment.terminal.sandbox` (http) | 404 fora do sandbox |
| `GET /payments/bills/:billId/card-machine-candidates` (muda) | `bill.payment.register` | — | `?since=<ISO>` (começo da busca, ≥ agora − 30 min), `?anyAmount=1` (cada candidato ganha `amountCents` e `fitsRemaining`) |

```ts
type CardTerminalContext = {
  enabled: boolean;
  reason: 'NO_ACCOUNT' | 'NO_DEVICE' | 'BRANCH_NOT_RELEASED' | 'ACCOUNT_REVOKED' | null;
  targets: { billSplitId: string | null; name: string | null; amountCents: number }[];
  devices: {
    publicId: string; label: string; family: 'SMART' | 'PRO' | null; serialTail: string;
    homeSurface: 'FLOOR' | 'COUNTER' | 'CASH' | null; virtual: boolean;
    readiness: 'READY' | 'BUSY' | 'NEEDS_RESTART' | 'NOT_PDV' | 'UNREACHABLE';
    busy: { chargeId: string; billLabel: string; amountCents: number; elapsedSec: number } | null;
    holder: { me: boolean; name: string } | null;
    capabilities: { cancelAtTerminal: boolean; presetInstallments: boolean };
  }[];
  mini: { available: boolean };
  suggested: { publicId: string | 'MINI'; why: string } | null;
  live: TerminalChargeView | null;
  recent: TerminalChargeView | null;
  serverNow: string;
};
```

**`TerminalChargeView`** (`payment-charges.service.ts:1025-1048`) ganha: `phase`, `revision` (o `updatedAt` em ISO), `orderStatus`, `declineReason`, `hint`, `expiresAt` (de `terminalProviderExpiresAt`), `createdAt`, `dispatchedAt`, `syncedAgoSec`, `serverNow`, `connection: 'live'|'stale'`, `cancelHint: 'API'|'ON_DEVICE'|null`, `device: { publicId, label, family, serialTail, virtual }` (no lugar do `deviceLabel` cru, que fica só para o legado), `createdByName`, `createdByMe`, `billSplitId`, `attention: 'SETTLE_BLOCKED'|'AMOUNT_UNVERIFIED'|'METHOD_UNMAPPED'|'ACCOUNT_CHANGED'|'TARGET_ALREADY_PAID'|'LATE_PAYMENT'|'PROVIDER_SILENT'|null`, `postedTo: 'cash'|'wallet'|null`, `environment`. Continuam **fora**: `terminalIntentId`, `providerChargeId`, `accountRef` (regra de `:1028-1033`). O campo `state` legado fica até o PK-13 remover a seção antiga.

**Inventários a atualizar juntos** (mapa-guardrails §1 e §8 passo 4): `route-authority-inventory.spec.ts`; `http-idempotency-route-inventory.spec.ts` (total, required, skip, sha, com o parágrafo do porquê); `CRITICAL_COMMAND_ROUTES` para cada `domain`; `APPROVED_EXPLICIT_SKIPS` para `simulate`; `financial-http-command-proof.spec.ts` (`review`, `adopt-late`, `refund-late` KERNEL_OWNED com prova registrada em `test/jest-integration.json`; `MercadoPagoWebhookController` em `MONEY_SURFACE_CONTROLLERS` com `'POST /payments/webhooks/mercadopago': 'SIGNED_CALLBACK'` em `KERNEL_SKIPPED_MONEY_ROUTES`); `money-command-scopes.ts` (os três escopos de dinheiro novos); `role-negative-authority.spec.ts` (acrescentar cobrança e revisão); `web/lib/api.ts` + `api-routes-exist-contract.test.mjs`.

### 6.5 Liquidação no trilho TERMINAL/orders (ganchos em `payment-charges.service.ts`)

- `resolveAuthoritativeProvider` (`:1194-1304`, mapa-point-legado §2.5) ganha o ramo TERMINAL **com conferência de `accountRef`** igual ao CARD (risco 10). Conta diferente → POST_BLOCKED `TERMINAL_ACCOUNT_CHANGED` (S62).
- `consultCharge(providerChargeId, expected)` (`mercadopago.client.ts:331-379`): o tipo `PixOnlineChargeIdentity` passa a aceitar `referenceId: string | null`. `null` só pode vir do trilho de Orders, depois de o `GET /v1/orders/{id}` ter provado `reference_id = providerChargeId` para a order desta linha. Com `null`: pula **só** a igualdade de `external_reference` quando ela vier vazia; `external_reference` presente e diferente do `chargeId` reprova; `collector_id`, `live_mode`, `currency_id`, `captured` e valor exato continuam conferidos. Se o PK-01 medir que o pagamento herda `external_reference`, o trilho passa `referenceId: charge.id` e o modo `null` fica sem chamador (apagar no mesmo PR).
- `lancamentoDoTrilho` (`:145-164`): para `terminalProtocol = 'orders'`, o método vem de `cardPaymentType`: `debit_card`/`prepaid_card` → `CARD_TERMINAL_DEBIT`; `credit_card` → `CARD_TERMINAL_CREDIT`; qualquer outro → **não lança**, PAID + `TERMINAL_METHOD_UNMAPPED:<tipo>` (S60). O legado continua como está.
- `authorizationCode` e `transaction_details.acquirer_reference` são relidos **na liquidação** e gravados (`cardAcquirerReference`).
- O desvio `convergirIntencaoAbandonada` (`:4506-4533`) é pulado para `terminalProtocol = 'orders'` e trocado por `convergeTerminalOrder(…, source: 'sweep')`.
- A regra "vencer local depois de `expiresAt`" **não** se aplica a linha `orders` com `terminalIntentId`.
- **Guarda de status tardio:** em `settleIfPaidWithinTenant`, linha `orders` com status ∉ {PENDING, PAID} e pagamento aprovado → marca LATE_PAYMENT e **não** lança (S63).

### 6.6 Idempotência, da tela ao razão

| Camada | Chave | Garante |
| --- | --- | --- |
| Toque | recibo HTTP `payment.terminal-charge.create` (existe; a chave do cliente sobrevive a F5, `api.ts:13372-13418`) | duplo toque devolve o mesmo `chargeId` (S05) |
| Alvo | uma viva por `(bill, billSplitId)` (existe) | duas telas adotam (S06, S07) |
| Aparelho | `PaymentCharge_one_live_order_per_device` | duas contas não disputam o aparelho (S10) |
| Provedor (criar) | `X-Idempotency-Key = charge.id` + corpo canônico | resposta perdida volta como a mesma order (S26) |
| Provedor (cancelar) | `mw-cancel-<chargeId>-<n>` | 2º cancel não repete veredito velho (S48) |
| Order → linha | único `(provider, terminalIntentId)` | uma order nunca vira duas cobranças |
| Pagamento → linha | `@@unique([provider, providerChargeId])` (existe) | um pagamento não vira duas cobranças |
| Pagamento → Mini | `CardMachineReceipt @@unique([provider, providerPaymentId])` + `prepareLink` recusando `external_reference` de `PaymentCharge` (novo) | o mesmo dinheiro nunca entra como Smart e como Mini (achado 5, mapa-guardrails §9) |
| Razão | `payment-charge:{id}` (existe) | webhook, tela, varredura e review lançam uma vez (S29) |
| Transição | CAS `status = PENDING` + posto e versão monotônicos | aviso fora de ordem não regride (S30) |
| Consulta | CAS `terminalSyncedAt` | N telas e N réplicas, um GET (§6.2) |
| Repetição | CAS em `terminalDispatchAttempts` | uma réplica por tentativa de POST |

### 6.7 Varredura e retomada (`payment.reconcile`, sem job novo)

O WHERE de `reconcileStuckCharges` (`payment-charges.service.ts:5792-5989`, mapa-point-legado §2.8) ganha três ramos para `terminalProtocol = 'orders'`:
1. `status = PENDING ∧ (terminalSyncedAt IS NULL ∨ terminalSyncedAt < now − 60 s)`: RESERVED antigo (cancela local se `createdAt < now − 2 min` sem despacho), DISPATCHING, QUEUED, ON_DEVICE, CANCEL_REQUESTED, REVIEW/REVIEW_SEARCHING (busca de prova) → `convergeTerminalOrder(force: true, source: 'sweep')`.
2. `status ∈ {CANCELLED, EXPIRED} ∧ terminalWatchUntil > now ∧ providerChargeId IS NULL ∧ (terminalSyncedAt < now − cadência)`: a vigia (busca por `external_reference`; com order, `GET` da order; plano B crivo só como candidato para atenção).
3. `status ∈ {FAILED, CANCELLED, EXPIRED} ∧ settleError LIKE 'TERMINAL_LATE_PAYMENT%'`: mantém a classe viva até alguém adotar ou estornar.

Ordem: REVIEW e DISPATCHING primeiro, depois `updatedAt asc`; o limite de 25 por rodada continua. Resumo ganha `terminalConverged`, `terminalUnconfirmed`, `terminalLateFound`.

Uma melhoria possível, fora deste escopo: job atrasado (+20/+60/+150/+330 s) para liquidar sem tela e sem webhook antes dos 5 min da varredura.

### 6.8 Webhook `order` e realtime

**`api/payments/mercadopago-webhook.controller.ts`:** ramo `assunto === 'order'` **antes** do `if (assunto !== 'payment')`/`return { ok: true }` (`:232`, mapa-guardrails §1.5):
1. A assinatura que existe (o manifesto já põe o id em minúsculas, `mercadopago-webhook-authenticity.ts:85`).
2. `onOrderNotice(data.id, { externalReference: body.data?.external_reference })` sob `runWithSystemScope('payment-webhook-lookup')`; o dono novo entra na allowlist de `api/database/tenant-context.service.ts:55-61`.
3. Desconhecido: 200 com log `point_order_webhook_unknown` (o `user_id` do corpo comparado às contas conhecidas, só diagnóstico).
4. Conhecido: `runWithTenantScope` → convergência com `Promise.race` de 15 s; estourou ou `RETRY` → 503 (o MP reentrega em 15 min; a varredura cobre).

**Realtime:** toda transição aplicada chama `realtimeService.emitToBranch(tenantId, branchId, 'payment.terminal_charge.updated', { chargeId, billId, phase, revision })`. O nome contém `payment` → salas `bill.view` e `cash_register.view` (`realtime.service.ts:242-244`); o roteador já invalida as chaves começadas por `bill` (`realtime-query-router.ts:159`), então as chaves novas nascem sob `"bill"` (`["bill", billId, "card-terminal", …]`, `["bill", "terminal-live", …]`) e **nenhuma mudança no roteador é necessária**. O payload não leva valor nem cartão.

### 6.9 Fila de atenção, alertas, auditoria

- `ATTENTION_KINDS` (`api/payments/payment-attention.query.ts:63-69`) ganha: `TERMINAL_REVIEW` (PENDING com `action_required`), `TERMINAL_UNCONFIRMED` (EXPIRED/CANCELLED com `:UNCONFIRMED*` e vigia viva; PENDING em CANCEL_REQUESTED há > 3 min; `PROVIDER_SILENT`), `TERMINAL_LATE_PAYMENT`. Espelhos manuais junto: `scripts/lib/payment-live-evidence.mjs:57-68`, `web/lib/api.ts:8153-8162`, `web/components/reports/GatewayPanel.tsx` + `parts/*.reports.ts`, `web/lib/gateway-statement-reachability-contract.test.mjs`.
- Alertas `PAYMENT_TERMINAL_REVIEW`, `PAYMENT_TERMINAL_LATE`, `PAYMENT_TERMINAL_UNCONFIRMED` (CRITICAL) em `api/operational-alerts/alert.constants.ts`, módulo em `ALERT_MODULE_BY_TYPE` (sem `AlertModule` novo), **com ramo em `inspect`** (`operational-alerts.service.ts:720+`, molde `PAYMENT_REFUND_DEAD_LETTER`) que resolve sozinho quando a condição some; destino em `targetFor`. Não repetir o defeito do `PAYMENT_CHARGE_STUCK` (mapa-guardrails §6).
- Auditoria (`AuditLogService.createWithin`, molde `card-machine-payments.service.ts:390-406`): `payment.terminal_charge.dispatched`, `.cancel_requested`, `.reviewed` (verdict e autor), `.released`, `.late_adopted`, `.late_refunded`, `payment.terminal.paired`, `.setup`, `.verified`, `.held`, `.service_changed`.

### 6.10 Caixa e D+1

- **Fechamento (decisão D-2a, proposta):** cartão **provado** pelo Mercado Pago (`CARD_TERMINAL_*` e Mini com `CardMachineReceipt`) aparece num grupo "Cartão conferido pelo Mercado Pago" **fora** da contagem manual; `DEBIT_MACHINE`/`CREDIT_MACHINE` sem comprovante continuam na conferência. A Smart já fica fora (`cash-registers.service.ts:72-86`, mapa-guardrails §3.1); a mudança é a Mini com comprovante sair, e o resumo agrupado. O spec `cash-registers.service.spec.ts:575-635` é reescrito.
- **D+1:** o casador agrupa linhas de liberação do mesmo `SOURCE_ID` cuja soma ≤ o valor da cobrança como **parcelas** (não `DUPLICATE_RELEASE`, `settlement-matcher.ts:438-456`); a carga passa a ler `CardMachineReceipt` (`payment-settlement.service.ts:681-716`); CSV golden à vista, 2x e Mini.

### 6.11 Dados para a nota (grupo de cartão)

| Campo NFC-e | Smart (orders) | Mini |
| --- | --- | --- |
| `tPag` | `CARD_TERMINAL_DEBIT` → 04, `CARD_TERMINAL_CREDIT` → 03 | `DEBIT_MACHINE` → 04, `CREDIT_MACHINE` → 03 |
| `tpIntegra` | 1 | 2 (a confirmar com o contador) |
| CNPJ da credenciadora | `MERCADOPAGO_ACQUIRER_TAX_ID` | a mesma |
| `tBand` | `cardBrandToTBand(cardBrand)`: visa/debvisa 01, master/debmaster 02, amex 03, diners 05, elo/debelo 06, hipercard 07, demais 99 (conferir com a NT) | o mesmo mapa |
| `cAut` | `authorizationCode` (relido na liquidação) | `authorizationCode` (existe) |
| NSU (se a UF pedir) | `cardAcquirerReference` (NÃO MEDIDO se é o NSU) | `acquirerReference` |

Montador puro novo `api/integrations/fiscal/card-fiscal-group.ts` (lê `PaymentCharge` pela chave `payment-charge:{id}` e `CardMachineReceipt`). O encaixe em `nfce-2026-payload.ts` fica no trilho F; este trilho garante que o dado **existe** no aprovado.

### 6.12 Erros: nunca 500 para a tela

Toda chamada ao provedor nas rotas de cobrança passa por `traduzErroDaMaquininha(error)` → `{ status, code, reason }` com o vocabulário de `POINT_UNAVAILABLE_REASONS` (`web/lib/point-terminal.js:80-91`, mapa-telas §0.2) ampliado com `BUSY`, `BUSY_EXTERNAL`, `MIN_AMOUNT`, `INSTALLMENTS`, `NOT_READY`, `NEEDS_RESTART`, `BRANCH_NOT_RELEASED`. DISPATCHING é **sucesso** (201). O teste injeta os 10 `kind` em cada rota e afirma nenhum 500.

### 6.13 Parede e liberação por filial (saída B)

- Capacidade nova **`TERMINAL_ORDERS`** (`kind: boolean`, `scope: global`, `safeDefault: false`), **fora** de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`; `BETA_PROFILE` "true" + freio "false" em `BETA_PROFILE_CANARY_REVERSIBLE` (`scripts/lib/release-candidate.mjs:181-192, 265`). `TERMINAL_PAYMENTS` (legado) **continua trancada**; os testes 6-11 da mapa-guardrails §5.1 continuam com alvo.
- **Precondição por protocolo** em `payments.controller.ts:408-414` (pode ser assíncrona, `critical-command.ts:29`): lê o aparelho alvo no banco (o `terminalPublicId` ou o resolvido); `apiVersion = 'LEGACY'` exige `TERMINAL_PAYMENTS`; `ORDERS` exige `TERMINAL_ORDERS` e, em produção, um `TerminalOrdersGrant` vivo da filial. `payment-terminals.controller.ts:88-93` (`exigirTrilhoLigado`) faz o mesmo por rota. `bills.service.ts:1492-1502` (porta humana) fica como está; a liquidação usa a chave derivada.
- **Por filial:** `TerminalOrdersGrant` (§6.3), emitido/revogado por `POST/DELETE /platform/terminal-orders/grants` (SuperAdmin + StepUp); a guarda `TerminalOrdersScopeGuard` (fora de produção passa; em produção exige grant) nas rotas de cobrança e pareamento Orders; o contexto responde `reason: 'BRANCH_NOT_RELEASED'` e a tela **não mostra** a Smart (fim da capacidade global no front, `feature-flags.service.ts:131`). Preflight exige a chave; alerta de vencimento no molde `ifood-production-grant-expiry.ts`; escopo com `PRODUCTION_GRANT:TerminalOrdersGrant` e `productionGrants.TerminalOrdersGrant.maxActive`.
- Pontos que citam a capacidade e ganham a chave nova: `api/config/release-capabilities.ts:24, 127, 682, 984`, `api/config/env.schema.ts:200`, `api/config/build-identity.ts:218`, `api/journey/journey-harness.ts:649`, `deploy/railway/capability-inventory.json`, `services/api/.env.example`, `docs/releases/rel-00-beta-candidate.json`, `rel-01-rehearsal.template.json`, `full-capability-sandbox.json`, `canonicalCapabilityKeyProblems` (`release-candidate.mjs:3649-3675`), `web/lib/effective-feature-flags.js`, `scripts/lib/payment-live-evidence.mjs:26-38` (perfil `online-with-point` passa a olhar `TERMINAL_ORDERS`).
- As três exceções de enum (`release-candidate.mjs:641-672`) têm a **razão reescrita** ("sem linha produtiva" deixa de ser verdade para `CARD_TERMINAL_*`), sem mudar SHA de migração.
- A Mini **não** passa por esta parede (não tem flag hoje).

---

## 7. Motion

Desenhado sobre o **Movimento Brasa** (`docs/movimento-brasa.md`; tokens em `tokens.css:307-361`; espelho em `motion-config.ts`), CSS + WAAPI pelos ajudantes de `web/ui/`. Sem `m.*`, sem curva própria, sem número solto.

### 7.1 Duas regras novas (Brasa v2) e os tokens

| Regra nova | O que significa | Onde vive |
| --- | --- | --- |
| **Trânsito** | O dinheiro anda pelo caminho que percorre de verdade, e a direção diz quem manda: conta → aparelho quando o MaWall envia (Smart); aparelho → conta quando o MaWall reconhece (Mini, aprovado). Um voo por evento visto ao vivo, nunca na retomada | `ui/fly-to.ts` (`className`), `card-terminal-motion.ts` |
| **Fôlego** | Espera humana respira três vezes e para; o estado continua na tela como texto. Só espera de rede gira, e só no `ds-spin` do botão | `--ros-duration-breath`, `--ros-breath-count` |

**Usados como estão:** `--ros-duration-press` 90, `-fast` 140, `-base` 220, `-context` 360, `-spring` 480, `-drawer` 520, `-story` 720, `--ros-stagger` 36; `--ros-ease-enter`, `-standard`, `-exit`, `-spring`, `-drawer`.

**Promovidos** (PK-08, com paridade em `motion-config.ts`, `motion-language-contract.test.mjs:78-116` e `docs/movimento-brasa.md`):

| Token CSS | Valor | JS (`rosMotion`) | Hoje literal em |
| --- | --- | --- | --- |
| `--ros-duration-hold` | 1400ms | `duration.hold: 1.4` | `SellCenter.tsx:252`, doc do `Button.tsx:23` |
| `--ros-duration-breath` | 2400ms | `duration.breath: 2.4` | `commerce-v2.css:2033`, `billing-v2.css:696` |
| `--ros-breath-count` | 3 | `breathCount: 3` | os mesmos |
| `--ros-duration-fly` | 520ms | `duration.fly: 0.52` | `ui/fly-to.ts:14` |
| `--ros-duration-arm` | 300ms | `duration.arm: 0.3` | novo: a guarda do polegar |

As folhas que hoje usam 1400/2400/520 literais **não** migram neste trilho (uma por PR, depois).

`flyTo(from, to, opts?: { className?: string; durationMs?: number })`: padrão `"ros-fly"` e `rosMotion.duration.fly`; a curva passa a vir de `readEasingToken('--ros-ease-standard')` com o fallback de hoje. Os chamadores atuais não mudam.

**Apelidos locais** em `.maq-card` (só apontam, sem valor próprio), trocados por `[data-maq-tone]`:

| `data-maq-tone` | `--maq-tone` | `--maq-tone-soft` | `--maq-tone-ink` |
| --- | --- | --- | --- |
| `brand` (enviando, na maquininha, Mini procurando) | `--ros-brand` | `--ros-brand-soft` | `--ros-brand-strong` |
| `success` | `--ros-success` | `--ros-success-soft` | `--ros-success-strong` |
| `warning` (conferir, sem confirmação, falta lançar) | `--ros-warning` | `--ros-warning-soft` | `--ros-warning-strong` |
| `danger` (recusado, indisponível) | `--ros-danger` | `--ros-danger-soft` | `--ros-danger-strong` |
| `neutral` (cancelado, liberado) | `--ros-text-muted` | `--ros-surface-soft` | `--ros-text` |

`--maq-ember: color-mix(in srgb, var(--maq-tone) 34%, transparent)`. O tom segue o **veredito**: "o cliente pagou antes de cancelar" é verde; "conferir" é âmbar; "falta lançar" é ✓ verde com crachá âmbar. Texto pequeno em `-strong` sobre `-soft`; tinta sobre preenchimento de sucesso é `--ros-text-inverse` (5,3:1 claro, ~9:1 escuro, mapa-motion §8), **nunca `#fff`**. A brasa usa `--ros-brand` e segue o acento da filial (`accent-runtime.ts`).

### 7.2 Gatilho só por evento (R1)

- `data-maq-phase` sempre reflete a fase e **não anima** sozinho.
- A animação vive atrás de **`data-maq-beat="<verbo>"`**, posto pelo hook só quando `motionBeat(prevRevision, revision, visible)` diz sim, e tirado no `animationend` ou em `--ros-duration-hold` (molde `ui/use-operational-change-motion.ts:5`, `operational-motion.ts:39-45`).
- `motionBeat`: `prev = null` (primeira renderização) → não; aba oculta → não; mesmo `chargeId` e salto de 1-2 revisões → a coreografia do estado novo; salto ≥ 3 → só o verbo final, sem Trânsito.
- Verbos: `send`, `queued`, `on-device`, `approved`, `declined`, `cancelled`, `expired`, `review`, `attention`, `device-switch`, `next-part`, `link-found`, `dock`.
- Reidratar, F5, refetch e trocar de mesa fazem **rebase** (estado final sem caminho).

### 7.3 Keyframes de `card-terminal.css`

Todos nascem de `@keyframes from` (sem `@starting-style`; Safari 16.4 no alvo), só `transform`/`opacity` (exceção: `stroke-dashoffset` em SVG pequeno, que roda 1 ou 3 vezes e para), todos atrás de `[data-maq-beat]`, todos zerados no bloco `@media (prefers-reduced-motion: reduce)` **no fim da folha** (`motion-language-contract.test.mjs:154-161`). A folha entra na lista de `scripts/check-web-design-contract.mjs:7-79`.

| Keyframe | Propriedades | Duração / curva | Iterações | Uso |
| --- | --- | --- | --- | --- |
| `maq-card-in` | `opacity` 0 → 1, `scale(.94)` → 1, `transform-origin: var(--ros-origin-x) var(--ros-origin-y)` | `--ros-duration-spring` / `--ros-ease-spring` | 1 | cartão nasce do botão |
| `maq-rise` | `translateY(.75rem)` → 0 (`opacity` só a partir do 2º filho) | `--ros-duration-spring` / `--ros-ease-spring`, atraso `calc(var(--i) * var(--ros-stagger))`, teto 8 | 1 | fila interna |
| `maq-ring` | `::after` circular, `scale(.6)` → 1.6, `opacity` .9 → 0, cor `--maq-ember` | `--ros-duration-base` / `--ros-ease-enter` | 1 | anel de brasa no tom (chip, glifo) |
| `maq-breathe` | `scale(1)` → 1.35 → 1, `opacity` .9 → .35 → .9 | `--ros-duration-breath` / `--ros-ease-standard` | `var(--ros-breath-count)` | ponto do chip, anel âmbar da conferência |
| `maq-waves` | 3 arcos SVG: `stroke-dashoffset` 1 → 0 e `opacity` 0 → 1 → .9, atrasos `0`, `var(--ros-stagger)`, `calc(2 * var(--ros-stagger))` | `--ros-duration-breath` / `--ros-ease-enter` | `var(--ros-breath-count)`, depois parados e desenhados | aproximação na tela do glifo |
| `maq-waves-retract` | `stroke-dashoffset` 0 → 1 | `--ros-duration-base` / `--ros-ease-exit` | 1 | cancelamento em `at_terminal` |
| `maq-draw` | `stroke-dashoffset` 1 → 0 no ✓, ✕, ?, ! | `--ros-duration-context` / `--ros-ease-enter`, atraso 70 ms (o do `ds-check-draw`) | 1 | veredito desenhado |
| `maq-pop` | `scale(.4) rotate(-12deg)` → 1 | `--ros-duration-spring` / `--ros-ease-spring` | 1 | ícone do veredito (gesto de `kds-confirm-pop`) |
| `maq-strike` | linha sobre o valor, `scaleX(0)` → 1, origem à esquerda | `--ros-duration-context` / `--ros-ease-standard` | 1 | cancelado, vencido |
| `maq-recede` | `scale(1)` → .98, `opacity` 1 → .72 | `--ros-duration-fast` / `--ros-ease-exit` | 1, `forwards` | glifo de cancelado/vencido |
| `maq-fuse` | `scaleX(1)` → 0, `transform-origin: left` | `var(--maq-fuse-ms)` (30 s; dado medido, não design) `linear`, `animation-delay: calc(var(--maq-fuse-elapsed-ms) * -1)` contra `serverNow` | 1, `forwards` | pavio dos últimos 30 s |
| `maq-note-in` | `translateY(-.25rem)` → 0, `opacity` 0 → 1 | `--ros-duration-context` / `--ros-ease-enter` | 1 | recado fora dos ramos |
| `maq-next-in` | `translateX(1.5rem)` → 0, `opacity` 0 → 1 | `--ros-duration-spring` / `--ros-ease-spring` | 1 | próxima parte, troca de aparelho |
| `maq-pill-in` | `scale(.9)` → 1, `opacity` 0 → 1 | `--ros-duration-fast` / `--ros-ease-spring` | 1 | pílula ao trocar de aparelho; pílula do `WaiterShell` |
| `maq-dock-in` | `translateY(100%)` → 0 | `--ros-duration-drawer` / `--ros-ease-drawer` | 1 | folha do garçom e do Vender celular (quando não há FLIP) |
| `maq-key-hint` | `stroke-dashoffset` 1 → 0 no contorno de `.maq-glyph-key`, cor `--ros-warning` | `--ros-duration-context` / `--ros-ease-enter` | 1 | "segure o botão vermelho" (Pro) |

`.maq-fly` (o ponto do Trânsito) é declarado **aqui** (`position: fixed; z-index: var(--ros-z-toast); inline-size: .9rem; block-size: .9rem; border-radius: var(--ros-radius-pill); background: var(--maq-tone, var(--ros-brand-action)); box-shadow: 0 0 0 4px var(--maq-tone-soft, var(--ros-brand-soft)); pointer-events: none;`), porque `.ros-fly` só existe em `sell.css:733` e não viaja para as outras rotas.

**Nenhum `infinite`** além do `ds-spin` do `Button` em `loading`; nenhum `@keyframes *-spin` novo (já são 19, mapa-motion §2.1); sem gradiente; sem `backdrop-filter`; `will-change` só durante `data-maq-beat`.

### 7.4 Coreografias (tempos a partir do evento)

**A. Envio (`send` → `queued`)**

| t (ms) | Elemento | Movimento |
| --- | --- | --- |
| 0 | CTA | Peso (`scale .965`, `--ros-duration-press`) e Brasa no ponto do dedo; `readRecentPressOrigin()` lido **no clique** e guardado num ref (`ui/press-origin.ts:36`) |
| 0 → resposta | CTA | `Button state="loading"`: o rótulo fica, o anel gira por cima, `aria-busy` |
| resposta | `.maq-card` | `maq-card-in` a partir da origem guardada (`applyPressOrigin`, `:53`); no garçom e no Vender celular, FLIP do retângulo do botão do rodapé para o da folha (`--ros-duration-drawer` / `--ros-ease-drawer`) |
| +0 a +144 | filhos | `maq-rise` em fila (glifo pousa, valor, frase, estado, ações) |
| +120 | `.maq-fly` | `flyTo(flyFrom ?? valor do CTA, .maq-glyph-screen, { className: "maq-fly" })`, 520 ms: **o valor viaja até a maquininha** |
| +640 | `.maq-glyph-screen` | o valor aparece na tela do glifo; `maq-ring` no tom marca |
| +640 | háptica e anúncio | `confirm`; `role="status"`: "Enviado para Salão 1." |
| +300 após o cartão nascer | Cancelar | arma (`data-maq-armed="true"`; antes: `pointer-events: none`, opacidade .72 → 1 em `--ros-duration-fast`) |

**B. Na maquininha (`on-device`)**

| t | Elemento | Movimento |
| --- | --- | --- |
| 0 | `.maq-glyph-screen` | o valor sobe e dá lugar às ondas (`maq-waves` 3×) |
| 0 | ponto do chip | `maq-breathe` 3×, depois parado e aceso |
| 0 | frase | troca por `playOperationalChange` (240 ms, `ui/operational-motion.ts`) |
| 0 | háptica | `confirm` (chegou na mão do cliente) |
| 7,2 s → fim | tudo | **parado**; só o `<time>` muda a 1 Hz (relógio compartilhado que re-renderiza só esse nó, `tabular-nums`, largura fixa em `ch`) |
| vence − 30 s | `.maq-fuse` | pavio queima até zero |

**C. Aprovado (`approved`), só ao vivo e uma vez por `chargeId`**

| t | Elemento | Movimento |
| --- | --- | --- |
| 0 | `.maq-glyph-screen` | fundo para `--ros-success-soft` (transição de `background-color`, `--ros-duration-base`, uma vez); ✓ com `maq-draw` |
| 0 | pílula de estado | `maq-ring` em `--ros-success`; "Aprovado" em `--ros-success-strong` |
| 0 | ícone `CircleCheck` | `maq-pop` |
| +36 | comprovante | `maq-rise` (autorização em `--ros-font-mono`) |
| 0 | háptica e anúncio | `success` (só no celular do autor); `role="status"`: "Aprovado. Visa final 1234." |
| +300 | slot primário | troca no lugar (largura travada) e **arma** ("Liberar mesa", "Cobrar próxima · R$ 32,00", "Nova venda") |
| +480 | `.maq-fly` | `flyTo(.maq-amount, paidTarget, { className: "maq-fly" })`: o valor volta como pago |
| +1000 | "Pago" / "Falta" | `RollingNumber` (`--ros-duration-story`); barra por `transform: scaleX` |
| +1400 (`--ros-duration-hold`) | cartão | conta quitada: o bloco "Conta quitada" nasce na mola (scale .94, `bil-rc-in`); sobra saldo: `ExitPresence` (360 ms) e `maq-next-in` da próxima parte. **O foco não é roubado** |

**C'.** "O cliente pagou antes de cancelar" (S46) e "O Mercado Pago confirmou" (S54): C **sem** o voo e sem o hold de celebração.

**D. Recusado (`declined`)**
- `.maq-glyph-screen` em `--ros-danger-soft`, ✕ com `maq-draw` (o segundo traço com `+var(--ros-stagger)`); `maq-ring` em perigo; borda do cartão para o tom (`border-color`, `--ros-duration-base`).
- **Sem tremor.** As ações trocam no lugar (`.ds-btn-content`, opacidade em `--ros-duration-fast`); "Cobrar de novo R$ 54,00" arma em +300 ms; o valor e o tipo **ficam**.
- `haptic("error")`; `role="alert"`. Não some sozinho.

**E. Cancelado / liberado**
- `maq-waves-retract` (se havia ondas), `maq-recede` no glifo, `maq-strike` no valor.
- O cartão sai em `--ros-duration-fast`; o slot volta ao idle e o recado `.maq-note` entra com `maq-note-in`, fora dos ramos.
- Tom: neutro (`confirm` pelo operador); âmbar e `warning` se foi no aparelho ou ficou incerto.

**F. Vencido / não confirmado:** E em âmbar; o pavio chega a zero **antes** e fica parado (`forwards`). `warning`.

**G. Conferência / atenção**
- "?" (review) ou ✓ + crachá (attention) com `maq-draw` no glifo; `maq-breathe` em `--ros-warning` 3× e depois parado e aceso. A cor nunca é verde sem prova.
- `haptic("warning")` uma vez; `role="alert"`. "Conferir" usa `Button state="loading"`.

**H. Retomada:** pronto, sem `maq-card-in`, sem voo, sem brasa, sem háptica; kicker estático "Retomado" por 6 s. A mudança vista depois anima normalmente.

**I. Indisponível / recusado antes de nascer:** nenhum cartão nasce; o CTA volta a `idle` e o motivo entra **sob** o botão com `maq-note-in`, `role="alert"`, ≤ 2 linhas, com uma ação só quando existe; o chip faz `playOperationalChange` com o anel em perigo. `error`.

**J. Troca de aparelho:** o glifo antigo sai com `translateX(-.75rem)` e opacidade 0 em `--ros-duration-fast` / `--ros-ease-exit`; o novo entra com `maq-next-in`; o apelido no CTA troca pela transição do `.ds-btn-content`; `maq-ring` no chip.

**K. Mini (Trânsito ao contrário)**
- Armar: o cartão nasce do botão (A sem o voo); ondas no glifo da Mini 3×; "Copiar 54,00" com Peso; ao copiar, o rótulo vira "Copiado" no lugar por `--ros-duration-hold`.
- Achou: o candidato **sai do glifo** (`maq-rise` com `translateY(-.75rem)` invertido: sobe do glifo e desce até a lista) com `maq-ring` na marca; o slot primário troca para "Usar Visa •••• 1234" e arma em +300 ms. `confirm`.
- Tocar o candidato: Peso e Brasa; o vínculo gira no próprio item; o sucesso roda C com o ponto saindo da **linha escolhida** até "Pago".

**L. Folha do garçom:** criação com FLIP (A); recolher para a pílula com `transform: translateY(calc(100% - 56px))` em `--ros-duration-drawer` / `--ros-ease-drawer`; expandir é o inverso. A pílula do `WaiterShell` entra com `maq-pill-in` só na criação.

**M. Glifo da Pro no cancelamento:** `.maq-glyph-key` recebe `maq-key-hint` uma vez, e a seta discreta aponta o botão; a instrução troca no lugar do Cancelar.

### 7.5 Movimento reduzido (Silêncio)

| Coreografia | Com `prefers-reduced-motion: reduce` |
| --- | --- |
| A | sem voo, sem origem, sem FLIP: o cartão aparece pronto; o CTA mostra "Enviando…" com `aria-busy` (o anel some pela regra global) |
| B | arcos desenhados e parados; ponto aceso e parado; **o pavio vira texto** ("vence em 0:28") |
| C | ✓ desenhado; números no valor final; sem voo; o hold de 1400 ms **continua** (é tempo de leitura) |
| D-M | estado final sem caminho; trocas de cor sem transição |

O guarda de JS (`flyTo`, `playOperationalChange`, `card-terminal-motion.ts`) confere `matchMedia('(prefers-reduced-motion: reduce)')`, aba oculta e elemento fora da tela. A háptica **continua** (não é movimento na tela; tem interruptor próprio, `WaiterShell.tsx:605`). Modo leve (`html[data-ros-power="lite"]`): a folha não usa `backdrop-filter`; o Trânsito continua (um nó, 520 ms). O gate de navegador roda reduzido: nenhuma geometria depende de animação e o elemento líder nunca nasce com opacidade 0.

### 7.6 Háptica (celular do autor: garçom e Vender celular)

| Momento | `haptic()` |
| --- | --- |
| order aceita (A, +640 ms) | `confirm` (hoje `success`, `WaiterCheckout.tsx:942`) |
| aparelho pegou (B) | `confirm` |
| aprovado ao vivo (C), "pagou antes de cancelar", "o MP confirmou" | `success` |
| recusado, indisponível, ocupado | `error` |
| cancelado pelo operador | `confirm` |
| cancelado no aparelho, vencido, não confirmado, conferir, falta lançar | `warning` |
| Mini achou candidato | `confirm` |
| retomada, mudança vista por quem não criou | nenhuma |

Som: nenhum por padrão; a preferência "Som de aprovado no balcão" (Web Audio, padrão de `lib/alert-sound.ts`) é decisão do dono (D-2b).

### 7.7 Anatomia do cartão

```
.maq-slot (grid "stack", min-block-size: var(--maq-slot-h))
└ .maq-card[data-maq-surface][data-maq-phase][data-maq-tone][data-maq-beat?]
  ├ .maq-head:   .maq-glyph | .maq-amount (display 800, tabular, RollingNumber) | .maq-chip (pilula 44px)
  ├ .maq-meta:   "Debito · Mesa 12 · parte 2 de 3" (1 linha, reticencias)
  ├ .maq-say:    titulo (1 linha) + linha (1 linha)  -- a frase falada
  ├ .maq-status: role=status, "ha 0:42 · vence 20:47" + .maq-fuse
  ├ .maq-actions: ate 2 botoes, >= 44px
  ├ .maq-receipt: "Visa •••• 1234 · aut. 123456" (mono, depois do aprovado)
  └ .maq-sim:    bandeja do simulador (so sandbox + settings.manage)
.maq-note (fora dos ramos)
```

Medidas por token: valor `--ros-text-2xl` (garçom `--ros-text-3xl`), `--ros-font-display`; frase `--ros-text-base` peso 700; estado `--ros-text-sm` em `--ros-text-soft`; comprovante `--ros-font-mono` `--ros-text-xs`; espaço `--ros-space-3`/`-4`; raio `--ros-radius-lg` (cartão), `--ros-radius-pill` (chip); sombra `--ros-shadow-sm`; foco `box-shadow: var(--ros-focus-ring)` (nunca `outline` com o token: o defeito de `card-machine-link-picker.css:95` é corrigido no PK-15); glifo por `--maq-glyph-w`/`--maq-glyph-h` declarados por `[data-maq-surface]`.

---

## 8. Pacotes de trabalho (em sequência; no máximo 2 em paralelo, em arquivos disjuntos)

Regras para todos:
- O ramo é `feat/nota-fiscal-maquininha` (PR draft #447); **nada mescla** até o PK-21 e as autorizações do dono (§9).
- Cada pacote termina com a prova local do próprio escopo **e** um verificador independente (memória "bem feito acima de rápido"); nunca `git add -A` com agente de escrita vivo.
- Comandos-base (mapa-guardrails §0): **UNIT** = `pnpm --filter api exec jest --config ./test/jest-unit.json <specs>`; **INT** = `$env:TEST_DATABASE_URL="postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"; pnpm --filter api test:integration --runTestsByPath <spec>` + `pnpm check:integration-registration`; **INV** = `pnpm --filter api exec jest --config ./test/jest-unit.json src/auth/route-authority-inventory src/auth/route-authentication-contract src/domain-events/http-idempotency-route-inventory src/domain-events/financial-http-command-proof src/auth/role-negative-authority`; **WEB** = `cd apps/web; node --test <arquivos>` + `pnpm --filter web typecheck` + `pnpm --filter web lint`; **CATRACAS-WEB** = `pnpm check:web:i18n; pnpm check:web:tokens; pnpm check:web:design; pnpm check:web:a11y; pnpm check:web:bundle`.
- Cada pacote acrescenta o próprio id em `docs/design/maquininha/pacotes-concluidos.json` (a partir do PK-07) e a catraca de cenários passa a cobrar os `Sxx` dele.

| # | Pacote | Arquivos tocados | Aceite (comandos exatos) | Paralelo com |
| --- | --- | --- | --- | --- |
| **PK-01** | Sondagem no simulador | `scripts/probe-point-orders-sandbox.mjs` (novo, fora do build, credencial por env `MP_TEST_ACCESS_TOKEN`), `docs/releases/evidence/point-orders-sandbox-2026-10-XX.md` | Recibo com respostas reais de: criar; repetir com a mesma chave antes e depois de vencer; `reference_id` na order; `/v1/payments/{reference_id}` com `authorization_code`, `external_reference`, `acquirer_reference`; busca por `external_reference`; cancel em `created` e chave repetida; `/events` de cada estado; webhook `order` (corpo, query, assinatura). **Sem credencial de teste do dono: pacote BLOQUEADO, os demais seguem com os goldens da doc** | PK-02 |
| **PK-02** | Mockup aprovado | `docs/design/maquininha/mockup.html` (estático, tokens copiados de `tokens.css`, dois temas), `docs/design/maquininha/README.md` | 5 superfícies × fases `idle`, `queued`, `on_device`, `approved`, `declined`, `review`, `attention`, `link_waiting`, `link_suggested`, a 360/390/768/1280 px; gravação das coreografias A, C, D, K; **o dono aprova** e vira lei visual | PK-01 |
| **PK-03** | Dinheiro puro e adaptador Orders | `api/payments/point-orders.money.ts` (+ `.spec.ts`), `point-orders.port.ts`, `mercadopago-point-orders.client.ts` (+ `.spec.ts`), `mercadopago-point-orders.registry.ts`, `api/payments/testing/fake-mercadopago-orders.transport.ts`, `services/api/test/fixtures/providers/mercadopago/orders/*`, manifesto dos goldens | UNIT `src/payments/point-orders.money.spec.ts src/payments/mercadopago-point-orders.client.spec.ts` (ADP: corpo canônico byte a byte, 10 `kind`, reais ↔ centavos, cancel 200/202/409, refund 201/425/428, paginação, setup, nenhum eco); `node services/api/scripts/check-provider-goldens.mjs` | PK-04 |
| **PK-04** | Migração, schema, isolamento | `services/api/prisma/migrations/20261016120000_maquininha_orders_retomada/migration.sql`, `prisma/schema.prisma`, `prisma/tenant-isolation.contract.json`, `api/payments/terminal-order-indexes.integration.spec.ts` (+ `test/jest-integration.json`) | `pnpm --filter api db:generate`; `node scripts/check-tenant-isolation.mjs`; `node scripts/check-tenant-query-scoping.mjs`; `node --test scripts/tests/migration-corpus.test.mjs scripts/tests/migration-review-local.test.mjs`; UNIT `src/data-retention/retention-policy.spec.ts`; INT `src/payments/terminal-order-indexes.integration.spec.ts` (duas PENDING no mesmo aparelho → P2002; em `action_required`/`processed` passa; mesmo `terminalIntentId` → P2002) | PK-03 |
| **PK-05** | Chave `TERMINAL_ORDERS` (sem grant) | `api/config/release-capabilities.ts` (+ spec), `api/config/env.schema.ts`, `api/config/build-identity.ts`, `api/journey/journey-harness.ts`, `deploy/railway/capability-inventory.json`, `services/api/.env.example`, `scripts/lib/release-candidate.mjs` (perfil, sandbox, chaves canônicas, razão das 3 exceções), `docs/releases/rel-00-beta-candidate.json`, `rel-01-rehearsal.template.json`, `full-capability-sandbox.json`, `web/lib/effective-feature-flags.js` | UNIT `src/config`; `node --test scripts/tests/release-candidate.test.mjs scripts/tests/release-rehearsal.test.mjs scripts/tests/migration-review-local.test.mjs`; `node scripts/check-release-capability-inventory.mjs`; `TERMINAL_PAYMENTS` em produção continua `false` | PK-06 |
| **PK-06** | Mini endurecida (servidor) | `api/payments/card-machine-payments.service.ts` (`prepareLink` recusa `external_reference` de `PaymentCharge`; `since`; `anyAmount` com `fitsRemaining`; `acquirerReference`), `mercadopago-card-machine.client.ts` (+ spec), `card-machine-payment.integration.spec.ts` | UNIT `src/payments/mercadopago-card-machine.client.spec.ts`; INT `src/payments/card-machine-payment.integration.spec.ts` com MINI [S71, S73, S74, S75, S76] | PK-05 |
| **PK-07** | Núcleo de cobrança Orders | `api/payments/terminal-charge-machine.ts` (+ spec MAQ), `terminal-device-resolution.ts` (+ spec RES), `card-terminal-orders.service.ts`, ganchos em `payment-charges.service.ts` (reserva por aparelho, despacho, view, cancel, `settleIfPaid` TERMINAL/orders, `lancamentoDoTrilho`, guarda de tardio), `mercadopago.client.ts` (modo `referenceId: null`), `payments.controller.ts` (DTO `terminalPublicId`/`surface`, precondição por protocolo, refresh/cancel nunca 500), `terminal-order-lifecycle.integration.spec.ts` + `terminal-order-recovery.integration.spec.ts` (+ `test/jest-integration.json`; o legado `terminal-charge-lifecycle` continua), `docs/design/maquininha/cenarios.json`, `pacotes-concluidos.json`, `apps/web/src/lib/card-terminal-scenario-coverage.contract.test.mjs` | UNIT `src/payments/terminal-charge-machine.spec.ts src/payments/terminal-device-resolution.spec.ts`; INT TOL [S01-S07, S10-S15, S19, S29, S37, S39-S47, S50, S59-S61, S70] e TOR [S25-S27, S31, S33, S48, S49, S57, S58, S62]; teste "nenhuma rota devolve 500" com os 10 `kind`; `cd apps/web; node --test src/lib/card-terminal-scenario-coverage.contract.test.mjs` | PK-08 |
| **PK-08** | Brasa v2 | `web/design-system/v2/tokens.css` (5 tokens), `motion-config.ts`, `web/ui/fly-to.ts` (`className`, `durationMs`, curva por token), `docs/movimento-brasa.md` (Trânsito e Fôlego), `web/lib/motion-language-contract.test.mjs` (paridade + as duas regras) | WEB `src/lib/motion-language-contract.test.mjs`; `pnpm check:web:tokens`; `node --test src/lib/sell-center.behavior.test.mjs` (o voo do Vender não muda) | PK-07 |
| **PK-09** | Avisos e retomada | `api/payments/mercadopago-webhook.controller.ts` (+ spec WH), `api/database/tenant-context.service.ts` (allowlist), `card-terminal-orders.service.ts` (`onOrderNotice`, vigia, realtime), `payment-charges.service.ts` (só `reconcileStuckCharges`), `payment-attention.query.ts` + `dto/charge-attention-query.dto.ts` + spec, `api/operational-alerts/alert.constants.ts`, `operational-alerts.service.ts` (`inspect`, `targetFor`), `scripts/lib/payment-live-evidence.mjs` (+ teste) | UNIT `src/payments/mercadopago-webhook.controller.spec.ts src/payments/payment-attention src/operational-alerts`; INT TOR [S28, S31, S63, S66] e `payment-attention.integration.spec.ts`; specs de alerta no molde `estorno-morto-fecha-o-alerta.spec.ts`; `node --test scripts/tests/payment-live-evidence.test.mjs`; WH [S28-S30, S32, S47, S50] | — |
| **PK-10** | Rotas de operação e cliente web | `api/payments/payments.controller.ts` (context, view, review, late-payment adopt/refund, simulate, live, hold, candidates `since`/`anyAmount`), DTOs, `api/payments/refund-intent.service.ts` (ramo orders → `POST /v1/orders/{id}/refund`), `api/bills/bills.service.ts` (`billSplitId` no `select` de `paymentCharges`, `:3386-3410`; guarda S67), `api/domain-events/money-command-scopes.ts`, os 5 inventários, `terminal-order-review.integration.spec.ts`, `card-terminal-context.integration.spec.ts` (+ registro), `web/lib/api.ts` (tipos e funções; espelho de atenção `:8153-8162`), `web/lib/api-routes-exist-contract.test.mjs`, `web/components/reports/GatewayPanel.tsx` + `parts/*.reports.ts` + `gateway-statement-reachability-contract.test.mjs` | INV; INT TOV [S51-S56, S63] e CTX [S08, S09, S12, S20, S21, S36]; INT TOL [S64, S65, S67]; WEB `src/lib/api-routes-exist-contract.test.mjs src/lib/gateway-statement-reachability-contract.test.mjs` | — |
| **PK-11** | Pareamento Orders (servidor) | `api/payments/payment-terminals.service.ts`, `payment-terminals.controller.ts` (patch, pos, setup, verify, sandbox; `exigirTrilhoLigado` por protocolo), `mercadopago-point.registry.ts` (escolha por `apiVersion`), `payment-terminals.orders-setup.spec.ts`, os 3 specs de terminais migrados, inventários | UNIT `src/payments/payment-terminals`; INV; casos: loja e caixa criados uma vez, PATCH fora de transação, `verify` só com PDV liga `inService`, 412, `store_pos_not_found`, tirar de serviço com viva = 409 | — |
| **PK-12** | Componente único com motion | `web/components/billing/card-terminal/*` (§4.1), `web/lib/card-terminal-phase.js`, `card-terminal-mini.js`, `card-terminal-copy.js`, `web/lib/point-terminal.js` (`"card-terminal"`), `web/i18n/locales/parts/pt-BR.cardTerminal.ts`, `en-US.cardTerminal.ts`, `web/i18n/index.ts` (`LOCALE_PARTS`), `scripts/lib/journey-smoke-contract.mjs` (`I18N_NAMESPACES`), `scripts/check-web-design-contract.mjs` (folha nova), testes PH, CTC, CTM, MOT, `card-terminal-copy-lines.test.mjs`, `apps/web/scripts/measure-terminal-card-lines.mjs` | WEB `src/lib/card-terminal-phase.test.mjs src/lib/card-terminal-charge.behavior.test.mjs src/lib/card-terminal-mini.behavior.test.mjs src/lib/card-terminal-motion-contract.test.mjs src/lib/card-terminal-copy-lines.test.mjs`; CATRACAS-WEB; MOT afirma: nenhum `infinite` além do `ds-spin`, toda `animation:` atrás de `[data-maq-beat]`, bloco reduzido no fim, nenhum `toast` importado, `RollingNumber` fora do barril, `Button` com `state`, `min-block-size: 44px`, nenhum `@media` de largura, nenhum `vh`, nenhum gradiente, `.maq-fly` declarado; o componente bate com o mockup do PK-02 | — |
| **PK-13** | Garçom | `web/waiter/routes/WaiterCheckout.tsx`, `web/waiter/WaiterShell.tsx` (pílula), `web/app/App.tsx` (partes), `web/waiter/waiter-v3.css` (só `--maq-dock-reserve` e o ponto do azulejo), `web/lib/point-terminal-contract.test.mjs` (`:370-475` migrado para comportamento), `waiter-checkout-journey.behavior.test.mjs`, `waiter-checkout-receipt.behavior.test.mjs`, `haptics-contract.test.mjs`, SURF (garçom) | WEB `src/lib/waiter-checkout-journey.behavior.test.mjs src/lib/waiter-checkout-receipt.behavior.test.mjs src/lib/point-terminal-contract.test.mjs src/lib/haptics-contract.test.mjs src/lib/card-terminal-surfaces.behavior.test.mjs`; caso novo com a maquininha **ligada**; SURF [S35, S36, S04]; CATRACAS-WEB | — |
| **PK-14** | Mesa / PDV | `web/components/table-action/PaymentPanel.tsx`, `payment-panel.css` (gatilho, faixa, barra por `scaleX`), `TableOperationModal.tsx` (nenhuma mensagem do fluxo por `onNotify`), `billing-drafts.behavior.test.mjs`, `payment-method-labels.behavior.test.mjs`, `table-operation-design.test.mjs`, SURF (mesa) | WEB `src/lib/billing-drafts.behavior.test.mjs src/lib/payment-method-labels.behavior.test.mjs src/lib/table-operation-design.test.mjs src/lib/card-terminal-surfaces.behavior.test.mjs`; a coluna não volta a rolar (≤ 515 px por estado computado); SURF [S35, S04, S68]; CATRACAS-WEB | — |
| **PK-15** | Conta | `web/components/billing/BillDetailPanel.tsx`, `billing-v2.css` (encaixe e barra), `web/components/billing/CardMachineLinkPicker.tsx` + `card-machine-link-picker.css` (apagados; as chaves `cardMachine.*` migram para `cardTerminal.mini.*` em `pt-BR.ts`/`en-US.ts`), `provider-refund.behavior.test.mjs`, `refund-provider.behavior.test.mjs`, `golden-money-loop.behavior.test.mjs`, `billing-outstanding.behavior.test.mjs`, `conta-o-que-falta-entrar.contract.test.mjs:1438-1439`, `card-machine-link-picker.behavior.test.mjs` (migrado para CTM) | WEB nos 6 arquivos + SURF (Conta); CATRACAS-WEB (`check:web:bundle` mostra o núcleo i18n menor) | PK-16 |
| **PK-16** | Vender | `web/components/sell/SellCenter.tsx`, `sell.css`, `sell-center.behavior.test.mjs`, `o-foco-e-um-anel-so-em-pedidos-vender-e-conta.contract.test.mjs:1513`, `vender-tem-cor-de-categoria.contract.test.mjs:393-399` | WEB nos 3 arquivos + SURF (Vender: Trânsito sai do total, "Nova venda" no slot); CATRACAS-WEB | PK-15 |
| **PK-17** | Caixa | `web/components/cash/PendingBillsPanel.tsx`, `CashCenter.tsx` (faixa "Na maquininha agora", `onCardTerminalSettled`), `cash-payment-targets.behavior.test.mjs`, `caixa-avisos.behavior.test.mjs` | WEB nos 2 arquivos + SURF (Caixa: S56, S63 na faixa); CATRACAS-WEB | — |
| **PK-18** | Configurações > Recebimento | `web/components/settings/PointTerminalPanel.tsx` (assistente §5.1, cartões, simulador), `parts/pt-BR.settings.ts`, `parts/en-US.settings.ts`, `point-terminal-panel.behavior.test.mjs`, `point-terminal-unpair.behavior.test.mjs`, `point-terminal-contract.test.mjs:476-598` | WEB nos 3 arquivos (várias em serviço, reinício pendente, 412, `store_pos_not_found`, virtual só fora de produção); CATRACAS-WEB | PK-19 |
| **PK-19** | Caixa, D+1, nota | `api/cash-registers/cash-registers.service.ts` (grupo conferido, depois de D-2a) + spec `:575-635`, `api/payments/settlement/settlement-matcher.ts` + spec, `payment-settlement.service.ts`, CSVs golden (à vista, 2x, Mini) + manifesto, `api/integrations/fiscal/card-fiscal-group.ts` (+ spec), `docs/runbooks/mercadopago-go.md` | UNIT `src/cash-registers src/reports src/payments/settlement src/integrations/fiscal/card-fiscal-group.spec.ts`; INT `payment-settlement-import.integration.spec.ts`; `node services/api/scripts/check-provider-goldens.mjs` | PK-18 |
| **PK-20** | Liberação por filial | `api/payments/terminal-orders-grant.*` (service, guard `TerminalOrdersScopeGuard`, controller `/platform/terminal-orders/grants`), `api/config/production-deploy-preflight.ts` (+ spec), alerta de vencimento (molde `ifood-production-grant-expiry.ts`), `docs/releases/release-scope-w1.json` (`PRODUCTION_GRANT:TerminalOrdersGrant`, `productionGrants`), `scripts/lib/payment-live-evidence.mjs` (perfil e casos: envio, recusa, cancelamento, vencimento, conferência, retomada, liquidação, estorno), `docs/program/program-truth.source.json`, `deploy/railway/RELEASE_TRIGGER.md`, inventários | UNIT `src/config src/payments/payment-terminals.release-wall src/bills/bills.service.spec.ts`; INV; `node --test scripts/tests/release-candidate.test.mjs scripts/tests/release-rehearsal.test.mjs scripts/tests/release-scope.test.mjs scripts/tests/migration-review-local.test.mjs scripts/tests/payment-live-evidence.test.mjs`; `node scripts/check-wall-blocker-registry.mjs`; `node scripts/check-release-capability-inventory.mjs`; `pnpm project:program-truth; pnpm check:program-truth`; CTX [S20] em produção sem grant | — |
| **PK-21** | Bateria, medidas e verificação final | `scripts/drill-point-orders-sandbox.mjs` (order real no sandbox com `NEWLAND_N950__SBX0000001`, cada `/events`, confere webhook e banco), goldens regravados, `docs/releases/evidence/point-orders-drill-<data>.md`, a catraca de cenários com todos os pacotes concluídos | `node scripts/drill-point-orders-sandbox.mjs` verde (com credencial de teste); `cd apps/web; node scripts/measure-terminal-card-lines.mjs` (2 linhas a 360 e 390 px, claro e escuro, todas as frases da §3); contraste de `--ros-text-inverse` sobre sucesso no escuro; `pnpm bench:web:mac-intel` com o cartão em `on_device`: zero quadros depois das 3 respirações; vídeo da coreografia pelo simulador; `pnpm --filter api build; pnpm --filter api lint; pnpm --filter api test:unit; pnpm --filter web test`; por fim `pnpm gate:local` com `TEST_DATABASE_URL` (~45 min, nada em paralelo); verificador independente | — |

Ordem de dependência: (PK-01 ∥ PK-02) → (PK-03 ∥ PK-04) → (PK-05 ∥ PK-06) → (PK-07 ∥ PK-08) → PK-09 → PK-10 → PK-11 → PK-12 → PK-13 → PK-14 → (PK-15 ∥ PK-16) → PK-17 → (PK-18 ∥ PK-19) → PK-20 → PK-21. PK-02 precisa estar aprovado antes do PK-12; PK-01 pode correr a qualquer momento antes do PK-21 e, quando correr, o PK-07 confere o modo de `consultCharge` (§6.5).

---

## 9. O que fica para o dono no fim

| # | O quê | Por quê |
| --- | --- | --- |
| D-1 | ~~Aprovar o mockup do PK-02~~ **Aprovado pelo dono em 15/10/2026:** _"e sim, desenho aprovado por mim!! pode aprovar e dar inicio!"_. O desenho desta especificação (o resumo acima, §1, §4 e §7) é a lei visual; o `mockup.html` do PK-02 o materializa e não pode contrariá-lo | Lei visual antes do código de tela |
| D-2 | Decisões de produto: (a) Mini com comprovante sai da contagem manual do caixa (proposta: sim, no grupo "Cartão conferido pelo Mercado Pago"); (b) som de aprovado no balcão (proposta: não); (c) quem pode "Não aprovou" na conferência: qualquer um com `bill.payment.register` ou só o gerente (proposta: qualquer um, porque a busca vem antes e o autor fica gravado); (d) a cobrança de teste de R$ 1,00 no pareamento em produção; (e) deixar o cliente escolher débito/crédito/vale na Smart (proposta: não por enquanto; o MaWall manda o tipo); (f) vínculo automático da Mini quando inequívoco (proposta: desligado); (g) imprimir a via do vendedor na Smart (`printOnTerminal`, proposta: desligado, mais rápido) | Mudam texto, caixa e permissões |
| D-3 | Criar os usuários de teste no Mercado Pago Developers e configurar o webhook **logado como o usuário de teste** (mapa-orders-api §9). Os tokens vão como variáveis de ambiente, **nunca pelo chat** | PK-01 e PK-21 no simulador |
| D-4 | No painel da aplicação do MaWall: marcar "Order (Mercado Pago)" em modo produção, **desligar** `point_integration_wh`, conferir que o segredo é o de `MERCADOPAGO_WEBHOOK_SECRET` (NÃO MEDIDO se Orders assina com o mesmo) | O webhook `order` |
| D-5 | Confirmar com o suporte do MP que o OAuth da filial comanda lojas, caixas, terminais e orders (a URL de autorização não pede `scope`, mapa-point-legado risco 15) | Pareamento pela conta do restaurante |
| D-6 | **Comprar ou pegar emprestada uma Point Smart 2 ou Pro 3** (o blog de 28/09 diz "Pagamento Integrado só na Pro 2"; a doc de desenvolvedor lista Smart 1/2 e Pro 2/3: conferir antes de comprar). Smart cancela pela tela do MaWall; Pro pré-escolhe parcelas | Sem aparelho com tela, a Smart só chega ao simulador |
| D-7 | No aparelho: login com a conta da filial piloto, escolher o caixa "MaWall · <apelido>", reiniciar depois do modo integrado, conferir Modo de vinculação = PDV | Pareamento |
| D-8 | Bateria real com valores pequenos e estorno: débito; crédito à vista; crédito 2x; recusado; cancelar antes do cartão; cancelar no aparelho; Wi-Fi do aparelho desligado e religado; F5 no meio; duas telas abertas; "confira na maquininha" se der para provocar; Mini com busca automática; estorno pela Conta; fechamento de caixa; D+1 no dia seguinte; impressão-teste | BLK-TEF-001 e o recibo de cada item em `docs/releases/evidence/` |
| D-9 | Medição de qualidade do MP com um pagamento de produção (nota ≥ 73; a página do Point responde 404 hoje, mapa-orders-api X1) | Exigência para produção |
| D-10 | Autorizações escritas, uma por vez: o merge do PR; a variável `TERMINAL_ORDERS` nos 5 serviços da Railway **antes** do merge (vigiando o deploy até o estado terminal); o grant da filial piloto (SuperAdmin + StepUp) | A regra da casa para produção e dinheiro |
| D-11 | O contador confere `tpIntegra` (1 na Smart, 2 na Mini), o CNPJ da credenciadora (10.573.521/0001-91) e se `acquirer_reference` serve de NSU | A nota com cartão (rejeição 391) |

**NÃO MEDIDO que só o simulador ou o aparelho respondem** (cada item tem caso no PK-01, PK-21 ou D-8): repetição do POST com a mesma chave depois de vencer; se o pagamento da order herda `external_reference`; se `/v1/payments/{reference_id}` traz `authorization_code` e taxa; busca de pagamentos por `external_reference`; o erro de order em aparelho fora do PDV; se `data.version` cresce a cada mudança; o 202 do cancelamento em `at_terminal` na Smart do dono; repetir a chave do cancelamento; quanto tempo o `action_required` leva na prática; a família de cada `type`; a order que vence com o cliente digitando a senha; o valor efetivo do teto por IP com várias telas atrás do NAT da loja; o custo em bytes do chunk novo e da parte de i18n.
