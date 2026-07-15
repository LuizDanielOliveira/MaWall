import type { ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { HttpIdempotencyInterceptor } from './http-idempotency.interceptor';

describe('HttpIdempotencyInterceptor', () => {
  function createContext(request: Record<string, unknown>) {
    return {
      getType: jest.fn().mockReturnValue('http'),
      getHandler: jest.fn().mockReturnValue(() => undefined),
      getClass: jest.fn().mockReturnValue(class TestController {}),
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue({
          method: 'POST',
          baseUrl: '/api/orders',
          route: { path: '/:id/items' },
          params: { id: 'order-1' },
          query: {},
          body: { productId: 'product-1', quantity: 1 },
          header: jest.fn((name: string) =>
            name.toLowerCase() === 'idempotency-key'
              ? '11111111-2222-4333-8444-555555555555'
              : undefined,
          ),
          user: {
            sub: 'user-1',
            tenantId: 'tenant-1',
            branchId: 'branch-1',
          },
          ...request,
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('wraps authenticated unsafe requests that provide Idempotency-Key', async () => {
    const idempotencyService = {
      run: jest.fn(({ handler }: { handler: () => Promise<unknown> }) =>
        handler(),
      ),
    };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as never,
    );
    const next = {
      handle: jest.fn().mockReturnValue(of({ ok: true })),
    };

    const result = await firstValueFrom(
      interceptor.intercept(createContext({}), next as never),
    );

    expect(result).toEqual({ ok: true });
    expect(idempotencyService.run).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        scope: 'http:user-1:POST:/api/orders/:id/items',
        key: '11111111-2222-4333-8444-555555555555',
        request: {
          params: { id: 'order-1' },
          query: {},
          body: { productId: 'product-1', quantity: 1 },
        },
      }),
    );
    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('skips requests without an authenticated user', async () => {
    const idempotencyService = {
      run: jest.fn(),
    };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as never,
    );
    const next = {
      handle: jest.fn().mockReturnValue(of({ ok: true })),
    };

    const result = await firstValueFrom(
      interceptor.intercept(createContext({ user: undefined }), next as never),
    );

    expect(result).toEqual({ ok: true });
    expect(idempotencyService.run).not.toHaveBeenCalled();
  });

  it('rejects malformed idempotency keys', () => {
    const idempotencyService = {
      run: jest.fn(),
    };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as never,
    );
    const next = {
      handle: jest.fn().mockReturnValue(of({ ok: true })),
    };
    const context = createContext({
      header: jest.fn(() => 'bad key with spaces'),
    });

    expect(() => interceptor.intercept(context, next as never)).toThrow(
      'Idempotency-Key deve ter 8 a 200 caracteres seguros.',
    );
    expect(idempotencyService.run).not.toHaveBeenCalled();
  });

  it('nunca persiste resposta marcada como material secreto one-time', async () => {
    const idempotencyService = { run: jest.fn() };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      { getAllAndOverride: jest.fn().mockReturnValue(true) } as never,
    );
    const secret = 'one-time-secret-sentinel';
    const next = {
      handle: jest.fn().mockReturnValue(of({ secret })),
    };

    const result = await firstValueFrom(
      interceptor.intercept(createContext({}), next as never),
    );

    expect(result).toEqual({ secret });
    expect(idempotencyService.run).not.toHaveBeenCalled();
  });
});
