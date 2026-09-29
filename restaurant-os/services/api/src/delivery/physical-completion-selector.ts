import { AlertSeverity, Prisma } from '@prisma/client';
import { DELIVERY_PHYSICAL_EFFECT_PENDING } from '../operational-alerts/alert.constants';
import type { AlertInput } from '../operational-alerts/operational-alerts.service';

/**
 * QUAIS ENTREGAS JA ACONTECERAM E AINDA NAO CONCLUIRAM POR DENTRO (V3).
 *
 * Um predicado so, sem DI, lido por tres consumidores que nao podem discordar
 * entre si: o detector do motor de alertas (`checkDeliveryPhysicalEffectsPending`),
 * o recolhimento (que recupera a parada legada na mesma transacao) e o reparo
 * de legado (`physical-completion-repair.runner.ts`). Se cada um tivesse a
 * propria versao, o alerta acenderia para uma entrega que o reparo diz estar
 * em dia — e o operador nao teria como saber quem mente.
 *
 * "PENDENTE" E DERIVADO DAS COLUNAS, sem tabela nova: o fato fisico e a
 * conclusao nascem no MESMO commit desde a V3, entao so sobra pendente o que
 * (a) nasceu antes da V3 — o toque que so marcava `DELIVERED` — ou (b) teve a
 * baixa de estoque recusada pela regra depois do fato aceito. As duas formas
 * aparecem aqui da mesma maneira:
 *
 *   - a entrega e `DELIVERED`, com hora fisica e com EVIDENCIA do fato (o
 *     relato do entregador ou a baixa do operador);
 *   - o pedido e da loja publica, de entrega, e nao foi cancelado — a unica
 *     origem em que a corrida e dona da conclusao (`pass-release-policy.ts`);
 *   - e ALGO ficou para tras: comanda ou item ainda PRONTO, item entregue com
 *     a baixa `ON_ITEM_DELIVERED` devida e nao feita, ou o pedido que ja
 *     poderia ter sido recontado como entregue e nao foi.
 *
 * O timing de cada item e o CONGELADO no envio (`stockTimingSnapshot`); item
 * antigo sem snapshot cai para a configuracao da filial, e filial sem
 * configuracao para o padrao do schema (`ON_ITEM_DELIVERED`) — a mesma cadeia
 * de `consumeOrderItemsAtTiming`.
 *
 * Toda consulta carrega `tenantId` e `branchId` LITERAIS no WHERE.
 */
export type PhysicalEvidence = 'COURIER_REPORT' | 'SETTLEMENT';

export type PendingPhysicalEffect = {
  deliveryId: string;
  orderId: string;
  runId: string | null;
  code: string;
  deliveredAt: Date;
  evidence: PhysicalEvidence;
  orderStatus: string;
  readyTickets: number;
  readyItems: number;
  dueUnconsumedItems: number;
};

type Db = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

type Row = {
  deliveryId: string;
  orderId: string;
  runId: string | null;
  code: string;
  deliveredAt: Date;
  courierReportedDeliveredAt: Date | null;
  orderStatus: string;
  readyTickets: number;
  readyItems: number;
  dueUnconsumedItems: number;
  orderConcludable: number;
};

/** Teto duro de linhas por leitura: a lista existe para ser agida. */
export const PHYSICAL_PENDING_MAX_ROWS = 500;

export async function findPendingPhysicalEffects(
  db: Db,
  scope: { tenantId: string; branchId: string },
  options: {
    /** So entregas com hora fisica ATE este instante (carencia). */
    deliveredBefore?: Date;
    /** So entregas com hora fisica A PARTIR deste instante (janela). */
    deliveredAfter?: Date;
    /** Restringe a estas entregas (o recolhimento pergunta pelas suas). */
    deliveryIds?: readonly string[];
    /**
     * Deixa de fora a entrega que JA tem alerta de pendencia ativo. E o que a
     * varredura pede para "recentes": sem isto, o teto se enchia com as
     * pendencias permanentes mais velhas (ja alertadas) e uma pendencia nova
     * nunca acendia. As alertadas continuam reconferidas pelo id.
     */
    excludeAlerted?: boolean;
    limit: number;
  },
): Promise<PendingPhysicalEffect[]> {
  if (options.deliveryIds && options.deliveryIds.length === 0) return [];
  const limit = Math.max(1, Math.min(options.limit, PHYSICAL_PENDING_MAX_ROWS));
  const { tenantId, branchId } = scope;
  const before = options.deliveredBefore
    ? Prisma.sql`AND d."deliveredAt" <= ${options.deliveredBefore}`
    : Prisma.empty;
  const after = options.deliveredAfter
    ? Prisma.sql`AND d."deliveredAt" >= ${options.deliveredAfter}`
    : Prisma.empty;
  const only = options.deliveryIds
    ? Prisma.sql`AND d."id" IN (${Prisma.join([...options.deliveryIds])})`
    : Prisma.empty;
  const notAlerted = options.excludeAlerted
    ? Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM "OperationalAlert" a
        WHERE a."tenantId" = ${tenantId}
          AND a."branchId" = ${branchId}
          AND a."type" = ${DELIVERY_PHYSICAL_EFFECT_PENDING}
          AND a."entity" = 'DeliveryOrder'
          AND a."entityId" = d."id"
          AND a."status" IN ('OPEN', 'ACKNOWLEDGED')
      )`
    : Prisma.empty;

  /*
   * SEM `OR` NO TEXTO, DE PROPOSITO. O guard de tenant so aceita SQL cru sob
   * TenantScope quando consegue provar `"tenantId" = <escopo>` — e recusa
   * qualquer `OR`/`UNION`, que poderiam abrir um ramo sem tenant. O
   * recolhimento roda esta consulta dentro de uma requisicao autenticada, entao
   * a disjuncao da pendencia vira SOMA de indicadores e a da evidencia vira
   * `COALESCE`.
   */
  const rows = await db.$queryRaw<Row[]>(Prisma.sql`
    SELECT candidate.*
    FROM (
      SELECT
        d."id" AS "deliveryId",
        d."orderId" AS "orderId",
        d."runId" AS "runId",
        d."code" AS "code",
        d."deliveredAt" AS "deliveredAt",
        d."courierReportedDeliveredAt" AS "courierReportedDeliveredAt",
        o."status"::text AS "orderStatus",
        (
          SELECT count(*)::int FROM "KitchenTicket" kt
          WHERE kt."tenantId" = ${tenantId}
            AND kt."branchId" = ${branchId}
            AND kt."orderId" = o."id"
            AND kt."status" = 'READY'
        ) AS "readyTickets",
        (
          SELECT count(*)::int FROM "OrderItem" oi
          WHERE oi."tenantId" = ${tenantId}
            AND oi."branchId" = ${branchId}
            AND oi."orderId" = o."id"
            AND oi."status" = 'READY'
        ) AS "readyItems",
        (
          SELECT count(*)::int FROM "OrderItem" oi
          WHERE oi."tenantId" = ${tenantId}
            AND oi."branchId" = ${branchId}
            AND oi."orderId" = o."id"
            AND oi."status" = 'DELIVERED'
            AND oi."stockConsumedAt" IS NULL
            AND COALESCE(oi."stockTimingSnapshot", bs."stockConsumptionTiming", 'ON_ITEM_DELIVERED') = 'ON_ITEM_DELIVERED'
        ) AS "dueUnconsumedItems",
        CASE
          WHEN o."status" <> 'DELIVERED'
           AND EXISTS (
             SELECT 1 FROM "OrderItem" oi
             WHERE oi."tenantId" = ${tenantId}
               AND oi."branchId" = ${branchId}
               AND oi."orderId" = o."id"
               AND oi."status" <> 'CANCELLED'
           )
           AND NOT EXISTS (
             SELECT 1 FROM "OrderItem" oi
             WHERE oi."tenantId" = ${tenantId}
               AND oi."branchId" = ${branchId}
               AND oi."orderId" = o."id"
               AND oi."status" NOT IN ('DELIVERED', 'CANCELLED')
           )
          THEN 1
          ELSE 0
        END AS "orderConcludable"
      FROM "DeliveryOrder" d
      JOIN "Order" o
        ON o."id" = d."orderId"
       AND o."tenantId" = ${tenantId}
       AND o."branchId" = ${branchId}
      LEFT JOIN "BranchSettings" bs
        ON bs."tenantId" = ${tenantId}
       AND bs."branchId" = ${branchId}
      WHERE d."tenantId" = ${tenantId}
        AND d."branchId" = ${branchId}
        AND d."status" = 'DELIVERED'
        AND d."deliveredAt" IS NOT NULL
        AND COALESCE(d."courierReportedDeliveredAt", d."settledAt") IS NOT NULL
        AND o."origin" = 'PUBLIC_LINK'
        AND o."channel" = 'DELIVERY'
        AND o."status" <> 'CANCELLED'
        ${before}
        ${after}
        ${only}
        ${notAlerted}
    ) AS candidate
    WHERE candidate."readyTickets"
        + candidate."readyItems"
        + candidate."dueUnconsumedItems"
        + candidate."orderConcludable" > 0
    ORDER BY candidate."deliveredAt" ASC, candidate."deliveryId" ASC
    LIMIT ${limit}
  `);

  return rows.map((row) => ({
    deliveryId: row.deliveryId,
    orderId: row.orderId,
    runId: row.runId,
    code: row.code,
    deliveredAt: row.deliveredAt,
    evidence:
      row.courierReportedDeliveredAt !== null ? 'COURIER_REPORT' : 'SETTLEMENT',
    orderStatus: row.orderStatus,
    readyTickets: Number(row.readyTickets),
    readyItems: Number(row.readyItems),
    dueUnconsumedItems: Number(row.dueUnconsumedItems),
  }));
}

/**
 * A CRIACAO DO ALERTA DE PENDENCIA E SERIALIZADA POR ENTREGA (27/09/2026).
 *
 * Dois escritores criam o mesmo alerta: o nucleo, na transacao do fato, e a
 * varredura do motor. Os dois leem "nenhum ativo" e inserem; o indice parcial
 * de alertas ativos (`OperationalAlert_active_entity_key`) deixa um passar e
 * o outro toma violacao de unicidade — e `createOrUpdate`, dentro da
 * transacao de quem chamou, relanca (o Postgres ja abortou a transacao; sem
 * savepoint nao ha como reler). Quando o perdedor era o nucleo, o "Entreguei",
 * a baixa ou o Recolher inteiro era desfeito por causa de um ALERTA.
 *
 * A saida, sem savepoint e sem afrouxar `createOrUpdate` para os outros
 * chamadores: os dois escritores tomam esta trava de transacao, pela entrega,
 * logo antes de `createOrUpdate`. Quem chega depois espera o commit de quem
 * chegou antes e, sob READ COMMITTED, a leitura seguinte ja ve o alerta
 * commitado e o atualiza em vez de inserir.
 *
 * ONDE ELA MORA NA ORDEM DAS TRAVAS: na fase append-only, depois de TODAS as
 * travas de linha. No nucleo ela vem depois de conta -> entrega -> insumos ->
 * comandas -> itens -> pedido (e do evento). Na varredura ela e a PRIMEIRA
 * coisa da transacao de efeito, antes da lease do job e da cerca da filial —
 * a varredura nao segura linha nenhuma quando a pede. E nenhum dos dois espera
 * por outra coisa que o outro segure: quem espera por ela e ou o nucleo de
 * OUTRA transacao sobre a mesma entrega (impossivel: a trava da entrega ja os
 * serializou antes) ou a varredura, que nao segura nada que o nucleo queira.
 */
export async function lockPhysicalPendingAlert(
  db: Db,
  scope: { tenantId: string; branchId: string },
  deliveryId: string,
): Promise<void> {
  const identity = `delivery-physical-effect-pending:${scope.tenantId}:${scope.branchId}:${deliveryId}`;
  await db.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0)) IS NULL AS "locked"`,
  );
}

/**
 * O ALERTA DA PENDENCIA, com UM texto so para quem o escreve (o nucleo, na
 * transacao do fato, com a falta de insumo no `metadata`) e para quem o
 * mantem (o detector do motor, a cada varredura). Titulo e mensagem iguais
 * fazem `createOrUpdate` reconhecer o alerta ativo e nao reescreve-lo a cada
 * minuto. Sem dado pessoal: codigo da entrega e ids.
 */
export function physicalPendingAlertInput(
  scope: { tenantId: string; branchId: string },
  delivery: { deliveryId: string; orderId: string | null; code: string },
  metadata: Record<string, unknown> = {},
): AlertInput {
  return {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    type: DELIVERY_PHYSICAL_EFFECT_PENDING,
    severity: AlertSeverity.CRITICAL,
    title: 'Entrega concluida com efeito pendente',
    message:
      `A entrega ${delivery.code} ja foi entregue ao cliente, mas a conclusao ` +
      'do pedido ou a baixa de estoque ficou pendente. Confira o saldo dos ' +
      'insumos, registre a entrada que faltar e reaplique os efeitos da ' +
      'entrega em Rotas & Entregas.',
    entity: 'DeliveryOrder',
    entityId: delivery.deliveryId,
    metadata: {
      deliveryId: delivery.deliveryId,
      orderId: delivery.orderId,
      deliveryCode: delivery.code,
      ...metadata,
    },
  };
}
