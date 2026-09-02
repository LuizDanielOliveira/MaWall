# Plano de correção — 11 riscos da auditoria de 02/08/2026

> **HISTÓRICO** — baseline declarado: auditoria de 02/08/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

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

## Estado da execução — 03/08/2026

> Esta seção é o que mudou desde que o plano foi escrito. Onde ela contradiz o
> corpo do documento, **ela vence**: o corpo descreve o achado original, e três
> desses achados não sobreviveram à verificação no código.

### Antes de promover para produção — duas paredes de deploy

1. **`METRICS_TOKEN` virou obrigatório na API.** O preflight passou a reprovar
   com `METRICS_TOKEN_REQUIRED`, e ele roda no `preDeploy` **e** no
   `startCommand`: sem a variável, **a API não sobe**. O estado anterior era
   pior e mudo — três rotas de observabilidade respondiam 404 e o deploy subia
   feliz.

   Não é token de terceiro: **não há onde pegá-lo**. É um segredo que o dono
   inventa, compartilhado entre a API e quem raspa as métricas. Gere com
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   e grave em Railway → projeto → ambiente `production` → serviço **MaWall**
   (o da API, `restaurant-os.up.railway.app`) → *Variables* → `METRICS_TOKEN`.
   Sem aspas e sem espaço na ponta: o preflight mede o tamanho **depois do
   trim**, então um espaço sobrando faz 32 virar 31. Só nesse serviço — os
   workers e o consumer não expõem `/metrics` nem `/health/version`, e exigir
   a variável neles seria pedir algo que nenhum processo lá dentro lê. Force o
   redeploy: variável trocada sem redeploy continua valendo a do container
   velho.
2. **O destino do alerta ainda é um placeholder.** O Alertmanager já não roteia
   para o receiver nulo, mas a URL vem de `ALERT_WEBHOOK_URL_FILE` e o arquivo
   aponta para lugar nenhum de propósito (falha alto no log em vez de fingir
   cobertura). Escolher o provedor e escrever a URL é decisão do dono.

### O que o plano afirmava e a verificação REFUTOU

- **R5 (estoque) já estava corrigido.** O consumo por venda usa `decrement`
  atômico (`stock.service.ts:415-418`) e os outros cinco caminhos já travam a
  linha com `lockIngredientForUpdate` (`getIngredient`, `stock.service.ts:750`).
  O `grep` do plano (`increment|decrement` = zero) estava errado. A suíte
  `stock-concurrency.integration.spec.ts` já provava três caminhos; ganhou mais
  dois casos e cobre os seis.
- **R4: `/health/version` já existe** e é testada (`health.controller.ts:93-120`).
  O 404 era sintoma do `METRICS_TOKEN` ausente, que governa três rotas de uma
  vez. Criá-la de novo geraria rota duplicada.
- **R7: virar o `enforce` não fecha a dívida do baseline.** Ausência de
  `tenantId` nunca lança, em modo nenhum. Ver a seção R7, reescrita.

### Estado por item

| Item | Estado | Prova |
|---|---|---|
| R2 conta dividida retomada | **fechado** | 6/6 em `bill-split-resume.integration.spec.ts` contra Postgres real; 3 dos 4 casos originais falham sem a correção |
| R3 desconto pós-divisão | **fechado** | o desconto repropaga para as partes (soma das partes == total), com o recebido como piso e recusa explícita quando exigiria troco |
| R5 estoque | **já estava** | 5/5 em `stock-concurrency.integration.spec.ts` |
| R6 DLQ indrenável | **código fechado** | busca do grupo virou O(1) por derivação de ID; teste com 5.100 envelopes falha antes e passa depois. **Parede:** drenar a fila real exige aval do dono |
| R7 guard de tenant | **preparado** | quebra legítima corrigida em `users.service.ts`; roteiro de virada documentado. **Parede:** janela de observação de dias + variável em produção |
| R9 storefront de entrega | **fechado** | `publicOrderAcceptsDelivery` e `...Pickup` ganharam escrita ponta a ponta; `/quote` 409↔200 coberto |
| R10 iFood silencioso | em execução | — |
| R11 índice de `tokenHash` | **fechado** | Index Scan (custo 8,43) vs Seq Scan (558) com 20k linhas; índice único e válido no catálogo; duplicata rejeitada |
| R12 contraste do garçom | **fechado** | zero falhas de contraste nos dois temas, com rodada de controle contra o HEAD |
| R4 observabilidade | **código fechado** | preflight reprova sem token; promtool de 11/18 para 18/18 regras. **Paredes:** as duas acima |
| R8 gates do CI | em execução | bundle e i18n verdes; navegador em curso |

### R8 — o que ficou, e por quê

Os quatro gates vermelhos viraram dois verdes e dois quase. **bundle** e **i18n**
estão fechados: o catálogo pt-BR saiu de 85,52 para 54,12 KiB gz (en-US, de 80,54
para 50,81) partindo-se em núcleo + partes por rota, e a baseline de i18n voltou a
ser honesta. Os **quatro defeitos reais de UI** que o gate de navegador acusava
foram corrigidos e provados, mais dois que apareceram no caminho (CLS do carrinho
do garçom e o selo de conexão que empurrava a barra).

O que sobra é **instabilidade entre execuções**, não vermelho: rodadas idênticas,
mesmo build, mesma baseline, devolvem 1 ou 2 divergências — e divergências
DIFERENTES a cada vez. Já foi 187; hoje é 1 ou 2 em ~7.000 asserções por rodada.

**Causa, medida:** `RealtimeProvider` cria o socket com
`reconnectionAttempts: Infinity` e `reconnectionDelay: 300`. No ambiente do gate
não existe servidor de realtime, então o transporte entra em ciclo permanente de
tentar → falhar → tentar, e toda superfície que reflete conexão muda de estado
enquanto o gate fotografa. Isso **não é defeito do app** — reconectar para sempre
é o certo para um tablet que perde wifi — e não se resolve dublando `WebSocket`
pelo gate: qualquer dublê parcial só muda a frequência do piscar, porque o
`timeout: 10_000` do próprio socket.io continua disparando.

**O que já foi feito por esse caminho:** o gate ganhou o conceito de superfície
volátil também na GEOMETRIA (antes ele só descontava o volume de texto), e o selo
de turno passou a ter largura fixa nos três breakpoints — ele oscilava entre 184 e
152px conforme o rótulo da conexão, empurrando 32px de tudo à direita. Esse era um
defeito visível de verdade: a barra do topo dava um pulo sem ninguém tocar em nada.

**O que falta, e é decisão de projeto:** uma costura de auditoria no
`RealtimeProvider` — pular o transporte quando o gate sinalizar, do mesmo jeito
que o tema já é fixado por `localStorage`. São poucas linhas, mas criam um caminho
de código que desliga o realtime, e isso merece decisão consciente em vez de ser
enfiado no fim de uma sessão. Sem isso, o gate de navegador continua reprovando
por sorteio — o que é **pior que vermelho**, porque ensina quem mexe a rodar de
novo até passar.

### Achado colateral que ninguém pediu

`prisma migrate diff` acusa divergência **pré-existente** entre `schema.prisma`
e as migrations: um índice de `Order` em `(tenantId, branchId, origin, createdAt)`
que existe no banco e não no schema, e o FK de `ProductChannelPrice` com nome
antigo. Não foi tocado aqui — é item próprio.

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

**Gravidade:** ALTA (rede de segurança desligada) · **diagnóstico revisado em 02/08**

- **Evidência:** `src/database/tenant-guard.extension.ts:110` — default
  `production ? 'log' : 'enforce'`. As linhas 210-221 mostram que, fora de
  enforce, ele conta, loga e **o resultado SEGUE**.
- **Não é vazamento ativo:** as camadas de cima (FK composta, gate AST, idioma
  load-then-write) previnem. É a **última** rede que está desligada.

### O que a versão anterior desta seção afirmava e é FALSO

Três correções, todas verificadas contra o código:

1. **"Enforce faz os 367 acessos sem escopo lançarem" — não faz.** Ausência de
   `tenantId` é tolerada em **todos** os modos (`tenant-guard.extension.ts:229-249`,
   fixado em `tenant-guard.extension.spec.ts:313-326`). Só lança contradição
   explícita (`kind=args`) ou linha de outro tenant efetivamente devolvida
   (`kind=result`). Os 367 da catraca AST são **dívida de forma**, não de
   comportamento — o número não mede o risco da virada.
2. **"Ligue o log primeiro" — já está ligado**, e produção não pode cair no
   default por esquecimento: `production-deploy-preflight.ts:232-238` **exige
   `TENANT_GUARD_MODE` declarado** e roda no `preDeploy` e no `startCommand`.
   O que falta não é ligar o log, é **olhar a métrica**.
3. **A superfície pública anônima já roda estrita.** `public-store.guard.ts:72-73`
   chama `bindTenant` + `enforceStrictIsolation`, e `strictIsolation` lança mesmo
   com o guard global em `log`. Enforce **não muda nada** para o storefront.

### O risco residual verdadeiro (maior que o modo)

O guard é **cego** em superfícies inteiras, e enforce não acende nenhuma delas:

- **Partner API:** `partner-api-key.guard.ts` nunca chama `bindTenant`; sem
  contexto o guard retorna cedo e fica **inerte, não em log**.
- **WebSocket:** `realtime.gateway.ts:291,369` consulta fora do `AsyncLocalStorage`.
- **121 call sites** de `$queryRaw`/`$executeRaw` não passam pela extensão.
- **`select` que omite `tenantId` cega o check de resultado** (a linha 244 exige
  `typeof row.tenantId === 'string'`). Consequência perversa: "consertar" uma
  query trocando por `select: { id: true }` **silencia o guard** em vez de
  resolver.
- **O check de resultado roda DEPOIS da query.** Fora de `$transaction`
  interativa, o UPDATE já foi commitado quando a exceção sobe: enforce impede a
  **resposta**, não a escrita.
- **`off` passa no preflight** e nem instala a extensão (`prisma.service.ts:149`).
  Quem "resolver" um incidente de 500 pondo `off` deixa o sistema pior que hoje
  **e o deploy aprova**.

### Quebra legítima conhecida — corrigida (02/08)

`users.service.ts` checava e-mail duplicado com `findUnique({ where: { email } })`.
`User.email` é `@unique` **global**, então a linha devolvida podia ser de outro
tenant: em enforce, cadastrar usuário com e-mail já usado por outro cliente
viraria erro de isolamento em vez de `409`. Trocado por `count` nos dois pontos
(`create` e `update`) — responde a existência sem materializar a linha. `count`
e não `select` estreito: o `select` esconderia a linha **e a violação junto**.
Coberto por `src/users/users-email-collision.spec.ts`, que exercita o serviço
através do guard real em `enforce`.

Varredura dos demais candidatos: `bills.service.ts:2157` e `orders.service.ts:2147`
são precedidos de `lockBillForUpdate(tx, tenantId, branchId, …)`, que falha
fechado; `cash-registers.service.ts:278` vem depois de `getCashRegister` +
`lockCashRegisterForUpdate`; `payment-charges.service.ts:260` usa a chave
composta `tenantId_branchId_id`. **Nenhum deles quebra em enforce.** Dos modelos
tenant-scoped com `@unique` global de campo único, os alcançáveis por entrada de
visitante (`BranchStorefrontSlug.slug`, `PublicOrderTicket.trackingTokenHash`)
já rodam sob `strictIsolation`.

### Roteiro da virada (nesta ordem)

1. **Descobrir o valor real em produção.** O repositório não prova que é `log`:
   `railway variables --service <api> | grep TENANT_GUARD_MODE`. Se vier `off`,
   isso é **mais grave** que o R7 descrito e vira prioridade. Se vier `enforce`,
   o R7 já está fechado.
2. **Abrir a janela de observação.** Nada a codar: a métrica
   `restaurant_os_tenant_guard_violations_total` já é emitida
   (`metrics.service.ts:379-392`) e `MaWallTenantIsolationViolation` já alerta
   (`alerts.yml:172-183`). Confirmar que o scrape do `/metrics` está ativo —
   `MaWallTenantIsolationMetricMissing` prova o contrário. Coletar por dias e
   **separar `kind=args` (bug de código) de `kind=result` (exposição de dados)**.
   Ressalva: `MAX_VIOLATION_SERIES = 512` faz a métrica **subestimar** numa
   avalanche, e o contador é monotônico por processo (zera no restart).
3. **Corrigir as violações reais** que a janela mostrar.
4. **Decidir o desfecho HTTP** (abaixo) — antes de ligar, não depois.
5. **Só então trocar a variável na Railway** para `enforce`. Nenhum teste precisa
   mudar. **Não mexa no default de `tenant-guard.extension.ts:110`:** ele não
   muda produção (a variável é obrigatória pelo preflight), mas muda dev/test e
   quebra `tenant-guard.extension.spec.ts:120-124` e
   `production-deploy-preflight.spec.ts:78-104`.

### Decisão pendente do dono — desfecho HTTP

`TenantIsolationViolationError` **não tem exception filter** (o único do projeto
é `partner-problem-details.filter.ts`, escopado à Partner API). Em enforce ele
vira **500 genérico**. Isso é um acidente, não uma decisão. Duas saídas:

- **Filter mapeando para 404**, sem vazar `model`/`operation` — falha fechado com
  dignidade, e um vazamento vira "não existe" para quem sondar. Custo: some o
  sintoma gritante, e um bug interno passa a parecer 404 normal.
- **Deixar 500** — grita, aparece em alerta de erro, ninguém confunde com regra
  de negócio. Custo: usuário legítimo vê erro feio se sobrar violação.

**Recomendação:** o filter para 404, mas **só junto com a virada** e com log
`error` preservando `model`/`operation` no servidor. O filter muda o
comportamento de erro do sistema inteiro, então não foi criado nesta entrega.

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
