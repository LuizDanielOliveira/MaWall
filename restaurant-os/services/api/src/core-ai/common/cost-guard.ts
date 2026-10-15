/** Início do dia LOCAL (para somar o gasto "de hoje"). */
export function startOfLocalDay(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}
