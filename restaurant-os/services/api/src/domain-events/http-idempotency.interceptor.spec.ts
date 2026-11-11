import type { ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { HttpIdempotencyInterceptor } from './http-idempotency.interceptor';
import { REQUIRE_IDEMPOTENCY } from './require-idempotency.decorator';
import { SKIP_HTTP_IDEMPOTENCY } from './skip-http-idempotency.decorator';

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

  function reflector(metadata: Record<string, unknown> = {}) {
    return {
      getAllAndOverride: jest.fn((key: string) => metadata[key]),
    };
  }

  it('fails closed for an unsafe route missing an explicit policy', () => {
    const idempotencyService = { runTransactional: jest.fn() };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector() as never,
    );
    const next = {
      handle: jest.fn().mockReturnValue(of({ ok: true })),
    };

    expect(() =>
      interceptor.intercept(createContext({}), next as never),
    ).toThrow('Mutacao sem policy idempotente explicita.');
    expect(idempotencyService.runTransactional).not.toHaveBeenCalled();
    expect(next.handle).not.toHaveBeenCalled();
  });

  it('passes an explicitly exempt request without an authenticated user', async () => {
    const idempotencyService = {
      run: jest.fn(),
    };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [SKIP_HTTP_IDEMPOTENCY]: {
          reason: 'SIGNED_CALLBACK',
          justification:
            'Callback assinado e deduplicado por identificador do provedor.',
        },
      }) as never,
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
      reflector({
        [REQUIRE_IDEMPOTENCY]: {
          scope: 'proof.malformed',
          receiptVersion: 1,
          execution: 'http',
        },
      }) as never,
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
      reflector({
        [SKIP_HTTP_IDEMPOTENCY]: {
          reason: 'ONE_TIME_SECRET',
          justification:
            'Resposta de teste contem material one-time e nao pode ir ao receipt.',
        },
      }) as never,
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

  it('fails closed if a capability still marked default-off is enabled', () => {
    const interceptor = new HttpIdempotencyInterceptor(
      { runTransactional: jest.fn() } as never,
      reflector({
        [SKIP_HTTP_IDEMPOTENCY]: {
          reason: 'CANONICAL_DEFAULT_OFF',
          capability: 'PROOF_ENABLED',
          justification:
            'Capability de prova exige policy transacional antes de ser habilitada.',
        },
      }) as never,
      { get: jest.fn().mockReturnValue('true') } as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    expect(() =>
      interceptor.intercept(createContext({}), next as never),
    ).toThrow('Capability habilitada sem policy transacional.');
    expect(next.handle).not.toHaveBeenCalled();
  });

  it('returns a stable unavailable response while a default-off capability is disabled', () => {
    const interceptor = new HttpIdempotencyInterceptor(
      { runTransactional: jest.fn() } as never,
      reflector({
        [SKIP_HTTP_IDEMPOTENCY]: {
          reason: 'CANONICAL_DEFAULT_OFF',
          capability: 'PROOF_ENABLED',
          justification:
            'Capability de prova exige policy transacional antes de ser habilitada.',
        },
      }) as never,
      { get: jest.fn().mockReturnValue('false') } as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    try {
      interceptor.intercept(createContext({}), next as never);
      throw new Error('expected default-off route to fail closed');
    } catch (error) {
      expect(error).toMatchObject({ status: 503 });
      expect((error as { getResponse(): unknown }).getResponse()).toEqual({
        code: 'IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_DISABLED',
        message: 'Capability indisponivel neste perfil de release.',
      });
    }
    expect(next.handle).not.toHaveBeenCalled();
  });

  it('fails closed when an opt-in credential is present', () => {
    const interceptor = new HttpIdempotencyInterceptor(
      { runTransactional: jest.fn() } as never,
      reflector({
        [SKIP_HTTP_IDEMPOTENCY]: {
          reason: 'CANONICAL_DEFAULT_OFF',
          capability: 'PROVIDER_TOKEN',
          activation: 'PRESENT',
          justification:
            'Credencial de prova exige intent externo duravel antes de habilitar a rota.',
        },
      }) as never,
      { get: jest.fn().mockReturnValue('secret-configured') } as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    expect(() =>
      interceptor.intercept(createContext({}), next as never),
    ).toThrow('Capability habilitada sem policy transacional.');
    expect(next.handle).not.toHaveBeenCalled();
  });

  it('returns 400 when @RequireIdempotency has no key', () => {
    const idempotencyService = { run: jest.fn() };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: { scope: 'order.create', receiptVersion: 1 },
      }) as never,
    );
    const context = createContext({
      user: undefined,
      header: jest.fn(() => undefined),
    });
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    expect(() => interceptor.intercept(context, next as never)).toThrow(
      'Idempotency-Key e obrigatorio para este comando.',
    );
    expect(next.handle).not.toHaveBeenCalled();
    expect(idempotencyService.run).not.toHaveBeenCalled();
  });

  it('lets the transactional domain kernel own a required command', async () => {
    const idempotencyService = { run: jest.fn() };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: { scope: 'order.create', receiptVersion: 1 },
      }) as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    await expect(
      firstValueFrom(interceptor.intercept(createContext({}), next as never)),
    ).resolves.toEqual({ ok: true });
    expect(next.handle).toHaveBeenCalledTimes(1);
    expect(idempotencyService.run).not.toHaveBeenCalled();
  });

  it('opens the transactional kernel for an HTTP-owned command', async () => {
    const idempotencyService = {
      run: jest.fn(),
      runTransactional: jest.fn(
        ({ handler }: { handler: () => Promise<unknown> }) => handler(),
      ),
    };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: {
          scope: 'bill.discount.apply',
          receiptVersion: 1,
          execution: 'http',
        },
      }) as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    await expect(
      firstValueFrom(interceptor.intercept(createContext({}), next as never)),
    ).resolves.toEqual({ ok: true });
    expect(idempotencyService.runTransactional).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        actorId: 'user-1',
        scope: 'bill.discount.apply',
        request: {
          params: { id: 'order-1' },
          query: {},
          body: { productId: 'product-1', quantity: 1 },
        },
      }),
    );
    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('deixa os comprovantes do gerente fora da impressao digital (ajustes do pedido)', async () => {
    const idempotencyService = {
      runTransactional: jest.fn(
        ({ handler }: { handler: () => Promise<unknown> }) => handler(),
      ),
    };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: {
          scope: 'bill.discount.apply',
          receiptVersion: 1,
          execution: 'http',
        },
      }) as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };
    await firstValueFrom(
      interceptor.intercept(
        createContext({
          body: {
            discountCents: 6_000,
            reason: 'CORTESIA',
            approvalToken: 'comprovante-1',
            deliveryFeeApprovalToken: 'comprovante-2',
          },
        }),
        next as never,
      ),
    );
    // Refazer com OUTRO comprovante e o mesmo pedido: o token e credencial.
    expect(idempotencyService.runTransactional).toHaveBeenCalledWith(
      expect.objectContaining({
        request: {
          params: { id: 'order-1' },
          query: {},
          body: { discountCents: 6_000, reason: 'CORTESIA' },
        },
      }),
    );
  });

  it('attributes an impersonated HTTP command to the real support actor', async () => {
    const idempotencyService = {
      runTransactional: jest.fn(
        ({ handler }: { handler: () => Promise<unknown> }) => handler(),
      ),
    };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: {
          scope: 'bill.discount.apply',
          receiptVersion: 1,
          execution: 'http',
        },
      }) as never,
    );

    await firstValueFrom(
      interceptor.intercept(
        createContext({
          user: {
            sub: 'target-1',
            act: { sub: 'support-1' },
            tenantId: 'tenant-1',
            branchId: 'branch-1',
          },
        }),
        { handle: jest.fn().mockReturnValue(of({ ok: true })) } as never,
      ),
    );

    expect(idempotencyService.runTransactional).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: 'support-1' }),
    );
  });

  it('fails closed when an HTTP-owned policy has no authenticated tenant context', () => {
    const idempotencyService = { runTransactional: jest.fn() };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: {
          scope: 'bill.discount.apply',
          receiptVersion: 1,
          execution: 'http',
        },
      }) as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    expect(() =>
      interceptor.intercept(createContext({ user: undefined }), next as never),
    ).toThrow('Comando transacional sem identidade autenticada.');
    expect(idempotencyService.runTransactional).not.toHaveBeenCalled();
    expect(next.handle).not.toHaveBeenCalled();
  });

  it('lets an anonymous required command reach its public resolver when the key is present', async () => {
    const idempotencyService = { run: jest.fn() };
    const interceptor = new HttpIdempotencyInterceptor(
      idempotencyService as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: { scope: 'order.create', receiptVersion: 1 },
      }) as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    await expect(
      firstValueFrom(
        interceptor.intercept(
          createContext({ user: undefined }),
          next as never,
        ),
      ),
    ).resolves.toEqual({ ok: true });
    expect(next.handle).toHaveBeenCalledTimes(1);
    expect(idempotencyService.run).not.toHaveBeenCalled();
  });

  it('fails closed when a route combines required and skip metadata', () => {
    const interceptor = new HttpIdempotencyInterceptor(
      { run: jest.fn() } as never,
      reflector({
        [REQUIRE_IDEMPOTENCY]: { scope: 'order.create', receiptVersion: 1 },
        [SKIP_HTTP_IDEMPOTENCY]: {
          reason: 'SIGNED_CALLBACK',
          justification:
            'Callback de conflito possui policy explicita apenas para provar a recusa.',
        },
      }) as never,
    );
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    expect(() =>
      interceptor.intercept(createContext({}), next as never),
    ).toThrow('politicas idempotentes incompativeis');
    expect(next.handle).not.toHaveBeenCalled();
  });
});
