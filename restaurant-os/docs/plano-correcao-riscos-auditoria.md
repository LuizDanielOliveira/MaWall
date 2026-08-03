# Plano de correção — 11 riscos da auditoria de 02/08/2026

> **Para quem pega este trabalho numa sessão nova.** Este documento é auto-contido:
> ele traz o achado, a evidência com arquivo:linha, por que importa, como corrigir,
> como provar que corrigiu e o que não pode quebrar no caminho.
>
> Origem: auditoria adversarial de 28 agentes sobre o sistema inteiro (arquitetura,
> tenancy, segurança, dados, dinheiro, front, testes, operação, integrações), com
> refutação cética de cada achado. Nota geral **5,5/10** — não pela qualidade do
> código, que é acima da média, mas por **risco de perda**. Segurança tirou 8,5;
> operação tirou 3,5.
>
> O item 1 (backup) está FORA deste plano por decisão do dono: ele vai contratar
> provedor. **Ele continua sendo o único risco irreversível — nada aqui substitui.**

---

## Como usar este documento

1. Faça **um item por vez**, com commit próprio e mensagem que explique a CAUSA.
2. Todo item tem um "prove que corrigiu". **Sem a prova, o item não está feito.**
3. Rode `pnpm lint:check && pnpm typecheck` antes de cada commit.
4. Deploy é **manual** hoje (`checkSuites: true` + CI vermelho). Ver item R8.
5. Antes de tocar em dinheiro, leia `docs/` do módulo e os specs existentes: o
   sistema tem idempotência exactly-once bem feita e **não se deve refatorá-la**.

### Estado do repositório

- HEAD à época: `4523f1c3`. Produção alinhada, todos os serviços no mesmo commit.
- API: NestJS + Prisma + Postgres + Redis (BullMQ) + Kafka. 269 suítes, 2466 testes.
- Infra de teste com **Postgres real**: `services/api/test/run-db-suite.mjs`,
  specs `*.integration.spec.ts`. Use isso para tudo que envolve dinheiro.

---

## Ordem recomendada, e por quê

| # | Item | Por que nesta posição |
|---|---|---|
| 1 | **R12** contraste do garçom | Uma linha, ganho imediato, destrava parte do gate visual |
| 2 | **R2 + R3 + R5** dinheiro | É perda real e recorrente; os três se tocam |
| 3 | **R9** storefront morto | Receita que o dono acha que tem e não tem |
| 4 | **R4 + R6 + R10** cegueira | Sem isto, você não descobre que os anteriores quebraram |
| 5 | **R7** guard de tenant | Mudança de config com janela de observação |
| 6 | **R8** CI/baselines | Fecha o ciclo: volta a medir tudo acima |
| 7 | **R11** índice | Não dói hoje; dói com escala |

---

## R12 — CTA do garçom reprova WCAG nos dois temas

**Gravidade:** média · **Custo:** minutos · **Comece por aqui**

- **Evidência:** 3,21:1 no claro e 2,50:1 no escuro, medido em Chromium real.
- **A causa anotada no código está ERRADA.** `apps/web/src/styles.css:197-203`
  declara `button { color: inherit }` **totalmente unlayered**. Declaração
  unlayered vence qualquer declaração em `@layer`, independente de
  especificidade — e `waiter-v3.css:435` está em `@layer ros-components`.
- **Correção:** remover aquela linha (ou movê-la para dentro de uma layer).
  Medido: 3,21 → **5,28** e 2,50 → **6,72**. Ambos passam AA.
- **Prove:** `pnpm check:web:browser` e `check:web:browser:dark` deixam de
  reportar contraste em `.wt-btn-primary` e `.wt-chip.is-active`.
- **Cuidado:** `color: inherit` unlayered pode estar segurando outros botões.
  Rode os dois gates inteiros e confira o diff visual antes de commitar.

---

## R2 — Conta dividida que volta a consumir fica impagável

**Gravidade:** ALTA · **É pior do que o relatado na auditoria**

- **Local:** `services/api/src/bills/bills.service.ts:650` (`resume()`).
- **Evidência verificada:** `resume()` devolve a conta para OPEN **sem tocar em
  `billSplit`**. O único `billSplit.deleteMany` do repo está na linha 1041,
  dentro de `split()`. E `split()` recusa redividir quando
  `payments.length > 0 || paidCents > 0` (983-987). `registerPayment` exige a
  parte quando há divisão (1341-1347). `close()` exige PAID. `cancelItem` só
  aceita DRAFT.
- **Os agentes acharam MAIS:** a mesa trava também quando **todas** as partes
  foram pagas (`resume()` não bloqueia conta PAID), e há um **segundo caminho**
  de trava que não passa por `resume()`.
- **Sequência real:** mesa de 4 divide, dois pagam, o grupo pede sobremesa. O
  restante não pode ser pago, não pode ser redividido, e a mesa não libera.
- **Saídas avaliadas** (escolha com o resultado do workflow abaixo): apagar
  splits não pagos no `resume()`; recusar `resume()` com parte paga; permitir
  redivisão preservando o pago; permitir pagamento avulso do consumo novo.
- **Prove:** existe teste de integração **já escrito pelos agentes** que
  reproduz a trava contra Postgres real e **falha hoje**. Ver o output do
  workflow (abaixo) e registrá-lo na suíte.

---

## R3 — Desconto depois da divisão cobra o cliente a maior

**Gravidade:** ALTA · **Mesma família do R2, resolva junto**

- **Local:** `bills.service.ts:816-969` (aplicação de desconto).
- **Evidência:** `grep -n '/split/i'` entre 816 e 969 retorna **zero**. O teto do
  pagamento passa a ser `split.totalCents` — um snapshot congelado (1313-1340) —
  e o `remainingCents` da conta é calculado e **descartado**, então os guards de
  overpayment nunca disparam. `recalculateBill` (2079-2166) recalcula a conta e
  **nunca toca em `billSplit`**.
- **Na prática:** o gerente concede 15% para acalmar a mesa, o sistema registra o
  desconto na auditoria — e **cobra o valor cheio**. O cliente paga a mais e o
  relatório diz que houve desconto.
- **Correção:** o desconto precisa repropagar para as partes não pagas
  (reusar `allocateCents`, que já faz maior-resto corretamente — 2312-2339).
  Decidir a política para partes **já pagas**: crédito, estorno parcial ou
  bloqueio do desconto. **Essa é decisão de produto, pergunte ao dono.**
- **Prove:** teste que divide, aplica desconto, e afirma
  `soma(splits) === bill.totalCents` e que o pagamento das partes restantes
  fecha a conta em zero.

---

## R5 — Lost update de estoque em SEIS pontos

**Gravidade:** ALTA · **Confirmado literalmente pelos agentes**

- **Locais:** `services/api/src/inventory/stock.service.ts`
  - consumo por venda: **407-413**
  - `manualIn`: 139-152 · `manualOut`: 193-202 · ajuste: 243-246
  - `waste`: 291-312 · `receivePurchaseItem`: 564-573
- **Evidência:** todos leem `previousStock` de um `include` sem trava, calculam
  em JavaScript (`Prisma.Decimal`) e gravam **valor absoluto** via
  `tx.ingredient.update`. `grep -rn "increment\|decrement" src/inventory/`
  retorna **zero linhas**. Nenhum `SELECT ... FOR UPDATE`.
  `transaction-locks.ts` cobre apenas `RestaurantTable`, `Bill` e `CashRegister`.
- **Atenção — não confunda com o que JÁ está protegido:** movimento duplicado é
  impossível pelo índice único
  `@@unique([ingredientId, type, referenceType, referenceId])`
  (`schema.prisma:2383`). O furo é o **saldo**, não o movimento.
- **Correção mínima:** trocar a escrita absoluta por **incremento atômico**
  (`{ increment: delta }` / `{ decrement: delta }`) — o Postgres resolve a
  corrida sem lock. Onde a regra precisa do saldo anterior (ex.: recusar
  negativo), avaliar `SELECT ... FOR UPDATE` **por ingrediente**, nunca global.
- **Avalie a contenção:** lock por ingrediente num pico de venda é aceitável;
  serializar o inventário inteiro não é.
- **Prove:** teste de integração com **duas transações concorrentes** sobre o
  mesmo ingrediente (o repo já faz isso em
  `financial-idempotency.integration.spec.ts`, que abre três conexões reais e
  prova contenção por backend PID — **copie o padrão**).

---

## R9 — Uma frente inteira de integração nunca foi ligada

**Gravidade:** ALTA · **Receita que existe no código e não no mundo**

- **Evidência:** `publicOrderAcceptsDelivery` **não tem um único caminho de
  escrita em todo o repositório**. Nasce `false` no schema, é lido em seis
  lugares, e só os testes o ligam via Prisma direto.
- **Consequência:** toda a integração Mapbox do storefront público está morta em
  produção — geocoding v6, Directions, zonas, token de cotação, o `AddressStep`
  inteiro de `apps/menu`. **`POST /quote` responde 409 para toda loja publicada.**
- **Correção:** expor a chave na tela de configuração da loja (onde já vivem as
  demais opções do storefront) e gravar. Verificar também
  `publicOrderAutoAccept`, que é gravado e lido de volta — confirmar que o ciclo
  fecha.
- **Prove:** ligar numa loja e fazer `POST /quote` responder 200 com taxa
  calculada. Teste de integração cobrindo desligado (409) e ligado (200).

---

## R4 — Se cair às 20h de sábado, ninguém é avisado

**Gravidade:** ALTA (operacional)

- **Evidência:**
  - `/api/metrics` responde **404**: `METRICS_TOKEN` nunca foi criado
    (`metrics.controller.ts:50-55` é fail-closed em produção — correto, mas
    ninguém criou o token).
  - `OTEL_ENABLED=false`.
  - O Alertmanager versionado roteia para um receiver chamado **`null-local`**.
  - O Prometheus faz scrape de `host.docker.internal`, label `environment: local`.
  - `/health/version` também é 404: **você não sabe qual commit está rodando**.
- **O trabalho já existe e está inerte:** 16 regras Prometheus **com testes
  unitários** (raro e bom), runbook de incidentes com severidade e papéis.
- **Correção:** criar `METRICS_TOKEN` em produção, apontar o scrape para a
  origem real, trocar o receiver `null-local` por um destino de verdade
  (e-mail/Telegram/PagerDuty) e expor `/health/version`.
- **Prove:** derrube um worker de propósito e receba o alerta. **Sem esse teste,
  não está feito** — alerta que nunca disparou é alerta que não existe.

---

## R6 — A DLQ tem 71.347 envelopes e é indrenável pelo produto

**Gravidade:** ALTA (operacional)

- **Evidência:** `background-jobs.service.ts:83-84` define
  `DEAD_LETTER_SCAN_PAGE_SIZE = 100` e `DEAD_LETTER_SCAN_MAX_PAGES = 50` — teto
  de varredura de **5.000** contra 71.347 envelopes.
- **Na prática:** preview, redrive e discard **estouram em 409**. Trabalho que
  falhou está preso, não há como reprocessar pela interface, e a fila só cresce.
  Toda a engenharia boa (fencing, CAS, advisory lock, journal auditável) está do
  outro lado de uma parede de paginação.
- **Correção:** paginação por cursor em vez de teto de páginas, ou operação em
  lote assíncrona com progresso. **Antes disso**, investigar *por que* 71 mil
  falharam — drenar sem entender pode reexecutar efeito indesejado.
- **Prove:** drenar a fila real de produção até zero, com relatório do que foi
  reprocessado e do que foi descartado com motivo.

---

## R10 — iFood parando de entregar pedido é silencioso

**Gravidade:** ALTA

- **Evidência:** conexão virando DEGRADED não gera alerta nem métrica — zero
  referência a integração em `operational-alerts/` e em
  `observability/metrics.service.ts`. Os comandos de **saída** só escoam no fim
  de um sync bem-sucedido (única chamada em `integration-sync.service.ts:954`),
  então `ACCEPT_ORDER` — com SLA de minutos — fica preso **exatamente quando a
  conexão está com problema**.
- **Timeout e retry existem em todo lugar; disjuntor não existe em lugar nenhum.**
- **Correção:** métrica + alerta para conexão DEGRADED; escoar comandos de saída
  independentemente do resultado do sync; disjuntor com meia-abertura.
- **Prove:** simular parceiro fora do ar e verificar que o alerta dispara e que
  o `ACCEPT_ORDER` não fica preso.

---

## R7 — O guard de tenant está em modo `log` na produção

**Gravidade:** ALTA (rede de segurança desligada)

- **Evidência:** `tenant-guard.extension.ts:110` — default
  `production ? 'log' : 'enforce'`. As linhas 210-221 mostram que, fora de
  enforce, ele conta, loga e **o resultado SEGUE**. Existe teste fixando esse
  comportamento, esperando `resolves.toEqual([linha-do-outro-tenant])`.
- **Não é vazamento ativo:** as camadas de cima (FK composta, gate AST, idioma
  load-then-write) previnem. É a **última** rede que está desligada.
- **Correção:** migrar para `enforce` **com janela de observação** — o próprio
  código registra isso em `production-deploy-preflight.ts:206-211`. Ligue o log
  primeiro, colete violações reais por alguns dias, corrija-as, só então enforce.
- **Cuidado:** virar a chave direto pode derrubar rota legítima que hoje passa.

---

## R8 — CI vermelho e baselines fósseis

**Gravidade:** média · **Fecha o ciclo de todos os outros**

- **Já corrigido em `4523f1c3`:** `check:tenant-query-scoping` voltou a passar —
  era ele que matava o CI no passo 5 de ~20, **antes** do lint, do build e de
  todas as suítes.
- **Resta 4 gates vermelhos** (medido em 02/08):
  - `bundle` — catálogo `pt-BR` em 85,52 KiB gz contra teto de 70. Correção
    real: dividir o catálogo por rota/namespace (i18next suporta). 2–3h.
  - `i18n` — baseline congelada em 17/07 (131 acentos / 3 arquivos) contra
    **2.677 / 61** reais. KDS inteiro com texto fora do `t()`.
  - `browser` e `browser:dark` — baselines de **19/07**, anteriores ao Nav v3, à
    torre de controle, ao refactor do KDS, ao menu workspace e à visão de rua.
    Mais 6 defeitos reais de UI (contraste — ver R12 —, foco não restaurado em
    diálogo aninhado, demo da Sinapse que não ativa, fixture do garçom com 6
    linhas em vez de 8).
- **Ordem:** corrija os defeitos REAIS primeiro; regrave baseline por último.
  `--update-baseline` **só roda com o gate 100% verde** e regrava o arquivo
  inteiro — não existe atualização parcial.
- **Prove:** `pnpm check:web:quality` verde e um push que produza deployment
  `BUILDING` em vez de `SKIPPED` no Railway.

---

## R11 — `RefreshToken.tokenHash` sem índice

**Gravidade:** baixa hoje, cresce com escala

- **Evidência:** `prisma/schema.prisma:1095`. `auth.service.ts:428` faz
  `findFirst({ where: { tokenHash } })` **sem filtro por userId**, e o único
  índice do modelo é `@@index([userId])`. As duas tabelas irmãs
  (`MfaLoginChallenge:1017`, `AccountActionToken:1166`) ganharam `@unique`; essa
  ficou de fora em 166 migrations.
- A rotação marca como revogado em vez de apagar (proposital) e a limpeza é
  per-user, então cada linha vive ~14 dias.
- **Correção:** migração aditiva com `@unique` em `tokenHash`.
- **Prove:** `EXPLAIN` do `findFirst` usando Index Scan.

---

## O que NÃO pode quebrar

Estas coisas foram verificadas como **corretas** e não devem ser refatoradas
"de passagem":

- **Idempotência financeira exactly-once** — chave obrigatória,
  `SELECT FOR UPDATE` antes do efeito, efeito + COMPLETED na mesma transação,
  recuperação pós-crash por chave. Estorno é lançamento compensatório, nunca
  mutação do original.
- **Índice único de movimento de estoque** (`schema.prisma:2383`) — é o que
  torna baixa dupla impossível. **Não remova ao corrigir o R5.**
- **Isolamento multi-tenant em 4 camadas** — contrato de schema, catraca AST,
  guard de runtime, FK compostas. O R7 liga a última; não mexa nas outras três.
- **Rateio da divisão** (`allocateCents`, 2312-2339) — maior-resto com caminhada
  de resto. A matemática está certa; o problema do R2/R3 é a manutenção do
  invariante depois, não o cálculo.
- **166 migrations sem um único `DROP TABLE`.** Mantenha a disciplina.

---

## Definição de pronto

O conjunto está pronto quando, **simultaneamente**:

1. `pnpm lint:check`, `pnpm typecheck`, `pnpm build` e `pnpm check:web:quality`
   passam;
2. um push para `main` produz deployment `BUILDING` (não `SKIPPED`);
3. existe teste que **falha antes e passa depois** para R2, R3, R5 e R9;
4. um alerta real chegou a um humano num teste de mesa (R4);
5. a DLQ está em zero, com relatório (R6);
6. o guard de tenant está em `enforce` há pelo menos alguns dias sem violação
   nova (R7).

---

# ANEXO — Diagnóstico cirúrgico dos furos de dinheiro (R2, R3, R5)

> Produzido por 11 agentes, **reproduzido contra Postgres real** em schema
> descartável, vermelho antes / verde depois. Os números abaixo foram **medidos**,
> não estimados. Este anexo substitui as seções R2, R3 e R5 acima onde divergir.

## A raiz comum de R2 e R3

`BillSplit` é a partição de um **snapshot** de `bill.totalCents`.
`buildSplitPlans` aloca sobre o total do instante da divisão
(`bills.service.ts:2228` e `:2296-2301`, via `allocateCents` `:2312-2339` — soma
exata, a matemática está certa). **Nada revisita esse número depois.**

O único `billSplit.deleteMany` está em `:1041`, dentro de `split()`, que se
autotranca no primeiro pagamento (`:983-987`). Logo, quando o total muda, a
invariante `soma(partes) == totalCents` quebra e **não há como reconstruir**.

## R3 — SOBRE-COLETA: já tira dinheiro do cliente hoje

`applyDiscount` escreve em `:891-896` sem olhar para splits.

Medido no banco **antes** do patch: conta 4000 -> split EQUAL 2 `[2000, 2000]` ->
desconto de 1000 -> `totalCents` 3000 e `soma(partes)` 4000. Pagar as duas partes
**passa em todos os guards**, porque `targetRemainingCents` (`:1351`) era o
restante *da parte*, nunca o restante *da conta*: `2000 > 2000` é falso em
`:1360-1367`. Sem bloqueio, sem troco (`changeCents` = 0 em `:1387-1390`).

**Resultado: `totalCents` 3000, `paidCents` 4000, status PAID, `close()` aceita.
Dez reais a mais na gaveta, sem troco e sem alerta.**

## R2 — a trava, com a sequência exata

1. Conta OPEN de 40 reais -> `request-payment` (guard `:449-451`) -> PAYMENT_REQUESTED
2. `PUT /bills/:id/splits` EQUAL 2 -> S1=2000, S2=2000 (invariante OK)
3. Pagar S1 -> PARTIALLY_PAID, `S1.isPaid = true` (`:2189-2193`)
4. `resume()` (`:650`) — **o guard `:664-670` só barra CANCELLED e CLOSED.
   Aceita PARTIALLY_PAID e até PAID.** Nenhum `billSplit` é tocado.
   Um clique na UI: `TableOperationModal.tsx:327-331` e `:2185-2193`
5. Rodada 2 (+15 reais) -> total 5500, pago 2000, soma(partes) 4000 -> **invariante quebrada**
6. **Quatro portas fechadas:** sem quinhão -> 400 (`:1341-1349`); com S1 -> "já
   paga" (`:1353-1357`); redividir -> bloqueado para sempre (`:983-987`, e
   `reversePayment` não apaga o `ExternalPaymentRecord`, então `payments.length`
   nunca volta a zero); fechar -> exige PAID (`:1891-1899`)
7. Encerrar sessão exige conta CLOSED. **Mesa presa em WAITING_PAYMENT para
   sempre, com 15 reais que o sistema se recusa a receber.**

**Variante pior, sem pagamento parcial:** todos pagam, conta vira PAID,
`resume()` aceita PAID -> 100% do consumo novo fica impagável. É o caso comum
"rachamos, pagamos, aí pedimos a saideira".

**Segundo caminho — mata a opção "proibir `resume()`":** com
`allowNewOrdersAfterBillRequested = true` (`schema.prisma:872`),
`orders.service.ts:1949-1965` aceita pedido novo em conta PARTIALLY_PAID e
`:2165-2193` cresce o total sem tocar em split. **O mesmo beco nasce sem
nenhuma chamada a `resume()`.**

## A correção escolhida para R2+R3

> A divisão passa a governar **apenas o valor que ela cobre**, e nenhum alvo pode
> cobrar mais do que a conta ainda deve.

**Duas edições, ambas dentro de `registerPaymentInternal`.** Zero migração, zero
endpoint novo, zero linha em `buildSplitPlans`, nenhum `billSplit` apagado.

### Por que as alternativas foram descartadas

- **Apagar splits não pagos no `resume()`** — não resolve: o `count()` de `:1341`
  continua maior que zero por causa do quinhão já pago. E pior:
  `ExternalPaymentRecord.billSplit` é `onDelete: Restrict` (`schema.prisma:2099`)
  — apagar parte com dinheiro **estoura P2003**.
- **Recusar `resume()`** — proíbe operação legítima, não repara nenhuma conta já
  presa, e **não fecha o segundo caminho** (`orders.service.ts:1949`).
- **Redividir preservando o pago** — exige mexer em `buildSplitPlans` (2197-2310),
  nos guards `:983-987` e `:1013-1039`, no `isPaid` `:2189-2193` e na UI. E ainda
  precisa do conceito de resíduo de qualquer jeito — ou seja, vira a opção
  escolhida **mais** um redesenho.

## R5 — inventário completo dos 6 escritores

Todos em `inventory/stock.service.ts`, todos leia-modifica-escreve com
**constante no SET**:

| # | método | lê | escreve |
|---|---|---|---|
| 1 | `manualIn` | :139 | :150-153 (recalcula `averageCostCents` em :141-149 sobre leitura velha) |
| 2 | `manualOut` | :193 | :200-203 |
| 3 | `adjust` | :243 | :244-247 — **SET absoluto, nem é expressável como incremento** |
| 4 | `createWaste` | :291 | :310-313 |
| 5 | `consumeOrderItems` | :408 | :410-413 |
| 6 | `receivePurchaseItem` | :564 | :571-574 (idem custo médio, :565-570) |

Cinco leem por `getIngredient` (`:731-750`, um `findFirst` puro).
`consumeOrderItems` é o único que não passa por lá — lê de carona no include da
receita. Não há outro escritor: `ingredients.service.ts:231-243` omite
`currentStock` de propósito.

`grep -rn "increment|decrement" src/inventory/` -> **zero**.
`grep -rn "FOR UPDATE" src/` -> nenhuma sobre `Ingredient`.
Client construído só com `{ adapter }` (`prisma.service.ts:135-137`), sem
`isolationLevel` -> tudo em **READ COMMITTED**.

### O índice único NÃO segura nada aqui

`@@unique([ingredientId, type, referenceType, referenceId])` só impede o **mesmo**
`referenceId`. Duas vendas concorrentes são dois `orderItem` distintos.

**Pior:** nos caminhos manuais o código grava `referenceType: 'MANUAL_ADJUSTMENT'`
e **nunca seta `referenceId`** (`:166-168`, `:216-218`, `:260-262`) — e no
Postgres NULLs são distintos entre si. **O índice é inerte para entrada, saída e
ajuste manual.**

### A corrida, medida

Ingrediente com 10 kg; item A consome 2, item B consome 3:

```
t0  T1 le :408 -> 10        t1  T2 le :408 -> 10
t2  T1 calcula 8, UPDATE SET currentStock = 8   (pega o lock)
t3  T2 calcula 7, UPDATE SET currentStock = 7   (bloqueia)
t4  T1 grava movimento -2, COMMIT, solta o lock
t5  T2 desbloqueia. O SET e a CONSTANTE 7, nao "currentStock - 3":
    nao ha nada a reavaliar. Escreve 7.
```

**Saldo final medido: 8. O correto é 5.** Os dois movimentos existem e estão
certos — **só o saldo mente**. Nenhum unique viola, nenhum alerta dispara.

Chamadores que passam `tx` do próprio fluxo: `kitchen.service.ts:322/439/596`,
`orders.service.ts:1342`, `bills.service.ts:1966`,
`direct-order.service.ts:436/460/466`,
`channel-order-review.service.ts:345/567/776/2105`.

> **O output completo dos agentes, com o corpo dos patches e dos testes, está em**
> `tasks/w8gpugcft.output` da sessão de 02/08/2026. Se ele não estiver acessível,
> este anexo tem informação suficiente para refazer o diagnóstico do zero.
