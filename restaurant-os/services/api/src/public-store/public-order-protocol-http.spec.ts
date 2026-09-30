import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  HttpCode,
  Injectable,
  Post,
  UnauthorizedException,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import request from 'supertest';
import type { Server } from 'node:http';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { CsrfOriginGuard } from '../auth/guards/csrf-origin.guard';
import { PublicOrderProtocolBoundary } from './public-order-context';
import { PublicOrderProtocolGuard } from './public-order-protocol.guard';
import { PublicOrderReceiptDto } from './public-order-receipt.controller';

let effects = 0;
class PlacementDto {
  @IsOptional() @IsIn(['v5']) orderProtocol?: 'v5';
  @IsUUID('4') clientRequestId!: string;
}
@PublicRoute(
  'HTTP harness da fronteira de protocolo, sem banco ou provider e com verificacao de guards originais.',
)
@Controller('api/public/v1')
class ProbeController {
  @Post('orders')
  @HttpCode(200)
  @PublicOrderProtocolBoundary()
  order(@Body() _body: PlacementDto) {
    void _body;
    effects += 1;
    return { accepted: true };
  }
  @Post('receipt')
  @HttpCode(200)
  @PublicOrderProtocolBoundary()
  receipt(@Body() _body: PublicOrderReceiptDto) {
    void _body;
    return { state: 'ABSENT' };
  }
  @Post('other')
  @HttpCode(200)
  other() {
    return { untouched: true };
  }
}
@Injectable()
class AuthorityProbe implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | undefined> }>();
    if (req.headers.authorization === 'Bearer revoked')
      throw new UnauthorizedException({
        code: 'PUBLIC_CUSTOMER_SESSION_INVALID',
        message: 'Sessao invalida',
      });
    if (req.headers['x-deny-authority'])
      throw new ForbiddenException({
        code: 'DENIED_AUTHORITY',
        message: 'Recusado',
      });
    return true;
  }
}

function responseCode(response: { body: unknown }): unknown {
  const body = response.body;
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>).code
    : undefined;
}

describe('public order protocol HTTP ordering before guards/pipes/effects', () => {
  let app: INestApplication<Server>;
  const id = '0044d311-f5d7-442c-8b2b-208676dcd929';
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ProbeController],
      providers: [
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, fallback: unknown) =>
              key === 'PUBLIC_STORE_ORIGIN'
                ? 'https://shop.example.test'
                : fallback,
          },
        },
        { provide: APP_GUARD, useClass: PublicOrderProtocolGuard },
        { provide: APP_GUARD, useClass: CsrfOriginGuard },
        { provide: APP_GUARD, useClass: AuthorityProbe },
      ],
    }).compile();
    app = module.createNestApplication<INestApplication<Server>>();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    effects = 0;
  });
  afterAll(async () => {
    await app.close();
  });

  it.each([
    { orderProtocol: 'v5', clientRequestId: id, unrecognized: true },
    { orderProtocol: 'v6', clientRequestId: 'invalid' },
  ])(
    'incompatible caller is 503 without verdict before actual CSRF or DTO rejection',
    async (body) => {
      const result = await request(app.getHttpServer())
        .post('/api/public/v1/orders')
        .send(body);
      expect(result.status).toBe(503);
      expect(result.body).not.toHaveProperty('code');
      expect(effects).toBe(0);
    },
  );

  it('correct caller still receives actual CSRF 403, no masked authority', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/public/v1/orders')
      .set('x-public-order-protocol', 'v5')
      .send({ orderProtocol: 'v5', clientRequestId: id });
    expect(result.status).toBe(403);
    expect(responseCode(result)).toBe('ORIGIN_REQUIRED_UNSIGNED_MUTATION');
    expect(effects).toBe(0);
  });

  it.each([
    ['Bearer revoked', 401, 'PUBLIC_CUSTOMER_SESSION_INVALID'],
    ['Bearer good', 403, 'DENIED_AUTHORITY'],
  ])(
    'correct caller preserves status/code from later authority: %s',
    async (bearer, status, code) => {
      const call = request(app.getHttpServer())
        .post('/api/public/v1/orders')
        .set('Origin', 'https://shop.example.test')
        .set('x-public-order-protocol', 'v5')
        .set('Authorization', bearer);
      if (status === 403) call.set('x-deny-authority', 'yes');
      const result = await call.send({
        orderProtocol: 'v5',
        clientRequestId: id,
      });
      expect(result.status).toBe(status);
      expect(responseCode(result)).toBe(code);
      expect(effects).toBe(0);
    },
  );

  it('correct caller does not bypass pipes; matching valid guest executes exactly once', async () => {
    const route = () =>
      request(app.getHttpServer())
        .post('/api/public/v1/orders')
        .set('Origin', 'https://shop.example.test')
        .set('x-public-order-protocol', 'v5');
    expect(
      (
        await route().send({
          orderProtocol: 'v5',
          clientRequestId: id,
          evil: true,
        })
      ).status,
    ).toBe(400);
    expect(effects).toBe(0);
    expect(
      (await route().send({ orderProtocol: 'v5', clientRequestId: id })).status,
    ).toBe(200);
    expect(effects).toBe(1);
  });

  it('unmarked legacy guest retains original origin/DTO behavior', async () => {
    expect(
      (
        await request(app.getHttpServer())
          .post('/api/public/v1/orders')
          .send({ clientRequestId: id })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post('/api/public/v1/orders')
          .set('Origin', 'https://shop.example.test')
          .send({ clientRequestId: id })
      ).status,
    ).toBe(200);
    expect(effects).toBe(1);
  });

  it('header alone or refs without marker never silently downgrade to anonymous', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/public/v1/orders')
      .set('Origin', 'https://shop.example.test')
      .set('x-public-order-protocol', 'v5')
      .send({ clientRequestId: id });
    expect(result.status).toBe(400);
    expect(responseCode(result)).toBe('PUBLIC_ORDER_CONTEXT_REQUIRED');
    expect(effects).toBe(0);
  });

  it('global guard is limited to explicitly marked handlers', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/public/v1/other')
      .set('Origin', 'https://shop.example.test')
      .set('x-public-order-protocol', 'unsupported')
      .send({ orderProtocol: 'unsupported' });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ untouched: true });
  });

  it('receipt is also protected before whitelist and never executes placement', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/public/v1/receipt')
      .send({ orderProtocol: 'v5', extra: true });
    expect(result.status).toBe(503);
    expect(result.body).not.toHaveProperty('code');
    expect(effects).toBe(0);
  });
});
