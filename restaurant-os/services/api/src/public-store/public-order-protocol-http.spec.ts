import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Headers,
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
import {
  assertPublicOrderCaller,
  PublicOrderProtocolBoundary,
} from './public-order-context';
import { PublicOrderProtocolGuard } from './public-order-protocol.guard';
import { PublicOrderReceiptDto } from './public-order-receipt.controller';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicQuoteDto } from './dto/public-quote.dto';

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
  order(
    @Body() body: PlacementDto,
    @Headers('x-public-order-protocol') protocol?: string,
  ) {
    // Igual aos handlers reais: revalidar DEPOIS do ValidationPipe tambem.
    assertPublicOrderCaller(body, protocol);
    effects += 1;
    return { accepted: true };
  }
  @Post('s/:storeSlug/quote')
  @HttpCode(200)
  @PublicOrderProtocolBoundary()
  quote(
    @Body() body: PublicQuoteDto,
    @Headers('x-public-order-protocol') protocol?: string,
  ) {
    assertPublicOrderCaller(body, protocol);
    effects += 1;
    return {
      accepted: true,
      optionalProtocolOwn: Object.hasOwn(body, 'orderProtocol'),
    };
  }
  @Post('s/:storeSlug/orders')
  @HttpCode(200)
  @PublicOrderProtocolBoundary()
  create(
    @Body() body: CreatePublicOrderDto,
    @Headers('x-public-order-protocol') protocol?: string,
  ) {
    assertPublicOrderCaller(body, protocol);
    effects += 1;
    return {
      accepted: true,
      optionalProtocolOwn: Object.hasOwn(body, 'orderProtocol'),
    };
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

  const guestBodies = [
    ['quote', { fulfillment: 'PICKUP', subtotalCents: 3000 }],
    [
      'quote',
      { fulfillment: 'DELIVERY', postalCode: '01001000', number: '12' },
    ],
    [
      'orders',
      {
        clientRequestId: id,
        customerName: 'Cliente de teste',
        customerPhone: '11999990000',
        items: [{ productId: 'product-fixture', quantity: 1 }],
        fulfillment: 'PICKUP',
        paymentIntent: 'CASH_ON_DELIVERY',
      },
    ],
    [
      'orders',
      {
        clientRequestId: id,
        customerName: 'Cliente de teste',
        customerPhone: '11999990000',
        items: [{ productId: 'product-fixture', quantity: 1 }],
        fulfillment: 'DELIVERY',
        paymentIntent: 'CASH_ON_DELIVERY',
        quoteToken: 'fixture-quote',
      },
    ],
  ] as const;

  it.each(guestBodies)(
    'accepts unmarked guest %s through the actual DTO and post-pipe assertion: %j',
    async (route, body) => {
      const result = await request(app.getHttpServer())
        .post(`/api/public/v1/s/design/${route}`)
        .set('Origin', 'https://shop.example.test')
        .send(body);
      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        accepted: true,
        optionalProtocolOwn: true,
      });
      expect(effects).toBe(1);
    },
  );

  it.each([
    [null, undefined, 503, undefined],
    ['v6', 'v5', 503, undefined],
    ['v5', undefined, 503, undefined],
    ['v5', 'v6', 503, undefined],
    [undefined, 'v5', 400, 'PUBLIC_ORDER_CONTEXT_REQUIRED'],
    [undefined, 'v6', 503, undefined],
  ])(
    'preserves explicit incompatible protocol rejection (%s/%s)',
    async (orderProtocol, header, status, code) => {
      const call = request(app.getHttpServer())
        .post('/api/public/v1/s/design/quote')
        .set('Origin', 'https://shop.example.test');
      if (header !== undefined) call.set('x-public-order-protocol', header);
      const result = await call.send({ fulfillment: 'PICKUP', orderProtocol });
      expect(result.status).toBe(status);
      expect(responseCode(result)).toBe(code);
      expect(effects).toBe(0);
    },
  );

  it.each(['customerContextRef', 'tableContextRef'])(
    'context %s without explicit protocol is refused before the handler',
    async (field) => {
      const result = await request(app.getHttpServer())
        .post('/api/public/v1/s/design/orders')
        .set('Origin', 'https://shop.example.test')
        .send({ ...guestBodies[2][1], [field]: 'context-fixture' });
      expect(result.status).toBe(400);
      expect(responseCode(result)).toBe('PUBLIC_ORDER_CONTEXT_REQUIRED');
      expect(effects).toBe(0);
    },
  );

  it('matching v5 survives the actual quote DTO and handler revalidation', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/public/v1/s/design/quote')
      .set('Origin', 'https://shop.example.test')
      .set('x-public-order-protocol', 'v5')
      .send({ fulfillment: 'PICKUP', orderProtocol: 'v5' });
    expect(result.status).toBe(200);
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
