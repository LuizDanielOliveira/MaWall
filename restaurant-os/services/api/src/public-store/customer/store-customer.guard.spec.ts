import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PrismaService } from '../../database/prisma.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import { STORE_CUSTOMER_CODES } from './store-customer.errors';
import {
  bearerTokenOf,
  CUSTOMER_SESSION_REQUIRED,
  type CustomerRequest,
  hashSessionToken,
  newSessionToken,
  SESSION_SLIDING_WINDOW_MS,
  SESSION_TOUCH_INTERVAL_MS,
  StoreCustomerGuard,
  StoreCustomerSessionResolver,
} from './store-customer.guard';

/**
 * UM SPEC POR PREDICADO (S-07). O guard so vincula a conta quando TODAS as
 * cinco condicoes valem; cada caso abaixo derruba UMA e espera o 401
 * uniforme — o mesmo corpo para token de outra loja, revogado, vencido,
 * parado e desconhecido.
 */
const STORE: ResolvedStore = {
  tenantId: 'tenant-a',
  branchId: 'branch-1',
  name: 'Loja A',
  slug: 'loja-a',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

const NOW = new Date('2026-09-29T12:00:00.000Z');
// Resolver/guard entrypoints use the clock internally; keep their fixtures at NOW.
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
});
afterEach(() => {
  jest.useRealTimers();
});

function sessionRow(
  overrides: Partial<{
    id: string;
    tenantId: string;
    accountId: string;
    expiresAt: Date;
    lastSeenAt: Date;
    revokedAt: Date | null;
  }> = {},
) {
  return {
    id: 'session-1',
    tenantId: 'tenant-a',
    accountId: 'account-1',
    expiresAt: new Date(NOW.getTime() + 86_400_000),
    lastSeenAt: new Date(NOW.getTime() - 60_000),
    revokedAt: null,
    ...overrides,
  };
}

function prismaWith(session: ReturnType<typeof sessionRow> | null) {
  const findFirst = jest.fn().mockResolvedValue(session);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const settings = jest
    .fn()
    .mockResolvedValue({ publicCustomerLoginEnabled: true });
  const prisma = {
    storeCustomerSession: { findFirst, updateMany },
    branchSettings: { findFirst: settings },
  } as unknown as PrismaService;
  return { prisma, findFirst, updateMany, settings };
}

describe('bearerTokenOf', () => {
  it('le o Bearer e devolve null para tudo o que nao e um Bearer razoavel', () => {
    const { token } = newSessionToken();
    expect(bearerTokenOf(`Bearer ${token}`)).toBe(token);
    expect(bearerTokenOf(`Bearer   ${token}  `)).toBe(token);
    expect(bearerTokenOf(undefined)).toBeNull();
    expect(bearerTokenOf('')).toBeNull();
    expect(bearerTokenOf('Basic abc')).toBeNull();
    expect(bearerTokenOf('Bearer')).toBeNull();
    expect(bearerTokenOf('Bearer curto')).toBeNull();
    expect(bearerTokenOf(`Bearer ${'x'.repeat(200)}`)).toBeNull();
    expect(bearerTokenOf(['Bearer', token])).toBeNull();
  });

  it('o token tem 32 bytes e o banco guarda so o SHA-256 (64 hex)', () => {
    const { token, hash } = newSessionToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toBe(hash);
  });
});

describe('StoreCustomerSessionResolver — um predicado por vez', () => {
  const { token } = newSessionToken();
  const header = `Bearer ${token}`;

  it('sessao valida vincula conta e sessao, e a busca leva tenantId literal + tokenHash', async () => {
    const { prisma, findFirst } = prismaWith(sessionRow());
    const resolver = new StoreCustomerSessionResolver(prisma);
    await expect(resolver.resolve(STORE, header, NOW)).resolves.toEqual({
      accountId: 'account-1',
      sessionId: 'session-1',
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-a', tokenHash: hashSessionToken(token) },
      }),
    );
  });

  it('1. sessao inexistente no tenant da loja → null', async () => {
    const { prisma } = prismaWith(null);
    const resolver = new StoreCustomerSessionResolver(prisma);
    await expect(resolver.resolve(STORE, header, NOW)).resolves.toBeNull();
  });

  it('2. sessao de OUTRO tenant (token da loja da esquina) → null, mesmo que a consulta a devolvesse', async () => {
    const { prisma } = prismaWith(sessionRow({ tenantId: 'tenant-b' }));
    const resolver = new StoreCustomerSessionResolver(prisma);
    await expect(resolver.resolve(STORE, header, NOW)).resolves.toBeNull();
  });

  it('3. sessao revogada → null', async () => {
    const { prisma } = prismaWith(
      sessionRow({ revokedAt: new Date(NOW.getTime() - 1_000) }),
    );
    const resolver = new StoreCustomerSessionResolver(prisma);
    await expect(resolver.resolve(STORE, header, NOW)).resolves.toBeNull();
  });

  it('4. sessao vencida (validade absoluta) → null', async () => {
    const { prisma } = prismaWith(sessionRow({ expiresAt: NOW }));
    const resolver = new StoreCustomerSessionResolver(prisma);
    await expect(resolver.resolve(STORE, header, NOW)).resolves.toBeNull();
  });

  it('5. sessao parada ha mais de 30 dias (janela deslizante) → null, mesmo dentro da validade', async () => {
    const { prisma } = prismaWith(
      sessionRow({
        lastSeenAt: new Date(NOW.getTime() - SESSION_SLIDING_WINDOW_MS - 1),
      }),
    );
    const resolver = new StoreCustomerSessionResolver(prisma);
    await expect(resolver.resolve(STORE, header, NOW)).resolves.toBeNull();
  });

  it('sem header ou com token malformado → null SEM consultar o banco', async () => {
    const { prisma, findFirst } = prismaWith(sessionRow());
    const resolver = new StoreCustomerSessionResolver(prisma);
    await expect(resolver.resolve(STORE, undefined, NOW)).resolves.toBeNull();
    await expect(
      resolver.resolve(STORE, 'Bearer !!!', NOW),
    ).resolves.toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('carimba lastSeenAt so quando esta velho, pelo id e so se nao revogada', async () => {
    const recente = prismaWith(sessionRow());
    await new StoreCustomerSessionResolver(recente.prisma).resolve(
      STORE,
      header,
      NOW,
    );
    expect(recente.updateMany).not.toHaveBeenCalled();

    const velha = prismaWith(
      sessionRow({
        lastSeenAt: new Date(NOW.getTime() - SESSION_TOUCH_INTERVAL_MS - 1),
      }),
    );
    await new StoreCustomerSessionResolver(velha.prisma).resolve(
      STORE,
      header,
      NOW,
    );
    expect(velha.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', id: 'session-1', revokedAt: null },
      data: { lastSeenAt: NOW },
    });
  });

  it('resolveAccountId devolve so o id ou null', async () => {
    const ok = new StoreCustomerSessionResolver(
      prismaWith(sessionRow()).prisma,
    );
    await expect(ok.resolveAccountId(STORE, header)).resolves.toBe('account-1');
    const nao = new StoreCustomerSessionResolver(prismaWith(null).prisma);
    await expect(nao.resolveAccountId(STORE, header)).resolves.toBeNull();
  });

  it('modo somente leitura preserva todos os predicados e nao carimba a sessao', async () => {
    const velha = prismaWith(
      sessionRow({
        lastSeenAt: new Date(NOW.getTime() - SESSION_TOUCH_INTERVAL_MS - 1),
      }),
    );
    await expect(
      new StoreCustomerSessionResolver(velha.prisma).resolve(
        STORE,
        header,
        NOW,
        false,
      ),
    ).resolves.toEqual({ accountId: 'account-1', sessionId: 'session-1' });
    expect(velha.updateMany).not.toHaveBeenCalled();
    const expirada = prismaWith(
      sessionRow({
        lastSeenAt: new Date(NOW.getTime() - SESSION_SLIDING_WINDOW_MS - 1),
      }),
    );
    await expect(
      new StoreCustomerSessionResolver(expirada.prisma).resolve(
        STORE,
        header,
        NOW,
        false,
      ),
    ).resolves.toBeNull();
    expect(expirada.updateMany).not.toHaveBeenCalled();
  });
});

describe('StoreCustomerGuard', () => {
  function contextFor(
    request: Partial<CustomerRequest>,
    required: boolean,
  ): ExecutionContext {
    const handler = () => undefined;
    if (required) {
      Reflect.defineMetadata(CUSTOMER_SESSION_REQUIRED, true, handler);
    }
    return {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => handler,
      getClass: () => class Fake {},
    } as unknown as ExecutionContext;
  }

  const { token } = newSessionToken();

  it('sem o setting da filial responde o MESMO 404 da capacidade desligada, antes de olhar o token', async () => {
    const { prisma, settings, findFirst } = prismaWith(sessionRow());
    settings.mockResolvedValue({ publicCustomerLoginEnabled: false });
    const guard = new StoreCustomerGuard(
      prisma,
      new StoreCustomerSessionResolver(prisma),
      new Reflector(),
    );
    const request: Partial<CustomerRequest> = {
      store: STORE,
      headers: { authorization: `Bearer ${token}` },
    } as Partial<CustomerRequest>;
    await expect(
      guard.canActivate(contextFor(request, true)),
    ).rejects.toMatchObject({ status: 404, message: 'Recurso indisponivel' });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('rota sem @RequireCustomerSession passa so com o setting ligado (OTP request/verify)', async () => {
    const { prisma, findFirst } = prismaWith(null);
    const guard = new StoreCustomerGuard(
      prisma,
      new StoreCustomerSessionResolver(prisma),
      new Reflector(),
    );
    const request = { store: STORE, headers: {} } as Partial<CustomerRequest>;
    await expect(guard.canActivate(contextFor(request, false))).resolves.toBe(
      true,
    );
    expect(findFirst).not.toHaveBeenCalled();
    expect(request.customerAccount).toBeUndefined();
  });

  it('rota com sessao exigida: token ruim de QUALQUER especie e 401 com o mesmo codigo', async () => {
    for (const row of [
      null,
      sessionRow({ tenantId: 'tenant-b' }),
      sessionRow({ revokedAt: NOW }),
      sessionRow({ expiresAt: new Date(0) }),
    ]) {
      const { prisma } = prismaWith(row);
      const guard = new StoreCustomerGuard(
        prisma,
        new StoreCustomerSessionResolver(prisma),
        new Reflector(),
      );
      const request = {
        store: STORE,
        headers: { authorization: `Bearer ${token}` },
      } as Partial<CustomerRequest>;
      await expect(
        guard.canActivate(contextFor(request, true)),
      ).rejects.toMatchObject({
        status: 401,
        response: { code: STORE_CUSTOMER_CODES.SESSION_INVALID },
      });
    }
  });

  it('sessao valida vincula request.customerAccount', async () => {
    const { prisma } = prismaWith(sessionRow());
    const guard = new StoreCustomerGuard(
      prisma,
      new StoreCustomerSessionResolver(prisma),
      new Reflector(),
    );
    const request = {
      store: STORE,
      headers: { authorization: `Bearer ${token}` },
    } as Partial<CustomerRequest>;
    await expect(guard.canActivate(contextFor(request, true))).resolves.toBe(
      true,
    );
    expect(request.customerAccount).toEqual({
      accountId: 'account-1',
      sessionId: 'session-1',
    });
  });

  it('sem PublicStoreGuard antes, falha alto (nunca resolve sem loja)', async () => {
    const { prisma } = prismaWith(sessionRow());
    const guard = new StoreCustomerGuard(
      prisma,
      new StoreCustomerSessionResolver(prisma),
      new Reflector(),
    );
    await expect(
      guard.canActivate(
        contextFor({ headers: {} } as Partial<CustomerRequest>, true),
      ),
    ).rejects.toThrow('PublicStoreGuard nao rodou antes do StoreCustomerGuard');
  });
});

describe('contrato do modulo da conta (S-07/S-09)', () => {
  const dir = resolve(__dirname);
  const files = [
    'store-customer.guard.ts',
    'store-customer-account.service.ts',
    'store-customer-address.service.ts',
    'store-customer-orders.service.ts',
    'store-customer-otp.service.ts',
    'public-customer.controller.ts',
    'store-customer-admin.controller.ts',
  ];

  it('nenhum `where` de customer/** usa customerPhone como chave (S-09)', () => {
    for (const file of files) {
      const source = readFileSync(resolve(dir, file), 'utf8');
      // `customerPhone:` dentro de um `where` e a busca por telefone; a UNICA
      // leitura permitida e a coluna no `select` de "meus pedidos", que sai
      // mascarada.
      const whereBlocks = source.match(/where:\s*\{[^}]*\}/gs) ?? [];
      for (const block of whereBlocks) {
        expect(block).not.toMatch(/customerPhone\s*:/);
      }
    }
  });

  it('a busca da sessao leva tenantId literal no where (nunca so o tokenHash)', () => {
    const source = readFileSync(
      resolve(dir, 'store-customer.guard.ts'),
      'utf8',
    );
    expect(source).toMatch(
      /storeCustomerSession\.findFirst\(\{\s*where:\s*\{\s*tenantId:\s*store\.tenantId,\s*tokenHash\s*\}/,
    );
    // E o predicado redundante continua escrito, para o dia em que a consulta
    // perder o filtro.
    expect(source).toContain(
      'if (session.tenantId !== store.tenantId) return null;',
    );
  });

  it('nenhuma rota da conta usa cookie: a credencial e so o Authorization', () => {
    for (const file of files) {
      const source = readFileSync(resolve(dir, file), 'utf8');
      expect(source).not.toMatch(/cookie/i);
    }
  });
});
