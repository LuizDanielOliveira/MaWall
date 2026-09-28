import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import {
  lockDeliveryForUpdate,
  lockDeliveryRunForUpdate,
} from '../database/transaction-locks';
import { PrismaService } from '../database/prisma.service';
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type {
  MeasuredLeg,
  PlanLeg,
  PlanSequenceItem,
  PlanStartPoint,
} from './delivery-run-plan';
import {
  basisChanges,
  basisHash,
  canonicalBasis,
  chooseStartPoint,
  planStartState,
  replanEstimates,
  replanLegTargets,
  replanLegs,
  replanRouteSeq,
  replanSequence,
  REPLAN_PREVIEW_TTL_MS,
  REPLAN_ROUTING_BUDGET_MS,
  type KeptStop,
  type ReplanBasis,
  type ReplanChange,
  type ReplanEstimate,
  type ReplanReason,
  type ReplanStartOption,
} from './delivery-run-replan-plan';
import { activeRunOf } from './delivery-run-state';
import { readCourierRunStates } from './delivery-run-state-reader';
import { DeliveryService } from './delivery.service';
import { RoutingProvider } from './routing-provider';
import { computeRunProgress, type RunProgress } from './run-progress';
import {
  planFacts,
  RUN_PROGRESS_HEAD_SELECT,
  RUN_PROGRESS_STOP_SELECT,
  toProgressStop,
} from './run-progress-reader';

/**
 * O REPLANEJAMENTO DA CORRIDA (Entregas V3 5.5): previa e aplicacao.
 *
 * PREVIA (`POST /delivery/runs/:runId/replan/preview`). Le a corrida num
 * retrato RepeatableRead, sem trava nenhuma; confere que ela esta na rua e que
 * a previa parte da revisao em vigor; escolhe o ponto de partida (GPS fresco
 * ou o ultimo fato), mede as pernas em paralelo (8 s para todas, sem trava e
 * fora de transacao) e so entao grava a linha PREVIEW, curta, pelo kernel
 * idempotente. O recibo guarda so o id: a geometria (dado pessoal) mora na
 * linha da previa, que a retencao apaga em 7 dias, e nao no journal.
 *
 * APLICACAO (`POST /delivery/runs/:runId/replan/apply`, `If-Match` com a
 * revisao da base). UMA transacao do kernel, sem roteirizador: trava as
 * paradas da base por id e depois a corrida (a ordem do recolhimento e do
 * "Entreguei"), rele a base sob a trava e confere o hash. Mudou alguma coisa:
 * 409 `DELIVERY_RUN_REPLAN_STALE` com as mudancas em frases, e o rollback nao
 * deixa nada pela metade. Senao: CAS da revisao, as pernas nas paradas
 * mantidas, a revisao marcada APPLIED, a trilha, e os avisos so depois do
 * commit.
 *
 * NUNCA escreve dinheiro: `distanceMeters`, `returnDistanceMeters`,
 * `totalTravelMeters` (o repasse le daqui), `deliveryFeeCents`, `etaMinutes`,
 * a promessa, a conta ou `settledAt`. Nunca acrescenta nem troca parada (D2).
 */

export type ReplanPreviewInput = {
  baseRevision: number;
  reason: ReplanReason;
  order?: 'KEEP' | string[];
  startPoint?: ReplanStartOption;
};

export type ReplanRemoval = {
  deliveryId: string;
  code: string | null;
  reason: 'CANCELLED' | 'UNASSIGNED';
  disposition: 'RETURN_GOODS' | 'NONE';
};

export type ReplanPreviewResult = {
  previewId: string;
  runId: string;
  baseRevision: number;
  validUntil: string;
  reason: ReplanReason;
  startPoint: PlanStartPoint & { label: string };
  planStartState: 'ON_PLAN' | 'UNCERTAIN';
  keep: PlanSequenceItem[];
  remove: ReplanRemoval[];
  legs: PlanLeg[];
  estimates: ReplanEstimate[];
  returnEtaAt: string | null;
  capacity: { stops: number; ok: boolean; violations: string[] };
  money: {
    priceChanged: false;
    remunerationChanged: false;
    notes: string[];
  };
  routerAvailable: boolean;
  limitations: string[];
  basisHash: string;
};

export type ReplanApplyInput = { previewId: string; basisHash: string };

export type ReplanApplyResult = {
  ok: true;
  runId: string;
  previewId: string;
  revision: number;
  appliedAt: string;
  planStartState: 'ON_PLAN' | 'UNCERTAIN';
  runVersion: number;
  keep: string[];
  remove: string[];
};

/** O que a linha PREVIEW guarda alem do documento do plano. */
type StoredBasis = {
  facts: ReplanBasis;
  remove: ReplanRemoval[];
  planStartState: 'ON_PLAN' | 'UNCERTAIN';
  routerAvailable: boolean;
  returnEtaAt: string | null;
  estimates: ReplanEstimate[];
};

const REPLAN_STOP_SELECT = {
  ...RUN_PROGRESS_STOP_SELECT,
  courierId: true,
  runId: true,
  promisedDeadlineAt: true,
} satisfies Prisma.DeliveryOrderSelect;

type ReplanStopRow = Prisma.DeliveryOrderGetPayload<{
  select: typeof REPLAN_STOP_SELECT;
}>;

const PREVIEW_SCOPE = 'delivery.run.replan.preview';
const APPLY_SCOPE = 'delivery.run.replan.apply';

function conflict(code: string, message: string, extra: object = {}) {
  return new ConflictException({ code, message, ...extra });
}

/**
 * Aberta = ainda na rua para ser entregue, sem relato (a regra do progress):
 * a tentativa que a loja encerrou (4.5, `attemptEndedAt`) volta com a comida
 * e nunca e mantida num plano novo.
 */
function isOpen(stop: ReplanStopRow): boolean {
  return (
    stop.status === 'DISPATCHED' &&
    stop.courierReportedDeliveredAt === null &&
    stop.attemptEndedAt === null
  );
}

@Injectable()
export class DeliveryRunReplanService {
  private readonly logger = new Logger(DeliveryRunReplanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingProvider,
    private readonly delivery: DeliveryService,
    private readonly audit: AuditLogService,
    /*
     * O kernel transacional. `@Optional()` pelo contrato dos vizinhos (specs
     * por posicao); sem ele os comandos respondem 503
     * `IDEMPOTENCY_KERNEL_UNAVAILABLE`, nunca gravam sem recibo.
     */
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  // ======================================================================
  // PREVIA
  // ======================================================================

  async preview(
    user: JwtPayload,
    runId: string,
    input: ReplanPreviewInput,
    key: string | undefined,
    now: Date = new Date(),
  ): Promise<ReplanPreviewResult> {
    const { tenantId } = user;
    const branchId = this.branchOf(user);
    this.refuseLegacyKey(runId);
    const read = await this.readForPreview(tenantId, branchId, runId);
    if (!read) throw new NotFoundException('Corrida não encontrada');
    const { run, stops, progress, active, store, gps, appliedStart } = read;
    if (active?.runId !== run.id) {
      throw conflict(
        'DELIVERY_RUN_NOT_ACTIVE',
        'Esta corrida não está mais na rua: não há o que replanejar.',
      );
    }
    if (input.baseRevision !== run.planRevision) {
      throw conflict(
        'DELIVERY_RUN_PLAN_REVISION_CONFLICT',
        'A corrida já tem outro plano. Revise a partir do plano atual.',
        { current: { planRevision: run.planRevision } },
      );
    }

    // As mantidas: as abertas desta corrida, na ordem pedida.
    const open = stops.filter(
      (stop) =>
        isOpen(stop) &&
        stop.runId === run.id &&
        stop.courierId === run.courierId,
    );
    const keepRows = this.orderKept(open, input.order ?? 'KEEP');
    const codes = new Map(stops.map((stop) => [stop.id, stop.code]));
    const remove: ReplanRemoval[] = progress.removed.map((item) => ({
      deliveryId: item.deliveryId,
      code: codes.get(item.deliveryId) ?? null,
      reason: item.reason,
      disposition: item.goodsOnBoard ? 'RETURN_GOODS' : 'NONE',
    }));

    const points = new Map(
      stops.map((stop) => [
        stop.id,
        { lat: stop.latitude, lng: stop.longitude, code: stop.code },
      ]),
    );
    const chosen = chooseStartPoint({
      option: input.startPoint ?? 'AUTO',
      reference: progress.reference,
      store,
      stops: points,
      appliedStart,
      gps,
      now,
    });
    const keep: KeptStop[] = keepRows.map((stop) => ({
      id: stop.id,
      code: stop.code,
      attemptNo: stop.attemptNo,
      lat: stop.latitude,
      lng: stop.longitude,
      promisedDeadlineAt: stop.promisedDeadlineAt,
    }));
    const targets = replanLegTargets(chosen.anchor, keep);
    const measured = await this.measure(
      chosen.coords,
      keep.map((stop) => ({ lat: stop.lat, lng: stop.lng })),
      store,
    );
    const legs = replanLegs(targets, measured);
    const state = planStartState({
      fromGps: chosen.fromGps,
      firstTarget: keep[0]?.id ?? 'RETURN',
      progress,
    });
    // O relogio do plano novo: a observacao (no plano) ou agora (incerto).
    const clock = state === 'ON_PLAN' ? new Date(chosen.startPoint.at) : now;
    const estimates = replanEstimates(legs, keep, clock);
    const routerAvailable = legs.some((leg) => leg.estimateBasis === 'ROUTER');
    const limitations = [
      ...chosen.limitations,
      ...(routerAvailable ? [] : ['ROUTER_UNAVAILABLE']),
      ...(legs.some((leg) => leg.estimateBasis === 'STRAIGHT_LINE_ESTIMATE')
        ? ['STRAIGHT_LINE_ESTIMATE']
        : []),
    ];
    const facts = canonicalBasis({
      run,
      stops,
      reference: progress.reference,
    });
    const hash = basisHash(facts);
    const sequence = replanSequence(keep);
    const validUntil = new Date(now.getTime() + REPLAN_PREVIEW_TTL_MS);
    const stored: StoredBasis = {
      facts,
      remove,
      planStartState: state,
      routerAvailable,
      returnEtaAt: estimates.returnEtaAt,
      estimates: estimates.stops,
    };
    const capacity = { stops: keep.length, ok: true, violations: [] };

    return runCriticalBranchCommand<ReplanPreviewResult>(
      this.idempotency,
      user,
      {
        scope: PREVIEW_SCOPE,
        key,
        request: {
          runId,
          baseRevision: input.baseRevision,
          reason: input.reason,
          order: input.order ?? 'KEEP',
          startPoint: input.startPoint ?? 'AUTO',
        },
        resourceType: 'DeliveryRun',
        resourceId: run.id,
        // O recibo guarda so o id: a geometria e dado pessoal e mora na linha
        // da previa, com a retencao dela.
        serializeResult: (result) => ({ previewId: result.previewId }),
        replayResult: (storedResult) =>
          this.readPreview(
            tenantId,
            branchId,
            (storedResult as { previewId: string }).previewId,
          ),
        handler: async ({ tx }) => {
          const row = await tx.deliveryRunPlanRevision.create({
            data: {
              tenantId,
              branchId,
              runId: run.id,
              courierId: run.courierId,
              revision: null,
              baseRevision: run.planRevision,
              state: 'PREVIEW',
              reason: input.reason,
              startPoint: chosen.startPoint as unknown as Prisma.InputJsonValue,
              sequence: sequence as unknown as Prisma.InputJsonValue,
              legs: legs as unknown as Prisma.InputJsonValue,
              estimates: estimates as unknown as Prisma.InputJsonValue,
              capacity: capacity,
              limitations: limitations,
              basis: stored as unknown as Prisma.InputJsonValue,
              basisHash: hash,
              validUntil,
              createdBy: effectiveActorId(user),
            },
            select: { id: true },
          });
          return {
            previewId: row.id,
            runId: run.id,
            baseRevision: run.planRevision,
            validUntil: validUntil.toISOString(),
            reason: input.reason,
            startPoint: chosen.startPoint,
            planStartState: state,
            keep: sequence,
            remove,
            legs,
            estimates: estimates.stops,
            returnEtaAt: estimates.returnEtaAt,
            capacity,
            money: MONEY_UNCHANGED,
            routerAvailable,
            limitations,
            basisHash: hash,
          };
        },
      },
    );
  }

  /** A previa gravada, como a resposta a devolve (replay da mesma chave). */
  async readPreview(
    tenantId: string,
    branchId: string,
    previewId: string,
  ): Promise<ReplanPreviewResult> {
    const row = await this.prisma.deliveryRunPlanRevision.findFirst({
      where: { id: previewId, tenantId, branchId },
    });
    if (!row) throw new NotFoundException('Prévia não encontrada');
    const stored = row.basis as unknown as StoredBasis;
    return {
      previewId: row.id,
      runId: row.runId,
      baseRevision: row.baseRevision,
      validUntil: row.validUntil?.toISOString() ?? row.createdAt.toISOString(),
      reason: row.reason as ReplanReason,
      startPoint:
        row.startPoint as unknown as ReplanPreviewResult['startPoint'],
      planStartState: stored.planStartState,
      keep: row.sequence as unknown as PlanSequenceItem[],
      remove: stored.remove,
      legs: row.legs as unknown as PlanLeg[],
      estimates: stored.estimates,
      returnEtaAt: stored.returnEtaAt,
      capacity: row.capacity as unknown as ReplanPreviewResult['capacity'],
      money: MONEY_UNCHANGED,
      routerAvailable: stored.routerAvailable,
      limitations: (row.limitations as unknown as string[]) ?? [],
      basisHash: row.basisHash ?? '',
    };
  }

  // ======================================================================
  // APLICACAO
  // ======================================================================

  apply(
    user: JwtPayload,
    runId: string,
    input: ReplanApplyInput,
    key: string | undefined,
    ifMatch: number,
  ): Promise<ReplanApplyResult> {
    const { tenantId } = user;
    const branchId = this.branchOf(user);
    this.refuseLegacyKey(runId);
    return runCriticalBranchCommand<ReplanApplyResult>(this.idempotency, user, {
      scope: APPLY_SCOPE,
      key,
      request: {
        runId,
        previewId: input.previewId,
        basisHash: input.basisHash,
        ifMatch,
      },
      resourceType: 'DeliveryRun',
      resourceId: runId,
      handler: ({ id: commandId, tx }) =>
        this.applyWithin(tx, {
          tenantId,
          branchId,
          runId,
          input,
          ifMatch,
          commandId,
          actorId: effectiveActorId(user),
          now: new Date(),
        }),
    });
  }

  private async applyWithin(
    tx: Prisma.TransactionClient,
    command: {
      tenantId: string;
      branchId: string;
      runId: string;
      input: ReplanApplyInput;
      ifMatch: number;
      commandId: string;
      actorId: string | null;
      now: Date;
    },
  ): Promise<ReplanApplyResult> {
    const { tenantId, branchId, runId, input, now } = command;
    const preview = await tx.deliveryRunPlanRevision.findFirst({
      where: { id: input.previewId, tenantId, branchId, runId },
    });
    if (!preview) throw new NotFoundException('Prévia não encontrada');
    if (preview.basisHash !== input.basisHash) {
      throw new BadRequestException({
        code: 'DELIVERY_RUN_REPLAN_BASIS_MISMATCH',
        message: 'A base enviada não é a da prévia. Peça uma nova prévia.',
      });
    }
    if (command.ifMatch !== preview.baseRevision) {
      throw conflict(
        'DELIVERY_RUN_PLAN_REVISION_CONFLICT',
        'A prévia é de outro plano da corrida. Revise a partir do plano atual.',
        { current: { planRevision: preview.baseRevision } },
      );
    }
    if (preview.state === 'APPLIED') {
      throw conflict(
        'DELIVERY_RUN_PLAN_REVISION_CONFLICT',
        'Esta prévia já foi aplicada. Revise a partir do plano atual.',
        { current: { planRevision: preview.revision } },
      );
    }
    if (
      preview.state !== 'PREVIEW' ||
      !preview.validUntil ||
      preview.validUntil.getTime() <= now.getTime()
    ) {
      throw conflict(
        'DELIVERY_RUN_REPLAN_EXPIRED',
        'A prévia venceu (vale 5 minutos). Peça uma nova prévia.',
        { retry: 'PREVIEW_AGAIN' },
      );
    }
    const stored = preview.basis as unknown as StoredBasis;
    const before = stored.facts;

    // AS TRAVAS: as paradas da base (e as que a corrida tem agora) por id,
    // depois a corrida — a ordem do recolhimento e do "Entreguei".
    const current = await tx.deliveryOrder.findMany({
      where: { tenantId, branchId, runId },
      select: { id: true },
    });
    const ids = [
      ...new Set([
        ...before.stops.map((stop) => stop.id),
        ...current.map((stop) => stop.id),
      ]),
    ].sort();
    for (const id of ids) {
      await lockDeliveryForUpdate(tx, tenantId, branchId, id);
    }
    const lockedRun = await lockDeliveryRunForUpdate(
      tx,
      tenantId,
      branchId,
      runId,
    );
    if (!lockedRun) throw new NotFoundException('Corrida não encontrada');

    // A BASE DE AGORA, sob a trava.
    const run = await tx.deliveryRun.findFirstOrThrow({
      where: { id: runId, tenantId, branchId },
      select: { ...RUN_PROGRESS_HEAD_SELECT, version: true },
    });
    if (run.planRevision !== preview.baseRevision) {
      throw conflict(
        'DELIVERY_RUN_PLAN_REVISION_CONFLICT',
        'A corrida já tem outro plano. Revise a partir do plano atual.',
        { current: { planRevision: run.planRevision } },
      );
    }
    const rows = await tx.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        OR: [{ id: { in: ids } }, { runId }],
      },
      select: REPLAN_STOP_SELECT,
    });
    const inRun = rows.filter((row) => row.runId === runId);
    const progress = await this.progressOf(tx, tenantId, branchId, run, inRun);
    // A base de agora e a das paradas que estao NESTA corrida: a que saiu
    // (desatribuida, outra corrida) aparece como mudanca.
    const after: ReplanBasis = canonicalBasis({
      run,
      stops: inRun,
      reference: progress.reference,
    });
    if (basisHash(after) !== preview.basisHash) {
      const changes = basisChanges(before, after);
      throw conflict(
        'DELIVERY_RUN_REPLAN_STALE',
        'A corrida mudou depois da prévia. Peça uma nova prévia.',
        {
          changes,
          current: { planRevision: run.planRevision },
          retry: 'PREVIEW_AGAIN',
        },
      );
    }

    // O PLANO GRAVADO, exatamente o da previa.
    const sequence = preview.sequence as unknown as PlanSequenceItem[];
    const legs = preview.legs as unknown as PlanLeg[];
    const startPoint = preview.startPoint as unknown as PlanStartPoint;
    const keepIds = sequence.map((item) => item.deliveryId);
    const newRevision = preview.baseRevision + 1;
    const others = inRun.filter((row) => !keepIds.includes(row.id));
    const seqOf = replanRouteSeq(keepIds, others);

    const written = await tx.deliveryRun.updateMany({
      where: {
        id: runId,
        tenantId,
        branchId,
        planRevision: preview.baseRevision,
        closedAt: null,
      },
      data: {
        planRevision: newRevision,
        planAppliedAt: now,
        planReason: preview.reason,
        planStartState: stored.planStartState,
        version: { increment: 1 },
      },
    });
    if (written.count !== 1) {
      throw conflict(
        'DELIVERY_RUN_PLAN_REVISION_CONFLICT',
        'A corrida já tem outro plano. Revise a partir do plano atual.',
        { current: { planRevision: run.planRevision } },
      );
    }

    const byId = new Map(inRun.map((row) => [row.id, row]));
    for (const [i, item] of sequence.entries()) {
      const row = byId.get(item.deliveryId);
      const leg = legs[i];
      if (!row || !leg) throw this.staleWithout(run.planRevision, item);
      const last = i === sequence.length - 1;
      const back = last ? legs[sequence.length] : null;
      const from = leg.from;
      const street = leg.geometry && leg.geometry.length >= 2;
      const straight = leg.geometrySource === 'straight';
      const fromPoint = this.pointOfAnchor(from, startPoint, byId);
      const updated = await tx.deliveryOrder.updateMany({
        where: {
          id: row.id,
          tenantId,
          branchId,
          runId,
          status: 'DISPATCHED',
          attemptNo: item.attemptNo,
          // A loja encerrou a tentativa depois da previa (4.5): a parada nao e
          // mais destino e a previa ficou velha — 409, nunca uma perna ate ela.
          attemptEndedAt: null,
        },
        data: {
          routeSeq: seqOf.get(row.id) ?? row.routeSeq,
          // Rua medida: a geometria; linha reta: os dois pontos, com a fonte
          // dizendo o que sao; sem medicao: nada (a perna fica pendente).
          routeGeometry: street
            ? (leg.geometry as unknown as Prisma.InputJsonValue)
            : straight && fromPoint
              ? [
                  [fromPoint.lng, fromPoint.lat],
                  [row.longitude, row.latitude],
                ]
              : Prisma.DbNull,
          routeSource:
            street || (straight && fromPoint) ? leg.geometrySource : null,
          routeDurationSec:
            street || (straight && fromPoint) ? leg.durationSec : null,
          // `plannedLegMeters` NAO: o repasse le `distanceMeters ??
          // plannedLegMeters` (`delivery-run-remuneration.ts`), e o
          // replanejamento nunca muda repasse (D6). A distancia nova fica na
          // revisao.
          routeComputedAt: now,
          legFromKind: from.kind,
          legFromDeliveryId: from.kind === 'STOP' ? from.deliveryId : null,
          legPlanRevision: newRevision,
          legTargetLatitude: row.latitude,
          legTargetLongitude: row.longitude,
          // A volta so na ultima mantida; as outras perdem a volta velha.
          returnGeometry:
            last && back?.geometry && back.geometry.length >= 2
              ? (back.geometry as unknown as Prisma.InputJsonValue)
              : Prisma.DbNull,
          returnRouteDurationSec:
            last && back?.geometry && back.geometry.length >= 2
              ? back.durationSec
              : null,
          returnRouteSource:
            last && back?.geometry && back.geometry.length >= 2
              ? back.geometrySource
              : null,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) throw this.staleWithout(run.planRevision, item);
    }
    // Sem parada mantida, a volta sai da casa de onde o plano parte (quando
    // a partida e uma parada concluida desta corrida).
    if (sequence.length === 0 && startPoint.kind === 'STOP') {
      const back = legs[0];
      const endId = startPoint.deliveryId;
      if (endId && back?.geometry && back.geometry.length >= 2) {
        await tx.deliveryOrder.updateMany({
          where: {
            id: endId,
            tenantId,
            branchId,
            runId,
            status: 'DELIVERED',
          },
          data: {
            returnGeometry: back.geometry,
            returnRouteDurationSec: back.durationSec,
            returnRouteSource: back.geometrySource,
          },
        });
      }
    }

    const marked = await tx.deliveryRunPlanRevision.updateMany({
      where: { id: preview.id, tenantId, branchId, state: 'PREVIEW' },
      data: {
        state: 'APPLIED',
        revision: newRevision,
        appliedAt: now,
        appliedBy: command.actorId,
        commandId: command.commandId,
      },
    });
    if (marked.count !== 1) {
      throw conflict(
        'DELIVERY_RUN_PLAN_REVISION_CONFLICT',
        'Esta prévia já foi aplicada. Revise a partir do plano atual.',
        { current: { planRevision: run.planRevision } },
      );
    }
    // As outras previas desta base nao valem mais nada.
    await tx.deliveryRunPlanRevision.updateMany({
      where: {
        tenantId,
        branchId,
        runId,
        state: 'PREVIEW',
        id: { not: preview.id },
      },
      data: { state: 'EXPIRED' },
    });

    const removeIds = stored.remove.map((item) => item.deliveryId);
    await this.audit.createWithin(tx, {
      tenantId,
      branchId,
      userId: command.actorId ?? undefined,
      action: 'delivery.run.replanned',
      entity: 'DeliveryRun',
      entityId: runId,
      metadata: {
        commandId: command.commandId,
        previewId: preview.id,
        revision: newRevision,
        baseRevision: preview.baseRevision,
        reason: preview.reason,
        startKind: startPoint.kind,
        planStartState: stored.planStartState,
        keep: keepIds,
        remove: stored.remove.map((item) => ({
          deliveryId: item.deliveryId,
          disposition: item.disposition,
        })),
      },
    });

    const runVersion = run.version + 1;
    // OS AVISOS SO DEPOIS DO COMMIT: um rollback nao avisa ninguem.
    this.prisma.deferAfterCommit(() => {
      this.delivery.announceRunUpdated(tenantId, branchId, runId, runVersion);
      for (const id of keepIds) {
        this.delivery.announceStopReplanned(tenantId, branchId, id);
      }
    });

    return {
      ok: true,
      runId,
      previewId: preview.id,
      revision: newRevision,
      appliedAt: now.toISOString(),
      planStartState: stored.planStartState,
      runVersion,
      keep: keepIds,
      remove: removeIds,
    };
  }

  // ======================================================================
  // Apoio
  // ======================================================================

  private branchOf(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }

  private refuseLegacyKey(runId: string) {
    if (runId.startsWith('legacy:')) {
      throw conflict(
        'DELIVERY_RUN_LEGACY',
        'Corrida anterior ao plano gravado: ela não pode ser replanejada.',
      );
    }
  }

  private staleWithout(planRevision: number, item: PlanSequenceItem) {
    const change: ReplanChange = {
      deliveryId: item.deliveryId,
      field: 'status',
      before: 'DISPATCHED',
      after: null,
      label: `${item.code} mudou depois da prévia.`,
    };
    return conflict(
      'DELIVERY_RUN_REPLAN_STALE',
      'A corrida mudou depois da prévia. Peça uma nova prévia.',
      {
        changes: [change],
        current: { planRevision },
        retry: 'PREVIEW_AGAIN',
      },
    );
  }

  private pointOfAnchor(
    anchor: PlanLeg['from'],
    start: PlanStartPoint,
    stops: ReadonlyMap<string, { latitude: number; longitude: number }>,
  ): { lat: number; lng: number } | null {
    if (anchor.kind === 'STOP') {
      const stop = stops.get(anchor.deliveryId);
      return stop ? { lat: stop.latitude, lng: stop.longitude } : null;
    }
    if (anchor.kind === 'POINT') {
      return typeof start.lat === 'number' && typeof start.lng === 'number'
        ? { lat: start.lat, lng: start.lng }
        : null;
    }
    return null;
  }

  private orderKept(
    open: readonly ReplanStopRow[],
    order: 'KEEP' | string[],
  ): ReplanStopRow[] {
    const byPlan = [...open].sort(
      (a, b) =>
        (a.routeSeq ?? Number.MAX_SAFE_INTEGER) -
          (b.routeSeq ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id),
    );
    if (order === 'KEEP') return byPlan;
    const byId = new Map(open.map((stop) => [stop.id, stop]));
    const unique = new Set(order);
    if (
      unique.size !== order.length ||
      order.length !== open.length ||
      order.some((id) => !byId.has(id))
    ) {
      throw new BadRequestException({
        code: 'DELIVERY_RUN_REPLAN_ORDER_INVALID',
        message:
          'A ordem precisa listar exatamente as paradas abertas desta corrida, uma vez cada.',
        openStopIds: byPlan.map((stop) => stop.id),
      });
    }
    return order.map((id) => byId.get(id) as ReplanStopRow);
  }

  /** As pernas em paralelo, com um prazo so para todas; sem trava nenhuma. */
  private async measure(
    start: { lat: number; lng: number } | null,
    keep: ReadonlyArray<{ lat: number; lng: number }>,
    store: { lat: number; lng: number } | null,
  ): Promise<Array<MeasuredLeg | null>> {
    const points = [start, ...keep, store];
    const pairs = points.slice(0, -1).map((from, i) => [from, points[i + 1]]);
    const results: Array<MeasuredLeg | null> = pairs.map(() => null);
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, REPLAN_ROUTING_BUDGET_MS);
      timer.unref?.();
    });
    const all = Promise.all(
      pairs.map(async ([from, to], i) => {
        if (!from || !to) return;
        try {
          const [route] = await this.routing.routes(from, to);
          if (route) {
            results[i] = {
              geometry: route.geometry,
              source: route.source,
              durationSec: route.durationSec,
              distanceMeters: route.distanceMeters,
            };
          }
        } catch (error) {
          this.logger.warn(
            `Perna do replanejamento sem medicao (${
              error instanceof Error ? error.name : 'erro'
            })`,
          );
        }
      }),
    );
    await Promise.race([all, deadline]);
    if (timer) clearTimeout(timer);
    // O que chegou depois do prazo nao entra: a copia fecha a lista agora.
    return [...results];
  }

  private async progressOf(
    client: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    run: {
      id: string;
      dispatchedAt: Date;
      planRevision: number;
      planAppliedAt: Date | null;
      planStartState: string | null;
      returnedAt: Date | null;
      courierReportedReturnAt: Date | null;
      closedAt: Date | null;
    },
    stops: readonly ReplanStopRow[],
  ): Promise<RunProgress> {
    const revision = await client.deliveryRunPlanRevision.findFirst({
      where: {
        tenantId,
        branchId,
        runId: run.id,
        state: 'APPLIED',
        revision: run.planRevision,
      },
      select: { startPoint: true, sequence: true },
    });
    const facts = planFacts(revision);
    return computeRunProgress({
      run,
      stops: stops.map(toProgressStop),
      startPoint: facts.startPoint,
      planStopIds: facts.planStopIds,
    });
  }

  private async readForPreview(
    tenantId: string,
    branchId: string,
    runId: string,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const run = await tx.deliveryRun.findFirst({
          where: { id: runId, tenantId, branchId },
          select: { ...RUN_PROGRESS_HEAD_SELECT, version: true },
        });
        if (!run) return null;
        const [stops, applied, branch, states, token] = await Promise.all([
          tx.deliveryOrder.findMany({
            where: { tenantId, branchId, runId },
            select: REPLAN_STOP_SELECT,
            orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
          }),
          tx.deliveryRunPlanRevision.findFirst({
            where: {
              tenantId,
              branchId,
              runId,
              state: 'APPLIED',
              revision: run.planRevision,
            },
            select: { startPoint: true, sequence: true },
          }),
          tx.branch.findFirst({
            where: { id: branchId, tenantId },
            select: { latitude: true, longitude: true },
          }),
          readCourierRunStates(tx, tenantId, branchId, [run.courierId]),
          tx.courierRunToken.findFirst({
            where: {
              tenantId,
              branchId,
              courierId: run.courierId,
              revokedAt: null,
            },
            select: {
              lastLatitude: true,
              lastLongitude: true,
              lastPositionAt: true,
            },
            orderBy: [{ lastPositionAt: { sort: 'desc', nulls: 'last' } }],
          }),
        ]);
        const facts = planFacts(applied);
        const progress = computeRunProgress({
          run,
          stops: stops.map(toProgressStop),
          startPoint: facts.startPoint,
          planStopIds: facts.planStopIds,
        });
        const appliedStart = (applied?.startPoint ??
          null) as PlanStartPoint | null;
        return {
          run,
          stops,
          progress,
          active: activeRunOf(
            run.courierId,
            states.runs,
            states.latestDispatchedAt,
          ),
          store:
            branch?.latitude != null && branch?.longitude != null
              ? { lat: branch.latitude, lng: branch.longitude }
              : null,
          gps:
            token?.lastLatitude != null &&
            token?.lastLongitude != null &&
            token.lastPositionAt
              ? {
                  lat: token.lastLatitude,
                  lng: token.lastLongitude,
                  at: token.lastPositionAt,
                }
              : null,
          appliedStart,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}

const MONEY_UNCHANGED: ReplanPreviewResult['money'] = {
  priceChanged: false,
  remunerationChanged: false,
  notes: [
    'O replanejamento não muda preço, taxa de entrega nem o repasse do entregador.',
  ],
};
