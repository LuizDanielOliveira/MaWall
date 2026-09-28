import { ConflictException, HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockDeliveryIncidentForUpdate } from '../database/transaction-locks';
import {
  ACTIVE_INCIDENT_STATUSES,
  incidentResolutionAllowed,
  incidentSeverity,
  isDeliveryIncidentKind,
  transitionDeliveryIncident,
  type DeliveryIncidentEntryType,
  type DeliveryIncidentEvent,
  type DeliveryIncidentKind,
  type DeliveryIncidentResolution,
  type DeliveryIncidentSource,
  type DeliveryIncidentStatus,
} from './delivery-incident';

/**
 * O UNICO ESCRITOR DAS OCORRENCIAS DA ENTREGA (Entregas V3 4.4/4.5).
 *
 * Tudo aqui roda DENTRO da transacao de quem chama, e sob as travas que ele
 * ja segura. A hierarquia (projeto §6) e: conta -> entrega -> OCORRENCIA ->
 * caixa FOR SHARE -> insumos -> ... -> fio e demais acrescimos. Duas regras que
 * este modulo nao consegue checar sozinho e que cada chamador cumpre:
 *
 *   - abrir uma ocorrencia de PARADA exige a entrega travada (FOR UPDATE):
 *     e essa trava que serializa dois relatos do mesmo tipo, e o segundo ve o
 *     primeiro e vira `REPEATED` em vez de tropecar no indice unico parcial;
 *   - abrir uma de CORRIDA (`COURIER_UNABLE`) exige `lockRunIncidentsWithin`
 *     (trava consultiva por corrida, a primeira da transacao).
 *
 * Nenhum caminho daqui move dinheiro, estoque ou conta. A ocorrencia muda
 * estado OPERACIONAL; o resto e do dono (§2.5). O texto livre (nota,
 * instrucao) vai para a linha e para o fio — nunca para evento de dominio,
 * outbox ou recibo de idempotencia (D10).
 */

export const INCIDENT_ROW_SELECT = {
  id: true,
  tenantId: true,
  branchId: true,
  deliveryId: true,
  runId: true,
  attemptNo: true,
  courierId: true,
  kind: true,
  reasonCode: true,
  note: true,
  requestedAction: true,
  source: true,
  reportedBy: true,
  intentId: true,
  status: true,
  severity: true,
  goodsCustody: true,
  notifiedAt: true,
  seenAt: true,
  seenBy: true,
  instruction: true,
  instructionSeq: true,
  instructionAt: true,
  instructionBy: true,
  instructionFetchedAt: true,
  instructionAckAt: true,
  resolution: true,
  resolutionRef: true,
  routedTo: true,
  resolvedAt: true,
  resolvedBy: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DeliveryIncidentSelect;

export type IncidentRow = Prisma.DeliveryIncidentGetPayload<{
  select: typeof INCIDENT_ROW_SELECT;
}>;

type IncidentTx = Pick<
  Prisma.TransactionClient,
  'deliveryIncident' | 'deliveryIncidentEntry' | '$queryRaw'
>;

type Scope = { tenantId: string; branchId: string };

/** O que o chamador avisa depois do COMMIT (so ids e estado). */
export type IncidentNotice = {
  incidentId: string;
  deliveryId: string | null;
  runId: string | null;
  status: string;
  version: number;
};

export function incidentNotice(row: IncidentRow): IncidentNotice {
  return {
    incidentId: row.id,
    deliveryId: row.deliveryId,
    runId: row.runId,
    status: row.status,
    version: row.version,
  };
}

const ACTIVE = [...ACTIVE_INCIDENT_STATUSES] as string[];

/**
 * A TRAVA DA OCORRENCIA DE NIVEL CORRIDA: consultiva, por corrida, tomada como
 * a PRIMEIRA da transacao do relato. Dois `COURIER_UNABLE` simultaneos da mesma
 * corrida se enfileiram aqui em vez de colidir no indice unico parcial.
 */
export async function lockRunIncidentsWithin(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  scope: Scope & { runId: string },
): Promise<void> {
  const identity = JSON.stringify([
    'delivery-incident-run-v1',
    scope.tenantId,
    scope.branchId,
    scope.runId,
  ]);
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0)) IS NULL AS "locked"`,
  );
}

/** Trava as ocorrencias pedidas em ordem de id e as rele sob a trava. */
export async function lockIncidentsWithin(
  tx: IncidentTx,
  scope: Scope,
  incidentIds: readonly string[],
): Promise<IncidentRow[]> {
  const ids = [...new Set(incidentIds)].sort();
  for (const id of ids) {
    await lockDeliveryIncidentForUpdate(
      tx as Prisma.TransactionClient,
      scope.tenantId,
      scope.branchId,
      id,
    );
  }
  if (ids.length === 0) return [];
  return tx.deliveryIncident.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      id: { in: ids },
    },
    select: INCIDENT_ROW_SELECT,
    orderBy: { id: 'asc' },
  });
}

/**
 * As ocorrencias ATIVAS das paradas pedidas, travadas em ordem de id. E o
 * passo "ocorrencias" do recolhimento, logo depois das entregas (§6).
 */
export async function lockActiveStopIncidentsWithin(
  tx: IncidentTx,
  scope: Scope,
  deliveryIds: readonly string[],
): Promise<IncidentRow[]> {
  if (deliveryIds.length === 0) return [];
  const found = await tx.deliveryIncident.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      deliveryId: { in: [...deliveryIds] },
      status: { in: ACTIVE },
    },
    select: { id: true },
  });
  return lockIncidentsWithin(
    tx,
    scope,
    found.map((row) => row.id),
  );
}

/**
 * O PASSO "OCORRENCIAS" DO RECOLHIMENTO (4.4/4.5): as ativas das paradas e as
 * que ainda dizem que a mercadoria esta com o entregador (`WITH_COURIER` —
 * a volta autorizada e o cancelamento na rua), travadas em ordem de id logo
 * depois das entregas. Sao as unicas que o Recolher escreve.
 */
export async function lockStopIncidentsForCollectWithin(
  tx: IncidentTx,
  scope: Scope,
  deliveryIds: readonly string[],
): Promise<IncidentRow[]> {
  if (deliveryIds.length === 0) return [];
  const [active, custody] = await Promise.all([
    tx.deliveryIncident.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        deliveryId: { in: [...deliveryIds] },
        status: { in: ACTIVE },
      },
      select: { id: true },
    }),
    tx.deliveryIncident.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        deliveryId: { in: [...deliveryIds] },
        goodsCustody: 'WITH_COURIER',
      },
      select: { id: true },
    }),
  ]);
  return lockIncidentsWithin(
    tx,
    scope,
    [...active, ...custody].map((row) => row.id),
  );
}

/**
 * A MERCADORIA MUDA DE MAO — so a custodia, com a versao (a revisao do portal
 * acompanha). O fio nao ganha entrada: o vocabulario do fio e o do contrato, e
 * quem registra a volta da comida e a trilha do Recolher.
 */
export function setIncidentCustodyWithin(
  tx: IncidentTx,
  incident: IncidentRow,
  goodsCustody: 'WITH_COURIER' | 'RETURNED_TO_STORE' | null,
  now: Date,
): Promise<IncidentRow> {
  return bumpIncidentWithin(tx, incident, {
    data: { goodsCustody },
    entry: null,
    now,
  });
}

/**
 * A PENDENCIA DE PAGAMENTO DA PARADA (4.5): a ocorrencia `PAYMENT_NOT_RECEIVED`
 * ou `PAYMENT_PARTIAL` da tentativa, aberta pelo sistema SE ainda nao existe
 * uma ativa — o recolhimento que passa de novo pela mesma parada nao repete o
 * relato. PRE-CONDICAO: a entrega travada.
 */
export async function ensurePaymentIncidentWithin(
  tx: IncidentTx,
  input: Scope & {
    deliveryId: string;
    runId: string | null;
    attemptNo: number;
    courierId: string | null;
    kind: 'PAYMENT_NOT_RECEIVED' | 'PAYMENT_PARTIAL';
    reasonCode?: string | null;
    reportedBy: string;
    data?: Record<string, unknown> | null;
    now: Date;
  },
): Promise<{ incident: IncidentRow; opened: boolean }> {
  const existing = await tx.deliveryIncident.findFirst({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      deliveryId: input.deliveryId,
      attemptNo: input.attemptNo,
      kind: input.kind,
      status: { in: ACTIVE },
    },
    select: INCIDENT_ROW_SELECT,
  });
  if (existing) return { incident: existing, opened: false };
  const opened = await openIncidentWithin(tx, {
    tenantId: input.tenantId,
    branchId: input.branchId,
    deliveryId: input.deliveryId,
    runId: input.runId,
    attemptNo: input.attemptNo,
    courierId: input.courierId,
    kind: input.kind,
    reasonCode: input.reasonCode ?? null,
    source: 'SYSTEM',
    reportedBy: input.reportedBy,
    intentId: null,
    data: input.data ?? null,
    now: input.now,
  });
  return { incident: opened.incident, opened: opened.outcome === 'opened' };
}

/**
 * O CANCELAMENTO DA ENTREGA E AS OCORRENCIAS DELA (4.5, §2.3). Com a entrega
 * travada (conta -> entrega -> OCORRENCIA):
 *
 *   - `incidentId` (a ocorrencia que o operador estava tratando) tem de ser
 *     ativa e DESTA entrega; ela e resolvida com `CANCELLED`;
 *   - as outras ativas que aceitam `CANCELLED` sao resolvidas junto (as de
 *     pagamento ficam: cancelar nao quita divida nem conflito);
 *   - COM A MERCADORIA NA RUA (despachada), alguem carrega a custodia
 *     `WITH_COURIER`: a ocorrencia do operador, a da volta ja autorizada, ou
 *     uma `STORE_CANCELLED_IN_ROUTE` nova, ja resolvida. Enquanto a custodia
 *     existir, o entregador nao fica disponivel (`releaseCourierIfIdle`).
 */
export async function cancelStopIncidentsWithin(
  tx: IncidentTx,
  input: Scope & {
    deliveryId: string;
    runId: string | null;
    attemptNo: number;
    courierId: string | null;
    goodsOut: boolean;
    incidentId: string | null;
    actor: string;
    now: Date;
  },
): Promise<IncidentRow[]> {
  const [active, custody] = await Promise.all([
    tx.deliveryIncident.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        deliveryId: input.deliveryId,
        status: { in: ACTIVE },
      },
      select: { id: true },
    }),
    tx.deliveryIncident.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        deliveryId: input.deliveryId,
        attemptNo: input.attemptNo,
        goodsCustody: 'WITH_COURIER',
      },
      select: { id: true },
    }),
  ]);
  const locked = await lockIncidentsWithin(
    tx,
    input,
    [...active, ...custody].map((row) => row.id),
  );
  const chosen = input.incidentId
    ? locked.find(
        (row) => row.id === input.incidentId && ACTIVE.includes(row.status),
      )
    : undefined;
  if (input.incidentId && !chosen) {
    throw new ConflictException({
      code: 'DELIVERY_INCIDENT_NOT_ACTIVE',
      message:
        'A ocorrência informada não está aberta nesta entrega. Atualize a Central e tente de novo.',
    });
  }
  const changed: IncidentRow[] = [];
  let custodyHolder: IncidentRow | null =
    locked.find((row) => row.goodsCustody === 'WITH_COURIER') ?? null;
  const ordered = chosen
    ? [chosen, ...locked.filter((row) => row.id !== chosen.id)]
    : locked;
  for (const incident of ordered) {
    if (!ACTIVE.includes(incident.status)) continue;
    const kind = incident.kind as DeliveryIncidentKind;
    if (!incidentResolutionAllowed(kind, 'CANCELLED')) {
      if (incident.id === chosen?.id) {
        // A maquina recusa com a mensagem certa (pendencia de pagamento).
        await transitionIncidentWithin(
          tx,
          incident,
          { type: 'RESOLVE', resolution: 'CANCELLED' },
          { actor: input.actor, now: input.now },
        );
      }
      continue;
    }
    const carries = input.goodsOut && custodyHolder === null;
    const resolved = await transitionIncidentWithin(
      tx,
      incident,
      { type: 'RESOLVE', resolution: 'CANCELLED' },
      {
        actor: input.actor,
        now: input.now,
        data: carries ? { goodsCustody: 'WITH_COURIER' } : undefined,
        entryData: carries ? { goodsCustody: 'WITH_COURIER' } : null,
      },
    );
    if (carries) custodyHolder = resolved;
    changed.push(resolved);
  }
  if (input.goodsOut && custodyHolder === null) {
    const opened = await openIncidentWithin(tx, {
      tenantId: input.tenantId,
      branchId: input.branchId,
      deliveryId: input.deliveryId,
      runId: input.runId,
      attemptNo: input.attemptNo,
      courierId: input.courierId,
      kind: 'STORE_CANCELLED_IN_ROUTE',
      source: 'OPERATOR',
      reportedBy: input.actor,
      intentId: null,
      goodsCustody: 'WITH_COURIER',
      data: { detectedBy: 'CANCEL_IN_ROUTE' },
      now: input.now,
    });
    changed.push(
      await transitionIncidentWithin(
        tx,
        opened.incident,
        { type: 'RESOLVE', resolution: 'CANCELLED' },
        {
          actor: input.actor,
          now: input.now,
          entryData: { goodsCustody: 'WITH_COURIER' },
        },
      ),
    );
  }
  return changed;
}

/** Uma entrada do fio, com o proximo `seq` da ocorrencia (ja travada). */
export async function appendIncidentEntryWithin(
  tx: IncidentTx,
  input: Scope & {
    incidentId: string;
    type: DeliveryIncidentEntryType;
    actor: string;
    body?: string | null;
    data?: Record<string, unknown> | null;
    now: Date;
  },
): Promise<void> {
  const last = await tx.deliveryIncidentEntry.findFirst({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      incidentId: input.incidentId,
    },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  });
  await tx.deliveryIncidentEntry.create({
    data: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      incidentId: input.incidentId,
      seq: (last?.seq ?? 0) + 1,
      type: input.type,
      actor: input.actor,
      body: input.body ?? null,
      data: (input.data ?? undefined) as Prisma.InputJsonValue | undefined,
      createdAt: input.now,
    },
  });
}

export type OpenIncidentInput = Scope & {
  /** Nula so na de nivel corrida (`COURIER_UNABLE`). */
  deliveryId: string | null;
  runId: string | null;
  attemptNo: number;
  courierId: string | null;
  kind: DeliveryIncidentKind;
  reasonCode?: string | null;
  note?: string | null;
  requestedAction?: string | null;
  source: DeliveryIncidentSource;
  /** `courier:<id>`, o `sub` do operador ou `system:<processo>`. */
  reportedBy: string;
  intentId: string | null;
  goodsCustody?: 'WITH_COURIER' | null;
  /** So ids (`{ chargeId }` do conflito depois do recolhimento, por exemplo). */
  resolutionRef?: Record<string, string> | null;
  /** So ids e codigos, para a entrada do fio. */
  data?: Record<string, unknown> | null;
  now: Date;
};

export type OpenIncidentOutcome = {
  /**
   * `opened`: linha nova. `already-open`: havia uma ativa do mesmo tipo nesta
   * tentativa, e o relato virou `REPEATED` nela (INC05). `reopened`: o mesmo
   * tipo depois de um `RETRY_NOW` (§2.2). `replayed`: esta intencao ja tinha
   * aberto (ou repetido) esta ocorrencia — nada novo foi escrito.
   */
  outcome: 'opened' | 'already-open' | 'reopened' | 'replayed';
  incident: IncidentRow;
};

/** A ocorrencia ativa do alvo (parada+tentativa+tipo, ou corrida+tipo), travada. */
async function activeIncidentWithin(
  tx: IncidentTx,
  input: OpenIncidentInput,
): Promise<IncidentRow | null> {
  const found = await tx.deliveryIncident.findFirst({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      kind: input.kind,
      status: { in: ACTIVE },
      ...(input.deliveryId !== null
        ? { deliveryId: input.deliveryId, attemptNo: input.attemptNo }
        : { deliveryId: null, runId: input.runId }),
    },
    select: { id: true },
  });
  if (!found) return null;
  const [locked] = await lockIncidentsWithin(tx, input, [found.id]);
  return locked ?? null;
}

/**
 * ABRE UMA OCORRENCIA — ou reconhece que ela ja existe (INC05, §2.4).
 *
 * Tres camadas contra a duplicata: o recibo do kernel (a mesma chave), a
 * INTENCAO unica (`DeliveryIncident_intent_key`: a mesma intencao por outra
 * chave devolve a mesma ocorrencia) e o indice unico PARCIAL por tipo ativo —
 * aqui lido antes de inserir, sob a trava da entrega: um segundo relato do
 * mesmo tipo, com outra intencao, NAO insere; ele acrescenta `REPEATED` e sobe
 * a versao (a revisao do portal acompanha).
 */
export async function openIncidentWithin(
  tx: IncidentTx,
  input: OpenIncidentInput,
): Promise<OpenIncidentOutcome> {
  if (!isDeliveryIncidentKind(input.kind)) {
    throw new TypeError('delivery_incident_kind_invalid');
  }
  if (input.intentId !== null) {
    const same = await tx.deliveryIncident.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        intentId: input.intentId,
      },
      select: INCIDENT_ROW_SELECT,
    });
    if (same) {
      if (
        same.kind !== input.kind ||
        same.deliveryId !== input.deliveryId ||
        same.attemptNo !== input.attemptNo
      ) {
        throw new ConflictException({
          code: 'DELIVERY_INCIDENT_INTENT_REUSED',
          message:
            'Este envio já foi usado para outra ocorrência. Atualize a página e relate de novo.',
        });
      }
      return { outcome: 'replayed', incident: same };
    }
    // A intencao pode ter virado `REPEATED` numa ocorrencia existente: o fio
    // guarda a intencao de cada relato repetido.
    const repeated = await tx.deliveryIncidentEntry.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        type: 'REPEATED',
        data: { path: ['intentId'], equals: input.intentId },
      },
      select: { incidentId: true },
    });
    if (repeated) {
      const incident = await tx.deliveryIncident.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          id: repeated.incidentId,
        },
        select: INCIDENT_ROW_SELECT,
      });
      if (incident) return { outcome: 'replayed', incident };
    }
  }

  const active = await activeIncidentWithin(tx, input);
  if (active) {
    const bumped = await bumpIncidentWithin(tx, active, {
      data: {},
      entry: {
        type: 'REPEATED',
        actor: input.reportedBy,
        body: input.note ?? null,
        data: repeatedData(input),
      },
      now: input.now,
    });
    return { outcome: 'already-open', incident: bumped };
  }

  if (input.source === 'COURIER' && input.deliveryId !== null) {
    const retried = await tx.deliveryIncident.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        deliveryId: input.deliveryId,
        attemptNo: input.attemptNo,
        kind: input.kind,
        status: 'RESOLVED',
      },
      orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, resolution: true },
    });
    if (retried && retried.resolution === 'RETRY_NOW') {
      const [locked] = await lockIncidentsWithin(tx, input, [retried.id]);
      const reopened = transitionDeliveryIncident(
        {
          status: locked.status as DeliveryIncidentStatus,
          kind: locked.kind as DeliveryIncidentKind,
          resolution: locked.resolution as DeliveryIncidentResolution | null,
        },
        { type: 'REOPEN', kind: input.kind },
      );
      if (reopened.ok) {
        const row = await bumpIncidentWithin(tx, locked, {
          data: {
            status: reopened.status,
            resolution: null,
            resolvedAt: null,
            resolvedBy: null,
            // O relato novo e um fato novo para a loja: avisar e ver de novo.
            notifiedAt: null,
            seenAt: null,
            seenBy: null,
          },
          entry: {
            type: reopened.entry,
            actor: input.reportedBy,
            body: input.note ?? null,
            data: repeatedData(input),
          },
          now: input.now,
        });
        return { outcome: 'reopened', incident: row };
      }
    }
  }

  const created = await tx.deliveryIncident.create({
    data: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      deliveryId: input.deliveryId,
      runId: input.runId,
      attemptNo: input.attemptNo,
      courierId: input.courierId,
      kind: input.kind,
      reasonCode: input.reasonCode ?? null,
      note: input.note ?? null,
      requestedAction: input.requestedAction ?? null,
      source: input.source,
      reportedBy: input.reportedBy,
      intentId: input.intentId,
      status: 'OPEN',
      severity: incidentSeverity(input.kind),
      goodsCustody: input.goodsCustody ?? null,
      resolutionRef: input.resolutionRef ?? undefined,
      createdAt: input.now,
    },
    select: INCIDENT_ROW_SELECT,
  });
  await appendIncidentEntryWithin(tx, {
    tenantId: input.tenantId,
    branchId: input.branchId,
    incidentId: created.id,
    type: 'REPORTED',
    actor: input.reportedBy,
    body: input.note ?? null,
    data: {
      ...(input.data ?? {}),
      kind: input.kind,
      source: input.source,
      intentId: input.intentId,
      reasonCode: input.reasonCode ?? null,
      requestedAction: input.requestedAction ?? null,
    },
    now: input.now,
  });
  return { outcome: 'opened', incident: created };
}

function repeatedData(input: OpenIncidentInput): Record<string, unknown> {
  return {
    ...(input.data ?? {}),
    source: input.source,
    intentId: input.intentId,
    reasonCode: input.reasonCode ?? null,
    requestedAction: input.requestedAction ?? null,
  };
}

/**
 * Uma escrita na ocorrencia JA TRAVADA, com CAS pela versao lida e a entrada do
 * fio. `data` e o que muda; a versao sobe sempre que ha entrada (o gatilho da
 * revisao do portal observa `version`).
 */
export async function bumpIncidentWithin(
  tx: IncidentTx,
  incident: IncidentRow,
  change: {
    data: Prisma.DeliveryIncidentUpdateManyMutationInput;
    entry: {
      type: DeliveryIncidentEntryType;
      actor: string;
      body?: string | null;
      data?: Record<string, unknown> | null;
    } | null;
    now: Date;
    /** Falso so no carimbo de leitura da instrucao, fora da revisao. */
    bumpVersion?: boolean;
  },
): Promise<IncidentRow> {
  const bump = change.bumpVersion ?? true;
  const updated = await tx.deliveryIncident.updateMany({
    where: {
      id: incident.id,
      tenantId: incident.tenantId,
      branchId: incident.branchId,
      version: incident.version,
    },
    data: {
      ...change.data,
      ...(bump ? { version: { increment: 1 } } : {}),
    },
  });
  if (updated.count !== 1) {
    throw new ConflictException({
      code: 'DELIVERY_INCIDENT_VERSION_CONFLICT',
      message: 'Esta ocorrência mudou. Atualize e tente de novo.',
    });
  }
  if (change.entry) {
    await appendIncidentEntryWithin(tx, {
      tenantId: incident.tenantId,
      branchId: incident.branchId,
      incidentId: incident.id,
      type: change.entry.type,
      actor: change.entry.actor,
      body: change.entry.body ?? null,
      data: change.entry.data ?? null,
      now: change.now,
    });
  }
  const row = await tx.deliveryIncident.findFirst({
    where: {
      id: incident.id,
      tenantId: incident.tenantId,
      branchId: incident.branchId,
    },
    select: INCIDENT_ROW_SELECT,
  });
  if (!row) {
    throw new ConflictException({
      code: 'DELIVERY_INCIDENT_VERSION_CONFLICT',
      message: 'Esta ocorrência mudou. Atualize e tente de novo.',
    });
  }
  return row;
}

/**
 * UMA TRANSICAO DA MAQUINA DE ESTADOS (§2.2) sobre a ocorrencia travada. O que
 * a maquina recusa vira 409 `DELIVERY_INCIDENT_TRANSITION` antes de qualquer
 * escrita.
 */
export async function transitionIncidentWithin(
  tx: IncidentTx,
  incident: IncidentRow,
  event: DeliveryIncidentEvent,
  change: {
    actor: string;
    now: Date;
    data?: Prisma.DeliveryIncidentUpdateManyMutationInput;
    body?: string | null;
    entryData?: Record<string, unknown> | null;
  },
): Promise<IncidentRow> {
  const transition = transitionDeliveryIncident(
    {
      status: incident.status as DeliveryIncidentStatus,
      kind: incident.kind as DeliveryIncidentKind,
      resolution: incident.resolution as DeliveryIncidentResolution | null,
    },
    event,
  );
  if (!transition.ok) {
    const { status, ...body } = transition.refusal;
    throw new HttpException(body, status);
  }
  const resolving = event.type === 'RESOLVE';
  return bumpIncidentWithin(tx, incident, {
    data: {
      ...(change.data ?? {}),
      status: transition.status,
      ...(resolving
        ? {
            resolution: event.resolution,
            resolvedAt: change.now,
            resolvedBy: change.actor,
          }
        : {}),
    },
    entry: {
      type: transition.entry,
      actor: change.actor,
      body: change.body ?? null,
      data: {
        ...(change.entryData ?? {}),
        ...(resolving ? { resolution: event.resolution } : {}),
      },
    },
    now: change.now,
  });
}

/**
 * ENCERRA SOZINHO o que um fato resolveu (§2.2): a entrega concluida
 * (`DELIVERED`), a conta quitada (`PAYMENT_SETTLED`), o cancelamento
 * (`CANCELLED`). So as ativas desta parada e tentativa cujo tipo ACEITA essa
 * resolucao — "entregue" nunca fecha dinheiro pendente (§2.5). Travadas em
 * ordem de id.
 */
export async function autoResolveStopIncidentsWithin(
  tx: IncidentTx,
  input: Scope & {
    deliveryId: string;
    attemptNo: number | null;
    resolution: Extract<
      DeliveryIncidentResolution,
      'DELIVERED' | 'PAYMENT_SETTLED' | 'CANCELLED'
    >;
    actor: string;
    now: Date;
    kinds?: readonly DeliveryIncidentKind[];
  },
): Promise<IncidentRow[]> {
  const found = await tx.deliveryIncident.findMany({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      deliveryId: input.deliveryId,
      status: { in: ACTIVE },
      ...(input.attemptNo === null ? {} : { attemptNo: input.attemptNo }),
      ...(input.kinds ? { kind: { in: [...input.kinds] } } : {}),
    },
    select: { id: true, kind: true },
  });
  const eligible = found.filter(
    (row) =>
      isDeliveryIncidentKind(row.kind) &&
      incidentResolutionAllowed(row.kind, input.resolution),
  );
  const locked = await lockIncidentsWithin(
    tx,
    input,
    eligible.map((row) => row.id),
  );
  const resolved: IncidentRow[] = [];
  for (const incident of locked) {
    if (!ACTIVE.includes(incident.status)) continue;
    resolved.push(
      await transitionIncidentWithin(
        tx,
        incident,
        { type: 'RESOLVE', resolution: input.resolution },
        { actor: input.actor, now: input.now },
      ),
    );
  }
  return resolved;
}
