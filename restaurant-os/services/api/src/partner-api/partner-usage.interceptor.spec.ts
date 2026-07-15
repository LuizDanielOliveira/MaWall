import { HttpException } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { QuotaExceededException } from '../commercial/usage-reservations.service';
import { PartnerUsageInterceptor } from './partner-usage.interceptor';

function context() {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        partner: {
          credentialId: 'credential-1',
          applicationId: 'application-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          scopes: ['orders:read'],
        },
      }),
    }),
  };
}

describe('PartnerUsageInterceptor', () => {
  it('mapeia quota mensal para 429 sem liberar reserva inexistente', async () => {
    const quota = new QuotaExceededException({
      allowed: false,
      limit: 100,
      consumed: 100,
      reserved: 0,
      requested: 1,
      remaining: 0,
    });
    const usage = {
      reserveForCurrentPeriod: jest.fn().mockRejectedValue(quota),
      finalize: jest.fn(),
      release: jest.fn(),
    };
    const interceptor = new PartnerUsageInterceptor(usage as never);
    const next = { handle: jest.fn(() => of({ ok: true })) };

    let failure: unknown;
    try {
      await firstValueFrom(
        interceptor.intercept(context() as never, next as never),
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(429);
    expect((failure as HttpException).getResponse()).toMatchObject({
      code: 'PARTNER_API_QUOTA_EXCEEDED',
      limit: 100,
      remaining: 0,
    });
    expect(next.handle).not.toHaveBeenCalled();
    expect(usage.release).not.toHaveBeenCalled();
  });

  it('contabiliza tambem requisicoes autenticadas que falham no handler', async () => {
    const usage = {
      reserveForCurrentPeriod: jest
        .fn()
        .mockResolvedValue({ status: 'ACTIVE' }),
      finalize: jest.fn().mockResolvedValue({ status: 'FINALIZED' }),
      release: jest.fn(),
    };
    const interceptor = new PartnerUsageInterceptor(usage as never);
    const domainError = new Error('invalid query');
    const next = { handle: jest.fn(() => throwError(() => domainError)) };

    await expect(
      firstValueFrom(interceptor.intercept(context() as never, next as never)),
    ).rejects.toBe(domainError);
    expect(usage.finalize).toHaveBeenCalledWith(
      'tenant-1',
      'partner_api.requests.monthly',
      expect.stringMatching(/^partner:credential-1:/),
      1,
      { credentialId: 'credential-1', outcome: 'handler_error' },
    );
    expect(usage.release).not.toHaveBeenCalled();
  });

  it('preserva o erro de dominio se a contabilizacao da falha tambem falhar', async () => {
    const usage = {
      reserveForCurrentPeriod: jest
        .fn()
        .mockResolvedValue({ status: 'ACTIVE' }),
      finalize: jest
        .fn()
        .mockRejectedValue(new Error('accounting unavailable')),
      release: jest.fn(),
    };
    const interceptor = new PartnerUsageInterceptor(usage as never);
    const domainError = new Error('forbidden filter');
    const next = { handle: jest.fn(() => throwError(() => domainError)) };

    await expect(
      firstValueFrom(interceptor.intercept(context() as never, next as never)),
    ).rejects.toBe(domainError);
    expect(usage.release).not.toHaveBeenCalled();
  });
});
