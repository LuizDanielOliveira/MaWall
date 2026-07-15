import { decideUsage } from './commercial.types';

describe('commercial quota decisions', () => {
  it('keeps unlimited entitlements unlimited', () => {
    expect(decideUsage(null, 10_000, 500, 20)).toEqual({
      allowed: true,
      limit: null,
      consumed: 10_000,
      reserved: 500,
      requested: 20,
      remaining: null,
    });
  });

  it('includes in-flight reservations before allowing a request', () => {
    expect(decideUsage(100, 70, 20, 11)).toMatchObject({
      allowed: false,
      remaining: 0,
    });
    expect(decideUsage(100, 70, 20, 10)).toMatchObject({
      allowed: true,
      remaining: 0,
    });
  });
});
