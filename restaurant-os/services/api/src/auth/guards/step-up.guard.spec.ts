import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { StepUpGuard } from './step-up.guard';

describe('StepUpGuard', () => {
  function context(user: Record<string, unknown>, authUser: unknown) {
    return {
      switchToHttp: () => ({
        getRequest: () => ({ user, authUser }),
      }),
    } as ExecutionContext;
  }

  const guard = new StepUpGuard({
    get: jest.fn((_key: string, fallback: number) => fallback),
  } as never);

  it('accepts a recent MFA proof', () => {
    expect(
      guard.canActivate(
        context(
          {
            sub: 'user-1',
            amr: ['pwd', 'mfa'],
            mfaVerifiedAt: Math.floor(Date.now() / 1000),
          },
          { id: 'user-1' },
        ),
      ),
    ).toBe(true);
  });

  it('rejects missing and expired proofs with a machine-readable response', () => {
    expect(() =>
      guard.canActivate(context({ sub: 'user-1', amr: ['pwd'] }, {})),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(
        context(
          {
            sub: 'user-1',
            amr: ['pwd', 'mfa'],
            mfaVerifiedAt: Math.floor(Date.now() / 1000) - 301,
          },
          {},
        ),
      ),
    ).toThrow(ForbiddenException);
  });
});
