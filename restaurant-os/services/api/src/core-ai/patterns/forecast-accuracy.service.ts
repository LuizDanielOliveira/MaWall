import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { FORECAST_TARGET, type OccupancyForecast } from './forecast.service';

/**
 * Backtest do forecast (Fase 8 / Degrau 1): compara cada previsão JÁ VENCIDA
 * com a ocupação que de fato aconteceu e mede o erro. Sem isso, "melhorar o
 * modelo" é chute; com isso, cada mudança é engenharia medida.
 *
 * Determinístico, sem migração: o resultado vira um AiInsight
 * (type GENERAL, title 'forecast-accuracy') — o mesmo padrão do perfil.
 */

export const ACCURACY_TITLE = 'forecast-accuracy';
export const ACCURACY_STATE_KEY = 'forecast-accuracy';
export const ACCURACY_VERSION = 1;
/** Só mede previsões cuja janela inteira já passou nas últimas 72h. */
const LOOKBACK_HOURS = 72;
const FORECAST_CAP = 300;

export interface ForecastAccuracy {
  version: number;
  computedAt: string;
  /** Nº de pares (janela previstas × realizada) medidos. */
  samples: number;
  forecasts: number;
  /** Erro médio absoluto em MESAS (quanto o número previsto erra, em média). */
  maeMesas: number | null;
  /** Viés: positivo = tende a prever mais cheio do que fica. */
  bias: number | null;
  /** Acurácia direcional: acertou se o salão ia encher/esvaziar/estável. */
  directionalRate: number | null;
  byHorizon: Record<string, { mae: number; samples: number }>;
}

export interface ForecastEntry {
  startsAt: Date;
  windows: Array<{ atMin: number; expectedActive: number }>;
}

export interface SessionInterval {
  openedAt: Date;
  closedAt: Date | null;
}

/** Mesas ativas num instante T: sessões que já tinham aberto e não fecharam. */
export function realizedActiveAt(
  sessions: SessionInterval[],
  at: Date,
  now: Date,
): number {
  const t = at.getTime();
  if (t > now.getTime()) return 0;
  let count = 0;
  for (const session of sessions) {
    if (session.openedAt.getTime() > t) continue;
    if (session.closedAt && session.closedAt.getTime() < t) continue;
    count += 1;
  }
  return count;
}

/** Núcleo PURO do backtest: previsões + sessões reais → métricas de erro. */
export function scoreForecasts(
  forecasts: ForecastEntry[],
  sessions: SessionInterval[],
  now: Date,
): ForecastAccuracy {
  const absErrors: number[] = [];
  const signedErrors: number[] = [];
  const byHorizon = new Map<number, number[]>();
  let directionalHits = 0;
  let directionalTotal = 0;

  for (const forecast of forecasts) {
    const activeAtGen = realizedActiveAt(sessions, forecast.startsAt, now);
    for (const window of forecast.windows) {
      const targetAt = new Date(
        forecast.startsAt.getTime() + window.atMin * 60_000,
      );
      if (targetAt.getTime() > now.getTime()) continue; // janela ainda não venceu
      const realized = realizedActiveAt(sessions, targetAt, now);
      const error = window.expectedActive - realized;
      absErrors.push(Math.abs(error));
      signedErrors.push(error);

      const bucket = byHorizon.get(window.atMin) ?? [];
      bucket.push(Math.abs(error));
      byHorizon.set(window.atMin, bucket);

      // Direção prevista vs realizada (encheu / esvaziou / estável).
      const predictedDir = Math.sign(window.expectedActive - activeAtGen);
      const realizedDir = Math.sign(realized - activeAtGen);
      directionalTotal += 1;
      if (predictedDir === realizedDir) directionalHits += 1;
    }
  }

  const mean = (values: number[]) =>
    values.length
      ? values.reduce((sum, v) => sum + v, 0) / values.length
      : null;

  const byHorizonOut: ForecastAccuracy['byHorizon'] = {};
  for (const [horizon, values] of byHorizon) {
    byHorizonOut[String(horizon)] = {
      mae: Math.round((mean(values) ?? 0) * 100) / 100,
      samples: values.length,
    };
  }

  const round1 = (value: number | null) =>
    value === null ? null : Math.round(value * 100) / 100;

  return {
    version: ACCURACY_VERSION,
    computedAt: now.toISOString(),
    samples: absErrors.length,
    forecasts: forecasts.length,
    maeMesas: round1(mean(absErrors)),
    bias: round1(mean(signedErrors)),
    directionalRate:
      directionalTotal > 0
        ? Math.round((directionalHits / directionalTotal) * 100) / 100
        : null,
    byHorizon: byHorizonOut,
  };
}

@Injectable()
export class ForecastAccuracyService {
  private readonly logger = new Logger(ForecastAccuracyService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<ForecastAccuracy> {
    execution?.signal.throwIfAborted();
    const since = new Date(now.getTime() - LOOKBACK_HOURS * 60 * 60 * 1000);

    const rows = await this.prisma.aiForecast.findMany({
      where: {
        tenantId,
        branchId,
        targetType: FORECAST_TARGET,
        endsAt: { lte: now, gte: since },
      },
      orderBy: { startsAt: 'desc' },
      take: FORECAST_CAP,
      select: { startsAt: true, prediction: true },
    });

    const forecasts: ForecastEntry[] = rows.map((row) => {
      const prediction = row.prediction as unknown as OccupancyForecast;
      return {
        startsAt: row.startsAt,
        windows: (prediction?.windows ?? []).map((window) => ({
          atMin: window.atMin,
          expectedActive: window.expectedActive,
        })),
      };
    });

    // Sessões que podem ter estado abertas em qualquer alvo medido.
    const sessions = await this.prisma.tableSession.findMany({
      where: {
        tenantId,
        branchId,
        openedAt: { lte: now },
        OR: [{ closedAt: null }, { closedAt: { gte: since } }],
      },
      select: { openedAt: true, closedAt: true },
    });

    const accuracy = scoreForecasts(forecasts, sessions, now);

    const data = accuracy as unknown as Prisma.InputJsonValue;
    const summary =
      accuracy.maeMesas !== null
        ? `Mira do forecast: ±${accuracy.maeMesas} mesas em ${accuracy.samples} medições`
        : 'Forecast ainda sem medições vencidas';
    return this.prisma.$transaction(
      async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        const lockIdentity = `core-ai:forecast-accuracy:${tenantId}:${branchId}`;
        await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        const current = await this.findCurrent(tx, tenantId, branchId);
        if (current && isAccuracyAtOrAfter(current, now)) return current;

        await tx.aiInsight.upsert({
          where: {
            tenantId_branchId_stateKey: {
              tenantId,
              branchId,
              stateKey: ACCURACY_STATE_KEY,
            },
          },
          update: {
            type: 'GENERAL',
            title: ACCURACY_TITLE,
            data,
            summary,
            confidence: accuracy.directionalRate,
            createdAt: now,
          },
          create: {
            tenantId,
            branchId,
            stateKey: ACCURACY_STATE_KEY,
            type: 'GENERAL',
            title: ACCURACY_TITLE,
            summary,
            confidence: accuracy.directionalRate,
            data,
            createdAt: now,
          },
        });
        // A mira entra na mesma resposta de /brain/forecast: mesma revisao.
        emitAiRevision(
          this.realtime,
          tenantId,
          branchId,
          AI_REVISION_EVENTS.forecastUpdated,
          { accuracyAt: now.toISOString() },
          now,
        );
        return accuracy;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  /** Última mira medida (para o endpoint/UI). Não recalcula. */
  async latest(
    tenantId: string,
    branchId: string,
  ): Promise<ForecastAccuracy | null> {
    return this.findCurrent(this.prisma, tenantId, branchId).catch(() => null);
  }

  private async findCurrent(
    client: Pick<PrismaService, 'aiInsight'> | Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ): Promise<ForecastAccuracy | null> {
    const keyed = await client.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: ACCURACY_STATE_KEY,
        },
      },
      select: { data: true },
    });
    const keyedAccuracy = parseAccuracy(keyed?.data);
    if (keyedAccuracy) return keyedAccuracy;

    const legacy = await client.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        stateKey: null,
        type: 'GENERAL',
        title: ACCURACY_TITLE,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { data: true },
    });
    return parseAccuracy(legacy?.data);
  }
}

function parseAccuracy(data: unknown): ForecastAccuracy | null {
  if (!data || typeof data !== 'object') return null;
  const candidate = data as ForecastAccuracy;
  return candidate.version === ACCURACY_VERSION ? candidate : null;
}

function isAccuracyAtOrAfter(
  accuracy: ForecastAccuracy,
  scheduledAt: Date,
): boolean {
  const computedAt = Date.parse(accuracy.computedAt);
  return Number.isFinite(computedAt) && computedAt >= scheduledAt.getTime();
}
