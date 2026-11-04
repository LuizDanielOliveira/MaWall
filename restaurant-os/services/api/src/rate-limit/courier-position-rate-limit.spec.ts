import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { ThrottlerGuard, type ThrottlerStorage } from '@nestjs/throttler';
import { CourierLinkPublicController } from '../delivery/courier-link-public.controller';
import { CourierLinkGuard } from '../delivery/courier-link.guard';
import { hashRunToken } from '../delivery/courier-run';
import { MetricsService } from '../observability/metrics.service';
import { handlerOf } from '../testing/controller-metadata';
import { COURIER_POSITION_IP_LOOKUP_LIMIT } from './courier-position-rate-limit.decorator';
import {
  RATE_LIMIT_MESSAGE,
  RedisThrottlerOptionsFactory,
} from './redis-throttler.storage';

const NOW = new Date('2026-10-23T12:00:00.000Z');
const IP = '203.0.113.10';
const tokenOf = (index: number) =>
  `courier-test-token-${index.toString().padStart(16, '0')}`;
const rowOf = (index: number) => ({
  id: `link-${index}`,
  tenantId: 'tenant',
  branchId: 'branch',
  courierId: `courier-${index}`,
  tokenHash: hashRunToken(tokenOf(index)),
  expiresAt: new Date(NOW.getTime() + 60_000),
  revokedAt: null as Date | null,
  courier: { isActive: true },
});

describe('cota de GPS por capacidade válida, com proteção antes do banco', () => {
  const factories: RedisThrottlerOptionsFactory[] = [];
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(async () => {
    await Promise.all(
      factories.splice(0).map((factory) => factory.onModuleDestroy()),
    );
    jest.useRealTimers();
  });

  async function harness() {
    const rows = new Map(
      Array.from({ length: 8 }, (_, index) => {
        const row = rowOf(index);
        return [row.tokenHash, row] as const;
      }),
    );
    const lookup = jest.fn(({ where }: { where: { tokenHash: string } }) =>
      Promise.resolve(rows.get(where.tokenHash) ?? null),
    );
    const systemScope = jest.fn((_scope: unknown, callback: () => unknown) =>
      callback(),
    );
    const prisma = { courierRunToken: { findUnique: lookup } };
    const tenantContext = {
      runWithSystemScope: systemScope,
      bindCourierRunTenant: jest.fn(),
    };
    const reflector = new Reflector();
    const factory = new RedisThrottlerOptionsFactory(
      { get: () => '' } as unknown as ConfigService,
      new MetricsService(),
      reflector,
      undefined,
      prisma as never,
      tenantContext as never,
    );
    factories.push(factory);
    const options = factory.createThrottlerOptions();
    const storage = (options as { storage: ThrottlerStorage }).storage;
    const guard = new ThrottlerGuard(options, storage, reflector);
    const authorization = new CourierLinkGuard(
      prisma as never,
      tenantContext as never,
    );
    await guard.onModuleInit();
    const headers = jest.fn();
    function context(
      token: string,
      ip = IP,
      method: 'position' | 'tracking' = 'position',
    ) {
      const req = { ip, params: { token }, headers: {} };
      return {
        getClass: () => CourierLinkPublicController,
        getHandler: () =>
          handlerOf(CourierLinkPublicController.prototype, method),
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: () => ({ header: headers }),
        }),
      } as unknown as ExecutionContext;
    }
    return {
      guard,
      authorization,
      rows,
      lookup,
      headers,
      context,
      systemScope,
    };
  }

  it('seis motoboys no mesmo NAT enviam 10s sem colisão; cada link mantém 30/min mesmo mudando IP', async () => {
    const h = await harness();
    for (let round = 0; round < 6; round += 1) {
      for (let courier = 0; courier < 6; courier += 1)
        await expect(
          h.guard.canActivate(h.context(tokenOf(courier))),
        ).resolves.toBe(true);
    }
    for (let request = 6; request < 30; request += 1)
      await expect(h.guard.canActivate(h.context(tokenOf(0)))).resolves.toBe(
        true,
      );
    await expect(
      h.guard.canActivate(h.context(tokenOf(0), '203.0.113.11')),
    ).rejects.toMatchObject({ status: 429 });
    await expect(h.guard.canActivate(h.context(tokenOf(1)))).resolves.toBe(
      true,
    );
    expect(h.headers).toHaveBeenCalledWith('Retry-After', expect.any(Number));
  });

  it('tokens inexistentes diferentes compartilham 30/min por IP, inclusive o mesmo /64 IPv6', async () => {
    const h = await harness();
    for (let request = 0; request < 30; request += 1)
      await expect(
        h.guard.canActivate(
          h.context(
            `missing-token-${request.toString().padStart(16, '0')}`,
            '2804:1b3:a:b::1',
          ),
        ),
      ).resolves.toBe(true);
    await expect(
      h.guard.canActivate(
        h.context('outro-token-inexistente', '2804:1b3:a:b::2'),
      ),
    ).rejects.toMatchObject({ status: 429 });
    // A live capability from that same NAT has its own budget.
    await expect(
      h.guard.canActivate(h.context(tokenOf(0), '2804:1b3:a:b::3')),
    ).resolves.toBe(true);
  });

  it('o teto agregado bloqueia antes da consulta; variar tokens não compra consultas ilimitadas', async () => {
    const h = await harness();
    for (
      let request = 0;
      request < COURIER_POSITION_IP_LOOKUP_LIMIT;
      request += 1
    ) {
      await h.guard
        .canActivate(
          h.context(`missing-token-${request.toString().padStart(16, '0')}`),
        )
        .catch(() => undefined);
    }
    expect(h.lookup).toHaveBeenCalledTimes(COURIER_POSITION_IP_LOOKUP_LIMIT);
    await expect(
      h.guard.canActivate(h.context(tokenOf(0))),
    ).rejects.toMatchObject({ status: 429 });
    expect(h.lookup).toHaveBeenCalledTimes(COURIER_POSITION_IP_LOOKUP_LIMIT);
    expect(h.headers).toHaveBeenCalledWith('Retry-After', expect.any(Number));
  });

  it('revogados, expirados e entregadores inativos nunca ganham balde próprio, sem cache positivo', async () => {
    const h = await harness();
    await expect(h.guard.canActivate(h.context(tokenOf(0)))).resolves.toBe(
      true,
    );
    h.rows.get(hashRunToken(tokenOf(0)))!.revokedAt = NOW;
    h.rows.get(hashRunToken(tokenOf(1)))!.expiresAt = NOW;
    h.rows.get(hashRunToken(tokenOf(2)))!.courier.isActive = false;
    for (let request = 0; request < 30; request += 1)
      await expect(
        h.guard.canActivate(h.context(tokenOf(request % 3))),
      ).resolves.toBe(true);
    await expect(
      h.guard.canActivate(h.context(tokenOf(0))),
    ).rejects.toMatchObject({ status: 429 });
    expect(h.lookup).toHaveBeenCalledTimes(32);
    await expect(
      h.authorization.canActivate(h.context(tokenOf(0))),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      h.authorization.canActivate(h.context(tokenOf(1))),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('quem passa do teto lê uma frase em português, nunca ThrottlerException', async () => {
    const h = await harness();
    let refusal: unknown = null;
    for (let i = 0; i < 200 && !refusal; i += 1) {
      await h.guard.canActivate(h.context(tokenOf(999))).catch((error) => {
        refusal = error;
      });
    }
    expect((refusal as Error).message).toBe(RATE_LIMIT_MESSAGE);
  });

  it('rotas públicas restantes continuam por IP e token malformado nem chega ao banco', async () => {
    const h = await harness();
    await expect(h.guard.canActivate(h.context('../invalid'))).resolves.toBe(
      true,
    );
    expect(h.lookup).not.toHaveBeenCalled();
    for (let request = 0; request < 10; request += 1)
      await expect(
        h.guard.canActivate(h.context(tokenOf(request % 6), IP, 'tracking')),
      ).resolves.toBe(true);
    await expect(
      h.guard.canActivate(h.context(tokenOf(7), IP, 'tracking')),
    ).rejects.toMatchObject({ status: 429 });
    expect(h.lookup).not.toHaveBeenCalled();
    expect(h.systemScope).not.toHaveBeenCalled();
  });
});
