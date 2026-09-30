import assert from "node:assert/strict";
import test from "node:test";
import { isPublishedScheduleSlot, publishedScheduleDays } from "./schedule-slots.ts";

const schedule = { enabled: true, minLeadMinutes: 30, maxDays: 2, slotMinutes: 30 };
test("slots use published timezone, lead, window and exclude closing instant", () => {
  const days = publishedScheduleDays({ timezone: "America/Sao_Paulo", schedule,
    openingHours: [{ weekday: 3, opensAt: "10:00", closesAt: "12:00" }] }, Date.parse("2026-09-30T10:20:00-03:00"));
  assert.deepEqual(days, [{ day: "2026-09-30", slots: ["2026-09-30T11:00", "2026-09-30T11:30"] }]);
});
test("overnight slots include yesterday's window and deduplicate overlaps", () => {
  const days = publishedScheduleDays({ timezone: "America/Sao_Paulo", schedule,
    openingHours: [{ weekday: 2, opensAt: "23:00", closesAt: "02:00" }, { weekday: 3, opensAt: "01:00", closesAt: "02:00" }] }, Date.parse("2026-09-30T00:00:00-03:00"));
  assert.deepEqual(days[0]?.slots, ["2026-09-30T00:30", "2026-09-30T01:00", "2026-09-30T01:30"]);
});
test("published 10-minute lead and 14-day horizon are honored, disabled/absent hours invent nothing", () => {
  const settings = { ...schedule, minLeadMinutes: 10, maxDays: 14, slotMinutes: 15 };
  const store = { timezone: "America/Sao_Paulo", schedule: settings, openingHours: [{ weekday: 3, opensAt: "10:00", closesAt: "11:00" }] };
  const days = publishedScheduleDays(store, Date.parse("2026-09-30T10:00:00-03:00"));
  assert.equal(days[0]?.slots[0], "2026-09-30T10:15");
  assert.equal(days.at(-1)?.day, "2026-10-14");
  assert.deepEqual(publishedScheduleDays({ ...store, schedule: { ...settings, enabled: false } }, Date.now()), []);
  assert.deepEqual(publishedScheduleDays({ ...store, openingHours: undefined }, Date.now()), []);
});
test("DST nonexistent wall slots are excluded instead of silently moved", () => {
  const days = publishedScheduleDays({ timezone: "America/New_York", schedule,
    openingHours: [{ weekday: 0, opensAt: "01:00", closesAt: "04:00" }] }, Date.parse("2026-03-08T00:00:00-05:00"));
  assert.deepEqual(days[0]?.slots, ["2026-03-08T01:00", "2026-03-08T01:30", "2026-03-08T03:00", "2026-03-08T03:30"]);
});
test("membership agrees with published slots, rejects closing/off-grid, includes previous overnight window", () => {
  const store = { timezone: 'America/Sao_Paulo', schedule,
    openingHours: [{ weekday: 2, opensAt: '23:00', closesAt: '02:00' }] };
  const days = publishedScheduleDays(store, Date.parse('2026-09-30T00:00:00-03:00'));
  for (const day of days) for (const slot of day.slots) assert.equal(isPublishedScheduleSlot(store, slot), true);
  assert.equal(isPublishedScheduleSlot(store, '2026-09-30T01:30'), true);
  assert.equal(isPublishedScheduleSlot(store, '2026-09-30T02:00'), false);
  assert.equal(isPublishedScheduleSlot(store, '2026-09-30T01:15'), false);
  assert.equal(isPublishedScheduleSlot(store, '2026-09-30T23:00'), false);
});
