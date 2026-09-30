import { useMemo, useState } from "react";
import type { Store } from "../api";
import { publishedScheduleDays, scheduleDayLabel, scheduleToday } from "../state/schedule-slots";
import { tx } from "../strings-checkout";

export function ScheduleSlots({ store, value, nowMs, disabled, onChange }: {
  store: Store; value: string; nowMs: number; disabled: boolean; onChange: (value: string) => void;
}) {
  const minute = Math.floor(nowMs / 60_000);
  const days = useMemo(() => publishedScheduleDays(store, nowMs), [store.timezone, store.openingHours, store.schedule, minute]);
  const [browsedDay, setBrowsedDay] = useState<string | null>(null);
  const selectedDay = browsedDay && days.some(day => day.day === browsedDay) ? browsedDay
    : days.some(day => day.day === value.slice(0, 10)) ? value.slice(0, 10) : days[0]?.day;
  const slots = days.find(day => day.day === selectedDay)?.slots ?? [];
  return <div className="shop-schedule-slots">
    <div className="shop-schedule-slots__days" role="group" aria-label={tx.checkout.chooseDay}>
      {days.map(day => {
        const label = scheduleDayLabel(day.day, scheduleToday(nowMs, store.timezone), store.locale);
        return <button type="button" key={day.day} disabled={disabled} aria-pressed={day.day === selectedDay}
          onClick={() => { setBrowsedDay(day.day); if (day.slots[0]) onChange(day.slots[0]); }}>
          <strong>{label.relative === "today" ? tx.checkout.today : label.relative === "tomorrow" ? tx.checkout.tomorrow : label.label}</strong>
          <span>{label.date}</span>
        </button>;
      })}
    </div>
    <div className="shop-schedule-slots__times" role="group" aria-label={tx.checkout.chooseTime}>
      {slots.map(slot => <button type="button" disabled={disabled} key={slot} aria-pressed={slot === value}
        onClick={() => onChange(slot)}>{slot.slice(11)}</button>)}
    </div>
    {!slots.length ? <p className="shop-field__hint" role="status">{tx.checkout.noSlots}</p> : null}
  </div>;
}
