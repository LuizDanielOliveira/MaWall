export function startOfDayInTimeZone(
  now: Date,
  timeZone: string | undefined,
): Date;

export function periodRangeFrom(
  period: "today" | "24h" | "7d",
  options?: { now?: Date; timeZone?: string },
): { from: string };
