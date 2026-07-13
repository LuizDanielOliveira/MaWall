import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  PatternService,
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

  const nowCurve = curveAverage(profile, now.getDay(), now.getHours());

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
    const targetCurve = curveAverage(
      profile,
      target.getDay(),
      target.getHours(),
    );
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
  ) {}

  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<OccupancyForecast> {
    const horizon = new Date(now.getTime() + 120 * 60_000);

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
              gte: new Date(now.getTime() - 15 * 60_000),
              lte: horizon,
            },
          },
          select: { startsAt: true },
        }),
        this.patterns.getProfile(tenantId, branchId, now),
      ]);

    const forecast = buildOccupancyForecast({
      now,
      totalTables,
      activeSessions,
      reservations,
      profile,
    });

    await this.prisma.aiForecast.create({
      data: {
        tenantId,
        branchId,
        targetType: FORECAST_TARGET,
        startsAt: now,
        endsAt: horizon,
        prediction: forecast as unknown as Prisma.InputJsonValue,
        confidence: forecast.confidence,
      },
    });

    return forecast;
  }

  /** Última previsão persistida; recalcula on-demand se velha (>10min). */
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

    const fresh =
      row && now.getTime() - row.startsAt.getTime() <= 10 * 60_000
        ? (row.prediction as unknown as OccupancyForecast)
        : null;
    if (fresh) return fresh;

    try {
      return await this.computeAndStore(tenantId, branchId, now);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Forecast falhou branch=${branchId}: ${message}`);
      return row ? (row.prediction as unknown as OccupancyForecast) : null;
    }
  }
}
