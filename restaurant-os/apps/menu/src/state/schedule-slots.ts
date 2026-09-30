import type { Store } from "../api";
import { resolveSchedule } from "./schedule.ts";

export type ScheduleDaySlots = { day: string; slots: string[] };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const clockMinutes = (clock: string) => /^\d{2}:\d{2}$/.test(clock)
  && Number(clock.slice(0, 2)) < 24 && Number(clock.slice(3)) < 60
  ? Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) : null;
const dateIn = (at: number, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
};
const nextDate = (date: string, delta: number) => new Date(Date.parse(`${date}T12:00:00Z`) + delta * DAY).toISOString().slice(0, 10);

/** Cheap membership check after resolveSchedule/lead/horizon validation. */
export function isPublishedScheduleSlot(store: Pick<Store, "openingHours" | "schedule">, local: string): boolean {
  if (!store.openingHours || store.schedule?.enabled === false || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return false;
  const clock = clockMinutes(local.slice(11));
  const weekday = new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay();
  const step = store.schedule?.slotMinutes ?? 15;
  if (clock === null || !Number.isSafeInteger(step) || step < 1) return false;
  return store.openingHours.some(window => {
    const start = clockMinutes(window.opensAt), stop = clockMinutes(window.closesAt);
    if (start === null || stop === null || start === stop) return false;
    const at = window.weekday === weekday ? clock : window.weekday === (weekday + 6) % 7 && stop < start ? clock + 1440 : -1;
    const end = stop > start ? stop : stop + 1440;
    return at >= start && at < end && (at - start) % step === 0;
  });
}

/** Published opening windows only. No guessed capacity, exceptions or fee. */
export function publishedScheduleDays(store: Pick<Store, "timezone" | "openingHours" | "schedule">, nowMs: number): ScheduleDaySlots[] {
  if (store.schedule?.enabled === false || !store.openingHours) return [];
  const minLead = store.schedule?.minLeadMinutes ?? 30;
  const maxDays = store.schedule?.maxDays ?? 7;
  const step = store.schedule?.slotMinutes ?? 15;
  if (!Number.isSafeInteger(minLead) || minLead < 0 || !Number.isSafeInteger(maxDays) || maxDays < 1 || maxDays > 14
    || !Number.isSafeInteger(step) || step < 1 || step > 60 || !Number.isFinite(nowMs)) return [];
  const today = dateIn(nowMs, store.timezone);
  const floor = nowMs + minLead * MINUTE;
  const ceiling = nowMs + maxDays * DAY;
  const map = new Map<string, Set<string>>();
  // Yesterday contributes after-midnight slots for overnight opening windows.
  for (let offset = -1; offset <= maxDays; offset += 1) {
    const openingDay = nextDate(today, offset);
    const weekday = new Date(`${openingDay}T12:00:00Z`).getUTCDay();
    for (const window of store.openingHours.filter(window => window.weekday === weekday)) {
      const start = clockMinutes(window.opensAt), stop = clockMinutes(window.closesAt);
      if (start === null || stop === null || start === stop) continue;
      const end = stop > start ? stop : stop + 1440;
      for (let minute = start; minute < end; minute += step) {
        const date = minute >= 1440 ? nextDate(openingDay, 1) : openingDay;
        const clock = minute % 1440;
        const local = `${date}T${String(Math.floor(clock / 60)).padStart(2, "0")}:${String(clock % 60).padStart(2, "0")}`;
        const choice = resolveSchedule(local, store.timezone);
        if (!choice || choice.atMs < floor || choice.atMs > ceiling) continue;
        const slots = map.get(date) ?? new Set<string>(); slots.add(local); map.set(date, slots);
      }
    }
  }
  return [...map].sort(([a], [b]) => a.localeCompare(b)).map(([day, slots]) => ({ day, slots: [...slots].sort() }));
}

export function scheduleDayLabel(day: string, today: string, locale: string): { relative: "today" | "tomorrow" | null; label: string; date: string } {
  const at = new Date(`${day}T12:00:00Z`);
  return { relative: day === today ? "today" : day === nextDate(today, 1) ? "tomorrow" : null,
    label: new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(at),
    date: new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(at) };
}
export const scheduleToday = dateIn;
