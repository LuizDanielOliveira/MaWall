import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import {
  MemoryQuoteQuotaStore,
  type QuoteQuotaStore,
} from '../../common/quota-window.store';
import { STORE_CUSTOMER_CODES } from './store-customer.errors';
import {
  ACCOUNT_THROTTLE,
  StoreCustomerAccountThrottleGuard,
} from './store-customer-account-throttle.guard';
import type { CustomerRequest } from './store-customer.guard';

const config = {
  get: jest.fn((key: string, fallback?: unknown) => {
    if (key === 'PUBLIC_STORE_IP_HASH_SALT') return 's'.repeat(32);
    return fallback;
  }),
} as unknown as ConfigService;

function contextFor(
  request: Partial<CustomerRequest>,
  policy: { limit: number; ttlMs: number } | null,
  setHeader = jest.fn(),
): ExecutionContext {
  const handler = function handlerX() {
    return undefined;
  };
  if (policy) Reflect.defineMetadata(ACCOUNT_THROTTLE, policy, handler);
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ setHeader }),
    }),
    getHandler: () => handler,
    getClass: () => class FakeController {},
  } as unknown as ExecutionContext;
}

describe('StoreCustomerAccountThrottleGuard (S-18)', () => {
  it('sem @AccountThrottle passa direto', async () => {
    const guard = new StoreCustomerAccountThrottleGuard(
      new MemoryQuoteQuotaStore(),
      config,
      new Reflector(),
    );
    await expect(
      guard.canActivate(
        contextFor(
          {
            method: 'GET',
            customerAccount: { accountId: 'a', sessionId: 's' },
          },
          null,
        ),
      ),
    ).resolves.toBe(true);
  });

  it('sem conta vinculada (rota anonima) passa: o teto por IP e o unico que existe', async () => {
    const guard = new StoreCustomerAccountThrottleGuard(
      new MemoryQuoteQuotaStore(),
      config,
      new Reflector(),
    );
    await expect(
      guard.canActivate(
        contextFor({ method: 'GET' }, { limit: 1, ttlMs: 60_000 }),
      ),
    ).resolves.toBe(true);
  });

  it('conta por CONTA, nao por IP: a segunda conta nao gasta o teto da primeira', async () => {
    const store = new MemoryQuoteQuotaStore();
    const guard = new StoreCustomerAccountThrottleGuard(
      store,
      config,
      new Reflector(),
    );
    const policy = { limit: 2, ttlMs: 60_000 };
    const a = {
      method: 'GET',
      customerAccount: { accountId: 'a', sessionId: 's1' },
    };
    const b = {
      method: 'GET',
      customerAccount: { accountId: 'b', sessionId: 's2' },
    };
    await expect(guard.canActivate(contextFor(a, policy))).resolves.toBe(true);
    await expect(guard.canActivate(contextFor(a, policy))).resolves.toBe(true);
    const setHeader = jest.fn();
    await expect(
      guard.canActivate(contextFor(a, policy, setHeader)),
    ).rejects.toMatchObject({
      status: 429,
      response: { code: STORE_CUSTOMER_CODES.ACCOUNT_RATE_LIMITED },
    });
    expect(setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
    // Outra conta, mesma rota: janela propria.
    await expect(guard.canActivate(contextFor(b, policy))).resolves.toBe(true);
  });

  it('a chave leva o prefixo fail-closed e o hash da conta com o sal, nunca o id cru', async () => {
    const reserve = jest
      .fn<
        ReturnType<QuoteQuotaStore['reserve']>,
        Parameters<QuoteQuotaStore['reserve']>
      >()
      .mockResolvedValue({
        allowed: true,
        used: 1,
        limit: 5,
        resetInMs: 1_000,
        degraded: false,
      });
    const store = {
      reserve,
      peek: jest.fn(),
      close: jest.fn(),
    } as QuoteQuotaStore;
    const guard = new StoreCustomerAccountThrottleGuard(
      store,
      config,
      new Reflector(),
    );
    await guard.canActivate(
      contextFor(
        {
          method: 'GET',
          customerAccount: { accountId: 'conta-secreta', sessionId: 's' },
        },
        { limit: 5, ttlMs: 60_000 },
      ),
    );
    const key = reserve.mock.calls[0][0];
    expect(key.startsWith('closed:sca:FakeController:handlerX:')).toBe(true);
    expect(key).not.toContain('conta-secreta');
    expect(key).toMatch(/[0-9a-f]{64}$/);
  });

  it('Redis degradado: LEITURA passa (contada por processo), ESCRITA recebe 503 e nao e contada', async () => {
    const degraded = {
      allowed: true,
      used: 1,
      limit: 5,
      resetInMs: 1_000,
      degraded: true,
    };
    const store = {
      reserve: jest.fn().mockResolvedValue(degraded),
      peek: jest.fn(),
      close: jest.fn(),
    } as QuoteQuotaStore;
    const guard = new StoreCustomerAccountThrottleGuard(
      store,
      config,
      new Reflector(),
    );
    const binding = { accountId: 'a', sessionId: 's' };
    await expect(
      guard.canActivate(
        contextFor(
          { method: 'GET', customerAccount: binding },
          { limit: 5, ttlMs: 60_000 },
        ),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        contextFor(
          { method: 'PUT', customerAccount: binding },
          { limit: 5, ttlMs: 60_000 },
        ),
      ),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: STORE_CUSTOMER_CODES.ACCOUNT_RATE_LIMIT_UNAVAILABLE },
    });
  });
});
