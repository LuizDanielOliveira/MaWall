import { CouponUnavailableException } from './coupons.service';
import { PUBLIC_COUPON_UNAVAILABLE } from '../public-store/public-store-error-copy';

describe('public coupon refusal response', () => {
  it('identifies the coupon instead of looking like an expired delivery quote', () => {
    const error = new CouponUnavailableException();
    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toEqual({
      code: PUBLIC_COUPON_UNAVAILABLE,
      message: expect.stringContaining('cupom'),
    });
  });
});
