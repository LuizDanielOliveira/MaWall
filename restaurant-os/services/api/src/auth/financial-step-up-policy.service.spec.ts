import { FinancialStepUpPolicy } from './financial-step-up-policy.service';

describe('FinancialStepUpPolicy', () => {
  const now = () => Math.floor(Date.now() / 1000);

  function policy(mfaEnabled = true) {
    const isEnabled = jest.fn().mockResolvedValue(mfaEnabled);
    return {
      service: new FinancialStepUpPolicy(
        {
          get: jest.fn((key: string, fallback: number) =>
            key === 'FINANCIAL_STEP_UP_DISCOUNT_CENTS' ? 5_000 : fallback,
          ),
        } as never,
        { isEnabled } as never,
      ),
      isEnabled,
    };
  }

  it('defines the high-discount boundary in integer cents', () => {
    const { service } = policy();
    expect(service.isHighDiscount(4_999)).toBe(false);
    expect(service.isHighDiscount(5_000)).toBe(true);
  });

  it.each([
    { amr: ['pwd'], mfaVerifiedAt: now() },
    { amr: ['pwd', 'mfa'], mfaVerifiedAt: now() - 301 },
    // Longe o bastante para o caso nao flutuar enquanto outras suites rodam.
    { amr: ['pwd', 'mfa'], mfaVerifiedAt: now() + 3_600 },
  ])('rejects absent, expired or future proof: %o', async (claims) => {
    const { service } = policy(true);
    await expect(
      service.require(
        {
          sub: 'user-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: 'u@example.test',
          ...claims,
        },
        'bill.payment.reverse',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'MFA_STEP_UP_REQUIRED' }),
    });
  });

  it('accepts a recent proof without reading MFA state', async () => {
    const { service, isEnabled } = policy(true);
    await expect(
      service.require(
        {
          sub: 'user-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: 'u@example.test',
          amr: ['pwd', 'mfa'],
          mfaVerifiedAt: now(),
        },
        'cash-register.reopen',
      ),
    ).resolves.toBeUndefined();
    expect(isEnabled).not.toHaveBeenCalled();
  });

  it('rejects a recent proof if it belongs to an impersonated session', async () => {
    const { service, isEnabled } = policy(true);
    await expect(
      service.require(
        {
          sub: 'target-1',
          act: { sub: 'support-1' },
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: 'target@example.test',
          amr: ['pwd', 'mfa'],
          mfaVerifiedAt: now(),
        },
        'bill.payment.reverse',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN',
      }),
    });
    expect(isEnabled).not.toHaveBeenCalled();
  });
});
