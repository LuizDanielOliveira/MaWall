# Onda 1c — Mesa por QR — REVISÃO ADVERSARIAL

Escrita em 30/09/2026 pelo revisor adversarial da onda 1c. Só leitura: nenhum arquivo do repo foi tocado, nada foi adicionado ao índice (`git diff --cached --stat` vazio). Raiz do monorepo: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`; caminhos abaixo relativos a `services/api/src/` salvo indicação. Entradas: `wave1c-handoff.md`, `wave1c-verification.md` (com as duas correções do verificador já no tree), o working tree, e `phase1/08-critic-security.md` (S-06, S-24, S-26) aberto ao lado. Cada ataque foi escrito contra o CÓDIGO, não contra o handoff.

## 0. Veredito

**Nenhum BLOCKER. 4 MAJOR, 6 MINOR, 2 nits.** O trilho de pagamento está intacto e o isolamento literal está em zero violações (medido por mim, §1). Os quatro MAJOR são locais, nenhum exige schema, e todos deveriam entrar ANTES do commit da 1c ou no PR de acompanhamento imediato. `PUBLIC_TABLE` nasce com safeDefault false, então nada disso fere produção hoje. Mas o contrato que a onda 2 (loja) e a onda 4 (admin) vão consumir está sendo congelado AGORA, e três dos quatro MAJOR mudam esse contrato.

| # | Sev. | Resumo |
|---|---|---|
| M1 | MAJOR | O token do QR em claro fica gravado no recibo idempotente (`IdempotencyKey.response`). Quebra S-24 e a regra `ONE_TIME_SECRET` que a casa já aplica em 9 rotas |
| M2 | MAJOR | O aceite pendura o pedido na sessão aberta AGORA: o pedido de quem já foi embora cai na conta dos próximos clientes da mesa |
| M3 | MAJOR | A fila do operador não diz de QUAL mesa é o ticket `DINE_IN`, e a segunda trava de S-06 (o humano) fica cega |
| M4 | MAJOR | O desconto do cupom do link vai para `Bill.discountCents` da conta COMPARTILHADA: o desconto manual do garçom o sobrescreve (é `set`, não `increment`) e a divisão da conta não é reproporcionada |
| m1 | MINOR | Duas emissões concorrentes deixam DOIS QRs ativos na mesma mesa, e a proteção de "duplo clique" do comentário não existe (`apiFetch` gera chave nova por chamada) |
| m2 | MINOR | Rotacionar o QR (o "kill switch" de uma foto vazada) não barra os tickets pendentes feitos com o QR antigo |
| m3 | MINOR | Com `PUBLIC_TABLE` ligada antes do interruptor D30, o acompanhamento do pedido de mesa diz `fulfillment: 'PICKUP'` |
| m4 | MINOR | O teto de 30 emissões em 600 s quebra "imprimir todas" em restaurante com mais de 30 mesas |
| m5 | MINOR | O realtime de `createSentForSession` sai ANTES do commit do kernel HTTP do aceite |
| m6 | MINOR | `list()` carrega todo o histórico de tokens da filial só para contar rotações |
| n1 | nit | O JSDoc de `looksAutomated` ficou órfão em cima de `resolveTableAdmission` |
| n2 | nit | O handoff §2.3 inverte a ordem de duas recusas |

## 1. O que eu medi (não copiei)

Toolchain `node v22.23.3`, `CI=1`.

```
pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze
  Tests:       23 passed, 23 total      Time: 0.88 s                       (real 0m7.4s)
pnpm check:public-store-isolation
  [public-store] 73 arquivos, 278 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 36 leitura(s) de tenant inteiro autorizada(s).
  [public-store] OK — baseline zero mantido.                               (real 0m6.8s)
git diff --stat -- services/api/src/payments …/payment-intent.ts …/online-card-policy.ts …/online-pix-policy.ts …/store-account-gate.ts …/public-order-expiry.service.ts
  (vazio)
git status --short services/api/src/payments | wc -l
  0
git diff scripts/check-public-store-isolation.mjs | grep tables|mesa
  nenhuma entrada da 1c na TENANT_WIDE_ALLOWLIST (todas as 36 são da 1b)
```

## 2. O que foi atacado e RESISTIU

| # | Ataque | Resultado | Prova |
|---|---|---|---|
| 1 | Editar o trilho (payments/**, blocos `[freeze:*]`, DTO do cartão, expiry, policies, bloco online do `store()`) | Não houve | §1: freeze 23/23; diff vazio nos caminhos congelados. A recusa online+TABLE (`public-order.service.ts` ~755) fica ANTES e FORA do bloco congelado. O `if (!wantsTable) scheduleAfterCommit(autoAccept)` deixa a linha do sentinela intocada (o hash confere) |
| 2 | Consulta Prisma nova sem `tenantId`+`branchId` literal, `include`, `where` compartilhado, ou entrada de allowlist larga demais | Nenhuma | Li todas: `tables/table-qr-admin.service.ts:47,60,69,121,126`; `public-order.service.ts:2852-2881` (`tableQrToken.findFirst`, `restaurantTable.findFirst`, `tableSession.count`); `public-order-inbox.service.ts` (`publicOrderTicket.findFirst` do canal, `count` do teto, `tableSession.findFirst:2639`, CAS `updateMany`). `createSentForSession` (fora de `public-store/**`) repete tenant+branch em toda escrita e usa `updateMany` em vez de `update`. Gate 0 violações (§1) |
| 3 | QR da filial A lido no slug da filial B, ou de outro tenant | 404 uniforme | Hash procurado com `tenantId`+`branchId` da LOJA do slug, nos dois leitores (`public-branches.service.ts:289-298` e `public-order.service.ts:2852`); integração "outro tenant 404" |
| 4 | Enumerar tokens pelo `GET /table/:token` ou pelo `POST /orders` | Inviável | 32 bytes aleatórios (256 bits) + SHA-256; formato inválido não vai ao banco. `GET` 60/60 s, `POST /orders` 5/600 s por IP + captcha no controller ANTES do serviço, e `looksAutomated` (linha 791) roda antes de `resolveTableAdmission` (linha 888). A distinção 404/409 só acontece para quem já TEM um token válido |
| 5 | QR fotografado pedindo para mesa vazia | 409 `PUBLIC_TABLE_CLOSED`, 0 escrita | `resolveTableAdmission` exige `TableSession` OPEN; integração passo 3 |
| 6 | Ticket de mesa passando pelo autoaceite (direto, pela liberação pós-pagamento ou pela varredura de reparo) | Nunca | `aceitarAutomaticamente` recusa `DINE_IN` por conta própria, e o teto exclui `DINE_IN`. Integração com autoaceite LIGADO → ticket segue `PENDING_REVIEW` |
| 7 | `tableToken` no journal, no ticket, no snapshot, na auditoria | Não vai | `canonicalIdempotencyRequest` apaga; ticket guarda `tableQrTokenHash`; auditoria só com hash (a exceção é o recibo ADMIN, M1) |
| 8 | Aceite duplo do mesmo ticket (dois operadores) | Um só | `lockBillForUpdate` + `lockRestaurantTableForUpdate` serializam, e o CAS `status: PENDING_REVIEW` no `extend` reverte comanda/conta/estoque de quem perde |
| 9 | Aceite com a mesa fechada entre o pedido e o aceite | 409 | `aceitarNaMesa:2639-2656` + re-leitura sob trava em `createSentForSession` (`currentSessionId`, `bill.id`) |
| 10 | Ticket de mesa com trilho online (dado antigo) | 409 no aceite | `aceitarNaMesa` recusa com `onlineRail` |
| 11 | Processo sem `OrdersService` aceitando por outro caminho | 503 (fail-closed) | `aceitarNaMesa` + `grafo-de-injecao.spec.ts` agora AFIRMA `inbox.orders instanceof OrdersService` (verificador §3.2) |
| 12 | Emitir QR para mesa de outra filial (IDOR admin) | 404 sem escrita nem auditoria | `table-qr-admin.service.ts:47-51`; spec "mesa que nao e desta filial" |
| 13 | Permissões admin | Conformes, e mais estritas que o mínimo do plano | `GET qr` = `branch.manage`+`table.view`; `POST :tableId/qr` = `branch.manage`+`table.manage`; aceite = `order.create` (igual ao `POST /orders` do PDV, `orders.controller.ts:230`) |
| 14 | S-26: ESC/GS numa observação virando corte de papel ou gaveta | Neutralizado | `printableText` (C0 menos `\n`, DEL, C1) em nome, complemento, nota e bloco de canal (`printing/escpos-documents.ts`); a comanda de mesa do link imprime `MESA <code>` (o bloco de canal é só `IFOOD`, `documents.service.ts:181`) |
| 15 | Passe/entrega tratando pedido de mesa do link como retirada/entrega | Não trata | `kitchen/pass-release-policy.ts:65-68`: `DINE_IN` com origem `PUBLIC_LINK` → `FLOOR`; `physical-completion*` filtram `channel = DELIVERY`; a autoimpressão pega (`origin != INTERNAL`) |
| 16 | PII nova em resposta anônima | Nenhuma | `GET /table/:token` = `{ tableLabel, sessionOpen }`; tracking ganha só `serviceMode`/`tableLabel`, e só depois de D30 (B3) |

## 3. MAJOR

### M1 · O token do QR em claro fica gravado no recibo idempotente, e o teste que "prova só o hash" nunca passa pelo kernel HTTP

**Onde.** `public-store/tables/table-qr-admin.controller.ts:45` aplica `@RequireTransactionalMutations('storefront-tables')` à classe, e isso põe `RequireIdempotency({ execution: 'http' })` no `issue` (`domain-events/require-transactional-mutations.decorator.ts:46-50`). O interceptor chama `runTransactional` sem `serializeResult` (`domain-events/http-idempotency.interceptor.ts:124-140`), então vale o default `serializeResult: (result) => result` (`domain-events/idempotency.service.ts:736`). O retorno do handler inteiro (`{ token, tokenHash, fragment: '#mesa=<token>', … }`, `table-qr-admin.service.ts:97-109`) vira `IdempotencyKey.response` (`idempotency.service.ts:515-535`). O handoff §2.4 anuncia isso como qualidade: "Repetir a chamada com a MESMA Idempotency-Key devolve a mesma resposta … com o mesmo token".

**Por que é defeito, e não detalhe.** O próprio cabeçalho do serviço (linhas 20-24) diz "so o SHA-256 vai para o banco". S-24 exige que o token não persista além da impressão. E a casa já tem a regra escrita para exatamente isto: `@SkipHttpIdempotency({ reason: 'ONE_TIME_SECRET', justification: '… nao pode ser persistida em receipt comum' })` em 9 rotas (`webhooks/webhook-endpoints.controller.ts:59,118`, `auth/auth.controller.ts:277,337`, `partner-api/partner-applications.controller.ts:44,61`, `tenants/platform.controller.ts:79,126`, `webhooks/integration-provider-webhook.controller.ts:90`). O recibo público de pedido faz o mesmo cuidado com o token de acompanhamento: `serializePublicReceipt` guarda `trackingTokenHash` e o replay DERIVA o token (`public-order.service.ts:522-575`).

**Ataque concreto.** Quem lê a tabela `IdempotencyKey` (réplica de leitura, dump de backup, restore de ensaio, suporte com `railway run psql`) roda:

```sql
SELECT response->'result'->>'token'
FROM "IdempotencyKey"
WHERE scope LIKE 'storefront-tables.issue%';
```

Isso devolve os QRs VIVOS de todas as mesas de todos os tenants, que continuam valendo até a próxima rotação (meses). A linha só sai pela retenção `idempotency-expired` (7 dias depois de `expiresAt`, `data-retention/retention-policy.ts:494-505`). A memória da casa registra que a retenção nunca rodou em produção, e os backups guardam a linha para sempre.

**Teste que mente.** `table-qr-admin.service.spec.ts:137,147` prova "sem o token" no INSERT e na AUDITORIA. A integração (`table-qr.integration.spec.ts:186,396`) chama `qr.issue(...)` direto. Nenhum dos dois passa pelo interceptor, então a terceira escrita (a que vaza) nunca é observada.

**Conserto (sem schema).**
1. No método `issue`: `@SkipHttpIdempotency({ reason: 'ONE_TIME_SECRET', justification: 'A resposta revela o token do QR da mesa uma unica vez; nao pode ser persistida em recibo comum (S-24).' })`, mais `@Header('Pragma','no-cache')`, igual aos irmãos. O decorator de classe já pula métodos com `SKIP_HTTP_IDEMPOTENCY` (`require-transactional-mutations.decorator.ts:39`).
2. Repinar `http-idempotency-route-inventory.spec.ts`: `required` 289→288, o skip +1, novo sha.
3. A proteção contra o duplo clique que o recibo dava passa a vir da trava da mesa (m1). Se quiserem, some-se uma janela curta: recusar 409 `TABLE_QR_JUST_ISSUED` quando a mesa tem QR ativo criado há menos de 10 s, a não ser que o corpo traga `{ confirmRotate: true }`.
4. Spec que prova, via `Test.createTestingModule` com o interceptor real, ou na integração via o kernel: depois de `POST`, `SELECT count(*) FROM "IdempotencyKey" WHERE response::text LIKE '%'||token||'%'` = 0.

Alternativa mais elaborada, se o recibo for desejado: derivar o token por HMAC(keyring, `TableQrToken.id`), como o token de acompanhamento, e guardar só o id no recibo. Isso exige `execution: 'domain'` com `serializeResult`/`replayResult` próprios, e é mais código do que vale aqui.

### M2 · O aceite pendura o pedido na sessão aberta AGORA, não na sessão em que ele foi feito

**Onde.** `public-store/public-order-inbox.service.ts:2639-2648` procura "a sessão OPEN da mesa, `orderBy openedAt desc`" na HORA do aceite, e o comentário do método (2590-2596) defende isso: "a conta que recebe e a de quem esta sentado AGORA". Nada compara essa sessão com o momento do pedido. O `select` do aceite (≈1160-1170) nem traz `createdAt`.

**Cenário concreto (sem atacante).** 20:00: o casal da Mesa 12 pede pelo QR (sessão S1 aberta), e o ticket fica `PENDING_REVIEW` (a mesa nunca tem autoaceite). 20:20: desistem, pagam o que consumiram ao garçom e vão embora, e S1 fecha. 20:40: família nova na Mesa 12, o garçom abre S2. 20:45: o operador vê o ticket na fila (o TTL é 6 h) e aceita. `aceitarNaMesa` acha S2, e `createSentForSession` lança os itens do casal na CONTA DA FAMÍLIA, com o nome/telefone do casal no `Order`. A cozinha produz, e a família recebe prato e cobrança que não pediu.

**Cenário com atacante.** Quem guardou o token de uma visita anterior pede com a mesa aberta por qualquer pessoa. O ticket só vira comida se o operador aceitar, mas depois do fechamento/reabertura a regra "o garçom abriu a mesa = prova de presença" (S-06 (1)) prova a presença de OUTRA pessoa.

**Conserto (sem schema, 6 linhas).** Pôr `createdAt: true` no `select` do aceite. Em `aceitarNaMesa`, selecionar também `openedAt` e recusar quando a sessão aberta nasceu DEPOIS do ticket:

```ts
const sessao = await this.prisma.tableSession.findFirst({
  where: { tenantId: user.tenantId, branchId, tableId: ticket.tableId, status: TableSessionStatus.OPEN },
  select: { id: true, openedAt: true },
  orderBy: { openedAt: 'desc' },
});
if (!sessao) throw new ConflictException({ code: PUBLIC_TABLE_CLOSED, message: '…' });
// A mesa foi fechada e reaberta depois do pedido: quem esta sentado agora nao e
// quem pediu. Recusar e o unico desfecho honesto — o operador recusa o ticket.
if (sessao.openedAt.getTime() > ticket.createdAt.getTime()) {
  throw new ConflictException({ code: 'PUBLIC_TABLE_SESSION_CHANGED', message: 'A mesa foi fechada e reaberta depois deste pedido. Recuse o pedido; ele era de outro atendimento.' });
}
```

Acrescentar o código em `public-store-error-copy.ts`. Unit spec em `public-order-inbox-mesa.spec.ts`. Passo novo na integração: pedido com S1 aberta → fechar S1 → abrir S2 → `inbox.accept` = 409 `PUBLIC_TABLE_SESSION_CHANGED`, 0 `BillItem` em S2, ticket continua `PENDING_REVIEW`.

### M3 · A fila do operador não diz de QUAL mesa é o ticket: a segunda prova de presença (S-06 (2)) fica cega

**Onde.** `PublicOrderInboxService.list` (`public-order-inbox.service.ts:262+`, `select` a partir de ≈320) traz `channel` mas não traz `tableId` nem rótulo. O handoff §2.6/§5.2 registra isso como item aberto ("não acrescentei para não mexer no shape da lista sem a tela"). O `apps/web` hoje só tem o rótulo genérico `publicOrderCard.channelDineIn` (`apps/web/src/features/commerce/StorefrontInbox.tsx:82`).

**Por que é MAJOR e não só UI.** Toda a defesa de S-06 contra "foto do QR" se apoia em dois pés: a mesa aberta (que só prova que ALGUÉM está lá) e o operador olhando antes da cozinha. O próprio comentário de `create()` diz que "o unico olho entre o QR fotografado e a cozinha e o operador". Um operador que lê "Pedido na mesa · João · R$ 64,90" sem saber se é a Mesa 3 (onde está o João) ou a Mesa 12 (onde está uma família) não tem como recusar nada. O contrato é consumido pela onda 4 e está sendo congelado agora, então a onda 4 não consegue desenhar a tela certa sem este campo.

**Conserto.** Na `list`: `tableId: true, tableQrTokenHash: true` no `select`, e UMA leitura extra por página:

```ts
restaurantTable.findMany({ where: { tenantId, branchId, id: { in: ids } }, select: { id, code, name } })
```

Mais, para m2: `tableQrToken.findMany({ where: { tenantId, branchId, tokenHash: { in: hashes }, active: true }, select: { tokenHash } })`. Cada item ganha `table: { label: string; qrActive: boolean } | null`. Nunca publicar o hash. Nas duas leituras, tenant+branch literais (o arquivo está sob o gate). Registrar a chave no contrato do handoff para a onda 4, e cobrir com spec do shape.

### M4 · O cupom do link vira desconto da conta COMPARTILHADA da mesa, e o desconto manual do garçom o apaga

**Onde.** `orders/orders.service.ts:1354-1358` faz `bill.updateMany({ … data: { discountCents: { increment: discountCents } } })` na conta da sessão. Só que `BillsService` aplica o desconto manual como VALOR ABSOLUTO, `tx.bill.update({ data: { discountCents: dto.discountCents } })` (`bills/bills.service.ts:1157-1162`), e mede o limite percentual contra o total. No `DirectOrderService` a conta é do próprio pedido, então ninguém disputa o campo. Na mesa, o garçom disputa.

**Cenário concreto.** O cliente da Mesa 7 pede pelo link com `BEMVINDO15` (R$ 15 de desconto; o ticket e o recibo dizem total R$ 85). É aceito, e `Bill.discountCents = 1500`. Mais tarde o garçom aplica "10% de cortesia" na mesa: `discountCents` passa a ser 10% do subtotal, e os R$ 15 do cupom somem. O cliente paga mais do que o total que confirmou no link, e a redenção do cupom já foi debitada (`debitarCupom`). O inverso também acontece: um cupom de 20% sozinho já passa do `defaultDiscountLimitPercent` de uma filial com teto de 10%, e qualquer ajuste de desconto manual na mesa passa a ser recusado com `BILL_DISCOUNT_OVER_LIMIT`. Além disso, `createSentForSession` mexe no desconto sem `reproportionSplits`, que `applyDiscount` chama de propósito (`bills.service.ts:1173-1180`, "o desconto acaba caindo inteiro sobre quem paga por ultimo"): numa mesa já dividida, as partes ficam com o valor antigo.

**Conserto recomendado para a 1c (sem schema, uma recusa).** Cupom NÃO vale em pedido de mesa até existir desconto por pedido. Em `PublicOrderService.create`, junto da recusa online+TABLE:

```ts
if (wantsTable && couponToken?.couponId) throw couponRefused('Cupom não vale para pedido na mesa — fale com o garçom.')
```

Esse throw precisa ir ANTES da escrita, com um código que a tela já trate. Em `quote()`, `fulfillment: 'TABLE'` passa a devolver cotação sem cupom. `aceitarNaMesa` recusa um ticket de mesa com `couponId` (dado antigo), como já faz com o trilho online. Especificar nos dois specs da mesa, e registrar como item aberto "desconto por pedido na conta da mesa" (decisão de produto). A alternativa (repropagar e somar em `applyDiscount`) mexe em `BillsService`, que é dinheiro fora do escopo desta onda.

## 4. MINOR

### m1 · Emissão concorrente deixa dois QRs ativos, e o "duplo clique" não é protegido
`TableQrToken` não tem índice único parcial `(tableId) WHERE active` (`prisma/schema.prisma:8951-8968`). `issue` faz `updateMany(active→false)` e depois `create` sem travar a mesa (`table-qr-admin.service.ts:56-79`). Em READ COMMITTED, duas transações simultâneas não enxergam o INSERT uma da outra, e as duas criam: a mesa fica com dois QRs válidos. O "um duplo clique do dono nao pode gerar dois QRs" do controller (linhas 35-38) depende da MESMA `Idempotency-Key`, mas `apiFetch` "ja carimba um `Idempotency-Key` novo em todo metodo inseguro" (`apps/web/src/lib/api.ts:12482`). Então duplo clique = duas chaves = duas rotações. O pior caso é o sequencial: a primeira folha impressa morre. O pior caso concorrente são dois QRs vivos, e `activeTableQrCount` da B1 (`storefront-admin.service.ts:302`, conta TOKENS) diverge do `activeCount` da 1c (conta MESAS). **Conserto:** primeira instrução da transação, `await lockRestaurantTableForUpdate(tx, user.tenantId, branchId, table.id)` (`database/transaction-locks.ts:10`); spec com duas emissões em paralelo → exatamente 1 ativo; a onda 4 desabilita o botão durante a chamada. Com M1 feito, isto é a proteção real.

### m2 · Rotacionar não barra os tickets pendentes do QR antigo
Rotacionar é o único "kill switch" do dono quando descobre que a foto do QR da Mesa 12 está circulando. `aceitarNaMesa` não confere se `ticket.tableQrTokenHash` ainda está ativo, então os pedidos já feitos com a foto seguem aceitáveis. **Conserto:** em `aceitarNaMesa`, `tableQrToken.findFirst({ where: { tenantId, branchId, tokenHash: ticket.tableQrTokenHash, active: true } })` → ausente = 409 `PUBLIC_TABLE_QR_ROTATED` ("O QR desta mesa foi trocado depois do pedido; confirme com a mesa ou recuse"). Expor `qrActive` na lista (M3) para o operador ver antes de clicar.

### m3 · D30 × `PUBLIC_TABLE`: antes do interruptor, o acompanhamento do pedido de mesa se diz retirada
`public-order-tracking.ts:531-532` publica `fulfillment: channel === DELIVERY ? 'DELIVERY' : 'PICKUP'`, e `serviceMode`/`tableLabel` só saem com `TRACKING_V5_KEYS_EMIT_AFTER` vencido (B3, correto para bundles velhos). Se o dono ligar `PUBLIC_TABLE` + `acceptsTable` antes da data D30, todo cliente de mesa lê a jornada de retirada. **Conserto:** ou o `fulfillment.table` do `GET /s/:slug` e a admissão `TABLE` também exigem `emitsTrackingV5Keys(now)` (uma condição a mais em `vitrine.fulfillmentTable` e em `create()`), ou a linha do runbook "`PUBLIC_TABLE` só depois da data D30" mais uma asserção no `check-release-capability-inventory`. Preferir o código: config atrás de parede vence sozinha.

### m4 · 30 emissões / 600 s contra "imprimir todas"
`table-qr-admin.controller.ts:62`. A folha da onda 4 (plano A3, `TablesQrBlock.tsx`) naturalmente emite uma por mesa. Numa casa com 40 mesas, a 31ª responde 429 no meio do lote, e parte das folhas sai com QR que já foi rotacionado ou não saiu. O plano não fixa valor. **Conserto:** subir para 120/600 s (o custo é um INSERT e uma auditoria) ou, melhor, `POST /v1/storefront/tables/qr/batch` com `{ tableIds: string[] ≤ 200 }` numa transação, com o mesmo `ONE_TIME_SECRET`. Registrar no contrato da onda 4.

### m5 · Realtime do pedido de mesa sai antes do commit
O aceite roda sob `@RequireTransactionalMutations('public-order-inbox')` (`public-order-inbox.controller.ts:38`), e o `$transaction` de `createSentForSession` entra na transação ambiente. Os `emitToBranch/Kitchen/Bar/Session` (`orders.service.ts:2557+`) disparam quando esse `$transaction` "retorna", antes do commit do recibo. Se o commit falhar, o KDS e o salão mostram um pedido que não existe até o próximo refresh. O próprio inbox já usa `deferAfterCommitIfActive` para o seu aviso (2763). `send` tem o mesmo padrão antigo, por isso MINOR. **Conserto:** embrulhar o bloco de emissões numa função e chamar `if (!this.prisma.deferAfterCommitIfActive(emitir)) emitir()`.

### m6 · `list()` sem limite no histórico
`table-qr-admin.service.ts:126-136` lê TODAS as linhas de `TableQrToken` da filial (cada rotação é uma linha para sempre) para calcular `rotatedCount`. **Conserto:** `findMany({ where: { …, active: true } })` mais `groupBy({ by: ['tableId'], where: { …, active: false }, _count: true })`, ambos com tenant+branch literais.

## 5. nits

- **n1** — `public-order.service.ts:2812-2843`: o JSDoc "A BARREIRA DEIXOU DE SER OPCIONAL PARA QUEM ENVIA" (de `looksAutomated`) ficou em cima do JSDoc de `resolveTableAdmission`: dois blocos empilhados, e o primeiro documenta o método errado. Mover `resolveTableAdmission` para antes do comentário.
- **n2** — Handoff §2.3: a tabela diz que o 409 `PUBLIC_FULFILLMENT_UNAVAILABLE` (inclusive `acceptsTable` false) vem antes do 400 de pagamento online. No código, a recusa online (≈755) roda ANTES da leitura de `publicOrderAcceptsTable` (≈836), então com `acceptsTable=false` e `PIX_ONLINE` a resposta é 400. A tela não quebra por isso, mas o contrato deve dizer a verdade.

## 6. Testes que afirmam a coisa errada (item 10)

1. `tables/table-qr-admin.service.spec.ts:109-147` + `table-qr.integration.spec.ts:186,396`: "grava SO o hash" é provado nas duas escritas que o serviço faz e cego para a terceira, a do kernel HTTP (M1). A prova precisa atravessar o interceptor.
2. `public-order-inbox-mesa.spec.ts`: dubla `createSentForSession`, e por isso o defeito de precificação da meia a meia passou verde. O verificador achou e corrigiu (verificação §3.1), e a integração agora cobre. O mesmo dublê deixa M2 e M4 sem nenhuma chance de aparecer. Os passos de integração pedidos em M2/M4 fecham isso.
3. Nenhum spec tem sessão fechada e reaberta, nem QR rotacionado com ticket pendente (M2, m2), nem duas emissões concorrentes (m1).

## 7. Fora do escopo desta revisão (registrado)

- O `GET /public/v1/s/:slug/table/:token` (B1) leva o token no CAMINHO da chamada à API. Ele não aparece em log da aplicação (não há logger de URL, e as séries usam `httpRouteTemplate`), mas passa pelo log de borda da Railway, como o `/t/:token` do acompanhamento. O D28 protege o HTML, não a chamada. Nada a mudar agora; anotar no runbook.
- Os achados M1–M4 e m1 da revisão da 1b (catraca OTP, retenção legal por filial, primeiro pedido com Bearer, desafio OTP por filial, bombardeio multi-tenant) não são da 1c e não foram re-auditados aqui.
