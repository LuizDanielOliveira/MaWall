import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  ValidationPipe,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { PublicRoute } from '../../auth/decorators/public-route.decorator';
import { CsrfOriginGuard } from '../../auth/guards/csrf-origin.guard';
import { PrismaService } from '../../database/prisma.service';
import { CreatePublicOrderDto } from '../dto/create-public-order.dto';
import {
  assertPublicOrderCaller,
  PublicOrderProtocolBoundary,
} from '../public-order-context';
import { PublicOrderProtocolGuard } from '../public-order-protocol.guard';
import { PublicStoreGuard } from '../public-store.guard';
import { PublicCustomerController } from './public-customer.controller';
import { PublicCustomerPasswordController } from './public-customer-password.controller';
import { StoreCustomerPasswordService } from './store-customer-password.service';
import { StoreCustomerAccountService } from './store-customer-account.service';
import { StoreCustomerAccountThrottleGuard } from './store-customer-account-throttle.guard';
import { StoreCustomerAddressService } from './store-customer-address.service';
import { StoreCustomerOrdersService } from './store-customer-orders.service';
import { StoreCustomerOtpService } from './store-customer-otp.service';
import { StoreCustomerSessionResolver } from './store-customer.guard';

let guestEffects = 0;
@PublicRoute(
  'Guest HTTP boundary probe without account, database or payment effects.',
)
@Controller('public/v1')
class GuestProbeController {
  @Post('s/:storeSlug/orders')
  @HttpCode(200)
  @PublicOrderProtocolBoundary()
  create(
    @Body() body: CreatePublicOrderDto,
    @Headers('x-public-order-protocol') protocol?: string,
  ) {
    assertPublicOrderCaller(body, protocol);
    guestEffects += 1;
    return { accepted: true };
  }
}

const ID = '0044d311-f5d7-442c-8b2b-208676dcd929';
const READY: Record<string, unknown> = {
  NODE_ENV: 'test',
  PUBLIC_STORE_ORIGIN: 'https://shop.example.test',
  PUBLIC_STOREFRONT: 'true',
  PUBLIC_STORE_ENABLED: 'true',
  PUBLIC_CUSTOMER_LOGIN: 'true',
  CUSTOMER_OTP_CHANNEL: 'sms',
  CUSTOMER_OTP_SMS_PROVIDER: 'twilio-verify',
  PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
  PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'test-secret',
  PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'test-site',
  PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'shop.example.test',
  MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:test-only',
  MESSAGING_TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
  MESSAGING_TWILIO_API_KEY_SID: `SK${'b'.repeat(32)}`,
  MESSAGING_TWILIO_VERIFY_SERVICE_SID: `VA${'c'.repeat(32)}`,
};

describe('customer login off HTTP contract', () => {
  let app: INestApplication<Server>;
  let values: Record<string, unknown> = { ...READY };
  const otp = {
    request: jest
      .fn()
      .mockResolvedValue({ challengeId: ID, resendAfterSeconds: 30 }),
    verify: jest.fn().mockResolvedValue({ sessionToken: 'test-double-only' }),
  };
  const settings = jest.fn();
  const passwords = {
    register: jest.fn().mockResolvedValue({ sessionToken: 'test-only' }),
    login: jest.fn().mockResolvedValue({ sessionToken: 'test-only' }),
    forgot: jest.fn().mockResolvedValue({ accepted: true }),
    consumeLink: jest.fn(),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        PublicCustomerController,
        PublicCustomerPasswordController,
        GuestProbeController,
      ],
      providers: [
        {
          provide: ConfigService,
          useValue: { get: (key: string) => values[key] },
        },
        {
          provide: PrismaService,
          useValue: { branchSettings: { findFirst: settings } },
        },
        {
          provide: StoreCustomerSessionResolver,
          useValue: { resolve: jest.fn() },
        },
        { provide: StoreCustomerOtpService, useValue: otp },
        { provide: StoreCustomerPasswordService, useValue: passwords },
        { provide: StoreCustomerAccountService, useValue: {} },
        { provide: StoreCustomerAddressService, useValue: {} },
        { provide: StoreCustomerOrdersService, useValue: {} },
        { provide: APP_GUARD, useClass: PublicOrderProtocolGuard },
        { provide: APP_GUARD, useClass: CsrfOriginGuard },
      ],
    })
      .overrideGuard(PublicStoreGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          context.switchToHttp().getRequest<{ store: unknown }>().store = {
            tenantId: 'tenant-a',
            branchId: 'branch-a',
            slug: 'loja',
          };
          return true;
        },
      })
      .overrideGuard(StoreCustomerAccountThrottleGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication<INestApplication<Server>>();
    app.setGlobalPrefix('api');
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
    values = { ...READY };
    settings
      .mockReset()
      .mockResolvedValue({ publicCustomerLoginEnabled: true });
    otp.request.mockClear();
    otp.verify.mockClear();
    for (const mock of Object.values(passwords)) mock.mockClear();
    guestEffects = 0;
  });
  afterAll(async () => {
    await app.close();
  });

  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/public/v1/s/loja/${path}`)
      .set('Origin', 'https://shop.example.test')
      .send(body);
  const authCalls = () =>
    Promise.all([
      post('auth/otp/request', {
        phone: '+5511999990000',
        captchaToken: 'test',
      }),
      post('auth/otp/verify', { challengeId: ID, code: '123456' }),
    ]);

  it.each([
    { PUBLIC_CUSTOMER_LOGIN: 'false' },
    { PUBLIC_CUSTOMER_LOGIN: undefined },
    { CUSTOMER_OTP_CHANNEL: 'noop' },
    { MESSAGING_PROVIDER_SECRET_REF: undefined },
  ])(
    'blocks request and verify before OTP/provider effects, while guests remain independent: %j',
    async (off) => {
      Object.assign(values, off);
      const responses = await authCalls();
      for (const response of responses) expect(response.status).toBe(404);
      expect(responses[0].body).toEqual(responses[1].body);
      expect(settings).not.toHaveBeenCalled();
      expect(otp.request).not.toHaveBeenCalled();
      expect(otp.verify).not.toHaveBeenCalled();
      const guest = await post('orders', {
        clientRequestId: ID,
        customerName: 'Visitante',
        customerPhone: '11999990000',
        fulfillment: 'PICKUP',
        paymentIntent: 'CASH_ON_DELIVERY',
        elapsedMs: 31_000,
        items: [{ productId: ID, quantity: 1 }],
      });
      expect(guest.status).toBe(200);
      expect(guestEffects).toBe(1);
      expect(otp.request).not.toHaveBeenCalled();
      expect(otp.verify).not.toHaveBeenCalled();
    },
  );

  it('also blocks both routes when only the branch switch is off', async () => {
    settings.mockResolvedValue({ publicCustomerLoginEnabled: false });
    for (const response of await authCalls()) expect(response.status).toBe(404);
    expect(otp.request).not.toHaveBeenCalled();
    expect(otp.verify).not.toHaveBeenCalled();
  });

  it('positive control reaches both real controller methods only after every gate is on', async () => {
    const responses = await authCalls();
    expect(responses.map((response) => response.status)).toEqual([202, 200]);
    expect(otp.request).toHaveBeenCalledTimes(1);
    expect(otp.verify).toHaveBeenCalledTimes(1);
  });

  it.each([
    { PUBLIC_CUSTOMER_PASSWORD_LOGIN: undefined },
    { PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'false' },
    {
      PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true',
      PUBLIC_CHECKOUT_CAPTCHA_SECRET: undefined,
    },
  ])(
    'password signup/login remains off without its independent flag and captcha: %j',
    async (off) => {
      Object.assign(values, off);
      const body = {
        phone: '11988887070',
        password: 'Senha segura de teste!',
        captchaToken: 'test',
      };
      for (const path of [
        'auth/password/login',
        'auth/password/register',
        'auth/password/forgot',
        'auth/password/reset',
        'auth/email/verify',
      ]) {
        expect((await post(path, body)).status).toBe(404);
      }
      expect(passwords.login).not.toHaveBeenCalled();
      expect(passwords.register).not.toHaveBeenCalled();
    },
  );

  it('password enabled does not enable SMS and allows the password controller only', async () => {
    Object.assign(values, {
      PUBLIC_CUSTOMER_LOGIN: 'false',
      PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true',
      CUSTOMER_OTP_CHANNEL: 'noop',
    });
    expect(
      (
        await post('auth/password/login', {
          phone: '11988887070',
          password: 'Senha segura de teste!',
          captchaToken: 'test',
        })
      ).status,
    ).toBe(200);
    expect(passwords.login).toHaveBeenCalledTimes(1);
    for (const response of await authCalls()) expect(response.status).toBe(404);
    expect(otp.request).not.toHaveBeenCalled();
    expect(otp.verify).not.toHaveBeenCalled();
  });
});
