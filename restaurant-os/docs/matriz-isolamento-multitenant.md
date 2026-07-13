# Matriz de isolamento multitenant

Status: Onda 2 — contrato automatizado e fechamento P0  
Data da auditoria: 13/07/2026

## Decisão de arquitetura

O limite de segurança atual usa duas camadas complementares:

1. escopo explícito `tenantId`/`branchId` nas consultas de entrada dos serviços;
2. chaves estrangeiras compostas e validadas nos relacionamentos de maior impacto.

RLS não foi ativada nesta onda. A API ainda não instala um contexto confiável de
tenant com `SET LOCAL` em toda transação, inclusive workers, projeções, jobs e
superadmin. Ativar políticas antes dessa fundação produziria uma fronteira
incompleta: algumas rotas poderiam falhar abertas por conexão ou depender de um
estado residual do pool.

O contrato executável está em
`services/api/prisma/tenant-isolation.contract.json`. Ele é a fonte de verdade
para classificação dos modelos, relações críticas e constraints que devem estar
validadas.

## Inventário do schema

| Classe | Quantidade | Regra obrigatória |
|---|---:|---|
| Global | 3 | Não declara `tenantId` ou `branchId` |
| Tenant | 3 | `tenantId` obrigatório; sem `branchId` |
| Filial obrigatória | 49 | `tenantId` e `branchId` obrigatórios + índice composto |
| Filial opcional | 11 | `tenantId` obrigatório, `branchId` opcional + índice composto |
| Escopo herdado | 12 | O proprietário direto determina o escopo; dívida explicitada |
| **Total** | **78** | Todo modelo deve pertencer exatamente a uma classe |

### Modelos globais

`Tenant`, `Permission`, `ProjectionCheckpoint`.

### Modelos tenant-scoped

`Branch`, `Role`, `UserRole`.

`UserRole` passou a carregar `tenantId`. As relações para `User` e `Role` usam
`[tenantId, userId]` e `[tenantId, roleId]`; portanto, uma atribuição de cargo
entre tenants agora é impossível no banco, mesmo diante de erro no serviço.

### Modelos branch-scoped obrigatórios

`OperationalMetricSnapshot`, `BranchSettings`, `FloorMap`, `FloorArea`,
`FloorObject`, `RestaurantTable`, `TableStatusHistory`, `TableSession`,
`TableSessionEvent`, `Customer`, `CustomerNote`, `Reservation`,
`WaitlistEntry`, `Courier`, `DeliveryOrder`, `Category`, `KitchenStation`,
`Product`, `ModifierGroup`, `Modifier`, `MenuVersion`, `Order`, `OrderItem`,
`OrderItemModifier`, `KitchenTicket`, `Bill`, `BillItem`, `BillSplit`,
`ExternalPaymentRecord`, `CashRegister`, `CashMethodReconciliation`,
`CashMovement`, `Shift`, `Ingredient`, `Recipe`, `RecipeItem`,
`StockMovement`, `Supplier`, `PurchaseOrder`, `WasteRecord`, `AiInsight`,
`AiRecommendation`, `AiActionExecution`, `AiForecast`, `AiPromptLog`,
`AiDecisionLog`, `AiFeedback`, `OperationalAlert`, `Notification`.

### Modelos com filial opcional

`User`, `AuditLog`, `EventStoreEntry`, `OrderStateView`, `OrderItemStateView`,
`BillStateView`, `TableSessionStateView`, `CashRegisterStateView`,
`OperationalDeadline`, `OutboxEvent`, `IdempotencyKey`.

Esse grupo representa usuários corporativos sem filial fixa e artefatos que
podem ter escopo apenas de tenant. O gate exige que o índice comece por
`[tenantId, branchId]`, inclusive quando a filial for nula.

### Modelos com escopo herdado

`RolePermission`, `RefreshToken`, `MultiFactorCredential`, `MfaEnrollment`,
`MfaRecoveryCode`, `MfaLoginChallenge`, `ProductComponent`,
`ProductModifierGroup`, `MenuVersionProduct`, `KitchenTicketItem`,
`BillSplitItem`, `PurchaseOrderItem`.

Eles não carregam o escopo diretamente. Isso é aceitável apenas enquanto a
relação de proprietário for globalmente inequívoca. As tabelas de junção que
conectam dois proprietários continuam registradas como dívida porque duas FKs
válidas isoladamente não provam que ambos pertencem ao mesmo tenant.

## Relações P0 protegidas

### Privilégios e configuração

| Filho | Pai | Prova de escopo |
|---|---|---|
| `BranchSettings` | `Branch` | `(tenantId, branchId) -> (tenantId, id)` |
| `UserRole` | `User` | `(tenantId, userId) -> (tenantId, id)` |
| `UserRole` | `Role` | `(tenantId, roleId) -> (tenantId, id)` |

### Salão, pedidos e produção

| Filho | Pai | Prova de escopo |
|---|---|---|
| `RestaurantTable` | `Branch` | tenant + filial |
| `TableSession` | `RestaurantTable` | tenant + filial + id |
| `KitchenStation` | `Branch` | tenant + filial |
| `Product` | `Branch` | tenant + filial |
| `Order` | `Branch` | tenant + filial |
| `Order` | `TableSession` | tenant + filial + id |
| `OrderItem` | `Order` | tenant + filial + id |
| `OrderItem` | `Product` | tenant + filial + id |
| `KitchenTicket` | `Branch` | tenant + filial |
| `KitchenTicket` | `Order` | tenant + filial + id |
| `KitchenTicket` | `KitchenStation` | tenant + filial + id |

A FK direta de `Order` para `Branch` é importante para pedidos delivery/takeout,
que podem não possuir `TableSession` e, antes desta onda, não tinham uma âncora
de filial no banco.

### Conta e caixa

| Filho | Pai | Prova de escopo |
|---|---|---|
| `Bill` | `Branch` | tenant + filial |
| `Bill` | `TableSession` | tenant + filial + id |
| `Bill` | `Order` | tenant + filial + id |
| `BillItem` | `Bill` | tenant + filial + id |
| `BillSplit` | `Bill` | tenant + filial + id |
| `CashRegister` | `Branch` | tenant + filial |
| `ExternalPaymentRecord` | `Bill` | tenant + filial + id |
| `ExternalPaymentRecord` | `CashRegister` | tenant + filial + id |
| `CashMovement` | `CashRegister` | tenant + filial + id |
| `CashMethodReconciliation` | `CashRegister` | tenant + filial + id |

### IA executável

| Filho | Pai | Prova de escopo |
|---|---|---|
| `AiRecommendation` | `Branch` | tenant + filial |
| `AiActionExecution` | `Branch` | tenant + filial |
| `AiActionExecution` | `AiRecommendation` | tenant + filial + id |

## Auditoria das consultas críticas

O padrão predominante nos serviços de mesa, sessão, pedido, conta e caixa é:

1. derivar tenant e filial do JWT;
2. buscar o agregado com `findFirst({ where: { id, tenantId, branchId } })`;
3. validar estado e permissão;
4. fazer a mutação pelo id global dentro do mesmo fluxo ou transação.

Esse padrão evita enumeração cross-tenant na borda. A mutação posterior apenas
por `id` não é, isoladamente, uma prova de tenant, mas o UUID é globalmente único
e o agregado foi previamente autorizado. As novas FKs compostas protegem as
associações caso uma futura alteração deixe de repetir o filtro.

Hotspots encontrados e não mascarados:

- `CashRegistersService.recomputeClosedRegister` relê e atualiza por id; hoje é
  método privado chamado após uma operação já escopada. Deve receber
  `tenantId/branchId` explicitamente na próxima refatoração.
- `DocumentsService.userName` resolve usuário somente por id. Não altera dados,
  mas pode misturar nome em documento se um campo de autoria for contaminado.
- atualizações de usuário e cargo fazem uma leitura tenant-scoped antes do
  `update({ where: { id } })`; devem migrar gradualmente para candidate keys
  compostas para reduzir dependência de ordem de chamadas.
- jobs, projeções e monitores não possuem contexto HTTP; cada consulta deve
  continuar carregando escopo no payload/evento até existir contexto transacional
  confiável.

## Estratégia segura da migration

A migration `20260713203000_tenant_isolation_wave2` segue esta ordem:

1. recusa `UserRole` legado que conecte tenants diferentes;
2. adiciona e preenche `UserRole.tenantId` a partir do usuário;
3. cria candidate keys compostas;
4. executa preflight legível de todas as relações P0;
5. adiciona novas FKs com `NOT VALID`, protegendo imediatamente novas escritas;
6. executa `VALIDATE CONSTRAINT` após o preflight;
7. valida também as constraints P0 da Onda 1 que ainda estavam pendentes.

Se houver drift legado, o deploy falha antes da validação com o nome da relação
contaminada. Não há correção automática nem reassociação silenciosa de dados.
Toda a migration está em uma transação e usa `lock_timeout` de cinco segundos:
ela aborta e reverte integralmente em vez de aguardar indefinidamente por lock.
Em uma base já volumosa, os candidate indexes devem ser promovidos primeiro com
uma estratégia online/concurrente específica do ambiente.

## Gate automático

`pnpm check:tenant-isolation` falha quando:

- um modelo novo não foi classificado;
- um modelo aparece em mais de uma classe;
- tenant/filial obrigatórios estão ausentes ou com nulabilidade incorreta;
- um modelo branch-scoped não tem índice composto;
- uma relação P0 voltar a usar somente id;
- o pai não possuir candidate key compatível;
- a migration não adicionar e validar uma constraint contratada.

A suíte de integração consulta `pg_constraint.convalidated` no PostgreSQL real e
prova que o banco rejeita atribuição cross-tenant de cargo e pedido ligado a uma
filial de outro tenant.

## Dívida deliberada

| Área | Risco | Próxima ação segura |
|---|---|---|
| `User.branch` opcional | Filial de tenant divergente ainda depende da aplicação | FK composta com `ON DELETE SET NULL (branchId)` testada na versão alvo do PostgreSQL |
| Delivery opcional | `courierId` e `orderId` usam `SET NULL` simples | Backfill + FK composta com ação direcionada apenas ao id opcional |
| Tabelas de junção herdadas | Dois pais podem pertencer a escopos diferentes | Adicionar tenant/filial em ondas por domínio, com preflight |
| CRM, catálogo e estoque secundário | Relações internas ainda são id-only | Priorizar por dados reais de drift e impacto |
| Consultas id-only pós-autorização | Dependem da leitura escopada anterior | Usar selectors compostos e helpers de repositório |

## Critérios para adotar RLS

RLS só deve entrar quando todos os itens abaixo estiverem comprovados:

- toda unidade de trabalho abre transação e executa `SET LOCAL app.tenant_id`;
- a ausência de contexto resulta em zero linhas/falha fechada;
- conexões devolvidas ao pool não carregam tenant residual;
- workers, projeções, scripts e migrations têm política explícita;
- superadmin usa fluxo separado, auditado e com step-up;
- testes alternam tenants na mesma conexão para provar ausência de vazamento;
- existe plano de rollout canário e escape operacional documentado.

Até lá, constraints compostas validadas são a barreira de banco mensurável e
compatível com os fluxos existentes.
