import { BadRequestException } from '@nestjs/common';
import { localDate, resolveImpactWindows } from './impact-window';

describe('impact window', () => {
  it('uses the branch timezone instead of the process timezone', () => {
    const windows = resolveImpactWindows({
      from: '2026-07-14',
      to: '2026-07-14',
      timezone: 'America/Sao_Paulo',
    });

    expect(windows.current.startAt.toISOString()).toBe(
      '2026-07-14T03:00:00.000Z',
    );
    expect(windows.current.endExclusiveAt.toISOString()).toBe(
      '2026-07-15T03:00:00.000Z',
    );
    expect(windows.baseline.from).toBe('2026-07-13');
    expect(windows.baseline.to).toBe('2026-07-13');
  });

  it('preserves daylight-saving boundaries', () => {
    const windows = resolveImpactWindows({
      from: '2026-03-08',
      to: '2026-03-08',
      timezone: 'America/New_York',
    });

    expect(
      windows.current.endExclusiveAt.getTime() -
        windows.current.startAt.getTime(),
    ).toBe(23 * 60 * 60 * 1000);
  });

  it('rejects invalid or unbounded ranges', () => {
    expect(() =>
      resolveImpactWindows({
        from: '2026-02-30',
        timezone: 'UTC',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveImpactWindows({
        from: '2026-01-01',
        to: '2026-05-01',
        timezone: 'UTC',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveImpactWindows({
        from: '2026-07-15',
        timezone: 'America/Sao_Paulo',
        now: new Date('2026-07-14T18:00:00.000Z'),
      }),
    ).toThrow(BadRequestException);
  });

  it('formats today in the requested timezone', () => {
    expect(
      localDate(new Date('2026-07-14T01:00:00.000Z'), 'America/Sao_Paulo'),
    ).toBe('2026-07-13');
  });
});
