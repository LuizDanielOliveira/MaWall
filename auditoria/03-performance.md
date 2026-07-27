# Fase 3 — Performance e agilidade

> Somente leitura. Medi onde deu (bundle real do `dist`, contagens de AST, intervalos de polling);
> estimei onde não deu (latência de banco em produção), sempre dizendo qual é qual.

## Tabela consolidada — ordenada por ganho/esforço

| # | Problema | Arquivo | Ganho estimado | Esforço |
|---|---|---|---|---|
| **P1** | 5 round-trips ao Postgres por requisição só para autenticar | [jwt-auth.guard.ts:49](restaurant-os/services/api/src/auth/guards/jwt-auth.guard.ts) + [users.service.ts:60-78](restaurant-os/services/api/src/users/users.service.ts) | **−60 a −80% da latência de base** de todas as 356 rotas | **P** (uma flag ou cache de 30 s) |
| **P2** | Uma aba com WebSocket caído gera ~97 req/min — o teto do rate limit é 100 | [OperationalDashboard.tsx:356-439](restaurant-os/apps/web/src/pages/OperationalDashboard.tsx) | Elimina 429 em rede instável | **P** |
| **P3** | Falta índice `[tenantId, branchId, createdAt]` no `Order` — o sort padrão da listagem principal | [schema.prisma:1501-1506](restaurant-os/services/api/prisma/schema.prisma) | Listagem de pedidos deixa de degradar com o volume | **P** |
| **P4** | 30 índices de coluna única sobre enums/booleanos: custo de escrita, ganho ~zero | [schema.prisma](restaurant-os/services/api/prisma/schema.prisma) (16× `status`, 6× `isActive`, 5× `type`, 2× `method`, 1× `severity`) | **+10 a +20% de throughput de escrita** | **P** |
| **P5** | Faltam índices de data compostos em 4 tabelas de relatório | `ExternalPaymentRecord`, `Reservation`, `StockMovement`, `CashMovement` | Relatórios de 30 dias deixam de fazer sort/scan amplo | **P** |
| **P6** | 32 `useQuery` na aba IA, várias com polling incondicional | [BrainCenter.tsx](restaurant-os/apps/web/src/components/brain/BrainCenter.tsx) (26) + [brain-dashboard-data.ts](restaurant-os/apps/web/src/components/brain/brain-dashboard-data.ts) (6) | Corta ~35% do tráfego total do app | **M** |
| **P7** | Chamada à Anthropic dentro do request HTTP, sem timeout, até 5 rodadas de tool-use | [anthropic-composer.ts:117](restaurant-os/services/api/src/core-ai/reasoning/anthropic-composer.ts) + [assistant-chat.service.ts:64,740](restaurant-os/services/api/src/core-ai/chat/assistant-chat.service.ts) | Remove risco de request de minutos prendendo conexão e pool | **P** (timeout) / **G** (assíncrono) |
| **P8** | Loops sequenciais de escrita dentro de transação com timeout padrão de 5 s no caminho mais quente | [orders.service.ts:628,1254-1299](restaurant-os/services/api/src/orders/orders.service.ts), [stock.service.ts:355-455](restaurant-os/services/api/src/inventory/stock.service.ts) | Elimina falha intermitente ao enviar pedido grande à cozinha | **M** |
| **P9** | 158 de 214 `findMany` sem `take` | 73 arquivos | Evita carregar tabelas inteiras em memória conforme o histórico cresce | **M** |
| **P10** | i18n de 67 KiB gz bloqueia o primeiro render, em cascata serial | [i18n/index.ts:52-54](restaurant-os/apps/web/src/i18n/index.ts) + [main.tsx:25](restaurant-os/apps/web/src/main.tsx) | **−300 a −600 ms de LCP** em 4G | **P** (preload) / **M** (dividir catálogo) |
| **P11** | Nenhum `statement_timeout` global — query lenta segura slot do pool indefinidamente | [prisma.service.ts:102-111](restaurant-os/services/api/src/database/prisma.service.ts) | Contém o alastramento de um incidente de banco | **P** |
| **P12** | `count({where})` em toda página de listagem + paginação por OFFSET | [orders.service.ts:206-215](restaurant-os/services/api/src/orders/orders.service.ts), [bills.service.ts:255](restaurant-os/services/api/src/bills/bills.service.ts), [customers.service.ts:58](restaurant-os/services/api/src/customers/customers.service.ts) | Metade das queries de listagem | **M** |
| **P13** | `reports.overview` carrega todas as sessões do período em memória | [reports.service.ts:46-51](restaurant-os/services/api/src/reports/reports.service.ts) | Relatório mensal deixa de crescer linearmente em RAM | **P** |
| **P14** | Zero cache de resposta; 12 abas de relatório recalculam a cada troca | `reports.service.ts` (19 `aggregate`/`groupBy`/`count`) | Troca de aba fica instantânea | **M** |
| **P15** | Nenhuma virtualização de lista; 65 `.map()` renderizando listas potencialmente longas | `components/reports`, `orders`, `customers`, `inventory` | INP em listas grandes | **M** |
| **P16** | 430 KiB (73 KiB gz) de CSS global bloqueando render | [dist/assets/index-*.css](restaurant-os/apps/web/dist) | −100 a −200 ms de FCP | **G** |
| **P17** | 3 dos 4 `<img>` sem `loading="lazy"`; sem `srcset`/formato moderno | `apps/web/src` | Marginal hoje, cresce com fotos de produto | **P** |
| **P18** | Pool de 10 conexões por processo × 5 processos = 50 conexões | [prisma.service.ts:91](restaurant-os/services/api/src/database/prisma.service.ts) | Dimensionamento a validar contra o limite do provedor | **P** (medir) |

---

# Banco de dados

## P1 — 5 round-trips ao Postgres por requisição, só para autenticar

**O achado mais impactante desta fase.** Vale mais que todos os outros somados.

**Evidência**
[jwt-auth.guard.ts:49](restaurant-os/services/api/src/auth/guards/jwt-auth.guard.ts) chama
`findAuthUserById(payload.sub)` em **toda** requisição autenticada — decisão de segurança correta e
deliberada (o banco é a autoridade; revoga usuário desativado na hora). O problema é o custo dessa
query:

```ts
// users.service.ts:60-78
this.prisma.user.findUnique({
  where: { id: userId },
  include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
})
```

Quatro níveis de `include` aninhado. E o [schema.prisma:1-3](restaurant-os/services/api/prisma/schema.prisma)
**não habilita `previewFeatures = ["relationJoins"]`**:
```prisma
generator client {
  provider = "prisma-client-js"
}
```
Sem `relationJoins`, a estratégia padrão do Prisma para `include` aninhado é **uma query por nível de
relação**, não um JOIN. Portanto cada requisição executa:

```
1. SELECT … FROM "User"           WHERE id = $1
2. SELECT … FROM "UserRole"       WHERE "userId" IN ($1)
3. SELECT … FROM "Role"           WHERE id IN (…)
4. SELECT … FROM "RolePermission" WHERE "roleId" IN (…)
5. SELECT … FROM "Permission"     WHERE id IN (…)
```

**Impacto medido e estimado**
- **5 round-trips + 5 aquisições do pool** antes de o handler começar. O pool tem `max: 10`
  ([prisma.service.ts:91,106](restaurant-os/services/api/src/database/prisma.service.ts)).
- Estimativa de latência: em rede local (~0,5 ms/RTT) são ~3 ms — invisível. Em produção Railway, com
  API e Postgres em hops distintos (~3-8 ms/RTT), são **15-40 ms de overhead fixo em cada uma das 356
  rotas**, incluindo as que só leem um registro.
- Amplificação real: abrir a aba IA monta 44 queries simultâneas (P6) → **220 round-trips de
  autenticação** para uma única ação de usuário.
- O mesmo caminho roda na conexão WebSocket e no *sweep* periódico de reautorização
  ([realtime.gateway.ts:163](restaurant-os/services/api/src/realtime/realtime.gateway.ts)).

**Por que a correção é barata — e elegante**
O sistema **já** tem a chave de invalidação perfeita: `authVersion`. Ele é incrementado em toda
mudança relevante (troca de senha, papéis, status, logout) —
[users.service.ts:264,318,355,407](restaurant-os/services/api/src/users/users.service.ts),
[auth.service.ts:453](restaurant-os/services/api/src/auth/auth.service.ts). Um cache com chave
`auth:${userId}:${authVersion}` é **automaticamente correto**: qualquer alteração muda a chave, e a
entrada antiga fica órfã. Não há invalidação manual para errar.

**Correção sugerida, em ordem de custo**
1. **(minutos)** Habilitar `previewFeatures = ["relationJoins"]` no generator e usar
   `relationLoadStrategy: 'join'` nessa query — 5 round-trips passam a 1.
2. **(uma tarde)** Cache Redis de `authUser` com chave `${userId}:${authVersion}` e TTL de 30-60 s.
   Reduz a ~0 round-trips no caso comum, preservando revogação imediata (o `authVersion` do JWT é
   comparado com o do cache; divergência força releitura).
3. **(alternativa sem cache)** Substituir o `include` aninhado por uma única query plana das
   permissões: `SELECT p.key FROM "UserRole" ur JOIN "RolePermission" rp … WHERE ur."userId" = $1`.
   Uma query, um round-trip.

## P3 e P5 — Índices: falta o composto que importa

**Evidência** A listagem principal de pedidos ordena por `createdAt desc` por padrão
([orders.service.ts:196-204](restaurant-os/services/api/src/orders/orders.service.ts)) filtrando por
`{ tenantId, branchId, … }`. Índices existentes no `Order`
([schema.prisma:1501-1506](restaurant-os/services/api/prisma/schema.prisma)):

```
@@unique([tenantId, branchId, id])
@@index([tenantId, branchId])
@@index([tenantId, branchId, sentAt])   ← cobre o sort LATE
@@index([tableSessionId])
@@index([tenantId, branchId, channel])
@@index([status])
```

O sort `sentAt` **tem** índice composto. O sort **padrão** (`createdAt`) **não tem**. Assimetria que
parece descuido, não decisão: alguém adicionou o índice para um caso e esqueceu o principal.

Consequência: o Postgres filtra por `[tenantId, branchId]` e faz **Sort** do conjunto resultante em
cada página. Numa filial com 100 mil pedidos acumulados em um ano, é ordenar 100 mil linhas para
devolver 20.

O mesmo padrão em tabelas de relatório — as que **têm** e as que **não têm**:

| Tabela | Filtro de data usado | Índice presente | Situação |
|---|---|---|---|
| `Bill` | `closedAt` between | `@@index([tenantId, branchId, closedAt])` | ✅ correto |
| `TableSession` | `closedAt` between | `@@index([tenantId, branchId, closedAt])` | ✅ correto |
| `Order` | `createdAt` desc (sort padrão) | só `[tenantId, branchId]` | ❌ **falta** |
| `ExternalPaymentRecord` | `createdAt` between ([reports.service.ts:41](restaurant-os/services/api/src/reports/reports.service.ts)) | só `[tenantId, branchId]` + `[method]` | ❌ **falta** |
| `Reservation` | `startsAt` between | `@@index([startsAt])` **sem tenant** | ❌ **falta o composto** |
| `StockMovement` | `createdAt` between | `@@index([createdAt])` **sem tenant** | ❌ **falta o composto** |
| `CashMovement` | por período no fechamento | nenhum índice de data | ❌ **falta** |

Um índice de coluna única em `startsAt`/`createdAt` num banco multi-tenant é quase inútil: para
`{tenantId, branchId, startsAt: between}` o planner escolhe `[tenantId, branchId]` e filtra a data em
heap, ou escolhe `[startsAt]` e varre todos os tenants no período. Nenhum dos dois é o que se quer.

**Correção sugerida** Uma migração com 5 índices:
```prisma
@@index([tenantId, branchId, createdAt])   // Order
@@index([tenantId, branchId, createdAt])   // ExternalPaymentRecord
@@index([tenantId, branchId, startsAt])    // Reservation
@@index([tenantId, branchId, createdAt])   // StockMovement
@@index([tenantId, branchId, createdAt])   // CashMovement
```
Criar com `CREATE INDEX CONCURRENTLY` (ver Fase 4 sobre migração sem downtime).

## P4 — 30 índices que só custam escrita

**Evidência** Contagem direta no schema:

| Padrão | Ocorrências |
|---|---|
| `@@index([status])` | **16** |
| `@@index([isActive])` | **6** |
| `@@index([type])` | **5** |
| `@@index([method])` | **2** |
| `@@index([severity])` | **1** |
| **Total de índices de coluna única** | **138** |
| **Total de índices** | **313** (+ 73 `@@unique`) |

**Por que estes 30 não servem**
`status` tem 3-7 valores. Em uma tabela multi-tenant, `WHERE tenantId = X AND branchId = Y AND status
= 'PENDING'` sempre será melhor atendida pelo índice composto de tenant — o de `status` sozinho
selecionaria linhas de **todos** os tenants. O planner do Postgres reconhece isso e simplesmente não
usa o índice. Mas ele continua sendo **mantido em cada INSERT e em cada UPDATE que toca a coluna**.

Custo concreto: `OrderItem.status` muda 3-4 vezes no ciclo de vida de cada item (PENDING → SENT →
PREPARING → READY → DELIVERED). Cada transição paga a atualização de um índice que nunca é lido. Num
restaurante com 400 itens/dia são ~1.500 escritas de índice inúteis por dia, por filial — e o índice
`status` está em 16 tabelas.

**Correção sugerida** Antes de remover, confirmar com dados reais:
```sql
SELECT relname, indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid))
FROM pg_stat_user_indexes
WHERE idx_scan < 50
ORDER BY pg_relation_size(indexrelid) DESC;
```
`idx_scan = 0` após semanas de produção é a prova. Remover em lote, mantendo os que aparecerem em uso.
Estimativa de ganho: **+10 a +20% de throughput de escrita** nas tabelas mais movimentadas — e essas
são justamente `Order`/`OrderItem`/`KitchenTicket`, o caminho crítico do serviço.

## P8 — Loops sequenciais de escrita dentro de transação de 5 s, no caminho mais quente

**Evidência** Varri toda a API por queries dentro de laços: **49 ocorrências**. Filtrando por
caminho HTTP síncrono (excluindo jobs), as duas críticas:

**a) Envio de pedido para a cozinha** — [orders.service.ts](restaurant-os/services/api/src/orders/orders.service.ts):
```
:628  for (const selection of validatedModifiers)      → tx.orderItemModifier.create()   [SEQUENCIAL]
:1254 for (const [stationId, stationItems] of …)       → tx.kitchenTicket.create()       [SEQUENCIAL]
:1269   for (const item of stationItems)               → tx.orderItem.update()           [SEQUENCIAL]
:1279                                                   → tx.kitchenTicketItem.create()  [SEQUENCIAL]
:1296 for (const item of serviceItems)                 → tx.orderItem.update()           [SEQUENCIAL]
```
Um pedido de 6 itens com 2 modificadores cada, dividido em 2 praças: 12 + 2 + 12 + 12 + N ≈ **40
queries sequenciais** dentro de uma transação.

**b) Baixa de estoque ao marcar item pronto** — [stock.service.ts](restaurant-os/services/api/src/inventory/stock.service.ts):
```
:355 for (const orderItemId of orderItemIds)            → tx.orderItem.findFirst()
:383   for (const recipeItem of item.product.recipe…)   → tx.stockMovement.findFirst()
:398                                                     → tx.ingredient.update()
:402                                                     → tx.stockMovement.create()
:429                                                     → tx.product.updateMany()
:455 (volta ao laço externo)                            → tx.orderItem.update()
```
Laço **aninhado**: 5 itens × 4 ingredientes de receita = 20 iterações × 4 queries = **~80 queries
sequenciais** em uma transação.

**O detalhe que transforma isto de "lento" em "quebra"**: nenhuma dessas duas transações passa
`timeout`. O padrão do Prisma para transação interativa é **5.000 ms**. Em contraste, os serviços de
IA e background **sobem** explicitamente para 30 s
([pattern.service.ts:426](restaurant-os/services/api/src/core-ai/patterns/pattern.service.ts),
[demand.service.ts:228](restaurant-os/services/api/src/core-ai/stock/demand.service.ts),
[consolidation.service.ts:115](restaurant-os/services/api/src/core-ai/consolidation/consolidation.service.ts) e
6 outros) — ou seja, a equipe conhece o parâmetro e o ajustou nos lugares menos críticos, deixando o
padrão nos mais críticos.

**Cadeia de falha concreta**
1. Sábado à noite, mesa grande, garçom lança um pedido de 10 itens com modificadores.
2. ~60 queries sequenciais. Com 5 ms de RTT ao Postgres (Railway, hop de rede), são 300 ms — passa.
3. Sob contenção do pool (P1 já consome 5 slots de 10 por requisição) e concorrência de 8 dispositivos,
   o RTT efetivo sobe. A 80 ms por query, 60 queries = **4,8 s** → beira o limite.
4. Estoura: `P2028 Transaction already closed`. O garçom vê erro genérico; o pedido **não foi para a
   cozinha**; a transação foi revertida.
5. Ele tenta de novo. Se o `Idempotency-Key` do frontend for reenviado
   ([api.ts:187-197](restaurant-os/apps/web/src/lib/api.ts) gera um novo por chamada), pode virar
   pedido duplicado.

**Correção sugerida**
1. **Imediato (P)**: `timeout: 15_000, maxWait: 5_000` nessas duas transações — para de quebrar
   enquanto o resto é corrigido.
2. **Estrutural (M)**: substituir os laços por escrita em lote — `createMany` para
   `orderItemModifier`, `kitchenTicketItem`, `stockMovement`; e um `UPDATE … FROM (VALUES …)` ou
   `updateMany` agrupado por status para os `orderItem.update`. Passa de ~60 queries para ~6.

## P9 — 158 de 214 `findMany` sem `take`

**Evidência** Varredura AST: **214** chamadas `findMany`, **158 sem `take`** (74%). Amostra por
criticidade:

| Local | Risco |
|---|---|
| [reports.service.ts:46](restaurant-os/services/api/src/reports/reports.service.ts) `tableSession.findMany` no período | **Alto** — cresce com o intervalo do relatório (ver P13) |
| [audit.service.ts:57,75](restaurant-os/services/api/src/audit/audit.service.ts) | **Alto** — `AuditLog` é a tabela que mais cresce (5 anos de retenção prometida) |
| [cash-registers.service.ts:942-1238](restaurant-os/services/api/src/cash-registers/cash-registers.service.ts) (6 ocorrências) | **Médio** — fechamento de caixa varre movimentos |
| [customers.service.ts:66](restaurant-os/services/api/src/customers/customers.service.ts) | **Médio** — base de clientes cresce sem teto |
| [bills.service.ts:203,222,1915](restaurant-os/services/api/src/bills/bills.service.ts) | **Médio** |
| `categories`, `branches`, `entitlements` | **Baixo** — cardinalidade naturalmente pequena |

Nem todas são problema: uma tabela de categorias tem 20 linhas para sempre. O achado é que **não há
como distinguir** — não existe convenção nem gate. Um `findMany` sem `take` sobre `AuditLog` e um
sobre `Category` são sintaticamente idênticos.

**Correção sugerida** Priorizar as tabelas que crescem sem limite natural (`AuditLog`, `Order`,
`OrderItem`, `StockMovement`, `Bill`, `Customer`, `EventStoreEntry`) e impor `take` com paginação por
cursor. Considerar um gate de CI análogo ao `check-tenant-query-scoping.mjs` (que já faz exatamente
esse tipo de varredura AST com catraca de baseline — a infraestrutura existe e pode ser reaproveitada).

## P11 — Nenhum `statement_timeout` global

**Evidência** O pool define `connectionTimeoutMillis: 5_000` e `idleTimeoutMillis: 30_000`
([prisma.service.ts:102-111](restaurant-os/services/api/src/database/prisma.service.ts)), mas
**nenhum `statement_timeout`**. Só 5 lugares o definem pontualmente:
[impact-aggregation.service.ts:302](restaurant-os/services/api/src/impact/impact-aggregation.service.ts) (8 s),
[webhook-delivery.service.ts:503](restaurant-os/services/api/src/webhooks/webhook-delivery.service.ts),
[outbox-database-execution.ts:34](restaurant-os/services/api/src/domain-events/outbox-database-execution.ts),
e os dois preflights (30 s). O padrão do Postgres é `statement_timeout = 0` — **sem limite**.

**Impacto concreto**
Uma query patológica (relatório de 12 meses sem índice, tabela que cresceu além do previsto) roda
indefinidamente e mantém um slot de um pool de 10. Duas dessas e 20% da capacidade do processo
desaparece. Dez e a API para de responder — `connectionTimeoutMillis` faz as novas requisições
falharem em 5 s. O healthcheck `/api/health/ready` também depende do pool
([health.controller.ts:36](restaurant-os/services/api/src/health/health.controller.ts)), então o
Railway começa a reiniciar o serviço — e o restart não resolve, porque a query lenta é reexecutada.

**Correção sugerida** `options: '-c statement_timeout=10000'` no `Pool` (compondo com o
`search_path` que já é passado ali), e valor maior por exceção nos jobs que já sobem o timeout de
transação.

## P12 — `count({where})` em cada página + paginação por OFFSET

**Evidência** 91 chamadas `count()` no total. O padrão nas listagens
([orders.service.ts:206-215](restaurant-os/services/api/src/orders/orders.service.ts)):
```ts
const [data, total] = await this.prisma.$transaction([
  this.prisma.order.findMany({ where, orderBy, skip: (page - 1) * limit, take: limit, include: … }),
  this.prisma.order.count({ where }),
]);
```
Mesma forma em [bills.service.ts:255](restaurant-os/services/api/src/bills/bills.service.ts),
[customers.service.ts:58](restaurant-os/services/api/src/customers/customers.service.ts),
[stock.service.ts:88](restaurant-os/services/api/src/inventory/stock.service.ts).

**Impacto**
O `count` sem `LIMIT` percorre **todas** as linhas que casam com o filtro — não as 20 da página. Em
uma filial com 100 mil pedidos, o total exibido no rodapé custa mais que a página inteira. E dobra o
número de queries de toda listagem. `OFFSET` grande adiciona o custo de buscar-e-descartar, embora
operadores raramente passem da página 3.

Nuance honesta: o `total` é usado pela UI para mostrar contagem e paginação, então não é gratuito
remover.

**Correção sugerida** Trocar por paginação por cursor com `take: limit + 1` (o item extra indica
"há mais") e substituir o total exato por um estimado quando ele passar de um limiar — a infraestrutura
já existe: `partner-api.cursor.ts` implementa cursor assinado por HMAC para a API pública. O padrão
está no repositório, só não foi aplicado às listagens internas.

## P13 — `reports.overview` carrega sessões inteiras em memória

**Evidência** [reports.service.ts:46-51](restaurant-os/services/api/src/reports/reports.service.ts):
```ts
this.prisma.tableSession.findMany({
  where: { ...where, closedAt: this.between(range) },
  select: { openedAt: true, closedAt: true, tableId: true },
}),
```
Sem `take`. As outras 6 consultas paralelas do mesmo método usam `aggregate`/`groupBy` corretamente —
esta é a exceção, e existe só para calcular duração média de sessão e giro de mesa em JavaScript.

**Impacto** Relatório mensal de um restaurante com 80 sessões/dia = 2.400 objetos. Trimestral = 7.200.
Anual = 29 mil. Cresce linearmente com o intervalo e com o movimento, num endpoint que qualquer
usuário com `report.view` pode chamar (throttle de 6/min só no `/impact/cockpit`, não aqui).

Agravante no mesmo método: `orderItem.aggregate` com filtro de relação de **3 níveis**
(`order.session.bill.closedAt`) — o Prisma traduz em subqueries correlacionadas. E
`stockMovement.groupBy` filtra através da relação `ingredient`.

**Correção sugerida** `AVG(EXTRACT(EPOCH FROM ("closedAt" - "openedAt")))` e
`COUNT(DISTINCT "tableId")` via `Prisma.sql` — uma query, um número, memória constante.

## P14 — Zero cache de resposta

**Evidência** Não existe camada de cache HTTP: nenhum `CacheModule` do Nest, nenhum `@CacheKey`,
nenhum `redis.get/set` para respostas. O Redis é usado apenas para BullMQ, adapter do Socket.IO e
rate limit. O único cache de aplicação é o `Map` em memória do compositor de IA (TTL de 180 s,
[anthropic-composer.ts:100-121](restaurant-os/services/api/src/core-ai/reasoning/anthropic-composer.ts)) —
e ele **não tem eviction**: `cache.set` aparece na linha 238, `cache.delete`/`cache.clear` **nunca**.
Chaves expiradas permanecem no `Map` indefinidamente → crescimento monotônico de memória por processo.

**Impacto** A aba Relatórios tem **12 sub-abas**
([ReportsCenter.tsx:47-58](restaurant-os/apps/web/src/components/reports/ReportsCenter.tsx)), cada uma
disparando seu próprio conjunto de agregações. Um gerente conferindo o mês passa por 6 abas → 6
rodadas completas de `aggregate`/`groupBy` sobre o mesmo intervalo. Voltar para a primeira aba
recalcula tudo (o `staleTime` do React Query segura no cliente por 15 s por padrão, o que não cobre
navegação real).

**Registro em favor da arquitetura**: a ausência de cache é parcialmente compensada por uma escolha
melhor — **projeções** (`OrderStateView`, `BillStateView`, `TableSessionStateView`,
`CashRegisterStateView`) alimentadas por evento, e push por WebSocket em vez de polling. Para o
estado operacional ao vivo isso é superior a cache. A lacuna é específica: **agregações históricas**,
que são imutáveis por definição (um dia fechado não muda) e portanto são o caso mais fácil de cachear
que existe.

**Correção sugerida** Cache Redis para relatórios com chave
`report:${tenantId}:${branchId}:${tab}:${from}:${to}` e TTL longo para intervalos já encerrados,
curto para o dia corrente. Corrigir a eviction do `Map` do compositor (ou trocar por Redis, que
também resolve o fato de o cache atual ser per-process e portanto inútil com múltiplas instâncias).

## P18 — Dimensionamento do pool
`DATABASE_POOL_SIZE` default **10** por processo
([prisma.service.ts:91](restaurant-os/services/api/src/database/prisma.service.ts)). Em produção há 5
processos que falam com o banco (api, worker, worker-outbound, worker-analytics, kafka-consumer) →
**50 conexões**. Não pude verificar o `max_connections` do Postgres da Railway. Com P1 consumindo 5
slots por requisição, a API sozinha satura seu pool com **2 requisições concorrentes** em voo na fase
de autenticação. Corrigir P1 é também corrigir a pressão de pool.

---

# Aplicação

## P7 — Anthropic dentro do request, sem timeout

**Evidência**
- [anthropic-composer.ts:117](restaurant-os/services/api/src/core-ai/reasoning/anthropic-composer.ts):
  ```ts
  this.client = apiKey ? new Anthropic({ apiKey }) : null;
  ```
  **Sem `timeout`, sem `maxRetries`.** Os defaults do SDK são 10 minutos de timeout e 2 retries.
- [assistant-chat.service.ts:64](restaurant-os/services/api/src/core-ai/chat/assistant-chat.service.ts):
  `const MAX_TOOL_ROUNDS = 5;` — e o laço em
  [:740](restaurant-os/services/api/src/core-ai/chat/assistant-chat.service.ts):
  `for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1)`.
- A rota é síncrona: `POST /api/assistant/chat` →
  [ai.controller.ts:183-197](restaurant-os/services/api/src/core-ai/ai.controller.ts) → `chat.ask(...)`.
  Nenhuma fila, nenhum streaming, nenhum `AbortController`.
- Busca por `timeout|maxRetries|AbortController|signal` em `anthropic-composer.ts`: **zero
  resultados**.

**Impacto concreto**
Teto teórico de uma única requisição: 5 rodadas × (10 min × 3 tentativas) = **150 minutos**, mais a
execução de ferramentas (que faz queries de banco) entre rodadas. O navegador desiste antes, mas o
servidor não: continua ocupando um socket, um contexto de execução e slots de pool a cada rodada. Sob
degradação da API do provedor (que acontece), N usuários pedindo à Sinapse simultaneamente prendem N
requests por minutos.

Existem `CostGuardService` e `AiUsageQuotaService` no construtor — controle de **custo**, que é bom,
mas não é controle de **tempo**.

**Correção sugerida**
1. **Imediato (P)**: `new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 })` e um deadline
   absoluto para o laço de tool-use (ex.: 60 s no total, verificado a cada rodada).
2. **Estrutural (G)**: mover para assíncrono — `POST /assistant/chat` devolve `202` com um id, o
   worker `analytics` processa, o resultado chega por WebSocket (a infraestrutura de push já existe e
   é boa). Isso remove a categoria inteira do problema e melhora a UX (dá para mostrar progresso).

## Outros loops com query — contexto honesto
Das 49 queries em laço, **23 estão em Promise.all** (paralelas, custo bounded) e a maioria das
sequenciais está em **jobs de background**, onde latência não é crítica:
`billing.service.ts:145` (6 queries por fatura, laço sobre faturas do ciclo),
`outcome.service.ts:251` (3 queries por decisão de IA),
`autopilot.service.ts:468` (1 query por filial),
`tenants.service.ts:280` (criação de papéis no onboarding — roda uma vez por conta).

Vale registrar `integration-connections.service.ts:87-136`: **5 queries por conexão** dentro de um
`Promise.all`. Com 5 integrações ativas são 25 queries paralelas de uma vez — bounded, mas é um
candidato natural a virar 5 queries agregadas com `groupBy` por `connectionId`.

---

# Front-end

## P2 — Uma aba com WebSocket caído consome o teto de rate limit do restaurante

**Evidência** [OperationalDashboard.tsx:356-439](restaurant-os/apps/web/src/pages/OperationalDashboard.tsx)
declara **12 `useQuery` no nível do componente** — todos montados independentemente da seção ativa,
gatilhados apenas por permissão. O padrão de polling é `refetchInterval: connected ? false : Nms`,
que é a decisão **certa** (só faz polling quando o WebSocket cai). O problema é o valor de `N`:

| Query | Intervalo quando desconectado | req/min |
|---|---|---:|
| `["tables"]` | 3 s | 20 |
| `["table-sessions","open"]` | 3 s | 20 |
| `["kitchen","tickets"]` | 3 s | 20 |
| `["bar","tickets"]` | 3 s | 20 |
| `["cash-register-current"]` | 5 s | 12 |
| `["delivery","overview"]` | 20 s | 3 |
| `["operational-alerts-summary"]` | 30 s (**incondicional**) | 2 |
| `AlertsBell` ([:65](restaurant-os/apps/web/src/components/alerts/AlertsBell.tsx)) | 30 s (**incondicional**) | 2 |
| | **Total** | **≈99 req/min** |

**O teto global do rate limit é 100 req/min por IP**
([redis-throttler.storage.ts:160](restaurant-os/services/api/src/rate-limit/redis-throttler.storage.ts)).

**Cadeia de falha concreta**
1. Instabilidade de rede no restaurante — o WebSocket cai. Este é o cenário para o qual o fallback
   foi projetado.
2. **Uma única aba** do dashboard passa a gerar ~99 req/min e satura sozinha o bucket do IP.
3. Todos os outros dispositivos do restaurante (tablets dos garçons, KDS da cozinha, caixa) começam a
   receber **HTTP 429**.
4. Os clientes deles interpretam o erro como falha e — dependendo do componente — tentam de novo,
   agravando.
5. Resultado: uma queda de WebSocket, que o fallback existe para tolerar, vira **indisponibilidade
   total do restaurante**. O mecanismo de resiliência causa a falha que deveria evitar.

Isto conecta-se diretamente a **A2** e **A4** da Fase 1: se `TRUST_PROXY` não estiver configurado, o
bucket é compartilhado por **toda a plataforma**, e uma aba degradada em um cliente derruba todos os
outros.

**Correção sugerida**
1. Intervalos de fallback mais longos e escalonados (10-15 s em vez de 3 s), com jitter para não
   sincronizar as abas.
2. Backoff progressivo enquanto o WebSocket estiver caído (3 s → 6 s → 15 s → 30 s), voltando ao
   normal na reconexão.
3. Consolidar as 4 queries de 3 s em **um** endpoint de snapshot operacional
   (`GET /api/operations/snapshot`) — 20 req/min em vez de 80, e uma única passagem de autenticação
   (P1) em vez de quatro.
4. Tratar `429` no cliente como sinal de recuo, não como erro a repetir.

## P6 — 32 queries na aba IA, várias com polling incondicional

**Evidência** `grep -c useQuery`: **BrainCenter.tsx = 26** e
**brain-dashboard-data.ts = 6**. Total **32** ao abrir a seção `ai`, somadas às 12 sempre montadas do
dashboard = **44 queries simultâneas**.

A maioria respeita `realtimeActive ? false : Nms`, mas várias fazem polling **mesmo conectadas**
([BrainCenter.tsx](restaurant-os/apps/web/src/components/brain/BrainCenter.tsx)):
```
:83   refetchInterval: realtimeActive ? 30_000 : 5_000
:115  refetchInterval: 30_000            ← incondicional
:145  refetchInterval: 5 * 60_000        ← incondicional
:152  refetchInterval: 60_000            ← incondicional
:159  refetchInterval: realtimeActive ? 30_000 : 15_000
:172  refetchInterval: 3 * 60_000        ← incondicional
```

**Impacto** Com a seção IA aberta e o WebSocket **saudável**, o polling incondicional soma
~8 req/min de base — modesto. O custo real é o **burst de montagem**: 44 requisições disparadas
quase simultaneamente, cada uma pagando os 5 round-trips de autenticação de P1 → **~220
round-trips ao Postgres** para uma troca de aba. Com pool de 10, isso serializa e a aba demora
visivelmente para "acordar".

**Correção sugerida** Carregar por aba ativa (`enabled: activeTab === 'forecast'`) — a estrutura já
existe, `BrainCenter` conhece `activeTab` e o usa em algumas queries (linhas 123, 134-135, 167-168),
só não em todas. Consolidar o "agora" da Sinapse em um endpoint só. Remover o polling incondicional
onde o WebSocket já empurra o dado.

## P10 — O catálogo i18n bloqueia o primeiro render, em cascata serial

**Evidência** Medição real do `dist` (gzip calculado por mim sobre os artefatos):

| Chunk | gzip | raw |
|---|---:|---:|
| `index-C7lQurTg.js` (entry) | **138,8 KiB** | 439 KiB |
| `index-emK7tKOk.css` (global) | **73,2 KiB** | 430 KiB |
| `pt-BR-CV-CCb1w.js` | **67,4 KiB** | 212 KiB |
| `en-US-C-lWLHS8.js` | 63,3 KiB | 202 KiB |
| `OperationalDashboard-*.js` | 34,4 KiB | 129 KiB |
| `OperationalDashboard-*.css` | 20,1 KiB | 135 KiB |
| **Total JS (142 arquivos)** | **937 KiB** | — |
| **Total CSS** | **204 KiB** | — |

O catálogo pt-BR tem **7.805 linhas** ([pt-BR.ts](restaurant-os/apps/web/src/i18n/locales/pt-BR.ts)) e
é `await`-ado antes do primeiro render:
```ts
// main.tsx:25
void initI18n().then(() => { createRoot(...).render(...) });
// i18n/index.ts:52-54
export async function initI18n() { await ensureLocaleResources('pt-BR'); }
```

**Cascata serial de 3 saltos até o conteúdo real**:
```
1. index.html + theme-boot.js        → pinta o esqueleto .app-bootstrap (FCP bom)
2. index-*.js (139 KiB gz)           ← precisa baixar e executar
3. → dispara import('./locales/pt-BR') (67 KiB gz)   ← só descoberto DEPOIS de (2) executar
4. → createRoot().render()
5. → dispara lazy OperationalDashboard (34 KiB gz) + CSS (20 KiB gz)  ← só descoberto DEPOIS de (4)
```

**Estimativa de LCP** (4G, ~1,5 Mbps efetivo, RTT 100 ms): ~240 KiB gz no caminho crítico + 3 saltos
de descoberta ≈ **2,5-3,5 s de LCP**. O que domina é a **serialização**, não o tamanho: os passos 3 e
5 só começam depois que o passo anterior executa. FCP é bom (o esqueleto estático em
[index.html:126-132](restaurant-os/apps/web/index.html) pinta imediatamente) — mas LCP é o que o
usuário sente como "abriu".

CLS deve ser baixo (esqueleto com dimensões fixas). INP é o risco em listas (P15).

**Correção sugerida**
1. **(minutos, maior ganho)** `<link rel="modulepreload" href="/assets/pt-BR-*.js">` no `index.html` —
   o navegador baixa o catálogo **em paralelo** ao entry em vez de depois. Elimina um salto inteiro.
   Como o hash muda a cada build, injetar via plugin Vite (o mesmo padrão do `cspPlugin`, que já
   existe em [vite.config.ts:57-68](restaurant-os/apps/web/vite.config.ts)).
2. **(M)** Dividir o catálogo: um núcleo pequeno (shell, nav, boot, login) no entry e o resto por
   seção. 7.805 chaves são carregadas para renderizar uma tela que usa talvez 80.
3. Mesmo tratamento de `modulepreload` para o chunk do `OperationalDashboard`.

## P15 — Nenhuma virtualização de lista
**Evidência** Busca por `react-window|react-virtual|virtuoso|useVirtualizer` em todo `apps/web/src`:
**zero resultados**. E 65 `.map()` renderizando listas em `components/reports`, `orders`, `customers`,
`inventory`. Há 65 arquivos usando `useMemo`/`useCallback`/`memo`, então há atenção a re-render — só
não a listas longas.

**Impacto** Listas atualmente pequenas (pedidos abertos, mesas) não sofrem. As que crescem sem teto
sofrerão: histórico de movimentos de estoque, base de clientes, logs de auditoria, entregas do dia.
Renderizar 2.000 linhas de tabela é ~2.000 nós de DOM por render — INP acima de 200 ms e scroll
travado. Como as listagens já paginam no backend (P12), o dano hoje é limitado pelo `limit` da API.

**Correção sugerida** Não instalar virtualização preventivamente. Identificar quais telas podem
exceder ~200 linhas em uma página e aplicar só nelas. A ação de maior valor aqui é garantir que
**toda** listagem tenha `limit` no servidor — que é P9/P12.

## P16 — 430 KiB de CSS global
73,2 KiB gz / **430 KiB raw** em um único `index-*.css` que bloqueia render, mais 204 KiB gz de CSS
somando os 142 arquivos. Confirma o sinal da Fase 0 (**Z9**): 67 mil linhas de CSS para 109 mil de
TSX. O orçamento de CI é 100 KiB gz e está sendo respeitado, então isso não é regressão — é dívida
acumulada por camadas de redesign. A análise de qual camada é canônica e o que pode sair pertence à
**Fase 5**; aqui registro apenas o custo: cada quilobyte de CSS global atrasa o primeiro render de
**todas** as telas.

## P17 — Imagens
4 `<img>` em todo o app, **1** com `loading="lazy"`. Nenhum `srcset`, nenhum `width`/`height`
explícito verificado, sem AVIF/WebP. Irrelevante hoje (o app é quase todo SVG e tipografia); passa a
importar quando fotos de produto entrarem no cardápio — e a CSP já permite `img-src https:` de
qualquer host (**B5** da Fase 2), o que sugere que essa é a intenção.

---

# O que não pude medir

| Item | Por que | Como medir |
|---|---|---|
| Latência real por rota, p50/p95/p99 | Precisa de tráfego de produção | Prometheus já expõe `restaurant_os_http_request_duration_seconds` ([metrics.service.ts:335](restaurant-os/services/api/src/observability/metrics.service.ts)) — o dashboard Grafana existe em [deploy/observability](restaurant-os/deploy/observability). É só consultar |
| Plano de execução real das queries | Exige o banco com volume | `EXPLAIN (ANALYZE, BUFFERS)` nas queries de P3/P5 com dados de produção; e `pg_stat_statements` ordenado por `total_exec_time` |
| Quais dos 30 índices de P4 estão realmente mortos | Precisa de estatísticas acumuladas | `pg_stat_user_indexes.idx_scan` após 2+ semanas de produção |
| LCP/CLS/INP reais por tela | Estimativa minha é analítica, não medida | Lighthouse CI no preview (o `check:web:browser` já roda Chromium — o hook para adicionar métricas existe) ou RUM com `web-vitals` |
| Se P8 já quebra em produção | Depende de latência e concorrência reais | Buscar `P2028` / `Transaction already closed` nos logs; e medir a distribuição de itens por pedido |
| Comportamento sob carga | Nenhum teste de carga no repositório | k6/Artillery no fluxo real: login → abrir mesa → lançar pedido de 10 itens → cozinha → fechar conta, com 20 usuários concorrentes |
| `max_connections` do Postgres da Railway vs. as 50 conexões de P18 | Detalhe do provedor | `SHOW max_connections;` e `SELECT count(*) FROM pg_stat_activity;` no pico |

---

*Próxima fase: `04-escalabilidade.md` — escalabilidade e resiliência.*
