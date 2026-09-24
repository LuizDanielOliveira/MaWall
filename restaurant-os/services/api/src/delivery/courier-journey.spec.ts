import {
  appendTracePoint,
  COURIER_TRACE_MAX_POINTS,
  emptyTraceLeg,
  journeyGeometry,
  readTraceLeg,
  traceLegView,
  usableTraceSample,
} from './courier-journey';

const NOW = new Date('2026-09-22T12:00:00.000Z');
const CONSENT = '2026-09-22T11:50:00.000Z';
const fix = (seconds: number, lng = -46.62) => ({
  lat: -23.55,
  lng,
  accuracyMeters: 5,
  at: new Date(NOW.getTime() + seconds * 1_000).toISOString(),
});

describe('observed courier segments', () => {
  it('requires accuracy and a fresh device timestamp; legacy position is not implicit trail consent', () => {
    expect(usableTraceSample({ lat: -23.55, lng: -46.62 }, NOW)).toBeNull();
    expect(
      usableTraceSample(
        {
          lat: -23.55,
          lng: -46.62,
          accuracyMeters: 5,
          recordedAt: NOW.toISOString(),
        },
        NOW,
      ),
    ).not.toBeNull();
    for (const override of [
      { accuracyMeters: 101 },
      { accuracyMeters: Number.NaN },
      { accuracyMeters: 0 },
      { recordedAt: new Date(NOW.getTime() - 60_001).toISOString() },
      { recordedAt: new Date(NOW.getTime() + 15_001).toISOString() },
      { lat: Number.NaN },
      { lat: 0, lng: 0 },
    ])
      expect(
        usableTraceSample(
          {
            lat: -23.55,
            lng: -46.62,
            accuracyMeters: 5,
            recordedAt: NOW.toISOString(),
            ...override,
          },
          NOW,
        ),
      ).toBeNull();
  });

  it('counts only distance between accepted adjacent observed fixes', () => {
    let leg = appendTracePoint(emptyTraceLeg(), fix(0), CONSENT);
    leg = appendTracePoint(leg, fix(30, -46.619), CONSENT);
    expect(leg.meters).toBeGreaterThan(100);
    expect(leg.meters).toBeLessThan(105);
    expect(traceLegView(leg)).toMatchObject({
      samples: 2,
      gaps: 0,
      segments: [
        [
          [-46.62, -23.55],
          [-46.619, -23.55],
        ],
      ],
    });
  });

  it('ignores stale, repeated, too-frequent and stationary noisy fixes', () => {
    const leg = appendTracePoint(emptyTraceLeg(), fix(0), CONSENT);
    expect(appendTracePoint(leg, fix(-1, -46.619), CONSENT)).toBe(leg);
    expect(appendTracePoint(leg, fix(0, -46.619), CONSENT)).toBe(leg);
    expect(appendTracePoint(leg, fix(3, -46.619), CONSENT)).toBe(leg);
    expect(appendTracePoint(leg, fix(30, -46.619999), CONSENT)).toBe(leg);
  });

  it.each([
    [91, -46.619, CONSENT],
    [30, -45.0, CONSENT],
    [30, -46.619, '2026-09-22T12:00:01.000Z'],
  ])(
    'breaks the line across gaps, jumps and renewed consent (%s)',
    (seconds, lng, consent) => {
      const first = appendTracePoint(emptyTraceLeg(), fix(0), CONSENT);
      const leg = appendTracePoint(first, fix(seconds, lng), consent);
      expect(leg.meters).toBe(0);
      expect(traceLegView(leg)).toMatchObject({ samples: 2, gaps: 1 });
      expect(traceLegView(leg).segments).toHaveLength(2);
    },
  );

  it('caps storage and exposes truncation instead of inventing a complete route', () => {
    const initial = appendTracePoint(emptyTraceLeg(), fix(0), CONSENT);
    const full = {
      ...initial,
      points: Array.from(
        { length: COURIER_TRACE_MAX_POINTS },
        () => initial.points[0],
      ),
    };
    const capped = appendTracePoint(full, fix(30, -46.619), CONSENT);
    expect(capped.points).toHaveLength(COURIER_TRACE_MAX_POINTS);
    expect(capped.limited).toBe(true);
    expect(capped.meters).toBe(0);
  });

  it('does not expose malformed persisted data or unbounded planned geometry', () => {
    expect(readTraceLeg(null)).toEqual(emptyTraceLeg());
    expect(
      readTraceLeg({ points: [{ lat: 200, lng: 4 }], meters: Number.NaN }),
    ).toEqual(emptyTraceLeg());
    expect(
      journeyGeometry([
        [Number.NaN, 4],
        [-46, -23],
      ]),
    ).toEqual([[-46, -23]]);
    const geometry = Array.from({ length: 1_000 }, (_, i) => [
      -46 + i / 100_000,
      -23,
    ]);
    const bounded = journeyGeometry(geometry);
    expect(bounded).toHaveLength(500);
    expect(bounded[0]).toEqual(geometry[0]);
    expect(bounded.at(-1)).toEqual(geometry.at(-1));
  });
});
