import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  lockDeliveryForUpdate,
  lockDeliveryRunForUpdate,
} from '../database/transaction-locks';
import type { PrismaService } from '../database/prisma.service';
import type { MetricsService } from '../observability/metrics.service';
import { readRunProgress } from './run-progress-reader';

/** O roteirizador como esta derivacao o usa: so a primeira rota. */
export interface ReturnLegRouter {
  routes(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ): Promise<
    ReadonlyArray<{
      geometry: unknown;
      durationSec: number;
      source: string;
    }>
  >;
}

export type ReturnLegOutcome =
  | 'NO_RUN'
  | 'NOT_RETURNING'
  | 'ALREADY_DERIVED'
  | 'UNKNOWN_ORIGIN'
  | 'NO_ROUTER'
  | 'STALE'
  | 'DERIVED';

const ROUTED = new Set(['mapbox', 'osrm']);

/** Uma nova tentativa depois de 5 s; depois desiste, registra e conta. */
export const RETURN_LEG_RETRY_MS = 5_000;

/**
 * A VOLTA DERIVADA DA PARADA ONDE A EXECUCAO TERMINOU (Entregas V3 5.3, §3.6).
 *
 * A volta planejada saia da ULTIMA parada do plano. Quando a corrida termina em
 * outra casa (B entregue antes de A, a ultima cancelada), essa volta nunca e a
 * que o entregador faz, e `run-progress` a recusa: a volta fica PENDENTE. Esta
 * derivacao mede a volta a partir da parada de verdade, DEPOIS do commit de
 * quem a pediu (entrega, cancelamento, desatribuicao), e grava:
 *
 *   - na parada X: `returnGeometry`, `returnRouteDurationSec`,
 *     `returnRouteSource` — so se ela ainda nao tem volta;
 *   - na corrida e em X: `returnDueAt`, first-write-wins, a partir do relogio
 *     da perna (`run-progress`).
 *
 * NUNCA escreve distancia paga (`returnDistanceMeters`, `totalTravelMeters`):
 * e estimativa, nao trabalho medido. Roteirizador so com linha reta: nao grava
 * nada (D4, D8) — a volta continua pendente, e o replanejamento explicito e a
 * saida. Nenhuma trava e segurada durante a chamada ao roteirizador.
 */
export class RunReturnLeg {
  private readonly logger = new Logger(RunReturnLeg.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: ReturnLegRouter,
    private readonly metrics?: MetricsService,
  ) {}

  async ensure(scope: {
    tenantId: string;
    branchId: string;
    runId: string;
  }): Promise<ReturnLegOutcome> {
    const { tenantId, branchId, runId } = scope;
    const snapshot = await readRunProgress(this.prisma, scope);
    if (!snapshot) return 'NO_RUN';
    const { progress } = snapshot;
    if (progress.next?.kind !== 'RETURN') return 'NOT_RETURNING';
    if (progress.activeLeg?.geometry) {
      // A volta ja esta la; so a previsao pode faltar.
      return (await this.stampDue(scope)) ? 'DERIVED' : 'ALREADY_DERIVED';
    }
    const endId = progress.returnEstimate?.fromDeliveryId ?? null;
    const end = endId
      ? snapshot.stops.find((stop) => stop.id === endId)
      : undefined;
    if (!end) return 'UNKNOWN_ORIGIN';

    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude == null || branch?.longitude == null) {
      return 'NO_ROUTER';
    }
    const [route] = await this.routing.routes(
      { lat: end.latitude, lng: end.longitude },
      { lat: branch.latitude, lng: branch.longitude },
    );
    if (!route || !ROUTED.has(route.source) || !Array.isArray(route.geometry)) {
      return 'NO_ROUTER';
    }

    return this.prisma.$transaction(async (tx) => {
      // A ordem de sempre: a parada, depois a corrida.
      const locked = await lockDeliveryForUpdate(
        tx,
        tenantId,
        branchId,
        end.id,
      );
      if (!locked) return 'STALE' as const;
      await lockDeliveryRunForUpdate(tx, tenantId, branchId, runId);
      // Sob trava, a pergunta de novo: a corrida ainda volta de X sem volta?
      const again = await readRunProgress(tx, scope);
      if (
        !again ||
        again.progress.next?.kind !== 'RETURN' ||
        again.progress.returnEstimate?.fromDeliveryId !== end.id ||
        again.progress.activeLeg?.geometry
      ) {
        return 'STALE' as const;
      }
      const written = await tx.deliveryOrder.updateMany({
        where: {
          id: end.id,
          tenantId,
          branchId,
          runId,
          status: 'DELIVERED',
          returnRouteSource: null,
        },
        data: {
          returnGeometry: route.geometry as Prisma.InputJsonValue,
          returnRouteDurationSec: route.durationSec,
          returnRouteSource: route.source,
        },
      });
      if (written.count !== 1) return 'STALE' as const;
      await this.stampDue(scope, tx);
      return 'DERIVED' as const;
    });
  }

  /**
   * `returnDueAt` da corrida e da parada de onde a volta sai, so quando a
   * previsao e de roteirizador. First-write-wins: um relato repetido, ou a
   * derivacao atrasada, nao move a hora ja publicada.
   */
  private async stampDue(
    scope: { tenantId: string; branchId: string; runId: string },
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const snapshot = await readRunProgress(client, scope);
    const estimate = snapshot?.progress.returnEstimate;
    if (!snapshot || estimate?.basis !== 'ROUTER' || !estimate.dueAt) {
      return false;
    }
    const returnDueAt = new Date(estimate.dueAt);
    const run = await client.deliveryRun.updateMany({
      where: {
        id: scope.runId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        returnDueAt: null,
      },
      data: { returnDueAt },
    });
    if (estimate.fromDeliveryId) {
      await client.deliveryOrder.updateMany({
        where: {
          id: estimate.fromDeliveryId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          returnDueAt: null,
        },
        data: { returnDueAt },
      });
    }
    return run.count === 1;
  }

  /**
   * Chamada depois do commit: uma tentativa, e mais uma depois de 5 s se a
   * primeira falhar (erro, nao "nada a fazer"). Desistiu: registra e conta.
   */
  async ensureWithRetry(scope: {
    tenantId: string;
    branchId: string;
    runId: string;
  }): Promise<ReturnLegOutcome | 'FAILED'> {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        return await this.ensure(scope);
      } catch (error) {
        if (attempt === 2) {
          this.metrics?.incDeliveryReturnLegFailure();
          this.logger.warn(
            `Volta da corrida nao derivada (run=${scope.runId}): ${
              error instanceof Error ? error.name : 'erro'
            }`,
          );
          return 'FAILED';
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, RETURN_LEG_RETRY_MS);
          timer.unref?.();
        });
      }
    }
    return 'FAILED';
  }
}
