import { startOfLocalDay } from './cost-guard';

describe('cost-guard (núcleo puro)', () => {
  it('startOfLocalDay zera a hora do dia local', () => {
    const d = startOfLocalDay(new Date('2026-07-07T20:34:56.789'));
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
    expect(d.getMilliseconds()).toBe(0);
    expect(d.getDate()).toBe(7);
  });
});
