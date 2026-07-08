import { isWithinBudget, startOfLocalDay } from './cost-guard';

describe('cost-guard (núcleo puro)', () => {
  it('startOfLocalDay zera a hora do dia local', () => {
    const d = startOfLocalDay(new Date('2026-07-07T20:34:56.789'));
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
    expect(d.getMilliseconds()).toBe(0);
    expect(d.getDate()).toBe(7);
  });

  it('sem teto (cap<=0) sempre permite', () => {
    expect(isWithinBudget(999999, 0)).toBe(true);
    expect(isWithinBudget(999999, -1)).toBe(true);
  });

  it('bloqueia ao atingir/passar o teto', () => {
    expect(isWithinBudget(0, 500)).toBe(true);
    expect(isWithinBudget(499, 500)).toBe(true);
    expect(isWithinBudget(500, 500)).toBe(false);
    expect(isWithinBudget(600, 500)).toBe(false);
  });
});
