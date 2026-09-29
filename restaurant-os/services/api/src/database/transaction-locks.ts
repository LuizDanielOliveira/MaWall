import { Prisma } from '@prisma/client';

type LockedRow = { id: string };

/**
 * Row locks for the small set of aggregates whose transitions must be
 * serialized. Keeping the SQL here makes the locking policy explicit and
 * prevents each service from inventing a subtly different query.
 */
export async function lockRestaurantTableForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  tableId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "RestaurantTable"
    WHERE "id" = ${tableId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

export async function lockBillForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  billId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "Bill"
    WHERE "id" = ${billId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * Trava pontual da entrega. Em fluxos financeiros que tambem tocam a conta, a
 * ordem global continua Bill -> Delivery; este helper nao define nem inverte
 * essa hierarquia.
 */
export async function lockDeliveryForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  deliveryId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "DeliveryOrder"
    WHERE "id" = ${deliveryId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * Trava da ocorrencia da entrega (Entregas V3 4.4). Na hierarquia ela vem
 * DEPOIS da conta e da entrega (conta -> entrega -> ocorrencia): nenhum caminho
 * segura uma ocorrencia e depois pede a entrega ou a conta. Quem trava varias
 * trava em ordem de id.
 */
export async function lockDeliveryIncidentForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  incidentId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "DeliveryIncident"
    WHERE "id" = ${incidentId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * Trava a CORRIDA. Dois caminhos chegaram a ela em paralelo, com a mesma
 * consulta, e as duas regras valem:
 *
 * - Replanejamento e recolhimento (Entregas V3 5.3/5.5): as paradas (por id)
 *   antes da corrida, nunca o contrario.
 * - Correcao da contagem do recibo (Entregas V3 6.5): trava so a corrida
 *   (versao e `receiptSeq`) e acrescenta uma revisao, sem tocar conta,
 *   entrega, caixa nem insumo.
 *
 * Na hierarquia global a corrida vem DEPOIS de conta -> entrega -> caixa ->
 * insumos (o recolhimento e o fechamento pelo caminho unitario so escrevem
 * nela no fim, com o resto ja travado); quem trava so ela nunca espera por
 * nada que outro caminho segure antes dela, entao nao ha ciclo. Duas escritas
 * concorrentes na mesma corrida se enfileiram aqui, e a segunda rele a versao
 * nova.
 */
export async function lockDeliveryRunForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  runId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "DeliveryRun"
    WHERE "id" = ${runId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * AS ENTREGAS DE UMA SAIDA, EM ORDEM DE ID (Entregas V3 8.7). Quem trava
 * varias entregas trava todas de uma vez, em ordem de id, ANTES de qualquer
 * outra linha desta hierarquia: e o que o Recolher (conta -> entregas por id)
 * e o replanejamento ja fazem, e o que o despacho manual e a aplicacao do
 * plano da Sinapse passam a fazer. Duas saidas com paradas em comum se
 * enfileiram na primeira parada comum, e nunca em cruz.
 *
 * Devolve os ids que existem na filial (os outros ficam de fora da resposta,
 * e quem chama decide o que isso quer dizer).
 */
export async function lockDeliveriesInIdOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  deliveryIds: readonly string[],
): Promise<Set<string>> {
  const locked = new Set<string>();
  for (const id of [...new Set(deliveryIds)].sort()) {
    const row = await lockDeliveryForUpdate(tx, tenantId, branchId, id);
    if (row) locked.add(row.id);
  }
  return locked;
}

/**
 * A TRAVA DO ENTREGADOR (Entregas V3 8.7). Na hierarquia ela vem DEPOIS das
 * entregas (por id) e da corrida anterior: conta -> entregas -> corrida ->
 * entregador. E a ordem do Recolher (que libera a pessoa no fim) e a do
 * despacho (que marca ON_ROUTE no fim). Quem segura o entregador nao pede
 * mais nenhuma entrega na mesma transacao.
 *
 * A trava exclusiva e de quem monta uma saida (despacho manual e aplicacao do
 * plano): e sob ela que a composicao e a presenca sao conferidas.
 *
 * `FOR NO KEY UPDATE`, e nao `FOR UPDATE`: ela exclui outra saida do mesmo
 * entregador e a `FOR SHARE` da atribuicao, mas NAO a `KEY SHARE` que o
 * Postgres toma nas chaves estrangeiras — inserir uma corrida ou gravar
 * `courierId` numa entrega. Com `FOR UPDATE`, uma saida que ja inseriu a
 * corrida dela (KEY SHARE no entregador) e depois espera uma entrega travada
 * por outra saida se cruzaria com essa outra saida pedindo o entregador. E a
 * mesma forca da escrita de status que o despacho sempre fez (`UPDATE` sem
 * mexer na chave).
 */
export async function lockCourierForNoKeyUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  courierId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "Courier"
    WHERE "id" = ${courierId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR NO KEY UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * `FOR SHARE` e da atribuicao manual: duas atribuicoes ao mesmo entregador
 * nao se esperam, mas nenhuma delas passa enquanto uma saida dele esta sendo
 * montada (`lockCourierForNoKeyUpdate`) — a composicao que a saida confere
 * sob a trava e a que vale.
 */
export async function lockCourierForShare(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  courierId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "Courier"
    WHERE "id" = ${courierId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR SHARE
  `);

  return rows[0] ?? null;
}

export async function lockCashRegisterForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  cashRegisterId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "CashRegister"
    WHERE "id" = ${cashRegisterId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * O saldo de um ingrediente e lido, somado em memoria e reescrito por VALOR
 * ABSOLUTO nos caminhos manuais (entrada, saida, ajuste, perda) e no
 * recebimento de compra. Sem esta trava duas transacoes leem o mesmo saldo e a
 * segunda escrita apaga a primeira: os DOIS movimentos ficam no razao (o unique
 * de StockMovement garante que nao ha duplicata) e so o saldo mente. Trava a
 * LINHA do ingrediente — nunca a tabela, nunca a filial.
 */
export async function lockIngredientForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  ingredientId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "Ingredient"
    WHERE "id" = ${ingredientId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * A payment takes a share lock on the currently open register. Closing the
 * register requires an update lock, so it cannot race past a payment
 * that is about to link itself to that register.
 */
export async function lockOpenCashRegisterForPayment(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "CashRegister"
    WHERE "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
      AND "status" = 'OPEN'::"CashRegisterStatus"
    ORDER BY "openedAt" DESC NULLS LAST, "createdAt" DESC
    LIMIT 1
    FOR SHARE
  `);

  return rows[0] ?? null;
}

/**
 * O turno e o agregador ACIMA do caixa: fecha-lo transiciona a linha e congela
 * o periodo que os relatorios somam. Ate 02/09/2026 o fechamento lia o status
 * fora da transacao e gravava com um `update` cru — dois fechamentos
 * simultaneos passavam os dois pela guarda, gravavam os dois e o ultimo
 * sobrescrevia `closedBy`/`closedAt`, deixando DUAS linhas de auditoria
 * `shift.closed` para um turno so. A trava aqui e a metade do conserto; a
 * outra e o `updateMany` com `status: OPEN` no WHERE (compare-and-set).
 */
export async function lockShiftForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  shiftId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "Shift"
    WHERE "id" = ${shiftId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}
