import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import {
  effectiveCourierCapacity,
  stopUnits,
} from '../core-ai/arrival/arrival-capacity';
import {
  SINAPSE_ARRIVAL_MODE_ENV,
  loadArrivalMode,
} from '../core-ai/arrival/arrival-mode';
import {
  SINAPSE_ALREADY_APPLIED,
  SINAPSE_APPLY_CONFLICT,
  SINAPSE_ARRIVAL_DECISION_TYPE,
  SINAPSE_MODE_NOT_ASSIST,
  SINAPSE_PLAN_MISMATCH,
  applyConflicts,
  approvalMismatch,
  planApplicationDigest,
  readApprovedRun,
  withApplication,
  type ApprovedRun,
  type LockedStopFacts,
} from '../core-ai/arrival/arrival-plan-application';
import type { DecisionRecord } from '../core-ai/arrival/decision-log';
import { PLAN_TTL_SEC } from '../core-ai/routing/run-planner';
import { PrismaService } from '../database/prisma.service';
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { readActiveRun } from './delivery-run-state-reader';
import {
  DeliveryService,
  buildDispatchWrites,
  type DispatchStop,
  type MeasuredRunLegs,
} from './delivery.service';

/**
 * APLICAR A SUGESTAO DA SINAPSE: "DESPACHAR ESTA CORRIDA" (Entregas V3 8.7,
 * V3-AI07/AI08; PD1 a PD5).
 *
 * Um gesto do operador, no modo ASSIST, sobre uma decisao que ele viu. A
 * Sinapse nunca despacha sozinha e nunca autoriza saida por previsao (8.1):
 * so a sugestao DEPART_NOW gravada como `applicable` (prontidao OBSERVADA,
 * entregador PRESENTE, plano na validade) chega aqui, e mesmo ela e conferida
 * de novo contra os fatos, sob trava.
 *
 * O MESMO COMANDO CANONICO DO DESPACHO. Nada de segunda saida paralela: as
 * paradas PENDING sao atribuidas por `assignWithin` e a corrida sai por
 * `dispatchRunWithin` — os nucleos que o despacho manual usa — com a ordem
 * APROVADA (nunca o otimizador), as pernas medidas para exatamente essa ordem
 * e a decisao gravada na corrida (`planSource = SINAPSE`).
 *
 * TRES FASES:
 *   A. sem transacao nem trava: o modo e a decisao (aprovada, na validade,
 *      igual ao pedido), e as pernas medidas pelo roteirizador de sempre
 *      (Directions, linha reta rotulada quando ele falha). Uma repeticao da
 *      mesma chave com recibo pronto pula esta fase inteira;
 *   B. a transacao do kernel: trava consultiva por filial (a mesma da resposta
 *      a sugestao), entregas por id e o entregador; a conferencia tudo ou nada
 *      (`applyConflicts`); atribuicao, saida e o registro da decisao;
 *   C. depois do commit: os avisos de sempre (`delivery.updated`).
 *
 * NAO TOCA DINHEIRO NEM ESTOQUE: nada de conta, pagamento, caixa, baixa ou
 * consumo. O fundo de troco opcional e o mesmo campo de custodia do despacho
 * manual.
 */

export const SINAPSE_PLAN_DISPATCH_SCOPE = 'delivery.sinapse-plan-dispatch';
/** A trava consultiva da resposta a sugestao (`recordAction`), por filial. */
const DECISION_LOCK = 'sinapse-arrival-decision-action-v1';

export interface SinapsePlanDispatchInput {
  planId: string;
  courierId: string;
  stopIds: string[];
  changeFundCents?: number | null;
}

export interface SinapsePlanDispatchResult {
  runId: string;
  decisionId: string;
  courierId: string;
  planDigest: string;
  appliedAt: string;
  stops: Array<{ id: string; sequence: number; legSource: string }>;
}

/** O que a fase A prepara fora da transacao. */
interface Prepared {
  approved: ApprovedRun;
  stops: DispatchStop[];
  measured: MeasuredRunLegs;
  digest: string;
}

const STOP_SELECT = {
  id: true,
  code: true,
  customerName: true,
  orderId: true,
  latitude: true,
  longitude: true,
  distanceMeters: true,
  totalCents: true,
  paymentStatus: true,
  paymentMethod: true,
  routeSeq: true,
  attemptNo: true,
} satisfies Prisma.DeliveryOrderSelect;

function conflict(code: string, message: string, extra: object = {}) {
  return new ConflictException({ code, message, ...extra });
}

@Injectable()
export class SinapsePlanDispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: DeliveryService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
    /*
     * O kernel transacional. `@Optional()` pelo contrato dos vizinhos; sem ele
     * o comando responde 503 `IDEMPOTENCY_KERNEL_UNAVAILABLE` e nunca grava
     * sem recibo.
     */
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  async dispatch(
    user: JwtPayload,
    decisionId: string,
    input: SinapsePlanDispatchInput,
    key: string | undefined,
  ): Promise<SinapsePlanDispatchResult> {
    const tenantId = user.tenantId;
    const branchId = this.branchOf(user);
    const request = {
      decisionId,
      planId: input.planId,
      courierId: input.courierId,
      stopIds: [...input.stopIds],
      changeFundCents: input.changeFundCents ?? null,
    };
    /*
     * A REPETICAO DA MESMA CHAVE NAO GASTA ROTEIRIZADOR NEM RECUSA PELO QUE
     * ELA MESMA FEZ. Com recibo pronto, o kernel devolve a mesma resposta;
     * refazer a fase A aqui mediria pernas a toa e, pior, recusaria (plano
     * vencido, paradas ja na rua) um comando que ja deu certo.
     */
    const replay = this.idempotency
      ? await this.idempotency.hasCompletedReceipt({
          tenantId,
          branchId,
          scope: SINAPSE_PLAN_DISPATCH_SCOPE,
          key,
        })
      : false;
    const prepared = replay
      ? null
      : await this.prepare(tenantId, branchId, decisionId, input, new Date());

    try {
      return await runCriticalBranchCommand<SinapsePlanDispatchResult>(
        this.idempotency,
        user,
        {
          scope: SINAPSE_PLAN_DISPATCH_SCOPE,
          key,
          request,
          resourceType: 'AiDecisionLog',
          resourceId: decisionId,
          handler: async ({ id: commandId, tx }) => {
            const now = new Date();
            const ready =
              prepared ??
              (await this.prepare(tenantId, branchId, decisionId, input, now));
            return this.applyWithin(tx, {
              tenantId,
              branchId,
              decisionId,
              input,
              prepared: ready,
              actorId: effectiveActorId(user),
              commandId,
              now,
            });
          },
        },
      );
    } catch (error) {
      // A ultima linha de defesa: o indice unico parcial por decisao.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const run = await this.appliedRun(tenantId, branchId, decisionId);
        throw conflict(
          SINAPSE_ALREADY_APPLIED,
          'Esta sugestao ja virou uma corrida.',
          { runId: run?.id ?? null },
        );
      }
      throw error;
    }
  }

  // ======================================================================
  // FASE A: fora de transacao e de trava
  // ======================================================================

  private async prepare(
    tenantId: string,
    branchId: string,
    decisionId: string,
    input: SinapsePlanDispatchInput,
    now: Date,
  ): Promise<Prepared> {
    const approved = await this.approvedDecision(
      this.prisma,
      tenantId,
      branchId,
      decisionId,
      input,
      now,
    );
    const [branch, rows] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: { latitude: true, longitude: true },
      }),
      this.prisma.deliveryOrder.findMany({
        where: { tenantId, branchId, id: { in: approved.stopIds } },
        select: STOP_SELECT,
      }),
    ]);
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    const missing = approved.stopIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw conflict(
        SINAPSE_APPLY_CONFLICT,
        'A sugestao mudou: uma parada nao existe mais. Consulte a sugestao de novo.',
        {
          conflicts: missing.map((stopId) => ({
            code: 'STOP_TAKEN',
            stopId,
            current: { status: null },
          })),
        },
      );
    }
    // A ORDEM APROVADA, e a posicao na corrida sai dela (1..n).
    const stops: DispatchStop[] = approved.stopIds.map((id, index) => ({
      ...byId.get(id)!,
      routeSeq: index + 1,
    }));
    const measured = await this.delivery.measureRunLegs(
      { lat: branch.latitude, lng: branch.longitude },
      stops,
    );
    const firstLeg = measured.legs[0]?.[0];
    if (!firstLeg || measured.legs.some((leg) => !leg[0])) {
      throw new BadRequestException(
        'Nenhuma rota disponível para esta corrida',
      );
    }
    const digest = planApplicationDigest({
      courierId: approved.courierId,
      stopIds: approved.stopIds,
      versions: approved.versions,
      legs: measured.legs.map((leg) => ({
        source: leg[0].source,
        geometry: leg[0].geometry,
      })),
      returnLeg: measured.returnLeg
        ? {
            source: measured.returnLeg.source,
            geometry: measured.returnLeg.geometry,
          }
        : null,
    });
    return { approved, stops, measured, digest };
  }

  /**
   * A decisao pedida, conferida: modo ASSIST agora, decisao desta filial,
   * aprovada como saida aplicavel, dentro da validade, IGUAL ao pedido, e
   * ainda sem corrida. Roda na fase A e de novo na transacao.
   */
  private async approvedDecision(
    db: Pick<
      PrismaService,
      | 'aiDecisionLog'
      | 'deliveryRun'
      | 'tenantFeatureFlagEvent'
      | 'sinapseArrivalBranchConfig'
    >,
    tenantId: string,
    branchId: string,
    decisionId: string,
    input: SinapsePlanDispatchInput,
    now: Date,
  ): Promise<ApprovedRun> {
    const mode = await loadArrivalMode(
      db,
      tenantId,
      branchId,
      this.config.get<string>(SINAPSE_ARRIVAL_MODE_ENV),
    );
    if (mode.mode !== 'ASSIST') {
      throw conflict(
        SINAPSE_MODE_NOT_ASSIST,
        'A Sinapse nao esta no modo assistido nesta filial: nada e aplicado.',
        { mode: mode.mode, limitedBy: mode.limitedBy },
      );
    }
    const row = await db.aiDecisionLog.findFirst({
      where: {
        id: decisionId,
        tenantId,
        branchId,
        decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
      },
      select: { id: true, createdAt: true, decisionData: true },
    });
    if (!row)
      throw new NotFoundException('Decisao nao encontrada nesta filial');
    const read = readApprovedRun(row.id, row.decisionData);
    if (!read.ok) {
      throw conflict(
        read.code,
        read.code === 'SINAPSE_DECISION_NOT_SHOWN'
          ? 'Esta decisao foi registrada fora do modo assistido: ninguem a viu, e nada e aplicado.'
          : 'Esta sugestao nao e uma saida pronta para aplicar.',
        { decisionId: row.id, reason: read.reason },
      );
    }
    const expiresAtMs = row.createdAt.getTime() + PLAN_TTL_SEC * 1000;
    if (expiresAtMs <= now.getTime()) {
      throw conflict(
        'SINAPSE_PLAN_EXPIRED',
        'O plano desta sugestao expirou; aplicar agora seria agir sobre um plano velho. Consulte as saidas de novo.',
        { decisionId: row.id, expiredAt: new Date(expiresAtMs).toISOString() },
      );
    }
    const mismatch = approvalMismatch(read.run, input);
    if (mismatch.length > 0) {
      throw conflict(
        SINAPSE_PLAN_MISMATCH,
        'O pedido nao e o plano aprovado: entregador, plano ou ordem diferentes.',
        { decisionId: row.id, fields: mismatch },
      );
    }
    const applied = await db.deliveryRun.findFirst({
      where: { tenantId, branchId, planDecisionId: row.id },
      select: { id: true },
    });
    if (applied) {
      throw conflict(
        SINAPSE_ALREADY_APPLIED,
        'Esta sugestao ja virou uma corrida.',
        { runId: applied.id },
      );
    }
    return read.run;
  }

  // ======================================================================
  // FASE B: a transacao do kernel
  // ======================================================================

  private async applyWithin(
    tx: Prisma.TransactionClient,
    command: {
      tenantId: string;
      branchId: string;
      decisionId: string;
      input: SinapsePlanDispatchInput;
      prepared: Prepared;
      actorId: string;
      commandId: string;
      now: Date;
    },
  ): Promise<SinapsePlanDispatchResult> {
    const { tenantId, branchId, decisionId, now } = command;
    const { stops, measured, digest } = command.prepared;

    // A trava consultiva da filial: a mesma da resposta a sugestao. Duas
    // aplicacoes da mesma filial, ou uma aplicacao e um "Agora nao", sao
    // vistas em sequencia; e ela vem antes de qualquer linha.
    const lockIdentity = JSON.stringify([DECISION_LOCK, tenantId, branchId]);
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
    );
    // O modo e a decisao de novo, agora sob a trava da filial.
    const approved = await this.approvedDecision(
      tx,
      tenantId,
      branchId,
      decisionId,
      command.input,
      now,
    );
    const courierId = approved.courierId;

    // As versoes que a saida confere por parada: a gravada, +1 nas PENDING
    // (a atribuicao sobe a versao antes da saida).
    const pendingIds = new Set<string>();
    const expected = new Map<string, number>();

    const codes = await this.delivery.doorCodeDecisions(
      tenantId,
      branchId,
      stops,
    );
    const writes = buildDispatchWrites({
      stops,
      // A ordem aprovada nao tem escolha de alternativa: a primeira rota de
      // cada perna, a mesma que o digest mediu.
      firstLeg: measured.legs[0][0],
      measured,
      codes,
      now,
    });
    const runId = randomUUID();

    await this.delivery.dispatchRunWithin(tx, {
      tenantId,
      branchId,
      courierId,
      runId,
      actorId: command.actorId,
      now,
      changeFundCents: command.input.changeFundCents ?? null,
      writes,
      returnLeg: measured.returnLeg,
      expectedVersions: expected,
      plan: {
        source: 'SINAPSE',
        decisionId,
        planId: approved.planId,
        stopIds: approved.stopIds,
        digest,
      },
      /*
       * SOB AS TRAVAS (entregas por id, depois o entregador), ANTES de
       * qualquer escrita nas paradas: a conferencia tudo ou nada e, se ela
       * passa, a atribuicao das PENDING pelo nucleo da atribuicao. A unica
       * linha ja escrita e a corrida nova (sem trava em linha existente), e
       * ela nao conta como corrida anterior na presenca.
       */
      revalidate: async (locked) => {
        const facts = await this.lockedFacts(
          locked,
          tenantId,
          branchId,
          approved,
          now,
          runId,
        );
        const conflicts = applyConflicts(approved, facts.stops, facts.courier);
        if (conflicts.length > 0) {
          throw conflict(
            SINAPSE_APPLY_CONFLICT,
            'A corrida mudou desde a sugestao; nada foi despachado. Confira a sugestao nova.',
            { decisionId, conflicts },
          );
        }
        for (const stop of facts.stops) {
          const recorded = approved.versions.get(stop.id)!;
          if (stop.row?.status === 'PENDING') {
            pendingIds.add(stop.id);
            const assigned = await this.delivery.assignWithin(locked, {
              tenantId,
              branchId,
              deliveryId: stop.id,
              courierId,
              actorId: command.actorId,
              expectedVersion: recorded,
              source: 'SINAPSE',
              decisionId,
            });
            expected.set(stop.id, assigned.version);
          } else {
            expected.set(stop.id, recorded);
          }
        }
      },
    });

    // O REGISTRO DA DECISAO: o gesto (ACCEPTED) e a corrida que ela virou.
    const row = await tx.aiDecisionLog.findFirst({
      where: { id: decisionId, tenantId, branchId },
      select: { decisionData: true },
    });
    const application = {
      runId,
      appliedAt: now.toISOString(),
      appliedBy: command.actorId,
      planDigest: digest,
    };
    const next = withApplication(
      row?.decisionData as unknown as DecisionRecord,
      application,
    );
    await tx.aiDecisionLog.updateMany({
      where: { id: decisionId, tenantId, branchId },
      data: {
        decisionData: next as unknown as Prisma.InputJsonValue,
        decidedBy: command.actorId,
      },
    });

    const stopIds = writes.map((write) => write.id);
    for (const [index, write] of writes.entries()) {
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId: command.actorId,
        action: 'delivery.dispatched',
        entity: 'DeliveryOrder',
        entityId: write.id,
        metadata: {
          courierId,
          runId,
          // De onde veio a composicao (8.7): a decisao da Sinapse aplicada.
          source: 'SINAPSE',
          decisionId,
          planId: approved.planId,
          planDigest: digest,
          commandId: command.commandId,
          assignedByApplication: pendingIds.has(write.id),
          changeFundCents: command.input.changeFundCents ?? null,
          runDeliveryIds: stopIds,
          runStopIndex: index + 1,
          runStopCount: writes.length,
          routeSource: write.legSource,
          legMeters: write.legMeters,
          outboundMeters: write.outboundMeters,
          chargedDistanceKept: write.chargedDistanceKept,
          etaMinutesCumulative: write.etaMinutes,
        },
      });
    }
    await this.audit.createWithin(tx, {
      tenantId,
      branchId,
      userId: command.actorId,
      action: 'sinapse.arrival.plan.applied',
      entity: 'AiDecisionLog',
      entityId: decisionId,
      metadata: {
        runId,
        courierId,
        planId: approved.planId,
        stopIds: approved.stopIds,
        planDigest: digest,
        commandId: command.commandId,
      },
    });

    // OS AVISOS SO DEPOIS DO COMMIT: um rollback nao avisa ninguem.
    this.prisma.deferAfterCommit(() => {
      this.delivery.announceDispatched(tenantId, branchId, stopIds);
      this.delivery.announceRunUpdated(tenantId, branchId, runId, 0);
    });

    return {
      runId,
      decisionId,
      courierId,
      planDigest: digest,
      appliedAt: now.toISOString(),
      stops: writes.map((write, index) => ({
        id: write.id,
        sequence: index + 1,
        legSource: write.legSource,
      })),
    };
  }

  /**
   * OS FATOS SOB A TRAVA: cada parada (estado, dono, versao), o predicado
   * unico da saida (8.2), o entregador do parceiro, os itens (aprox.) de
   * agora; e o entregador (ativo, presente pela regra de 5.1, a fila dele e
   * o limite efetivo). Tudo com tenant e filial literais.
   */
  private async lockedFacts(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    approved: ApprovedRun,
    now: Date,
    /** A corrida que esta saida acabou de inserir: nao conta como presenca. */
    newRunId: string,
  ): Promise<{
    stops: LockedStopFacts[];
    courier: Parameters<typeof applyConflicts>[2];
  }> {
    const courierId = approved.courierId;
    const [rows, drivers, courier, config, queue, activeRun] =
      await Promise.all([
        tx.deliveryOrder.findMany({
          where: { tenantId, branchId, id: { in: approved.stopIds } },
          select: {
            id: true,
            status: true,
            courierId: true,
            version: true,
            orderId: true,
            items: true,
            order: {
              select: {
                items: {
                  where: { status: { not: 'CANCELLED' } },
                  select: { quantity: true },
                },
              },
            },
          },
        }),
        tx.channelDriverRequest.findMany({
          where: {
            tenantId,
            branchId,
            deliveryOrderId: { in: approved.stopIds },
            status: { in: ['REQUESTED', 'ASSIGNED'] },
          },
          select: { deliveryOrderId: true },
        }),
        tx.courier.findFirst({
          where: { id: courierId, tenantId, branchId },
          select: {
            isActive: true,
            status: true,
            capacityUnits: true,
            maxStops: true,
          },
        }),
        tx.sinapseArrivalBranchConfig.findFirst({
          where: { tenantId, branchId },
          select: { defaultCapacityUnits: true, defaultMaxStops: true },
        }),
        tx.deliveryOrder.findMany({
          where: { tenantId, branchId, courierId, status: 'ASSIGNED' },
          select: { id: true },
        }),
        readActiveRun(tx, tenantId, branchId, courierId, {
          excludeRunId: newRunId,
        }),
      ]);
    const blocks = await this.delivery.departureBlocksFor(
      tenantId,
      branchId,
      rows.map((row) => ({ id: row.id, orderId: row.orderId })),
      now,
    );
    const live = new Set(drivers.map((driver) => driver.deliveryOrderId));
    const capacity = effectiveCourierCapacity(
      {
        capacityUnits: courier?.capacityUnits ?? null,
        maxStops: courier?.maxStops ?? null,
      },
      config
        ? { ...config, defaultsSource: 'BRANCH' }
        : {
            defaultCapacityUnits: 6,
            defaultMaxStops: 4,
            defaultsSource: 'SYSTEM',
          },
    );
    return {
      stops: rows.map((row) => ({
        id: row.id,
        row: {
          status: row.status,
          courierId: row.courierId,
          version: row.version,
        },
        eligibility: blocks.get(row.id) ?? null,
        partnerDriverLive: live.has(row.id),
        units: stopUnits(
          (row.order?.items ?? []).map((item) => item.quantity),
          row.items,
        ),
      })),
      courier: {
        courierId,
        exists: courier !== null,
        isActive: courier?.isActive ?? false,
        status: courier?.status ?? 'OFFLINE',
        capacityUnits: capacity.capacityUnits,
        maxStops: capacity.maxStops,
        activeRun: activeRun
          ? {
              runId: activeRun.runId,
              phase: activeRun.phase,
              openStops: activeRun.openStopIds.length,
            }
          : null,
        assignedStopIds: queue.map((row) => row.id),
      },
    };
  }

  private appliedRun(tenantId: string, branchId: string, decisionId: string) {
    return this.prisma.deliveryRun.findFirst({
      where: { tenantId, branchId, planDecisionId: decisionId },
      select: { id: true },
    });
  }

  private branchOf(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }
}
