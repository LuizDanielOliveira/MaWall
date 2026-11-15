import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { readBranchRegionalization } from '../../settings/branch-regionalization';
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

/**
 * Memória temporal do CoreAI (Fase 8-A): destila o histórico REAL da filial
 * (sessões fechadas, transições de status, tickets, contas) em um perfil
 * operacional por bucket. Determinístico, auditável, zero LLM.
 *
 * Persistência: uma linha singleton em AiInsight, identificada por stateKey,
 * com o perfil versionado em `data`. O índice único torna retries concorrentes
 * seguros sem restringir os demais insights históricos.
 * Regra de honestidade: bucket com amostra < MIN_SAMPLE não opina.
 */

export const PROFILE_TITLE = 'branch-operating-profile';
export const PROFILE_STATE_KEY = 'branch-operating-profile';
export const PROFILE_VERSION = 2;
export const MIN_SAMPLE = 5;
/** Sessões fora deste intervalo são outliers (seed antigo/erro operacional). */
export const STAY_MIN_VALID_MIN = 2;
export const STAY_MAX_VALID_MIN = 12 * 60;
const HISTORY_ROW_CAP = 5_000;

export type Daypart = 'manha' | 'almoco' | 'tarde' | 'jantar' | 'noite';
export type SizeBand = '1-2' | '3-4' | '5+';

export interface BucketStat {
  medianMin: number;
  sample: number;
}

export interface OperatingProfile {
  version: number;
  computedAt: string;
  timeZone: string;
  occupancyMeta: {
    method: 'duration-weighted';
    coverage: 'closed-shift-hours';
    truncated: boolean;
    sampleDates: Record<string, string[]>;
  };
  windowDays: number;
  sessionsSampled: number;
  /** chave `${weekday}|${daypart}|${band}` e agregada `any|${daypart}|${band}` */
  stayByBucket: Record<string, BucketStat>;
  stayOverallMin: number | null;
  cleaningMedianMin: number | null;
  paymentMedianMin: number | null;
  /** chave = tipo da estação (KITCHEN/BAR/...) */
  prepByStation: Record<string, BucketStat>;
  /** chave = daypart */
  ticketByDaypart: Record<string, { avgCents: number; sample: number }>;
  /** chave `${weekday}|${hour}` → média de mesas ativas simultâneas */
  occupancyCurve: Record<string, { avgActive: number; sample: number }>;
}

export function branchClock(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    dateKey,
    weekday: new Date(`${dateKey}T12:00:00Z`).getUTCDay(),
    hour: Number(parts.hour),
  };
}

export function daypartOf(date: Date, timeZone: string): Daypart {
  const hour = branchClock(date, timeZone).hour;
  if (hour >= 5 && hour <= 10) return 'manha';
  if (hour >= 11 && hour <= 14) return 'almoco';
  if (hour >= 15 && hour <= 17) return 'tarde';
  if (hour >= 18 && hour <= 22) return 'jantar';
  return 'noite';
}

export function sizeBandOf(partySize: number): SizeBand {
  if (partySize <= 2) return '1-2';
  if (partySize <= 4) return '3-4';
  return '5+';
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[middle - 1] + sorted[middle]) / 2)
    : Math.round(sorted[middle]);
}

/**
 * Permanência esperada (min) para uma mesa aberta em `openedAt` com
 * `partySize` pessoas. Cadeia de fallback honesta:
 * bucket exato → bucket sem dia-da-semana → mediana global → null.
 */
export function expectedStayMin(
  profile: OperatingProfile | null,
  openedAt: Date,
  partySize: number,
): number | null {
  if (!profile) return null;
  const daypart = daypartOf(openedAt, profile.timeZone);
  const band = sizeBandOf(Math.max(1, partySize));
  const exact =
    profile.stayByBucket[
      `${branchClock(openedAt, profile.timeZone).weekday}|${daypart}|${band}`
    ];
  if (exact && exact.sample >= MIN_SAMPLE) return exact.medianMin;
  const byDaypart = profile.stayByBucket[`any|${daypart}|${band}`];
  if (byDaypart && byDaypart.sample >= MIN_SAMPLE) return byDaypart.medianMin;
  return profile.stayOverallMin;
}

/** Média de mesas ativas do padrão histórico para (weekday, hour). */
export function curveAverage(
  profile: OperatingProfile | null,
  weekday: number,
  hour: number,
): { avgActive: number; sample: number } | null {
  if (!profile) return null;
  const point = profile.occupancyCurve[`${weekday}|${hour}`];
  if (!point || point.sample < 3) return null;
  return point;
}

type SessionRow = {
  openedAt: Date;
  closedAt: Date | null;
  partySize: number | null;
};

type StatusRow = {
  tableId: string;
  fromStatus: string | null;
  toStatus: string;
  createdAt: Date;
};

/** Closed shifts establish observed service windows, including hours with zero visits.
 * Half-open session intervals contribute table-minutes; repeated DST hours use
 * their actual duration. Partial boundary hours and truncated history are excluded.
 */
export function buildOccupancyCurve(input: {
  now: Date;
  timeZone: string;
  windowDays: number;
  sessions: SessionRow[];
  observedWindows?: Array<{ openedAt: Date; closedAt: Date | null }>;
  historyTruncated?: boolean;
}) {
  const occupancyCurve: OperatingProfile['occupancyCurve'] = {};
  const sampleDates: Record<string, string[]> = {};
  if (input.historyTruncated) return { occupancyCurve, sampleDates };
  const from = input.now.getTime() - input.windowDays * 86_400_000;
  const to = input.now.getTime();
  const windows = (input.observedWindows ?? [])
    .filter((row) => row.closedAt)
    .map((row) => [
      Math.max(from, row.openedAt.getTime()),
      Math.min(to, row.closedAt!.getTime()),
    ])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  const merged: number[][] = [];
  for (const window of windows) {
    const previous = merged[merged.length - 1];
    if (previous && window[0] <= previous[1])
      previous[1] = Math.max(previous[1], window[1]);
    else merged.push([...window]);
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: input.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const clockKey = (instant: number) => {
    const parts = Object.fromEntries(
      formatter.formatToParts(instant).map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}|${Number(parts.hour)}`;
  };
  // Scan only observed service windows; cost is independent of session count.
  const slots = new Map<string, { minutes: number; intervals: number[][] }>();
  for (const [start, end] of merged) {
    for (
      let cursor = Math.ceil(start / 60_000) * 60_000;
      cursor + 60_000 <= end;
      cursor += 60_000
    ) {
      const key = clockKey(cursor);
      const slot = slots.get(key) ?? { minutes: 0, intervals: [] };
      slot.minutes += 1;
      const last = slot.intervals[slot.intervals.length - 1];
      if (last && last[1] === cursor) last[1] += 60_000;
      else slot.intervals.push([cursor, cursor + 60_000]);
      slots.set(key, slot);
    }
  }
  const validSlots = [...slots.entries()].filter(([key, slot]) => {
    // A calendar boundary cut by the query range is not a complete hour.
    const intervals = slot.intervals;
    return (
      slot.minutes >= 60 &&
      intervals.length === 1 &&
      clockKey(intervals[0][0] - 60_000) !== key &&
      clockKey(intervals[intervals.length - 1][1]) !== key
    );
  });
  for (const [key, slot] of validSlots) {
    let tableMs = 0;
    for (const session of input.sessions) {
      const a = session.openedAt.getTime();
      const b = session.closedAt?.getTime() ?? to;
      for (const [start, end] of slot.intervals)
        tableMs += Math.max(0, Math.min(b, end) - Math.max(a, start));
    }
    const [dateKey, hour] = key.split('|');
    const weekday = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
    const bucket = `${weekday}|${hour}`;
    const aggregate = occupancyCurve[bucket] ?? { avgActive: 0, sample: 0 };
    aggregate.avgActive += tableMs / (slot.minutes * 60_000);
    aggregate.sample++;
    occupancyCurve[bucket] = aggregate;
    (sampleDates[bucket] ??= []).push(dateKey);
  }
  for (const value of Object.values(occupancyCurve))
    value.avgActive = Math.round((value.avgActive / value.sample) * 100) / 100;
  return { occupancyCurve, sampleDates };
}

/** Núcleo puro do cálculo do perfil — recebe linhas, devolve o perfil. */
export function buildProfile(input: {
  now: Date;
  timeZone: string;
  observedWindows?: Array<{ openedAt: Date; closedAt: Date | null }>;
  historyTruncated?: boolean;
  windowDays: number;
  sessions: SessionRow[];
  statusHistory: StatusRow[];
  prepTimes: Array<{ stationType: string; minutes: number }>;
  closedBills: Array<{ closedAt: Date; totalCents: number }>;
}): OperatingProfile {
  const stayValues: number[] = [];
  const stayBuckets = new Map<string, number[]>();

  for (const session of input.sessions) {
    if (!session.closedAt) continue;
    const minutes = Math.round(
      (session.closedAt.getTime() - session.openedAt.getTime()) / 60_000,
    );
    if (minutes < STAY_MIN_VALID_MIN || minutes > STAY_MAX_VALID_MIN) continue;

    stayValues.push(minutes);
    const weekday = branchClock(session.openedAt, input.timeZone).weekday;
    const daypart = daypartOf(session.openedAt, input.timeZone);
    const band = sizeBandOf(Math.max(1, session.partySize ?? 2));
    for (const key of [
      `${weekday}|${daypart}|${band}`,
      `any|${daypart}|${band}`,
    ]) {
      const bucket = stayBuckets.get(key) ?? [];
      bucket.push(minutes);
      stayBuckets.set(key, bucket);
    }
  }

  const stayByBucket: Record<string, BucketStat> = {};
  for (const [key, values] of stayBuckets) {
    const med = median(values);
    if (med !== null)
      stayByBucket[key] = { medianMin: med, sample: values.length };
  }

  const { occupancyCurve, sampleDates } = buildOccupancyCurve(input);

  // Limpeza (DIRTY→AVAILABLE) e espera de pagamento (→WAITING_PAYMENT→saída):
  // pareia transições consecutivas da MESMA mesa.
  const byTable = new Map<string, StatusRow[]>();
  for (const row of input.statusHistory) {
    const rows = byTable.get(row.tableId) ?? [];
    rows.push(row);
    byTable.set(row.tableId, rows);
  }
  const cleaningValues: number[] = [];
  const paymentValues: number[] = [];
  for (const rows of byTable.values()) {
    rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const next = rows
        .slice(index + 1)
        .find((candidate) => candidate.createdAt > row.createdAt);
      if (!next) continue;
      const minutes = Math.round(
        (next.createdAt.getTime() - row.createdAt.getTime()) / 60_000,
      );
      if (minutes <= 0 || minutes > STAY_MAX_VALID_MIN) continue;
      if (row.toStatus === 'DIRTY' && next.toStatus === 'AVAILABLE') {
        cleaningValues.push(minutes);
      }
      if (row.toStatus === 'WAITING_PAYMENT') {
        paymentValues.push(minutes);
      }
    }
  }

  const prepBuckets = new Map<string, number[]>();
  for (const prep of input.prepTimes) {
    if (prep.minutes <= 0 || prep.minutes > 240) continue;
    const bucket = prepBuckets.get(prep.stationType) ?? [];
    bucket.push(prep.minutes);
    prepBuckets.set(prep.stationType, bucket);
  }
  const prepByStation: Record<string, BucketStat> = {};
  for (const [station, values] of prepBuckets) {
    const med = median(values);
    if (med !== null)
      prepByStation[station] = { medianMin: med, sample: values.length };
  }

  const ticketBuckets = new Map<string, number[]>();
  for (const bill of input.closedBills) {
    if (bill.totalCents <= 0) continue;
    const daypart = daypartOf(bill.closedAt, input.timeZone);
    const bucket = ticketBuckets.get(daypart) ?? [];
    bucket.push(bill.totalCents);
    ticketBuckets.set(daypart, bucket);
  }
  const ticketByDaypart: Record<string, { avgCents: number; sample: number }> =
    {};
  for (const [daypart, values] of ticketBuckets) {
    ticketByDaypart[daypart] = {
      avgCents: Math.round(
        values.reduce((sum, v) => sum + v, 0) / values.length,
      ),
      sample: values.length,
    };
  }

  return {
    version: PROFILE_VERSION,
    computedAt: input.now.toISOString(),
    timeZone: input.timeZone,
    occupancyMeta: {
      method: 'duration-weighted',
      coverage: 'closed-shift-hours',
      truncated: Boolean(input.historyTruncated),
      sampleDates,
    },
    windowDays: input.windowDays,
    sessionsSampled: stayValues.length,
    stayByBucket,
    stayOverallMin: median(stayValues),
    cleaningMedianMin: median(cleaningValues),
    paymentMedianMin: median(paymentValues),
    prepByStation,
    ticketByDaypart,
    occupancyCurve,
  };
}

@Injectable()
export class PatternService {
  private readonly logger = new Logger(PatternService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** Recalcula o perfil da filial a partir do histórico e persiste. */
  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    windowDays = 60,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<OperatingProfile> {
    execution?.signal.throwIfAborted();
    const persisted = await this.prisma.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: PROFILE_STATE_KEY,
        },
      },
      select: { data: true },
    });
    const persistedProfile = parseProfile(persisted?.data);
    if (persistedProfile && isProfileAtOrAfter(persistedProfile, now)) {
      return persistedProfile;
    }

    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);

    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId,
      branchId,
    });
    const [sessions, statusHistory, tickets, bills, shifts] = await Promise.all(
      [
        this.prisma.tableSession.findMany({
          where: {
            tenantId,
            branchId,
            openedAt: { lt: now },
            OR: [{ closedAt: { gte: since } }, { closedAt: null }],
          },
          orderBy: { openedAt: 'desc' },
          take: HISTORY_ROW_CAP,
          select: { openedAt: true, closedAt: true, partySize: true },
        }),
        this.prisma.tableStatusHistory.findMany({
          where: { tenantId, branchId, createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: HISTORY_ROW_CAP,
          select: {
            tableId: true,
            fromStatus: true,
            toStatus: true,
            createdAt: true,
          },
        }),
        this.prisma.kitchenTicket.findMany({
          where: {
            tenantId,
            branchId,
            createdAt: { gte: since },
            readyAt: { not: null },
            // Pronto pelo tempo (15/11/2026): o perfil de preparo e tempo de
            // cozinha medido, entao so o pronto da cozinha (`KITCHEN`) e o de
            // antes da coluna (NULL). O confirmado pelo tempo e o marcado
            // antes ficam fora. Com `OR` e nao `{ not: ... }`, que no SQL
            // deixaria o NULL de fora.
            OR: [{ readyHow: null }, { readyHow: 'KITCHEN' }],
          },
          orderBy: { createdAt: 'desc' },
          take: HISTORY_ROW_CAP,
          select: {
            createdAt: true,
            readyAt: true,
            kitchenStation: { select: { type: true } },
          },
        }),
        this.prisma.bill.findMany({
          where: {
            tenantId,
            branchId,
            closedAt: { not: null, gte: since },
            totalCents: { gt: 0 },
          },
          orderBy: { closedAt: 'desc' },
          take: HISTORY_ROW_CAP,
          select: { closedAt: true, totalCents: true },
        }),
        this.prisma.shift.findMany({
          where: { tenantId, branchId, closedAt: { gte: since, lte: now } },
          orderBy: { openedAt: 'desc' },
          take: HISTORY_ROW_CAP,
          select: { openedAt: true, closedAt: true },
        }),
      ],
    );

    const profile = buildProfile({
      now,
      timeZone: regionalization.timeZone,
      observedWindows: shifts,
      historyTruncated:
        sessions.length >= HISTORY_ROW_CAP || shifts.length >= HISTORY_ROW_CAP,
      windowDays,
      sessions,
      statusHistory,
      prepTimes: tickets.map((ticket) => ({
        stationType: ticket.kitchenStation?.type ?? 'KITCHEN',
        minutes: Math.round(
          ((ticket.readyAt as Date).getTime() - ticket.createdAt.getTime()) /
            60_000,
        ),
      })),
      closedBills: bills.map((bill) => ({
        closedAt: bill.closedAt as Date,
        totalCents: bill.totalCents,
      })),
    });

    return this.prisma.$transaction(
      async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        const lockIdentity = `core-ai:profile:${tenantId}:${branchId}`;
        await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        // O cálculo ocorre fora da transação. A releitura sob lock impede que
        // um job antigo, que terminou depois, sobrescreva um perfil mais novo.
        const current = await tx.aiInsight.findUnique({
          where: {
            tenantId_branchId_stateKey: {
              tenantId,
              branchId,
              stateKey: PROFILE_STATE_KEY,
            },
          },
          select: { data: true },
        });
        const currentProfile = parseProfile(current?.data);
        if (currentProfile && isProfileAtOrAfter(currentProfile, now)) {
          return currentProfile;
        }

        const data = profile as unknown as Prisma.InputJsonValue;
        await tx.aiInsight.upsert({
          where: {
            tenantId_branchId_stateKey: {
              tenantId,
              branchId,
              stateKey: PROFILE_STATE_KEY,
            },
          },
          update: {
            data,
            summary: profileSummary(profile),
            createdAt: now,
          },
          create: {
            tenantId,
            branchId,
            stateKey: PROFILE_STATE_KEY,
            type: 'GENERAL',
            title: PROFILE_TITLE,
            summary: profileSummary(profile),
            data,
            createdAt: now,
          },
        });
        emitAiRevision(
          this.realtime,
          tenantId,
          branchId,
          AI_REVISION_EVENTS.profileUpdated,
          { computedAt: now.toISOString() },
          now,
        );
        return profile;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  /** Lê o perfil vigente; se ausente ou velho (>24h), recalcula on-demand. */
  /** Read-only view for request paths that must never refresh persisted state. */
  async peekProfile(
    tenantId: string,
    branchId: string,
  ): Promise<OperatingProfile | null> {
    const row = await this.prisma.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: PROFILE_STATE_KEY,
        },
      },
      select: { data: true },
    });
    return parseProfile(row?.data);
  }

  async getProfile(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<OperatingProfile | null> {
    execution?.signal.throwIfAborted();
    const row = await this.prisma.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: PROFILE_STATE_KEY,
        },
      },
      select: { data: true, createdAt: true },
    });

    const parsed = parseProfile(row?.data);
    const stale =
      !row || now.getTime() - row.createdAt.getTime() > 24 * 60 * 60 * 1000;
    if (parsed && !stale) return parsed;

    try {
      return execution
        ? await this.computeAndStore(
            tenantId,
            branchId,
            now,
            undefined,
            execution,
          )
        : await this.computeAndStore(tenantId, branchId, now);
    } catch (error) {
      execution?.signal.throwIfAborted();
      this.logger.warn(
        JSON.stringify({
          event: 'core_ai_pattern_refresh_failed',
          branchRef: opaqueOperationalRef(branchId),
          ...safeErrorDescriptor(error),
        }),
      );
      return parsed;
    }
  }
}

function parseProfile(data: unknown): OperatingProfile | null {
  if (!data || typeof data !== 'object') return null;
  const candidate = data as OperatingProfile;
  if (candidate.version !== PROFILE_VERSION) return null;
  return candidate;
}

function isProfileAtOrAfter(
  profile: OperatingProfile,
  scheduledAt: Date,
): boolean {
  const computedAt = Date.parse(profile.computedAt);
  return Number.isFinite(computedAt) && computedAt >= scheduledAt.getTime();
}

function profileSummary(profile: OperatingProfile): string {
  const stay = profile.stayOverallMin
    ? `${profile.stayOverallMin}min`
    : 'sem dados';
  return `Perfil operacional: permanência mediana ${stay} em ${profile.sessionsSampled} sessões (janela ${profile.windowDays}d)`;
}
