import { ExecutionContext, HttpException } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { PlatformActivityInterceptor } from './platform-activity.interceptor';

function setup(
  options: {
    path?: string;
    tenantId?: string | null;
    type?: string;
    status?: number;
  } = {},
) {
  const emitToPlatform = jest.fn();
  const interceptor = new PlatformActivityInterceptor({
    emitToPlatform,
  } as never);
  const req = {
    method: 'post',
    originalUrl: options.path ?? '/api/orders?secret=hidden',
    user:
      options.tenantId === null
        ? undefined
        : {
            tenantId: options.tenantId ?? 'tenant-a',
            sub: 'user-a',
            email: 'fixture@example.invalid',
          },
  };
  const context = {
    getType: () => options.type ?? 'http',
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({ statusCode: options.status ?? 201 }),
    }),
  } as unknown as ExecutionContext;
  return { emitToPlatform, interceptor, context };
}
describe('PlatformActivityInterceptor', () => {
  it('preserves the response and actual status while stripping query strings', async () => {
    const { interceptor, context, emitToPlatform } = setup();
    const result = { created: true };
    expect(
      await firstValueFrom(
        interceptor.intercept(context, { handle: () => of(result) }),
      ),
    ).toBe(result);
    expect(emitToPlatform).toHaveBeenCalledWith(
      'platform.activity',
      expect.objectContaining({ status: 201, path: '/orders', method: 'POST' }),
    );
  });
  it.each([400, 401, 403, 404, 409, 429, 503])(
    'reports HttpException %s and propagates the same error',
    async (status) => {
      const { interceptor, context, emitToPlatform } = setup();
      const error = new HttpException('fixture refusal', status);
      await expect(
        firstValueFrom(
          interceptor.intercept(context, {
            handle: () => throwError(() => error),
          }),
        ),
      ).rejects.toBe(error);
      expect(emitToPlatform).toHaveBeenCalledWith(
        'platform.activity',
        expect.objectContaining({ status }),
      );
    },
  );
  it('does not trust arbitrary status properties', async () => {
    const { interceptor, context, emitToPlatform } = setup();
    const error = Object.assign(new Error('failure'), { status: 409 });
    await expect(
      firstValueFrom(
        interceptor.intercept(context, {
          handle: () => throwError(() => error),
        }),
      ),
    ).rejects.toBe(error);
    expect(emitToPlatform).toHaveBeenCalledWith(
      'platform.activity',
      expect.objectContaining({ status: 500 }),
    );
  });
  it('isolates telemetry failures from both successful and rejected business responses', async () => {
    const { interceptor, context, emitToPlatform } = setup();
    emitToPlatform.mockImplementation(() => {
      throw new Error('telemetry failure');
    });
    expect(
      await firstValueFrom(
        interceptor.intercept(context, { handle: () => of('ok') }),
      ),
    ).toBe('ok');
    const error = new HttpException('business refusal', 409);
    await expect(
      firstValueFrom(
        interceptor.intercept(context, {
          handle: () => throwError(() => error),
        }),
      ),
    ).rejects.toBe(error);
  });
  it.each([
    { type: 'ws' },
    { tenantId: null },
    { path: '/platform/tenants' },
    { path: '/api/platform/tenants' },
    { path: '/auth/refresh' },
    { path: '/api/auth/refresh' },
  ])('preserves excluded traffic without emission: %o', async (options) => {
    const { interceptor, context, emitToPlatform } = setup(options);
    expect(
      await firstValueFrom(
        interceptor.intercept(context, { handle: () => of('ok') }),
      ),
    ).toBe('ok');
    expect(emitToPlatform).not.toHaveBeenCalled();
  });
});
