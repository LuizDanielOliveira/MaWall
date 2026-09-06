import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';
import {
  PatternService,
  branchClock,
  curveAverage,
  expectedStayMin,
  type OperatingProfile,
} from './pattern.service';

/**
 * Previsão de ocupação (Fase 8-A4): próximos 120min em janelas de 30min.
 * Determinística e explicável:
 *   ativas(t) = ativas(agora) − saídas previstas (perfil por bucket)
 *             + reservas confirmadas chegando + walk-in do padrão histórico.
 * Persistida em AiForecast (targetType 'occupancy') — o modelo já existia
 * no schema sem uso.
 */

export const FORECAST_TARGET = 'occupancy';
export const FORECAST_SLOT_MIN = 10;
export const FORECAST_WINDOWS_MIN = [30, 60, 90, 120] as const;
/** Fallback quando não há perfil (mesmo baseline do floor-intel do front). */
export const FALLBACK_STAY_MIN = 85;
/** Sessões além de 12h são mantidas na ocupação, mas não viram saída prevista. */
export const MAX_PREDICTABLE_SESSION_MIN = 12 * 60;

export interface ForecastWindow {
  /** minutos a partir de agora */
  atMin: number;
  expectedActive: number;
  expectedFree: number;
  departures: number;
  reservations: number;
  walkins: number;
}

export interface OccupancyForecast {
  generatedAt: string;
  freshness?: 'fresh' | 'stale';
  validUntil?: string;
  totalTables: number;
  activeNow: number;
  windows: ForecastWindow[];
  /** minutos até lotar (>=95% das mesas), null se não lota na janela */
  fillsInMin: number | null;
  /** mesas que devem liberar antes de lotar */
  freeingBeforeFill: number;
  /** Sessões antigas demais para sustentar uma previsão de saída confiável. */
  staleSessions: number;
  confidence: number;
}

type ActiveSessionRow = { openedAt: Date; partySize: number | null };
type ReservationRow = { startsAt: Date };

/** Bucket UTC estável usado como chave de idempotência no banco. */
export function occupancyForecastSlot(now: Date): Date {
  const slotMs = FORECAST_SLOT_MIN * 60_000;
  return new Date(Math.floor(now.getTime() / slotMs) * slotMs);
}

/** Núcleo puro — recebe o estado e o perfil, devolve a previsão. */
export function buildOccupancyForecast(input: {
  now: Date;
  totalTables: number;
  activeSessions: ActiveSessionRow[];
  reservations: ReservationRow[];
  profile: OperatingProfile | null;
}): OccupancyForecast {
  const { now, totalTables, profile } = input;
  const activeNow = input.activeSessions.length;

  const predictableSessions = input.activeSessions.filter((session) => {
    const elapsedMin = (now.getTime() - session.openedAt.getTime()) / 60_000;
    return elapsedMin >= 0 && elapsedMin <= MAX_PREDICTABLE_SESSION_MIN;
  });
  const staleSessions = activeNow - predictableSessions.length;

  // Saída prevista de cada sessão ativa: openedAt + permanência esperada do
  // bucket. Sessões anômalas continuam ocupando mesa, mas não são tratadas
  // como "liberação iminente" — precisam de saneamento humano.
  const departureOffsets = predictableSessions.map((session) => {
    const stay =
      expectedStayMin(profile, session.openedAt, session.partySize ?? 2) ??
      FALLBACK_STAY_MIN;
    const elapsedMin = (now.getTime() - session.openedAt.getTime()) / 60_000;
    return Math.max(5, stay - elapsedMin);
  });

  const nowClock = profile ? branchClock(now, profile.timeZone) : null;
  const nowCurve = nowClock
    ? curveAverage(profile, nowClock.weekday, nowClock.hour)
    : null;

  const windows: ForecastWindow[] = FORECAST_WINDOWS_MIN.map((atMin) => {
    const departures = departureOffsets.filter(
      (offset) => offset <= atMin,
    ).length;

    const reservations = input.reservations.filter((reservation) => {
      const offset = (reservation.startsAt.getTime() - now.getTime()) / 60_000;
      return offset > -15 && offset <= atMin;
    }).length;

    // Walk-in: delta do padrão histórico entre o slot futuro e o atual.
    const target = new Date(now.getTime() + atMin * 60_000);
    const targetClock = profile ? branchClock(target, profile.timeZone) : null;
    const targetCurve = targetClock
      ? curveAverage(profile, targetClock.weekday, targetClock.hour)
      : null;
    const walkins =
      targetCurve && nowCurve
        ? Math.max(0, Math.round(targetCurve.avgActive - nowCurve.avgActive))
        : 0;

    const expectedActive = Math.max(
      0,
      Math.min(totalTables, activeNow - departures + reservations + walkins),
    );

    return {
      atMin,
      expectedActive,
      expectedFree: Math.max(0, totalTables - expectedActive),
      departures,
      reservations,
      walkins,
    };
  });

  const fillThreshold = Math.max(1, Math.ceil(totalTables * 0.95));
  const fillWindow = windows.find(
    (window) => window.expectedActive >= fillThreshold,
  );
  const fillsInMin = fillWindow ? fillWindow.atMin : null;
  const freeingBeforeFill = fillWindow
    ? fillWindow.departures
    : (windows[windows.length - 1]?.departures ?? 0);

  // Confiança honesta: cresce com a amostra do perfil, teto 0.85.
  const sampled = profile?.sessionsSampled ?? 0;
  const baseConfidence = profile
    ? Math.min(0.85, 0.35 + Math.min(sampled, 200) / 400)
    : 0.25;
  const dataQualityFactor =
    activeNow > 0 ? 1 - (staleSessions / activeNow) * 0.7 : 1;
  const confidence = Math.max(0.1, baseConfidence * dataQualityFactor);

  return {
    generatedAt: now.toISOString(),
    totalTables,
    activeNow,
    windows,
    fillsInMin,
    freeingBeforeFill,
    staleSessions,
    confidence: Math.round(confidence * 100) / 100,
  };
}

@Injectable()
export class ForecastService {
  private readonly logger = new Logger(ForecastService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<OccupancyForecast> {
    execution?.signal.throwIfAborted();
    const slotStartsAt = occupancyForecastSlot(now);
    const effectiveNow = slotStartsAt;
    const horizon = new Date(effectiveNow.getTime() + 120 * 60_000);

    const [totalTables, activeSessions, reservations, profile] =
      await Promise.all([
        this.prisma.restaurantTable.count({
          where: { tenantId, branchId, status: { not: 'BLOCKED' } },
        }),
        this.prisma.tableSession.findMany({
          where: { tenantId, branchId, status: 'OPEN' },
          select: { openedAt: true, partySize: true },
        }),
        this.prisma.reservation.findMany({
          where: {
            tenantId,
            branchId,
            status: 'CONFIRMED',
            startsAt: {
              gte: new Date(effectiveNow.getTime() - 15 * 60_000),
              lte: horizon,
            },
          },
          select: { startsAt: true },
        }),
        execution
          ? this.patterns.getProfile(
              tenantId,
              branchId,
              effectiveNow,
              execution,
            )
          : this.patterns.getProfile(tenantId, branchId, effectiveNow),
      ]);

    const forecast = buildOccupancyForecast({
      now: effectiveNow,
      totalTables,
      activeSessions,
      reservations,
      profile,
    });

    const uniqueSlot = {
      tenantId,
      branchId,
      targetType: FORECAST_TARGET,
      slotStartsAt,
    };
    const create = {
      tenantId,
      branchId,
      targetType: FORECAST_TARGET,
      slotStartsAt,
      startsAt: effectiveNow,
      endsAt: horizon,
      prediction: forecast as unknown as Prisma.InputJsonValue,
      confidence: forecast.confidence,
    };
    let persisted: { prediction: Prisma.JsonValue };
    if (execution) {
      persisted = await this.prisma.$transaction(async (tx) => {
        await execution.assertOwnedWithin(tx);
        execution.signal.throwIfAborted();
        // ON CONFLICT DO NOTHING nao aborta a transacao se outro caminho
        // (inclusive on-demand) vencer o mesmo slot enquanto calculavamos.
        await tx.aiForecast.createMany({ data: create, skipDuplicates: true });
        const winner = await tx.aiForecast.findUnique({
          where: {
            tenantId_branchId_targetType_slotStartsAt: uniqueSlot,
          },
          select: { prediction: true },
        });
        if (!winner) throw new Error('Forecast slot persistence failed');
        return winner;
      });
    } else {
      try {
        persisted = await this.prisma.aiForecast.upsert({
          where: {
            tenantId_branchId_targetType_slotStartsAt: uniqueSlot,
          },
          // First-writer-wins: um retry no mesmo slot não reescreve a previsão
          // caso o estado operacional tenha mudado depois da primeira execução.
          update: {},
          create,
          select: { prediction: true },
        });
      } catch (error) {
        // Com update vazio, duas transações que observaram ausência podem tentar
        // CREATE simultaneamente. A UNIQUE escolhe o vencedor; a perdedora lê o
        // efeito já confirmado em vez de sobrescrevê-lo ou falhar o retry.
        if (!(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )) {
          throw error;
        }
        const concurrentWinner = await this.prisma.aiForecast.findUnique({
          where: {
            tenantId_branchId_targetType_slotStartsAt: uniqueSlot,
          },
          select: { prediction: true },
        });
        if (!concurrentWinner) throw error;
        persisted = concurrentWinner;
      }
    }

    const stored = persisted.prediction as unknown as OccupancyForecast;
    // First-writer-wins: so quem ESCREVEU a previsao avisa o painel. Quem
    // perdeu o slot devolve a do vencedor, que ja avisou.
    if (stored.generatedAt === forecast.generatedAt) {
      emitAiRevision(
        this.realtime,
        tenantId,
        branchId,
        AI_REVISION_EVENTS.forecastUpdated,
        { generatedAt: stored.generatedAt },
        now,
      );
    }
    return stored;
  }

  /** Última previsão persistida; recalcula on-demand se velha (>10min). */
  /** Read-only view for request paths that must never compute or persist. */
  async peekLatest(
    tenantId: string,
    branchId: string,
  ): Promise<OccupancyForecast | null> {
    const row = await this.prisma.aiForecast.findFirst({
      where: { tenantId, branchId, targetType: FORECAST_TARGET },
      orderBy: { startsAt: 'desc' },
      select: { prediction: true },
    });
    return row ? (row.prediction as unknown as OccupancyForecast) : null;
  }

  async latest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<OccupancyForecast | null> {
    const row = await this.prisma.aiForecast.findFirst({
      where: { tenantId, branchId, targetType: FORECAST_TARGET },
      orderBy: { startsAt: 'desc' },
      select: { prediction: true, startsAt: true },
    });

    const prediction = row?.prediction as unknown as
      OccupancyForecast | undefined;
    const generatedAt = prediction
      ? Date.parse(prediction.generatedAt)
      : Number.NaN;
    const age = now.getTime() - generatedAt;
    if (prediction && Number.isFinite(age) && age >= 0 && age <= 10 * 60_000) {
      return {
        ...prediction,
        freshness: 'fresh',
        validUntil: new Date(generatedAt + 10 * 60_000).toISOString(),
      };
    }

    try {
      return await this.computeAndStore(tenantId, branchId, now);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'core_ai_forecast_failed',
          branchRef: opaqueOperationalRef(branchId),
          ...safeErrorDescriptor(error),
        }),
      );
      // Preserve the source failure for callers; an old prediction is not a new success.
      throw error;
    }
  }
}
