# Wave 1b — revisão adversarial (B1 + B2 + B3 + correções do verificador)

Escrita em 29/09/2026 pelo revisor adversarial da onda 1b. Só leitura: nenhum arquivo do repo foi tocado, nada foi adicionado ao índice. Raiz do monorepo: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os` (caminhos relativos a `services/api/src/` salvo indicação). Entradas: os três handoffs (`wave1b-B1/B2/B3-handoff.md`), `wave1b-verification.md`, o working tree (`git status`/`git diff`, 60 modificados + 72 novos), e `phase1/08-critic-security.md` aberto ao lado — cada ataque abaixo foi escrito contra o CÓDIGO, não contra o handoff.

## 0. Veredito

**Nenhum BLOCKER.** O trilho de pagamento está intacto (medido por mim: freeze 23/23; `git diff --stat` VAZIO nos arquivos congelados), o isolamento do módulo público está em zero violações com 35 leituras tenant-wide todas presas a `tenantId` + chave de identidade, o interruptor D30 é fail-closed nos três ramos, e nenhuma resposta anônima nova carrega placa, telefone cru, documento, destino, nota, nome do cliente ou `tenantId`.

**4 MAJOR** (todos com conserto local, nenhum exige schema): a catraca de 5 tentativas por desafio OTP não é atômica; a retenção legal por filial não bloqueia a eliminação da conta (que redige pedidos de TODAS as filiais); o "primeiro pedido" com Bearer ignora o histórico do telefone; o desafio OTP vive por filial, não por telefone. **7 MINOR**. Detalhes com arquivo:linha e o conserto concreto em §2–§3.

## 1. O que foi atacado e RESISTIU (com a prova)

| # | Ataque | Resultado | Prova |
|---|---|---|---|
| 1 | Editar qualquer linha do trilho (payments/**, blocos `[freeze:*]`, DTO do cartão, expiry, policies) | Não houve | `git diff --stat` vazio nos 8 caminhos congelados; `jest ... payment-rail-freeze` → `Tests: 23 passed` (0,7 s), rodado por mim depois das 4 correções do verificador. O diff de `public-order.service.ts` toca só agendamento, `pricingMode`, `sourceIpHash` movido para cima e `storeCustomerAccountId` — nenhuma linha de `cobrarCartaoSeNecessario`/`emitirPixSeNecessario`/`reservarPrePagamento`/`resolvePaymentIntent` |
| 2 | Uma consulta nova sem `tenantId`+`branchId` literal, ou uma entrada da allowlist que relaxe mais que `sem-branch` | Nenhuma | `pnpm check:public-store-isolation` → `265 queries, 0 violacoes, 6 varreduras, 35 leituras tenant-wide` (3,5 s, rodado por mim). Li as 35 entradas: cada uma nomeia coluna de identidade real (`tokenHash`, `id`, `phoneE164`, `accountId`, `storeCustomerAccountId`, `slug`); o gate continua reportando `sem-tenant` mesmo com entrada tenant-wide (`check-public-store-isolation.mjs:972-987`). `grep include:` e `const where =` em `public-store/**` não-spec: zero. As três entradas "fracas" por desenho (`BranchStorefrontSlug.findMany [status]`, `LoyaltyReward.findMany [active]`, `StoreCustomerAccount.findMany [id,pointsBalance]`) são catálogo/varredura e lêem só colunas não pessoais ou presas a `tenantId` do JWT/loja |
| 3 | Cross-branch em `/me/orders` derrubar no guard de runtime (S-01 item 3, não verificado pelo crítico) | Não derruba | `database/tenant-guard.extension.ts` só compara `tenantId` (grep `branchId` → 0 ocorrências); a integração da B2 exercita a segunda filial da rede (`store-customer.integration.spec.ts:380`) |
| 4 | Sessão de outro tenant, revogada, vencida, parada >30 d | 401 uniforme | `store-customer.guard.ts:101-118`: `where { tenantId, tokenHash }` + 4 predicados redundantes; spec cobre um por vez (`store-customer.guard.spec.ts:115-148`) |
| 5 | Bearer inválido derrubar `/quote` ou `/orders` | Vira `null` (visitante) | `public-store.controller.ts` `optionalCustomerAccountId` (try/catch → null) |
| 6 | Cupom do clube (preso a conta) usado sem Bearer / com Bearer de outra conta / via `quoteToken` congelado e depois `POST /orders` sem Bearer | 422 uniforme | `coupons.service.ts` `belongsToRequester` chamado em `resolveForQuote` E `resolveForOrder`; o `accountId` do pedido vem do Bearer do próprio `POST /orders`, nunca do token de cotação. Código `CLUBE-` + 8 chars de alfabeto 32 = 40 bits (`loyalty.service.ts:274-281`) |
| 7 | Dois resgates simultâneos com saldo para um | UM cupom, 409 no outro | `loyalty.service.ts:596-620`: `pg_advisory_xact_lock` por conta + `updateMany` CAS `pointsBalance >= custo + imaturos` com `count === 1`. **Provado em duas conexões Postgres reais** (`loyalty.integration.spec.ts` caso 2), não só no dublê |
| 8 | Pontos no ACEITE / com telefone inventado / acima do teto do dia | 0 | `earnForTicket` exige `isTerminalSuccess` (mesma `journeyStepOf` da tela) + `phonesMatch` + teto 24 h deslizante; idempotente por P2002 do índice parcial |
| 9 | Duas avaliações no mesmo ticket (sequencial e corrida) | A segunda recebe a primeira, agregado incrementado 1×, `thanksPoints: 0` | `store-order-review.service.ts`: pré-checagem + `@@unique` + tratamento P2002; agregado na MESMA transação (rollback junto) |
| 10 | Avaliar ticket de OUTRA filial da mesma rede pelo hash do token | 404 | `findFirst({ tenantId, branchId, trackingTokenHash })`, igual a `track()` |
| 11 | PII no `GET /t/:token` v5 (placa, telefone, documento, foto, destino, nota, nome do cliente) | Nunca sai | `tracking-v5-enrichment.service.ts:188-193` seleciona só `name, vehicle, consent*`; projeção copia campo a campo (`public-order-tracking.ts` `projectV5Keys`); spec negativo em qualquer profundidade (`public-order-tracking.spec.ts` "NUNCA publica placa..."); `courierPosition` só `SAIU_PARA_ENTREGA` + parada atual + ≤120 s + 4 casas; `mapImageUrl` sem destino |
| 12 | D30: bundle antigo receber chave nova antes do interruptor | Impossível | `emitsTrackingV5Keys` fail-closed (ausente/vazia/inválida → false; 3 ramos testados); `enrich` não lê o banco com o interruptor desligado; com ele ligado e erro → 11 nulos, nunca 500. `apps/menu/src/public-response-schemas.ts:874-878` já lista as 11 chaves em `allowedKeys` (onda 0) — a data pode ser fixada ≥24 h após aquele deploy |
| 13 | OTP sem captcha, com captcha `skipped`/`unavailable`, Redis degradado, provedor ausente | 202 sem envio, nada gravado | `store-customer-otp.service.ts:132-146` (`skipped` RECUSA, mais estrito que o checkout), `reserve` → `degraded` → decoy, `no_messenger` → decoy. Chaves todas `closed:` |
| 14 | Escrita por conta com Redis fora (teto por conta virar N× por processo) | 503 | `store-customer-account-throttle.guard.ts:88-90`; spec 115 |
| 15 | PII em `/me`, `/me/orders`, `verify`, admin search | Só `phoneMasked`; `itemsText` sem nota; `complement`/`reference` mascarados na lista | `store-customer-orders.service.ts` (grep negativo de `customerPhone:` em `where` no spec), `store-customer-address.service.ts` `maskFreeText` |
| 16 | Token de mesa: enumeração, QR de outra filial | 404 uniforme, 60/60 s, `no-store`, `X-Robots-Tag` | `public-branches.service.ts` `resolveTable`: shape `[A-Za-z0-9_-]{16,128}` + SHA-256 + `tenantId+branchId+active` |
| 17 | Lista de cupons vazar `id`/tetos/contador/cupom de conta | Projeção fechada | `storefront-vitrine.ts:197-224`: `storeCustomerAccountId !== null` → fora; `projectPublicCoupon` sem `id`, `maxRedemptions`, `redeemedCount`, `maxRedemptionsPerPhone`; esgotado filtrado |
| 18 | Coordenada de filial irmã com `publicShowDistance=false` | Não sai | `public-branches.service.ts` decide linha a linha |
| 19 | Permissões admin | Conformes ao plano | banners/stories/config/reviews `branch.manage`; clube `tenant.manage` (S-03 (7)); contas LGPD `customer.manage` nas 4 rotas (busca inclusive), auditadas `customer.account.searched` (acerto), `.personal_data.exported`, `.erased` (na transação), `.account.sessions_revoked`; `@RequireTransactionalMutations` em todo controller com mutação; reviews admin só leitura, sem nome/telefone |
| 20 | Tetos vs plano §3.2 | Iguais onde o plano fixou | branches/coupons 120/60 s; table 60/60 s; review 5/600 s; otp/request 20/600 s + fone 3/600 s + 10/86 400 s + filial `publicOtpHourlyCap` + tenant `CUSTOMER_OTP_DAILY_BUDGET`; verify 5/600 s; logout 30/600 s; `/me*` 60/60 s + conta 60/60 s; escritas 30/600 s + conta 20–30/600 s; redeem 5/600 s + conta 10/600 s. Desvio documentado e aceitável: `otp/request`/`verify`/`logout` com `@SkipHttpIdempotency(AUTH_PROTOCOL)` em vez do `@RequireIdempotency` do plano (o kernel roda dentro de transação Postgres e o request fala com captcha/provedor — B2 §4.3). `@RateLimitFailClosed` ausente nos GETs novos é o MESMO padrão dos GETs históricos (`/menu`, `/status`, `/t/:token`) |
| 21 | Rota anônima nova fora dos inventários / sem motivo / sem `@CurrentStore()` | Nenhuma | 16 rotas nos dois inventários (verificação §2.2); todos os `@PublicRoute` ≥40 chars e os POST casam o regex do contrato; nenhum `@Req()` cru |

## 2. MAJOR — corrigir na própria onda (antes do commit da 1b ou no PR de acompanhamento imediato)

### M1 · A catraca "5 tentativas por desafio" do OTP não é atômica (TOCTOU) — e o teste que a "prova" afirma outra coisa
**Onde.** `public-store/customer/store-customer-otp.service.ts:328` lê `challenge.attempts >= OTP_MAX_ATTEMPTS` de uma linha carregada ANTES de comparar o hash; o incremento (`:349`, `updateMany({ where: { ..., id, consumedAt: null }, data: { attempts: { increment: 1 } } })`) não tem `attempts: { lt: OTP_MAX_ATTEMPTS }` no `where` e acontece DEPOIS da comparação.
**Ataque concreto.** 200 requisições `POST /auth/otp/verify` em paralelo, mesmo `challengeId`, 200 códigos diferentes, cada uma de um IP (o `@Throttle 5/600 s` é por IP). Todas lêem `attempts = 0`, todas passam a pré-checagem, todas comparam o hash. Resultado: 200 palpites num desafio cuja promessa (route reason, handoff B2 §0, plano D8) é 5. O lockout (`:351`, `challenge.attempts + 1 >= 5` sobre a leitura velha) só dispara quando a leitura velha já estava em 4 — nas 200 paralelas com `attempts = 0` NÃO dispara, então o telefone nem trava. Com 3 desafios/10 min por telefone e 10/dia, um atacante paciente contra UM número: 200 × 10 = 2 000 palpites/dia em 10⁶ = 0,2 %/dia — 40× o que a análise do crítico (S-02) aceitou.
**Teste que mente.** `store-customer-otp.service.spec.ts:308` chama-se "conta uma tentativa (CAS em consumedAt: null)" e afirma o `toHaveBeenCalledWith` exato do `updateMany` — isto é, prova que o `where` NÃO tem `attempts: { lt }`. É a forma do gate pinando o defeito: um CAS em `consumedAt` não é uma catraca em `attempts`.
**Conserto (uma função, sem schema).** Incrementar ANTES de comparar e por CAS, e decidir pelo resultado:
```ts
// dentro de verify(), no lugar da pré-checagem de attempts + do increment posterior
const tomada = await this.prisma.storeCustomerOtp.updateMany({
  where: { tenantId, branchId, id: challenge.id, consumedAt: null, supersededAt: null,
           expiresAt: { gt: now }, attempts: { lt: OTP_MAX_ATTEMPTS } },
  data: { attempts: { increment: 1 } },
});
if (tomada.count !== 1) throw otpInvalid();      // vencido, consumido, substituido ou esgotado
const attemptsAgora = challenge.attempts + 1;    // limite inferior; o lockout usa a releitura abaixo
if (!matches) {
  const depois = await this.prisma.storeCustomerOtp.findFirst({ where: { tenantId, branchId, id: challenge.id }, select: { attempts: true } });
  if ((depois?.attempts ?? attemptsAgora) >= OTP_MAX_ATTEMPTS) await this.recordExhaustedChallenge(...);
  throw otpInvalid();
}
```
(Alternativa mais limpa: `prisma.storeCustomerOtp.update({ where: { tenantId_branchId_id: {...}, consumedAt: null, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } }, select: { attempts: true } })` — o `where` estendido do `update` é GA no Prisma 5 e devolve a linha; P2025 = recusa.) O código CERTO também gasta uma tentativa (o desafio é de uso único, isso é irrelevante). Reescrever o spec `:308` para provar a catraca: 6 chamadas paralelas com dublê que só permite `count: 1` enquanto `attempts < 5` → no máximo 5 comparações de hash.

### M2 · A eliminação da conta ignora retenção legal presa a uma FILIAL, embora redija pedidos de TODAS
**Onde.** `customers/data-subject.service.ts:930` chama `activePersonalHolds(user.tenantId, user.branchId ?? null)`, cujo `where` (`:1252-1290`) é `OR: [{ branchId: null }, { branchId }]`. Com JWT sem filial (`branchId: null`) só holds de tenant inteiro contam; com JWT da filial A só os de A. Mas a eliminação em seguida faz `order.updateMany({ tenantId, customerPhone: { in: phones } })` (rede inteira, `:1000-1007`) e desfaz o vínculo de todos os tickets do tenant (`anonymizeStoreCustomerAccount`).
**Ataque concreto (regulatório, não de rede).** Filial B tem `DataRetentionHold` pessoal ativo (processo trabalhista/consumidor sobre pedidos de setembro). Encarregado logado na filial A (ou super-admin sem filial) elimina a conta `+55 98 …0142`: os `Order` da filial B com esse telefone perdem `customerName`/`customerPhone`/`fulfillmentNote` na mesma transação, e a auditoria registra `customer.erased` sem menção ao hold. É exatamente o cenário que o hold existe para impedir — e o `Customer` de balcão não tem esse problema porque a eliminação dele é por filial (`:411`).
**Conserto.** Para a conta da loja, consultar holds pessoais do tenant SEM filtro de filial (a escrita é tenant-wide, o bloqueio tem de ser): adicionar um parâmetro `scope: 'branch' | 'tenant-wide'` a `activePersonalHolds` (ou um método irmão `activePersonalHoldsAnyBranch(tenantId)`) que omite o `OR` de `branchId`, e usá-lo em `eraseStoreCustomerAccount`. Spec: hold em B + JWT de A → 409 `CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD` + auditoria `blocked_by_legal_hold`. Bônus: listar no `remainders` os `Order` NÃO redigidos quando um dia se optar por pular só a filial com hold.

### M3 · "Primeiro pedido" com Bearer ignora o histórico do TELEFONE (S-05 pela metade)
**Onde.** `coupons/coupons.service.ts:510-521`: com `accountId`, `isFirstOrder` conta só tickets VINCULADOS à conta e retorna sem olhar `customerPhone` nem `sourceIpHash`.
**Ataque concreto.** Cliente habitual (30 pedidos como visitante, sempre com o mesmo telefone, mesma filial). Cria a conta (OTP) → zero tickets vinculados → `BEMVINDO15` aplicado no 31º pedido. E o inverso: titular da conta que já usou o boas-vindas logado pede DESLOGADO com o mesmo telefone → `byPhone` acha o ticket vinculado (o telefone é o mesmo) → recusado; OK. Então a brecha é só de ida, uma vez por telefone verificado — não é laço, mas é o desconto de "primeiro pedido" indo para quem tem 30 pedidos, e o painel vai vender essa promoção como aquisição.
**Conserto.** Com Bearer, exigir as DUAS condições: `byAccount === 0` **E** `byPhone === 0` (o telefone do pedido é obrigatório no DTO e já está normalizado ali). O IP pode ficar só para o ramo sem conta. Uma linha: trocar o `return byAccount === 0;` por `if (byAccount > 0) return false;` e deixar cair no `byPhone`. Spec em `coupons.service.first-order.spec.ts`: conta nova + telefone com ticket ACEITO na filial → recusa.

### M4 · O desafio OTP vive por FILIAL: "só o mais novo vale" (D8) não é verdade na rede, e duas filiais criam a mesma conta em corrida
**Onde.** `store-customer-otp.service.ts:242-251` supersede com `where { tenantId, branchId, phoneE164, ... }`. Numa rede com N filiais publicando, o mesmo telefone tem até N desafios vivos ao mesmo tempo (3/10 min do teto por telefone — que É tenant-wide — distribuídos em filiais diferentes).
**Duas consequências.** (a) Multiplica as tentativas vivas por telefone (3 desafios × 5 = 15 palpites simultâneos em vez de 5; com M1 corrigido continua 3×). (b) **Corrida na criação da conta:** `verify` na filial A e na filial B para telefone NOVO, ao mesmo tempo: `loginVerified` lê `existing = null` nas duas (`store-customer-account.service.ts:128`, fora da transação) e as duas chamam `storeCustomerAccount.create` (`:166`) → a segunda estoura `@@unique([tenantId, phoneE164])` com P2002 não tratado → **500** para o cliente, com o código já consumido pelo CAS do `beforeIssue` (a transação volta, o consumo também — mas a resposta é 500, não 400 uniforme).
**Conserto.** (a) Supersede por `tenantId + phoneE164` (uma entrada `TENANT_WIDE_ALLOWLIST` para `StoreCustomerOtp.updateMany` com `identityKeys: ["phoneE164"]` e motivo "o desafio é da pessoa, não da filial"); o `verify` continua lendo por `tenantId+branchId+id`. (b) Em `loginVerified`, tratar P2002 do `create` relendo a conta dentro da transação (ou `upsert` por `tenantId_phoneE164`) e seguir pelo ramo `existing`. Spec: dois `verify` (filiais diferentes, telefone novo) → uma conta, duas sessões, zero 500.

## 3. MINOR — endurecimento barato

### m1 · Bombardeio de OTP a um número através de VÁRIOS tenants
Todas as chaves de teto por telefone levam `tenantId` (`store-customer-otp.service.ts:179,187`). A vítima recebe 3 códigos/10 min × (tenants com login ligado), cada um com a marca de um restaurante diferente. Custo é de cada tenant, mas a reputação e o incômodo são da plataforma. **Conserto:** uma quarta chave `closed:otp:phone24h:global:<phoneE164>` (ex.: 20/24 h) antes da chave por tenant; mesmo decoy.

### m2 · Teto de 5 endereços vencível por corrida
`store-customer-address.service.ts:148-152`: `count` → `create` na mesma transação, sem trava. 6 `PUT /me/addresses` paralelas (o `@AccountThrottle 20/600 s` deixa) → 6+ linhas. **Conserto:** `pg_advisory_xact_lock(hashtextextended('customer-address:<tenant>:<conta>',0))` antes do `count` (o mesmo desenho do clube) — ou índice único `(accountId, sortOrder)` com `sortOrder = count` para o P2002 servir de catraca.

### m3 · Duas consultas novas por `sourceIpHash` em `PublicOrderTicket` sem índice, no caminho anônimo mais quente
`public-order.service.ts:1991` (`tenantId, branchId, sourceIpHash, scheduledFor not null, status in`) e `coupons.service.ts:533-543` (`tenantId, branchId, sourceIpHash, createdAt >= 24 h`). O `schema.prisma` do `PublicOrderTicket` tem índices em `status/createdAt`, `expiresAt`, `scheduledFor`, `customerPhone` (1a) e `storeCustomerAccountId` — **nenhum com `sourceIpHash`** (HEAD só ESCREVIA a coluna). Numa filial com dezenas de milhares de tickets, cada pedido agendado e cada cupom `firstOrderOnly` sem conta pagam um filtro sobre o prefixo `(tenantId, branchId)`. Schema congelado → **item aberto para a próxima migration `CONCURRENTLY`**: `@@index([tenantId, branchId, sourceIpHash, createdAt])`.

### m4 · `Tenant.publicNetworkName` escrito com `branch.manage`
`storefront-admin.service.ts:955` grava o nome da REDE inteira por um gerente de filial (B1 desvio 11). É rótulo sem poder, mas aparece em toda filial e na mensagem do OTP (`networkName`). **Conserto:** exigir `tenant.manage` para esse campo (recusar `networkName` no DTO quando o JWT não o tiver) ou movê-lo para a tela do tenant.

### m5 · Redação de `Order` por telefone na eliminação atinge pedidos de OUTRAS pessoas
`data-subject.service.ts:1000-1007` redige todo `Order` do tenant cujo `customerPhone` casa — inclusive pedidos de quem digitou esse número por engano (o crítico S-09 chama isso de "telefone é texto livre"). É o mesmo padrão do `Customer` de balcão, então é herança, não regressão; registro para o encarregado saber que o relatório `redactedOrdersByPhone` pode incluir terceiros. Sem conserto obrigatório nesta onda.

### m6 · `thanksPoints` na avaliação por link encaminhado é um oráculo pequeno
`POST /t/:token/review` responde `thanksPoints > 0` a QUEM enviou — inclusive um parente com o link — revelando que o pedido está ligado a uma conta do clube com programa ligado e bônus > 0. Informação de baixo valor; se quiser fechar: devolver `thanksPoints` só quando a requisição vier com o Bearer da conta do ticket (o controller pode aceitar `Authorization` opcional como `/orders`).

### m7 · Testes que afirmam a forma da chamada em vez do comportamento
Além do `:308` do OTP (M1), `loyalty.service.spec.ts:560` ("dois resgates SIMULTANEOS") roda sobre um banco em memória cujo "mutex de transações" É a propriedade sob teste — sozinho seria tautológico; **não é finding** porque `loyalty.integration.spec.ts` prova a mesma corrida em duas conexões Postgres reais. Recomendação: o mesmo par (dublê + integração) para o M1 e o m2 quando forem corrigidos.

## 4. Itens do plano/crítico que continuam abertos e NÃO são desta revisão (herdados, para o orquestrador)
- `TRACKING_V5_KEYS_EMIT_AFTER`, `MESSAGING_WHATSAPP_*`, `STORE_CUSTOMER_ANONYMIZE_*` fora do `env.schema.ts` (lidos com default; ausência = fail-closed).
- Gancho imediato do EARN nos arquivos de entrega/passe (varredura de 5 min garante).
- `PUBLIC_TRACKING_MAP_CAP_REACHED` sem copy na Central; token Mapbox restrito por URL e aviso de privacidade nomeando Mapbox/Meta (runbook/dono).
- S-10 (`elapsedMs` vs "3 toques") é do storefront (onda 2/3), não desta.
- `pnpm-lock.yaml` vazio na raiz do repo e as 4 mudanças da 1a-menores no working tree (verificação §2.4/§2.8) — commitar junto / não commitar, respectivamente.

## 5. Medições feitas por mim (prelúdio: `PATH` do toolchain, `node -v` = v22.23.3, `DATABASE_URL`/`TEST_DATABASE_URL`/`REDIS_URL` locais)
```
$ pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze
Tests:       23 passed, 23 total     Time: 0.699 s     (real 4,4 s)
$ pnpm check:public-store-isolation
[public-store] autoteste do gate: 32 casos OK
[public-store] 71 arquivos, 265 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 35 leitura(s) de tenant inteiro autorizada(s).
[public-store] OK — baseline zero mantido.     (real 3,5 s)
$ git diff --stat -- services/api/src/payments public-store/{payment-intent,online-card-policy,online-pix-policy,store-account-gate,public-order-expiry.service}.ts dto/create-public-order.dto.ts payment-rail-freeze.spec.ts
(vazio)
```
Os demais gates (typecheck, unit completa 9743/9743, integração 142 suítes/1088 testes em banco descartável, inventários, tenant-isolation, tenant-query-scoping, integration-registration) foram medidos pelo verificador depois das 4 correções dele e os tails estão em `wave1b-verification.md` §1; não os repeti porque nenhum arquivo mudou desde então (`git status` idêntico ao dele).
