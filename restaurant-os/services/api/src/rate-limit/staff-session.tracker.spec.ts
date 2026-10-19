import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from '../auth/jwt.constants';
import { MetricsService } from '../observability/metrics.service';
import { handlerOf } from '../testing/controller-metadata';
import { RedisThrottlerOptionsFactory } from './redis-throttler.storage';

const SECRET = 'segredo-de-teste-com-tamanho-suficiente-0123456789';

class KitchenController {
  tickets() {
    return [];
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  verifyMfa() {
    return true;
  }
}

@PublicRoute('Vitrine publica, autenticada pelo token da loja')
class StorefrontController {
  menu() {
    return [];
  }
}

type Req = {
  ip?: string;
  headers?: Record<string, string>;
  cookies?: Record<string, unknown>;
};
type TrackerOptions = {
  getTracker: (req: Req, context?: unknown) => string;
};

function contextOf(controller: new () => object, method: string) {
  const handler = handlerOf(
    controller.prototype as Record<string, unknown>,
    method,
  );
  return { getClass: () => controller, getHandler: () => handler };
}

function sign(sub: string, secret = SECRET, expiresIn = 900) {
  return new JwtService().sign(
    { sub, tenantId: 't-1', branchId: 'b-1', email: `${sub}@demo.com` },
    {
      secret,
      algorithm: JWT_ALGORITHM,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn,
    },
  );
}

/*
 * O NAT DO RESTAURANTE (medido em 19/10/2026): seis quiosques do KDS atras do
 * mesmo IP, consultando a cada 3 s, tomavam 429 em 23% das consultas. Cada
 * aparelho logado agora tem o proprio balde nas rotas da equipe; o resto
 * continua por IP.
 */
describe('staffSessionTracker no teto global', () => {
  const config = {
    get: jest.fn((key: string) => (key === 'JWT_ACCESS_SECRET' ? SECRET : '')),
  } as unknown as ConfigService;
  const factory = new RedisThrottlerOptionsFactory(
    config,
    new MetricsService(),
    new Reflector(),
  );
  const { getTracker } =
    factory.createThrottlerOptions() as unknown as TrackerOptions;
  const ip = '187.180.162.21';
  const kitchen = contextOf(KitchenController, 'tickets');

  afterAll(() => factory.onModuleDestroy());

  it('duas telas logadas atras do mesmo IP ganham baldes diferentes', () => {
    const telaA = getTracker(
      { ip, headers: { authorization: `Bearer ${sign('cozinha')}` } },
      kitchen,
    );
    const telaB = getTracker(
      { ip, cookies: { access_token: sign('cozinha', SECRET, 901) } },
      kitchen,
    );

    expect(telaA).toMatch(/^staff:[0-9a-f]{64}$/);
    expect(telaB).toMatch(/^staff:[0-9a-f]{64}$/);
    expect(telaA).not.toBe(telaB);
  });

  it('o mesmo token cai sempre no mesmo balde', () => {
    const token = sign('garcom');
    const req = { ip, headers: { authorization: `Bearer ${token}` } };
    expect(getTracker(req, kitchen)).toBe(getTracker(req, kitchen));
  });

  it('token forjado, expirado ou ausente continua contando por IP', () => {
    expect(
      getTracker(
        {
          ip,
          headers: { authorization: `Bearer ${sign('x', 'outro-segredo')}` },
        },
        kitchen,
      ),
    ).toBe(ip);
    expect(
      getTracker(
        { ip, headers: { authorization: `Bearer ${sign('x', SECRET, -10)}` } },
        kitchen,
      ),
    ).toBe(ip);
    expect(getTracker({ ip }, kitchen)).toBe(ip);
  });

  it('rota publica e rota com @Throttle proprio continuam por IP', () => {
    const req = { ip, headers: { authorization: `Bearer ${sign('admin')}` } };
    expect(getTracker(req, contextOf(StorefrontController, 'menu'))).toBe(ip);
    expect(getTracker(req, contextOf(KitchenController, 'verifyMfa'))).toBe(ip);
  });
});
