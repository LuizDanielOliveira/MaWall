/** O minimo de `SalesPace` (`owner/api/pace-api.ts`) que a curva le. */
export type OwnerPaceInput = {
  asOf: string;
  timeZone: string;
  period: "today" | "7d" | "30d";
  current: { buckets: readonly { start: string; revenueCents: number }[]; totalCents: number };
  previous: {
    buckets: readonly { start: string; revenueCents: number }[];
    totalCents: number;
    totalUntilSameTimeCents: number;
  };
};

/** Uma parada do arrasto: hora cheia ou "agora", com os dois acumulados. */
export type OwnerPaceStop = {
  /** Minutos desde a meia-noite LOCAL da filial. */
  minute: number;
  now: boolean;
  todayCents: number;
  previousCents: number;
};

export type OwnerPaceCurve = {
  timeZone: string;
  /** Agora, em minutos desde a meia-noite local. */
  now: number;
  /** Recorte desenhado, em minutos locais (horas cheias). */
  start: number;
  end: number;
  yMax: number;
  /** As paradas do arrasto, que sao tambem os pontos da linha de hoje. */
  stops: OwnerPaceStop[];
  /** Pontos da linha do dia comparado (acumulado), ate o fim do recorte. */
  previous: { minute: number; cents: number; now: boolean }[];
  /** Horas marcadas no eixo, em minutos locais. */
  ticks: number[];
  /** Nenhuma venda nos dois dias. */
  empty: boolean;
};

export type OwnerPaceGeometry = {
  width: number;
  height: number;
  today: string;
  area: string;
  previous: string;
  stops: { x: number; today: number; previous: number }[];
  ticks: { minute: number; percent: number }[];
};

export function localWallMinute(iso: string | null | undefined, timeZone?: string): number | null;
export function hourlyByWallClock(
  buckets: readonly { start: string; revenueCents: number }[] | null | undefined,
  timeZone?: string,
): number[];
export function curveWindow(
  todayHourly: readonly number[],
  previousHourly: readonly number[],
  nowHour: number,
): { start: number; end: number };
export function curveTicks(start: number, end: number): number[];
export function paceCurve(pace: OwnerPaceInput | null | undefined): OwnerPaceCurve | null;
export function curveGeometry(
  curve: OwnerPaceCurve,
  width: number,
  height: number,
  padding?: { top?: number; bottom?: number },
): OwnerPaceGeometry;
export function stopIndexAt(curve: OwnerPaceCurve | null | undefined, x: number, width: number): number;
export type OwnerReferenceDay = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "lastWeek";
export function referenceDayKey(pace: Pick<OwnerPaceInput, "timeZone" | "previous"> | null | undefined): OwnerReferenceDay;
