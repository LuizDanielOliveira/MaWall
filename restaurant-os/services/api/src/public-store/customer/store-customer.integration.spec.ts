import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { onda3PreflightSnapshot } from '../../testing/onda3-preflight-snapshot';
import { Controller, Get, type INestApplication, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import type { Response } from 'express';
import { SecretResolverService } from '../../secrets/secret-resolver.service';
import {
  StoreCustomerDeviceSessionService,
  CUSTOMER_ACCESS_MS,
} from './store-customer-device-session.service';
import request from 'supertest';
import { AuditLogService } from '../../audit/audit.service';
import { RETENTION_RESOURCES } from '../../data-retention/retention-policy';
import type { CaptchaService } from '../../antifraud/captcha.service';
import type { JwtPayload } from '../../auth/auth.types';
import { MemoryQuoteQuotaStore } from '../../common/quota-window.store';
import { CouponsService } from '../../coupons/coupons.service';
import {
  anonymizeStoreCustomerAccount,
  DataSubjectService,
  ERASED_SUBJECT_NAME,
} from '../../customers/data-subject.service';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import type { RoutingProvider } from '../../delivery/routing-provider';
import { FakeMessenger } from '../../messaging/fake.messenger';
import type { TwilioVerifyService } from '../../messaging/twilio-verify.service';
import type { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import type { RealtimeService } from '../../realtime/realtime.service';
import { BrowserOriginPolicy } from '../../security/browser-origin-policy';
import { DeliveryQuoteService } from '../delivery-quote.service';
import { derivedTrackingToken } from '../public-order.service';
import { PublicOrderContextService } from '../public-order-context.service';
import { customerContextRefOf } from '../public-order-context';
import type { IdempotencyService } from '../../domain-events/idempotency.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import { StoreCustomerAccountService } from './store-customer-account.service';
import { StoreCustomerAddressService } from './store-customer-address.service';
import { StoreCustomerOrdersService } from './store-customer-orders.service';
import { StoreCustomerOtpService } from './store-customer-otp.service';
import { StoreCustomerPasswordService } from './store-customer-password.service';
import { StoreCustomerInactivityNoticeService } from './store-customer-inactivity-notice.service';
import type {
  MailService,
  SendTransactionalMailInput,
} from '../../mail/mail.service';
import { STORE_CUSTOMER_CODES } from './store-customer.errors';
import {
  hashSessionToken,
  StoreCustomerSessionResolver,
} from './store-customer.guard';

jest.setTimeout(60_000);

const SECRET = 'ab'.repeat(32);
const tenantIds = new Set<string>();

function configService(databaseUrl: string): ConfigService {
  const values: Record<string, unknown> = {
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_SIZE: 3,
    NODE_ENV: 'test',
    PUBLIC_STORE_TOKEN_SECRET: SECRET,
    PUBLIC_STORE_IP_HASH_SALT: 's'.repeat(32),
    CUSTOMER_OTP_CHANNEL: 'fake',
    CUSTOMER_OTP_DAILY_BUDGET: 500,
    CUSTOMER_SESSION_DAYS: 90,
  };
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}

/**
 * A CONTA DO CLIENTE CONTRA BANCO REAL. Mock nao prova isolamento nem CHECK:
 * aqui o telefone canonico bate no regex do banco, a lapide bate no regex da
 * lapide, o `@@unique([tenantId, phoneE164])` e o CAS do consumo do codigo
 * sao os de verdade, e o token da loja da esquina nao encontra a sessao.
 */
describe('conta do cliente da loja (integracao)', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let config: ConfigService;
  let sessions: StoreCustomerSessionResolver;
  let accounts: StoreCustomerAccountService;
  let addresses: StoreCustomerAddressService;
  let orders: StoreCustomerOrdersService;
  let quotes: DeliveryQuoteService;
  let messenger: FakeMessenger;
  let otp: StoreCustomerOtpService;
  let quota: MemoryQuoteQuotaStore;
  let dataSubject: DataSubjectService;

  function ti(name: string, callback: () => Promise<void>) {
    it(name, () => tenantContext.runWithTenant(randomUUID(), callback));
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    tenantContext = new TenantContextService();
    config = configService(databaseUrl);
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();

    const routing = {
      route: jest.fn().mockResolvedValue({
        geometry: [] as [number, number][],
        durationSec: 720,
        distanceMeters: 2_000,
        source: 'mapbox' as const,
        liveTraffic: true,
      }),
    } as unknown as RoutingProvider;
    quotes = new DeliveryQuoteService(
      prisma,
      routing,
      config,
      new CouponsService(prisma),
    );
    sessions = new StoreCustomerSessionResolver(prisma);
    accounts = new StoreCustomerAccountService(prisma, config);
    addresses = new StoreCustomerAddressService(prisma, quotes);
    orders = new StoreCustomerOrdersService(prisma, config);
    messenger = new FakeMessenger();
    const signals = {
      customerOtpBudgetExhausted: jest.fn(),
    } as unknown as PublicStorefrontSignalsService;
    const captcha = {
      verify: jest.fn().mockResolvedValue('passed'),
    } as unknown as CaptchaService;
    quota = new MemoryQuoteQuotaStore();
    otp = new StoreCustomerOtpService(
      prisma,
      config,
      quota,
      signals,
      accounts,
      sessions,
      captcha,
      messenger,
    );
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
    } as unknown as RealtimeService;
    dataSubject = new DataSubjectService(
      prisma,
      new AuditLogService(prisma),
      realtime,
    );
  });

  ti(
    'strict schema admits all 292 migrations including persistent identity constraints and checksums',
    () => {
      /*
       * A FOTO do globalSetup, e nao uma leitura ao vivo (02/10/2026). Ao vivo
       * a aresta de DADOS (`data.tenant.current-subscription`) contava os
       * tenants que as fixturas das OUTRAS suites criam sem assinatura: no
       * gate:local --required da onda R0 este teste reprovou com 19 violacoes
       * que nao eram dele — o sorteio de ordem do Jest que
       * `src/testing/onda3-preflight-snapshot.ts` ja documenta e conserta. A
       * exigencia e a MESMA (`ready: true`, `findings: []`, migrations e
       * checksums inclusos), medida no banco recem-migrado, antes de qualquer
       * fixtura — o estado que o deploy encontra no `db:preflight:onda3:strict`.
       */
      expect(onda3PreflightSnapshot()).toEqual({
        ready: true,
        databaseMode: 'existing-database',
        findings: [],
      });
    },
  );

  function passwordService(mailEnabled = true) {
    const sent: SendTransactionalMailInput[] = [];
    const values: Record<string, unknown> = {
      MAIL_PROVIDER: 'resend',
      MAIL_PROVIDER_SECRET_REF: 'sealed:v1:test',
      CUSTOMER_ACCOUNT_PUBLIC_ORIGIN: 'https://loja.example.test',
    };
    const passwordConfig = {
      get: (key: string, fallback?: unknown) =>
        key in values ? values[key] : config.get<unknown>(key, fallback),
    } as ConfigService;
    const captcha = { verify: jest.fn().mockResolvedValue('passed') };
    const mail = {
      isEnabled: () => mailEnabled,
      send: jest.fn((input: SendTransactionalMailInput) => {
        sent.push(input);
        return Promise.resolve({ status: 'SENT' });
      }),
    };
    const service = new StoreCustomerPasswordService(
      prisma,
      passwordConfig,
      new MemoryQuoteQuotaStore(),
      captcha as unknown as CaptchaService,
      accounts,
      mail as unknown as MailService,
    );
    return { service, sent, captcha, mail };
  }

  const signup = (phone = '(11) 98888-7070') => ({
    phone,
    name: 'Cliente Real',
    email: 'cliente@example.test',
    password: 'Senha forte de teste 2026!',
    privacyNoticeVersion: '2026-09-02',
    marketingOptIn: false,
    captchaToken: 'captcha',
  });
  const emailToken = (input: SendTransactionalMailInput) => {
    if (
      input.template !== 'customer-email-verification' &&
      input.template !== 'password-recovery'
    )
      throw new Error('Unexpected template');
    const link = new URL(input.data.actionUrl);
    expect(link.search).toBe('');
    return new URLSearchParams(link.hash.slice(1)).get('token')!;
  };

  ti(
    'password account and addresses survive inactivity; direct owner revocation invalidates refresh',
    async () => {
      const store = await seedAccountStore(
        prisma,
        'password-inactivity-revoke',
      );
      const { service } = passwordService(false);
      const login = await service.register(store, signup(), '203.0.113.51');
      const binding = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!;
      const stale = new Date(Date.now() - 800 * 86_400_000);
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: binding.accountId },
        data: { lastLoginAt: stale },
      });
      const address = await prisma.storeCustomerAddress.create({
        data: {
          tenantId: store.tenantId,
          accountId: binding.accountId,
          label: 'Casa',
          postalCode: '65020000',
          street: 'Rua',
          number: '1',
          district: 'Centro',
          city: 'Sao Luis',
          state: 'MA',
          latitude: -2.5,
          longitude: -44.3,
          precision: 'GPS',
          updatedAt: stale,
        },
      });
      expect(
        await accounts.anonymizeInactiveAccounts({ tenantId: store.tenantId }),
      ).toEqual({ scanned: 0, anonymized: 0, failures: 0 });
      const policy = RETENTION_RESOURCES.find(
        (resource) => resource.key === 'store-customer-address',
      )!;
      const eligible = await prisma.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT t."id" FROM "StoreCustomerAddress" t WHERE t."tenantId"=${store.tenantId} AND t."id"=${address.id} AND ${Prisma.raw(policy.extraPredicate!)}`,
      );
      expect(eligible).toEqual([]);
      const relogin = await service.login(store, signup(), '203.0.113.52');
      expect(relogin.reactivated).toBe(false);
      expect(
        await prisma.storeCustomerAddress.count({
          where: { tenantId: store.tenantId, accountId: binding.accountId },
        }),
      ).toBe(1);
      const h = persistentHarness();
      await h.devices.attach(store, relogin, h.requestOf(), h.response);
      const user = {
        sub: randomUUID(),
        tenantId: store.tenantId,
        branchId: store.branchId,
      } as JwtPayload;
      const rotated = await h.devices.refresh(store, h.requestOf(), h.response);
      expect(
        (
          await dataSubject.revokeStoreCustomerAccountSessions(
            user,
            binding.accountId,
          )
        ).revoked,
      ).toBeGreaterThan(0);
      await expect(
        h.devices.refresh(store, h.requestOf(), h.response),
      ).rejects.toThrow();
      expect(
        await sessions.resolve(store, `Bearer ${rotated.sessionToken}`),
      ).toBeNull();
      const device = await prisma.storeCustomerDeviceSession.findFirstOrThrow({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
      });
      expect(device.revokedAt).toBeInstanceOf(Date);
      expect(device.rotationSecretRef).toBeNull();
    },
  );

  ti(
    'a signup admitted before account offboarding cannot recreate identity after tenant closure',
    async () => {
      const store = await seedAccountStore(prisma, 'signup-offboarding');
      const { service, captcha } = passwordService(false);
      const reached = deferred(),
        release = deferred();
      captcha.verify.mockImplementationOnce(async () => {
        reached.resolve();
        await release.promise;
        return 'passed';
      });
      const registering = service.register(store, signup(), '203.0.113.53');
      const outcome = Promise.allSettled([registering]);
      await reached.promise;
      try {
        await new TenantContextService().runWithSystemScope(
          {
            name: 'test-fixture',
            owner: 'TenantIsolationTestHarness',
            reason: 'Close disposable fixture tenant while signup is admitted',
          },
          () =>
            prisma.tenant.updateMany({
              where: { id: store.tenantId },
              data: { lifecycleStatus: 'INACTIVE' },
            }),
        );
      } finally {
        release.resolve();
      }
      expect((await outcome)[0].status).toBe('rejected');
      expect(
        await prisma.storeCustomerAccount.count({
          where: { tenantId: store.tenantId },
        }),
      ).toBe(0);
      expect(
        await prisma.customer.count({
          where: { tenantId: store.tenantId, branchId: store.branchId },
        }),
      ).toBe(0);
    },
  );

  ti(
    'ambiguous legacy CRM ownership creates separate branch contacts without adopting or modifying the shared row',
    async () => {
      const store = await seedAccountStore(prisma, 'ambiguous-legacy-crm');
      const { service } = passwordService(false);
      const first = await service.register(
        store,
        signup('11988887070'),
        '203.0.113.54',
      );
      const second = await service.register(
        store,
        signup('11988887071'),
        '203.0.113.55',
      );
      const a = (await sessions.resolve(
        store,
        `Bearer ${first.sessionToken}`,
      ))!;
      const b = (await sessions.resolve(
        store,
        `Bearer ${second.sessionToken}`,
      ))!;
      const shared = await prisma.customer.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          name: 'Legacy shared row',
          phone: '+5511999999999',
        },
      });
      await prisma.storeCustomerBranchContact.deleteMany({
        where: {
          tenantId: store.tenantId,
          accountId: { in: [a.accountId, b.accountId] },
        },
      });
      await prisma.storeCustomerAccount.updateMany({
        where: {
          tenantId: store.tenantId,
          id: { in: [a.accountId, b.accountId] },
        },
        data: { crmCustomerId: shared.id },
      });
      await service.login(store, signup('11988887070'), '203.0.113.56');
      await service.login(store, signup('11988887071'), '203.0.113.57');
      await accounts.updateProfile({
        tenantId: store.tenantId,
        accountId: a.accountId,
        dto: { name: 'Own profile' },
      });
      const links = await prisma.storeCustomerBranchContact.findMany({
        where: { tenantId: store.tenantId, branchId: store.branchId },
      });
      expect(links).toHaveLength(2);
      expect(new Set(links.map((link) => link.customerId)).size).toBe(2);
      expect(links.every((link) => link.customerId !== shared.id)).toBe(true);
      expect(
        (
          await prisma.customer.findFirstOrThrow({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              id: shared.id,
            },
          })
        ).name,
      ).toBe('Legacy shared row');
      await prisma.$transaction((tx) =>
        anonymizeStoreCustomerAccount(tx, {
          tenantId: store.tenantId,
          accountId: a.accountId,
          now: new Date(),
          ledgerKind: 'ADJUST',
        }),
      );
      expect(
        (
          await prisma.customer.findFirstOrThrow({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              id: shared.id,
            },
          })
        ).name,
      ).toBe('Legacy shared row');
      expect(
        await sessions.resolve(store, `Bearer ${second.sessionToken}`),
      ).not.toBeNull();
    },
  );

  function persistentHarness() {
    const cfg = {
      get: (key: string, fallback?: unknown) =>
        key === 'PUBLIC_STORE_ORIGIN'
          ? 'https://loja.example.test'
          : config.get<unknown>(key, fallback),
    } as ConfigService;
    const vault = new SecretResolverService(cfg, {
      currentVersion: () => 1,
      previousVersion: () => null,
      keyFor: () => Buffer.alloc(32, 7),
    });
    const devices = new StoreCustomerDeviceSessionService(prisma, cfg, vault);
    const cookies: Record<string, string> = {};
    const options: Record<string, unknown> = {};
    const response = {
      cookie: (name: string, value: string, opt: unknown) => {
        cookies[name] = value;
        options[name] = opt;
      },
      clearCookie: (name: string) => {
        delete cookies[name];
      },
    } as unknown as Response;
    const requestOf = (snapshot = cookies): Request =>
      ({
        headers: {
          origin: 'https://loja.example.test',
          'sec-fetch-site': 'same-origin',
          'x-customer-session-transport': 'cookie-v1',
          'x-customer-csrf': Object.entries(snapshot).find(([name]) =>
            name.startsWith('mw_customer_csrf_'),
          )?.[1],
        },
        cookies: { ...snapshot },
      }) as Request;
    return { devices, response, requestOf, cookies, options, cfg, vault };
  }

  ti(
    'public password boundaries reject four and 129 characters before account writes and retain all five password characters',
    async () => {
      const store = await seedAccountStore(prisma, 'password-five-boundary');
      const { service } = passwordService(false);
      const dto = {
        phone: '11988887070',
        // Cinco caracteres com os espacos das pontas, e nenhum deles comum
        // (onda R1, X7): " abc " seria uma sequencia e e recusada abaixo.
        password: ' x7k ',
        privacyNoticePresentedVersion: '2026-10-01',
      };
      for (const [password, reason] of [
        [' abc ', 'SEQUENCE'],
        ['12345', 'SEQUENCE'],
        ['aaaaa', 'REPEATED_CHARACTER'],
        ['senha123', 'COMMON'],
        ['11988887070', 'PHONE'],
        ['98888-7070', 'PHONE'],
      ] as const) {
        await expect(
          service.register(store, { ...dto, password }, '203.0.113.53'),
        ).rejects.toMatchObject({
          response: { code: 'PASSWORD_TOO_COMMON', reason },
        });
      }
      expect(
        await prisma.storeCustomerAccount.count({
          where: { tenantId: store.tenantId },
        }),
      ).toBe(0);
      for (const password of ['abcd', 'x'.repeat(129)]) {
        await expect(
          service.register(store, { ...dto, password }, '203.0.113.54'),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_PASSWORD_INVALID' },
        });
        expect(
          await prisma.storeCustomerAccount.count({
            where: { tenantId: store.tenantId },
          }),
        ).toBe(0);
      }
      const registered = await service.register(store, dto, '203.0.113.55');
      const binding = (await sessions.resolve(
        store,
        `Bearer ${registered.sessionToken}`,
      ))!;
      const row = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: binding.accountId },
      });
      expect(row.passwordHash).toMatch(/^\$argon2id\$/);
      expect(row.passwordHash).not.toBe(dto.password);
      await expect(
        service.login(store, { ...dto, password: 'abc' }, '203.0.113.56'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CREDENTIALS_INVALID' },
      });
      const logged = await service.login(store, dto, '203.0.113.57');
      expect(logged.account.customerContextRef).toBe(
        registered.account.customerContextRef,
      );
    },
  );

  ti(
    'public password boundaries count Unicode codepoints consistently including astral characters and presentation selectors',
    async () => {
      const store = await seedAccountStore(prisma, 'password-five-unicode');
      const { service } = passwordService(false);
      const astral = String.fromCodePoint(0x1f600);
      const presentation =
        String.fromCodePoint(0x2665) + String.fromCodePoint(0xfe0f);
      for (const password of [
        astral.repeat(4),
        astral.repeat(129),
        presentation.repeat(128),
      ]) {
        await expect(
          service.register(
            store,
            {
              phone: '11988887080',
              password,
              privacyNoticePresentedVersion: '2026-10-01',
            },
            '203.0.113.60',
          ),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_PASSWORD_INVALID' },
        });
        expect(
          await prisma.storeCustomerAccount.count({
            where: { tenantId: store.tenantId },
          }),
        ).toBe(0);
      }
      // Um so emoji repetido e "o mesmo caractere repetido" (X7, onda R1).
      await expect(
        service.register(
          store,
          {
            phone: '11988887089',
            password: astral.repeat(5),
            privacyNoticePresentedVersion: '2026-10-01',
          },
          '203.0.113.60',
        ),
      ).rejects.toMatchObject({
        response: { code: 'PASSWORD_TOO_COMMON', reason: 'REPEATED_CHARACTER' },
      });
      // Dois simbolos astrais alternados: a mesma contagem por code point.
      const pair = astral + String.fromCodePoint(0x1f355);
      for (const [index, password] of [
        pair.repeat(2) + astral,
        pair.repeat(64),
        presentation.repeat(3),
      ].entries()) {
        const dto = {
          phone: `1198888708${index}`,
          password,
          privacyNoticePresentedVersion: '2026-10-01',
        };
        const registered = await service.register(store, dto, '203.0.113.61');
        const logged = await service.login(store, dto, '203.0.113.62');
        expect(logged.account.customerContextRef).toBe(
          registered.account.customerContextRef,
        );
      }
    },
  );

  ti(
    'phone/password-only signup persists one network identity, branch CRM links and presented-not-accepted notice',
    async () => {
      const store = await seedAccountStore(prisma, 'minimal-password');
      const { service, sent } = passwordService();
      const dto = {
        phone: '11988887070',
        password: signup().password,
        privacyNoticePresentedVersion: '2026-10-01',
        marketingOptIn: false,
      };
      const registered = await service.register(store, dto, '203.0.113.41');
      expect(registered.account.name).toBeNull();
      expect(sent).toHaveLength(0);
      const binding = (await sessions.resolve(
        store,
        `Bearer ${registered.sessionToken}`,
      ))!;
      const row = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: binding.accountId },
      });
      expect(row.recoveryEmail).toBeNull();
      expect(row.privacyConsentAt).toBeNull();
      expect(row.privacyNoticeVersion).toBeNull();
      expect(row.privacyNoticePresentedVersion).toBe('2026-10-01');
      expect(row.privacyNoticePresentedAt).toBeInstanceOf(Date);
      await expect(
        service.register(
          store,
          { ...dto, phone: '+5511988887070' },
          '203.0.113.42',
        ),
      ).rejects.toMatchObject({
        response: { code: 'REGISTRATION_UNAVAILABLE' },
      });
      const sibling = await secondBranch(store, 'sibling-identity');
      const logged = await service.login(sibling, dto, '203.0.113.43');
      expect(logged.account.customerContextRef).toBe(
        registered.account.customerContextRef,
      );
      const stranger = await prisma.customer.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          name: 'Outra pessoa',
          phone: '+5511988887070',
        },
      });
      await accounts.updateProfile({
        tenantId: store.tenantId,
        accountId: binding.accountId,
        dto: { name: 'Nome real', marketingOptIn: true },
      });
      const links = await prisma.storeCustomerBranchContact.findMany({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
      });
      expect(links).toHaveLength(2);
      for (const link of links) {
        const contact = await prisma.customer.findFirstOrThrow({
          where: {
            tenantId: store.tenantId,
            branchId: link.branchId,
            id: link.customerId,
          },
        });
        expect(contact.name).toBe('Nome real');
        expect(contact.phone).toBe('+5511988887070');
        expect(contact.preferences).toMatchObject({ marketingOptIn: true });
      }
      expect(
        (
          await prisma.customer.findFirstOrThrow({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              id: stranger.id,
            },
          })
        ).name,
      ).toBe('Outra pessoa');
      expect(
        await orders.listForAccount({
          tenantId: store.tenantId,
          accountId: binding.accountId,
        }),
      ).toEqual([]);
    },
  );

  ti(
    'persistent cookie rotation survives lost response, concurrency and new server instance; logout revokes its access only',
    async () => {
      const store = await seedAccountStore(prisma, 'persistent-rotation');
      const { service } = passwordService(false);
      const login = await service.register(store, signup(), '203.0.113.44');
      const anotherDevice = await service.login(
        store,
        signup(),
        '203.0.113.45',
      );
      const h = persistentHarness();
      const startedAt = Date.now();
      const first = await h.devices.attach(
        store,
        login,
        h.requestOf(),
        h.response,
      );
      expect(
        Date.parse(first.sessionExpiresAt) - startedAt,
      ).toBeLessThanOrEqual(CUSTOMER_ACCESS_MS + 500);
      const refreshName = Object.keys(h.cookies).find((name) =>
        name.startsWith('mw_customer_refresh_'),
      )!;
      expect(h.options[refreshName]).toMatchObject({
        httpOnly: true,
        path: '/api/public/v1',
        sameSite: 'lax',
      });
      expect(JSON.stringify(first)).not.toContain(h.cookies[refreshName]);
      const oldCookies = { ...h.cookies };
      const responses = await Promise.all([
        h.devices.refresh(store, h.requestOf(oldCookies), h.response),
        h.devices.refresh(store, h.requestOf(oldCookies), h.response),
      ]);
      expect(responses[0].sessionToken).toBe(responses[1].sessionToken);
      expect(responses[0].account.customerContextRef).toBe(
        login.account.customerContextRef,
      );
      const restarted = new StoreCustomerDeviceSessionService(
        prisma,
        h.cfg,
        h.vault,
      );
      const recovered = await restarted.refresh(
        store,
        h.requestOf(oldCookies),
        h.response,
      );
      expect(recovered.sessionToken).toBe(responses[0].sessionToken);
      const binding = (await sessions.resolve(
        store,
        `Bearer ${recovered.sessionToken}`,
      ))!;
      const device = await prisma.storeCustomerDeviceSession.findFirstOrThrow({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
      });
      expect(device.rotationSecretRef).toMatch(/^scoped:v1:/);
      expect(JSON.stringify(device)).not.toContain(recovered.sessionToken);
      await restarted.logout(store, h.requestOf(), h.response);
      expect(
        await sessions.resolve(store, `Bearer ${login.sessionToken}`),
      ).toBeNull();
      expect(
        await sessions.resolve(store, `Bearer ${recovered.sessionToken}`),
      ).toBeNull();
      expect(
        await sessions.resolve(store, `Bearer ${anotherDevice.sessionToken}`),
      ).not.toBeNull();
      await expect(
        restarted.refresh(store, h.requestOf(oldCookies), h.response),
      ).rejects.toThrow();
    },
  );

  ti(
    'refresh refuses cross-tenant cookies and CSRF; stale previous credential revokes the device family',
    async () => {
      const store = await seedAccountStore(prisma, 'persistent-negatives');
      const other = await seedAccountStore(prisma, 'persistent-other');
      const { service } = passwordService(false);
      const login = await service.register(store, signup(), '203.0.113.46');
      const h = persistentHarness();
      await h.devices.attach(store, login, h.requestOf(), h.response);
      const oldCookies = { ...h.cookies };
      await expect(
        h.devices.refresh(other, h.requestOf(), h.response),
      ).rejects.toThrow();
      const badCsrf = h.requestOf();
      badCsrf.headers['x-customer-csrf'] = 'x'.repeat(43);
      await expect(
        h.devices.refresh(store, badCsrf, h.response),
      ).rejects.toThrow();
      const rotated = await h.devices.refresh(store, h.requestOf(), h.response);
      const binding = (await sessions.resolve(
        store,
        `Bearer ${rotated.sessionToken}`,
      ))!;
      await prisma.storeCustomerDeviceSession.updateMany({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
        data: { rotationValidUntil: new Date(Date.now() - 1) },
      });
      await expect(
        h.devices.refresh(store, h.requestOf(oldCookies), h.response),
      ).rejects.toThrow();
      expect(
        await sessions.resolve(store, `Bearer ${rotated.sessionToken}`),
      ).toBeNull();
    },
  );

  ti(
    'optional recovery email accepts a five-character current password, preserves reset tokens on invalid lengths and revokes persistent devices',
    async () => {
      const store = await seedAccountStore(prisma, 'optional-recovery');
      const { service, sent } = passwordService();
      const login = await service.register(
        store,
        {
          phone: signup().phone,
          password: 'gatoz',
          privacyNoticePresentedVersion: '2026-10-01',
        },
        '203.0.113.47',
      );
      const binding = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!;
      await expect(
        service.addRecoveryEmail(
          store,
          binding.accountId,
          'a@example.test',
          'wrong password',
        ),
      ).rejects.toThrow();
      expect(
        await service.addRecoveryEmail(
          store,
          binding.accountId,
          'a@example.test',
          'gatoz',
        ),
      ).toMatchObject({ accepted: true, delivery: 'SENT' });
      await service.consumeLink(store, emailToken(sent[0]), 'VERIFY_EMAIL');
      await expect(
        service.addRecoveryEmail(
          store,
          binding.accountId,
          'other@example.test',
          'gatoz',
        ),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_EMAIL_ALREADY_SET' },
      });
      const h = persistentHarness();
      await h.devices.attach(store, login, h.requestOf(), h.response);
      const cookies = { ...h.cookies };
      await service.forgot(store, { phone: signup().phone }, '203.0.113.48');
      const resetToken = emailToken(sent[1]);
      for (const password of ['abcd', 'x'.repeat(129)]) {
        await expect(
          service.consumeLink(store, resetToken, 'PASSWORD_RESET', password),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_PASSWORD_INVALID' },
        });
        const pending = await prisma.storeCustomerAuthToken.findFirstOrThrow({
          where: {
            tenantId: store.tenantId,
            accountId: binding.accountId,
            kind: 'PASSWORD_RESET',
          },
        });
        expect(pending.consumedAt).toBeNull();
        expect(
          await sessions.resolve(store, `Bearer ${login.sessionToken}`),
        ).not.toBeNull();
      }
      // X7 (onda R1): senha comum e o proprio telefone sao recusados na
      // TROCA tambem, e o link continua valendo para a segunda tentativa.
      for (const [password, reason] of [
        ['12345', 'SEQUENCE'],
        ['11988887070', 'PHONE'],
        ['flamengo123', 'COMMON'],
      ] as const) {
        await expect(
          service.consumeLink(store, resetToken, 'PASSWORD_RESET', password),
        ).rejects.toMatchObject({
          response: { code: 'PASSWORD_TOO_COMMON', reason },
        });
        const pending = await prisma.storeCustomerAuthToken.findFirstOrThrow({
          where: {
            tenantId: store.tenantId,
            accountId: binding.accountId,
            kind: 'PASSWORD_RESET',
          },
        });
        expect(pending.consumedAt).toBeNull();
      }
      await service.consumeLink(store, resetToken, 'PASSWORD_RESET', 'pao77');
      await expect(
        h.devices.refresh(store, h.requestOf(cookies), h.response),
      ).rejects.toThrow();
      expect(
        await sessions.resolve(store, `Bearer ${login.sessionToken}`),
      ).toBeNull();
      await expect(
        service.consumeLink(store, resetToken, 'PASSWORD_RESET', 'pao77'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
      });
      await expect(
        service.login(
          store,
          { phone: signup().phone, password: 'gatoz' },
          '203.0.113.58',
        ),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CREDENTIALS_INVALID' },
      });
      const resetLogin = await service.login(
        store,
        { phone: signup().phone, password: 'pao77' },
        '203.0.113.59',
      );
      expect(resetLogin.account.customerContextRef).toBe(
        login.account.customerContextRef,
      );
    },
  );

  ti(
    'erasure wins against a concurrent refresh and removes branch contact data without resurrecting a session',
    async () => {
      const store = await seedAccountStore(prisma, 'persistent-erasure-race');
      const { service } = passwordService(false);
      const login = await service.register(store, signup(), '203.0.113.49');
      const binding = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!;
      const h = persistentHarness();
      await h.devices.attach(store, login, h.requestOf(), h.response);
      const locked = deferred(),
        release = deferred(),
        requested = deferred();
      const erasure = prisma.$transaction((tx) =>
        anonymizeStoreCustomerAccount(
          observeAccountUpdate(tx, undefined, async () => {
            locked.resolve();
            await release.promise;
          }),
          {
            tenantId: store.tenantId,
            accountId: binding.accountId,
            now: new Date(),
            ledgerKind: 'ADJUST',
          },
        ),
      );
      await locked.promise;
      const observed = new Proxy(prisma, {
        get(target, property, receiver) {
          if (property === '$transaction')
            return (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
              target.$transaction((tx) =>
                fn(
                  observeAccountUpdate(tx, undefined, undefined, () =>
                    requested.resolve(),
                  ),
                ),
              );
          const value: unknown = Reflect.get(target, property, receiver);
          return typeof value === 'function'
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value;
        },
      });
      const challenger = new StoreCustomerDeviceSessionService(
        observed,
        h.cfg,
        h.vault,
      );
      const refresh = challenger.refresh(store, h.requestOf(), h.response);
      const settled = Promise.allSettled([erasure, refresh]);
      try {
        await Promise.race([requested.promise, settled]);
      } finally {
        release.resolve();
      }
      const results = await settled;
      expect(results[0].status).toBe('fulfilled');
      expect(results[1].status).toBe('rejected');
      expect(
        await sessions.resolve(store, `Bearer ${login.sessionToken}`),
      ).toBeNull();
      const device = await prisma.storeCustomerDeviceSession.findFirstOrThrow({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
      });
      expect(device.revokedAt).toBeInstanceOf(Date);
      expect(device.rotationSecretRef).toBeNull();
      const contacts = await prisma.storeCustomerBranchContact.findMany({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
        include: { customer: true },
      });
      expect(contacts).toHaveLength(1);
      expect(contacts[0].customer.phone).toBeNull();
    },
  );

  ti(
    'cookie key rotation preserves the account; expired recovery ciphertext is erased without revoking the current refresh',
    async () => {
      const store = await seedAccountStore(prisma, 'persistent-key-rotation');
      const { service } = passwordService(false);
      const login = await service.register(store, signup(), '203.0.113.50');
      const h = persistentHarness();
      await h.devices.attach(store, login, h.requestOf(), h.response);
      const oldCookies = { ...h.cookies };
      const previous = h.cfg.get<string>('PUBLIC_STORE_TOKEN_SECRET')!;
      const rotatedConfig = {
        get: (key: string, fallback?: unknown) =>
          key === 'PUBLIC_STORE_TOKEN_SECRET'
            ? 'new-cookie-key'
            : key === 'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS'
              ? previous
              : h.cfg.get<unknown>(key, fallback),
      } as ConfigService;
      const rotated = new StoreCustomerDeviceSessionService(
        prisma,
        rotatedConfig,
        h.vault,
      );
      const result = await rotated.refresh(
        store,
        h.requestOf(oldCookies),
        h.response,
      );
      expect(result.account.customerContextRef).toBe(
        login.account.customerContextRef,
      );
      const binding = (await sessions.resolve(
        store,
        `Bearer ${result.sessionToken}`,
      ))!;
      await prisma.storeCustomerDeviceSession.updateMany({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
        data: { rotationValidUntil: new Date(Date.now() - 1) },
      });
      expect(
        await accounts.clearExpiredRotationSecrets(store.tenantId, new Date()),
      ).toBe(1);
      expect(
        await accounts.clearExpiredRotationSecrets(store.tenantId, new Date()),
      ).toBe(0);
      const device = await prisma.storeCustomerDeviceSession.findFirstOrThrow({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
      });
      expect(device.rotationSecretRef).toBeNull();
      expect(device.revokedAt).toBeNull();
      const currentCookies = Object.fromEntries(
        Object.entries(h.cookies).filter(([name]) => !(name in oldCookies)),
      );
      const again = await rotated.refresh(
        store,
        h.requestOf(currentCookies),
        h.response,
      );
      expect(again.account.customerContextRef).toBe(
        login.account.customerContextRef,
      );
    },
  );

  ti(
    'Password: two devices and normalized phones share one account, CRM contact and durable sessions',
    async () => {
      const store = await seedAccountStore(prisma, 'password-devices');
      const { service, sent } = passwordService();
      const first = await service.register(store, signup(), '203.0.113.10');
      const second = await service.login(
        store,
        { ...signup('+5511988887070') },
        '203.0.113.11',
      );
      expect(second.account.customerContextRef).toBe(
        first.account.customerContextRef,
      );
      expect(second.account.isNew).toBe(false);
      expect(first.recoveryEmailVerified).toBe(false);
      expect(sent).toHaveLength(1);
      const binding = await sessions.resolve(
        store,
        `Bearer ${first.sessionToken}`,
      );
      expect(binding).not.toBeNull();
      expect(
        await sessions.resolve(store, `Bearer ${second.sessionToken}`),
      ).toMatchObject({ accountId: binding!.accountId });
      const account = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: binding!.accountId },
      });
      expect(account.passwordHash).toMatch(/^\$argon2id\$/);
      expect(account.passwordHash).not.toContain(signup().password);
      expect(account.marketingOptInAt).toBeNull();
      const contact = await prisma.customer.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: account.crmCustomerId!,
        },
      });
      expect(contact.preferences).toMatchObject({
        phoneVerified: false,
        marketingOptIn: false,
      });
      expect(
        await prisma.storeCustomerSession.count({
          where: { tenantId: store.tenantId, accountId: account.id },
        }),
      ).toBe(2);
    },
  );

  ti(
    'Password: duplicate registration races roll back CRM and cannot claim an existing OTP account',
    async () => {
      const store = await seedAccountStore(prisma, 'password-unique');
      const { service } = passwordService(false);
      const results = await Promise.allSettled([
        service.register(store, signup(), '203.0.113.10'),
        service.register(store, signup('+5511988887070'), '203.0.113.11'),
      ]);
      expect(
        results.filter((entry) => entry.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        results.filter((entry) => entry.status === 'rejected'),
      ).toHaveLength(1);
      expect(
        await prisma.customer.count({
          where: { tenantId: store.tenantId, branchId: store.branchId },
        }),
      ).toBe(1);
      const otpAccount = await accounts.loginVerified({
        tenantId: store.tenantId,
        branchId: store.branchId,
        phoneE164: '+5511988887071',
        privacyNoticeVersion: '2026-09-02',
      });
      await expect(
        service.register(store, signup('+5511988887071'), '203.0.113.12'),
      ).rejects.toMatchObject({
        response: { code: 'REGISTRATION_UNAVAILABLE' },
      });
      await expect(
        service.login(store, signup('+5511988887071'), '203.0.113.12'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CREDENTIALS_INVALID' },
      });
      expect(
        await sessions.resolve(store, `Bearer ${otpAccount.sessionToken}`),
      ).not.toBeNull();
    },
  );

  ti(
    'Password: offers consent survives another device and revocation touches only the explicitly bound CRM contact',
    async () => {
      const store = await seedAccountStore(prisma, 'password-marketing');
      const { service } = passwordService(false);
      const first = await service.register(store, signup(), '203.0.113.10');
      const binding = (await sessions.resolve(
        store,
        `Bearer ${first.sessionToken}`,
      ))!;
      const scope = { tenantId: store.tenantId, accountId: binding.accountId };
      const account = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: binding.accountId },
      });
      const unrelated = await prisma.customer.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          name: 'Contato independente',
          phone: account.phoneE164,
          preferences: { marketingOptIn: true, ownerNote: 'preservar' },
        },
      });
      await expect(
        accounts.updateProfile({ ...scope, dto: { marketingOptIn: true } }),
      ).resolves.toMatchObject({ marketingOptIn: true });
      const second = await service.login(
        store,
        signup('+5511988887070'),
        '203.0.113.11',
      );
      expect(
        (await sessions.resolve(store, `Bearer ${second.sessionToken}`))
          ?.accountId,
      ).toBe(binding.accountId);
      await expect(accounts.profile(scope)).resolves.toMatchObject({
        marketingOptIn: true,
      });
      await expect(
        accounts.updateProfile({ ...scope, dto: { marketingOptIn: false } }),
      ).resolves.toMatchObject({ marketingOptIn: false });
      const contact = await prisma.customer.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: account.crmCustomerId!,
        },
      });
      expect(contact.preferences).toMatchObject({
        source: 'PUBLIC_CUSTOMER_PASSWORD',
        phoneVerified: false,
        marketingOptIn: false,
        marketingConsentAt: null,
        marketingRevokedAt: expect.any(String) as unknown,
        marketingNoticeVersion: 'store-offers-v1',
      });
      const other = await prisma.customer.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: unrelated.id,
        },
      });
      expect(other.preferences).toEqual({
        marketingOptIn: true,
        ownerNote: 'preservar',
      });
      const stored = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: binding.accountId },
      });
      expect(stored.marketingOptInAt).toBeNull();
      const otherTenant = randomUUID();
      await expect(
        tenantContext.runWithTenant(otherTenant, () =>
          accounts.updateProfile({
            tenantId: otherTenant,
            accountId: binding.accountId,
            dto: { marketingOptIn: true },
          }),
        ),
      ).rejects.toMatchObject({ status: 401 });
    },
  );

  ti(
    'Password: proof of email then single-use reset revokes every session and accepts only the new password',
    async () => {
      const store = await seedAccountStore(prisma, 'password-recovery');
      const { service, sent } = passwordService();
      const first = await service.register(store, signup(), '203.0.113.10');
      const second = await service.login(store, signup(), '203.0.113.11');
      await service.forgot(store, signup(), '203.0.113.10');
      expect(sent).toHaveLength(1); // An unverified recovery address cannot authorize resets.
      const verification = emailToken(sent[0]);
      await expect(
        service.consumeLink(
          store,
          verification,
          'PASSWORD_RESET',
          'Outra senha segura 2026!',
        ),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
      });
      await service.consumeLink(store, verification, 'VERIFY_EMAIL');
      await expect(
        service.consumeLink(store, verification, 'VERIFY_EMAIL'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
      });
      await service.forgot(store, signup(), '203.0.113.10');
      expect(sent).toHaveLength(2);
      const reset = emailToken(sent[1]);
      const results = await Promise.allSettled([
        service.consumeLink(
          store,
          reset,
          'PASSWORD_RESET',
          'Outra senha segura 2026!',
        ),
        service.consumeLink(
          store,
          reset,
          'PASSWORD_RESET',
          'Outra senha segura 2026!',
        ),
      ]);
      expect(
        results.filter((entry) => entry.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        await sessions.resolve(store, `Bearer ${first.sessionToken}`),
      ).toBeNull();
      expect(
        await sessions.resolve(store, `Bearer ${second.sessionToken}`),
      ).toBeNull();
      await expect(
        service.login(store, signup(), '203.0.113.10'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CREDENTIALS_INVALID' },
      });
      const fresh = await service.login(
        store,
        { ...signup(), password: 'Outra senha segura 2026!' },
        '203.0.113.10',
      );
      expect(fresh.recoveryEmailVerified).toBe(true);
      expect(fresh.account.customerContextRef).toBe(
        first.account.customerContextRef,
      );
      const stored = await prisma.storeCustomerAuthToken.findMany({
        where: { tenantId: store.tenantId },
      });
      expect(JSON.stringify(stored)).not.toContain(reset);
      expect(JSON.stringify(stored)).not.toContain(verification);
    },
  );

  ti(
    'Password: provider off and captcha failure remain honest and cannot create credentials',
    async () => {
      const store = await seedAccountStore(prisma, 'password-disabled-mail');
      const { service, sent, captcha } = passwordService(false);
      const result = await service.register(
        store,
        { ...signup(), marketingOptIn: true },
        '203.0.113.10',
      );
      expect(result.recoveryEmailDelivery).toBe('UNAVAILABLE');
      expect(sent).toHaveLength(0);
      await expect(
        service.forgot(store, signup(), '203.0.113.10'),
      ).rejects.toMatchObject({ response: { code: 'MAIL_UNAVAILABLE' } });
      await expect(
        service.forgot(store, signup('+5511988887072'), '203.0.113.10'),
      ).rejects.toMatchObject({ response: { code: 'MAIL_UNAVAILABLE' } });
      captcha.verify.mockResolvedValue('skipped');
      await expect(
        service.register(store, signup('+5511988887072'), '203.0.113.10'),
      ).rejects.toMatchObject({ response: { code: 'CAPTCHA_FAILED' } });
      expect(
        await prisma.storeCustomerAccount.count({
          where: { tenantId: store.tenantId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'Password: expiration, tenant boundary and account erasure invalidate email proof and CRM data',
    async () => {
      const store = await seedAccountStore(prisma, 'password-token-boundary');
      const { service, sent } = passwordService();
      const login = await service.register(store, signup(), '203.0.113.10');
      const binding = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!;
      const token = emailToken(sent[0]);
      await prisma.storeCustomerAuthToken.updateMany({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
        data: { expiresAt: new Date(0) },
      });
      await expect(
        service.consumeLink(store, token, 'VERIFY_EMAIL'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
      });
      await service.resend(store, binding.accountId);
      const next = emailToken(sent[1]);
      const secondTenantId = randomUUID();
      await tenantContext.runWithTenant(secondTenantId, async () => {
        const other = await seedAccountStore(prisma, 'password-other-tenant');
        await expect(
          service.consumeLink(other, next, 'VERIFY_EMAIL'),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
        });
        await expect(
          service.login(other, signup(), '203.0.113.10'),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_CREDENTIALS_INVALID' },
        });
        expect(
          await sessions.resolve(other, `Bearer ${login.sessionToken}`),
        ).toBeNull();
      });
      const account = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: binding.accountId },
      });
      await prisma.$transaction((tx) =>
        anonymizeStoreCustomerAccount(tx, {
          tenantId: store.tenantId,
          accountId: binding.accountId,
          now: new Date(),
          ledgerKind: 'EXPIRE',
        }),
      );
      await expect(
        service.consumeLink(store, next, 'VERIFY_EMAIL'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
      });
      expect(
        await sessions.resolve(store, `Bearer ${login.sessionToken}`),
      ).toBeNull();
      expect(
        await prisma.storeCustomerAuthToken.count({
          where: { tenantId: store.tenantId, accountId: binding.accountId },
        }),
      ).toBe(0);
      expect(
        await prisma.storeCustomerAccount.findFirstOrThrow({
          where: { tenantId: store.tenantId, id: binding.accountId },
        }),
      ).toMatchObject({
        passwordHash: null,
        recoveryEmail: null,
        crmCustomerId: null,
      });
      expect(
        await prisma.customer.findFirstOrThrow({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: account.crmCustomerId!,
          },
        }),
      ).toMatchObject({
        name: 'Cliente anonimizado',
        phone: null,
        preferences: null,
      });
    },
  );

  ti(
    'Password: failed provider does not claim email delivery; phone limits survive IP changes',
    async () => {
      const store = await seedAccountStore(prisma, 'password-limits');
      const { service, mail } = passwordService();
      mail.send.mockRejectedValue(new Error('provider failed'));
      const login = await service.register(store, signup(), '203.0.113.10');
      expect(login.recoveryEmailDelivery).toBe('FAILED');
      for (let i = 0; i < 10; i++) {
        await expect(
          service.login(
            store,
            { ...signup(), password: 'Senha errada de teste!' },
            `203.0.113.${i}`,
          ),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_CREDENTIALS_INVALID' },
        });
      }
      await expect(
        service.login(store, signup(), '203.0.113.99'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CREDENTIALS_INVALID' },
      });
      const binding = await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      );
      expect(binding).not.toBeNull();
      expect(
        await prisma.storeCustomerSession.count({
          where: { tenantId: store.tenantId, accountId: binding!.accountId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'Verify: two devices confirm the same normalized phone into one durable account and two sessions',
    async () => {
      const store = await seedAccountStore(prisma, 'verify-two-devices');
      const phone = '+5511988887070';
      const values: Record<string, unknown> = {
        CUSTOMER_OTP_CHANNEL: 'sms',
        CUSTOMER_OTP_SMS_PROVIDER: 'twilio-verify',
        CUSTOMER_OTP_TRIAL_MODE: 'true',
        CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: phone,
      };
      const verifyConfig = {
        get: (key: string, fallback?: unknown) =>
          key in values ? values[key] : config.get<unknown>(key, fallback),
      } as ConfigService;
      const provider = {
        serviceSid: () => `VA${'a'.repeat(32)}`,
        start: jest.fn().mockResolvedValue({
          serviceSid: `VA${'a'.repeat(32)}`,
          verificationSid: `VE${'b'.repeat(32)}`,
        }),
        check: jest.fn().mockResolvedValue(true),
      };
      const verifyOtp = new StoreCustomerOtpService(
        prisma,
        verifyConfig,
        new MemoryQuoteQuotaStore(),
        {
          customerOtpBudgetExhausted: jest.fn(),
        } as unknown as PublicStorefrontSignalsService,
        accounts,
        sessions,
        {
          verify: jest.fn().mockResolvedValue('passed'),
        } as unknown as CaptchaService,
        undefined,
        provider as unknown as TwilioVerifyService,
      );
      const first = await verifyOtp.request(store, {
        phone: '(11) 98888-7070',
        captchaToken: 'captcha',
        ip: '203.0.113.1',
      });
      const loginA = await verifyOtp.verify(store, {
        challengeId: first.challengeId,
        code: '123456',
        privacyNoticeVersion: '2026-09-02',
      });
      const second = await verifyOtp.request(store, {
        phone,
        captchaToken: 'captcha',
        ip: '203.0.113.2',
      });
      const loginB = await verifyOtp.verify(store, {
        challengeId: second.challengeId,
        code: '654321',
      });
      expect(loginA.account.isNew).toBe(true);
      expect(loginB.account.isNew).toBe(false);
      expect(loginA.account.customerContextRef).toBe(
        loginB.account.customerContextRef,
      );
      expect(loginA.sessionToken).not.toBe(loginB.sessionToken);
      const bindingA = await sessions.resolve(
        store,
        `Bearer ${loginA.sessionToken}`,
      );
      const bindingB = await sessions.resolve(
        store,
        `Bearer ${loginB.sessionToken}`,
      );
      expect(bindingA!.accountId).toBe(bindingB!.accountId);
      expect(
        await prisma.storeCustomerAccount.count({
          where: { tenantId: store.tenantId, phoneE164: phone },
        }),
      ).toBe(1);
      expect(
        await prisma.storeCustomerSession.count({
          where: { tenantId: store.tenantId, accountId: bindingA!.accountId },
        }),
      ).toBe(2);
      await accounts.updateProfile({
        tenantId: store.tenantId,
        accountId: bindingA!.accountId,
        dto: { name: 'Cliente verificado' },
      });
      expect(
        await accounts.profile({
          tenantId: store.tenantId,
          accountId: bindingB!.accountId,
        }),
      ).toMatchObject({ name: 'Cliente verificado' });
      expect(provider.check).toHaveBeenCalledTimes(2);
    },
  );

  ti(
    'Verify migration CHECK rejects incomplete or mixed provider bindings',
    async () => {
      const store = await seedAccountStore(prisma, 'verify-checks');
      for (const patch of [
        {
          verificationProvider: 'LOCAL',
          providerServiceSid: `VA${'a'.repeat(32)}`,
        },
        { verificationProvider: 'TWILIO_VERIFY', providerServiceSid: null },
        {
          verificationProvider: 'TWILIO_VERIFY',
          providerServiceSid: `VA${'a'.repeat(32)}`,
          channel: 'FAKE',
        },
        {
          verificationProvider: 'TWILIO_VERIFY',
          providerServiceSid: `VA${'a'.repeat(32)}`,
          providerVerificationSid: 'invalid',
        },
        {
          verificationProvider: 'TWILIO_VERIFY',
          providerServiceSid: `VA${'a'.repeat(32)}`,
          providerApprovedAt: new Date(),
        },
      ]) {
        await expect(
          prisma.storeCustomerOtp.create({
            data: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              phoneE164: '+5511988887070',
              codeHash: 'a'.repeat(64),
              channel: 'SMS',
              expiresAt: new Date(Date.now() + 300000),
              sourceIpHash: 'b'.repeat(64),
              ...patch,
            },
          }),
        ).rejects.toThrow();
      }
    },
  );

  ti(
    'v5 receipt is read-only; authorized read may finish after logout, following request denies before inspection',
    async () => {
      const store = await seedAccountStore(prisma, 'receipt-revocation');
      const login = await loginDirect(store, '+5511988881010');
      const bearer = `Bearer ${login.sessionToken}`;
      const bound = await sessions.resolve(store, bearer);
      const oldSeen = new Date(Date.now() - 10 * 60_000);
      await prisma.storeCustomerSession.updateMany({
        where: { tenantId: store.tenantId, id: bound!.sessionId },
        data: { lastSeenAt: oldSeen },
      });
      const entered = deferred();
      const release = deferred();
      const inspect = jest.fn(async () => {
        entered.resolve();
        await release.promise;
        return 'ABSENT' as const;
      });
      const contexts = new PublicOrderContextService(prisma, config, sessions, {
        inspectTransactionalPresence: inspect,
      } as unknown as IdempotencyService);
      const input = {
        orderProtocol: 'v5' as const,
        customerContextRef: customerContextRefOf(bound!.accountId),
        clientRequestId: randomUUID(),
      };
      const pending = contexts.receipt(store, input, bearer);
      await entered.promise;
      try {
        await accounts.revokeSession({
          tenantId: store.tenantId,
          sessionId: bound!.sessionId,
        });
      } finally {
        release.resolve();
      }
      await expect(pending).resolves.toEqual({ state: 'ABSENT' });
      await expect(
        contexts.receipt(store, input, bearer),
      ).rejects.toMatchObject({ status: 401 });
      expect(inspect).toHaveBeenCalledTimes(1);
      const session = await prisma.storeCustomerSession.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: bound!.sessionId },
      });
      expect(session.lastSeenAt).toEqual(oldSeen);
      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: store.tenantId, branchId: store.branchId },
        }),
      ).toBe(0);
    },
  );

  ti(
    'PG account lock modes: login non-key update permits FK KEY SHARE; erasure unique phone update does not',
    async () => {
      const store = await seedAccountStore(prisma, 'account-lock-modes');
      const login = await loginDirect(store, '+5511988886060');
      const bound = await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      );
      const updated = deferred();
      const releaseLogin = deferred();
      const loginUpdate = prisma.$transaction(async (tx) => {
        // Os mesmos campos nao chave atualizados por loginVerified.
        await tx.storeCustomerAccount.updateMany({
          where: { tenantId: store.tenantId, id: bound!.accountId },
          data: { lastLoginAt: new Date(), privacyNoticeVersion: 'lock-test' },
        });
        updated.resolve();
        await releaseLogin.promise;
      });
      await updated.promise;
      try {
        await expect(
          prisma.$transaction((tx) =>
            tx.$queryRaw(Prisma.sql`
          SELECT "id" FROM "StoreCustomerAccount"
          WHERE "tenantId" = ${store.tenantId} AND "id" = ${bound!.accountId}
          FOR KEY SHARE NOWAIT
        `),
          ),
        ).resolves.toHaveLength(1);
      } finally {
        releaseLogin.resolve();
      }
      await loginUpdate;
      const claimed = deferred();
      const releaseErasure = deferred();
      const erasure = prisma.$transaction((tx) =>
        anonymizeStoreCustomerAccount(
          observeAccountUpdate(tx, undefined, async () => {
            claimed.resolve();
            await releaseErasure.promise;
          }),
          {
            tenantId: store.tenantId,
            accountId: bound!.accountId,
            now: new Date(),
            ledgerKind: 'ADJUST',
          },
        ),
      );
      await claimed.promise;
      try {
        await expect(
          prisma.$transaction((tx) =>
            tx.$queryRaw(Prisma.sql`
          SELECT "id" FROM "StoreCustomerAccount"
          WHERE "tenantId" = ${store.tenantId} AND "id" = ${bound!.accountId}
          FOR KEY SHARE NOWAIT
        `),
          ),
        ).rejects.toMatchObject({
          code: 'P2010',
          meta: {
            driverAdapterError: { cause: { originalCode: '55P03' } },
          },
        });
      } finally {
        releaseErasure.resolve();
      }
      await expect(erasure).resolves.toMatchObject({ skipped: false });
    },
  );

  ti(
    'v5 negative control: old Session-first admission deadlocks with real account erasure and ticket FK',
    async () => {
      const store = await seedAccountStore(prisma, 'execution-old-order');
      const login = await loginDirect(store, '+5511988883030');
      const bound = await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      );
      const sessionLocked = deferred();
      const insertTicket = deferred();
      const accountClaimed = deferred();
      const oldAdmission = prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`
          SELECT "id" FROM "StoreCustomerSession"
          WHERE "tenantId" = ${store.tenantId} AND "id" = ${bound!.sessionId}
          FOR SHARE
        `);
        sessionLocked.resolve();
        await insertTicket.promise;
        await tx.publicOrderTicket.create({
          data: ticketData(store, randomUUID(), {
            storeCustomerAccountId: bound!.accountId,
            customerPhone: '11988883030',
          }),
        });
      });
      await sessionLocked.promise;
      const erasure = prisma.$transaction((tx) =>
        anonymizeStoreCustomerAccount(
          observeAccountUpdate(tx, undefined, () => accountClaimed.resolve()),
          {
            tenantId: store.tenantId,
            accountId: bound!.accountId,
            now: new Date(),
            ledgerKind: 'ADJUST',
          },
        ),
      );
      // A rotina real ja alterou phoneE164 (chave unica), antes de Session.
      await accountClaimed.promise;
      insertTicket.resolve();
      const results = await Promise.allSettled([oldAdmission, erasure]);
      const rejected = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );
      expect(rejected).toHaveLength(1);
      expect(isPgDeadlock(rejected[0].reason as unknown)).toBe(true);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
    },
  );

  ti(
    'v5 Account-first admission: erasure committed before lock wins with 401, without ticket or deadlock',
    async () => {
      const store = await seedAccountStore(prisma, 'execution-erasure-first');
      const login = await loginDirect(store, '+5511988884040');
      const bearer = `Bearer ${login.sessionToken}`;
      const bound = await sessions.resolve(store, bearer);
      const accountClaimed = deferred();
      const releaseErasure = deferred();
      const erasure = prisma.$transaction((tx) =>
        anonymizeStoreCustomerAccount(
          observeAccountUpdate(tx, undefined, async () => {
            accountClaimed.resolve();
            await releaseErasure.promise;
          }),
          {
            tenantId: store.tenantId,
            accountId: bound!.accountId,
            now: new Date(),
            ledgerKind: 'ADJUST',
          },
        ),
      );
      await accountClaimed.promise;
      const firstLockRequested = deferred();
      const observed = observeFirstContextLock(prisma, firstLockRequested);
      const contexts = new PublicOrderContextService(
        observed,
        executionConfig(config),
        sessions,
      );
      const execution = contexts.assertCustomerExecution(
        store,
        { customerContextRef: customerContextRefOf(bound!.accountId) },
        bound,
        bearer,
      );
      const executionDenied = expect(execution).rejects.toMatchObject({
        status: 401,
      });
      // A primeira query da admissao esta tentando Account, que a eliminacao segura.
      await firstLockRequested.promise;
      releaseErasure.resolve();
      await expect(erasure).resolves.toMatchObject({
        skipped: false,
        revokedSessions: 1,
      });
      await executionDenied;
      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: store.tenantId, branchId: store.branchId },
        }),
      ).toBe(0);
    },
  );

  ti(
    'v5 Account-first admission: execution holds erasure until commit; real erasure then unlinks ticket and revokes session',
    async () => {
      const store = await seedAccountStore(prisma, 'execution-before-erasure');
      const login = await loginDirect(store, '+5511988885050');
      const bearer = `Bearer ${login.sessionToken}`;
      const bound = await sessions.resolve(store, bearer);
      const contexts = new PublicOrderContextService(
        prisma,
        executionConfig(config),
        sessions,
      );
      const executionLocked = deferred();
      const releaseExecution = deferred();
      const id = randomUUID();
      const execution = prisma.$transaction((tx) =>
        prisma.runWithTransaction(tx, async () => {
          await contexts.assertCustomerExecution(
            store,
            { customerContextRef: customerContextRefOf(bound!.accountId) },
            bound,
            bearer,
          );
          executionLocked.resolve();
          await releaseExecution.promise;
          await tx.publicOrderTicket.create({
            data: ticketData(store, id, {
              storeCustomerAccountId: bound!.accountId,
              customerPhone: '11988885050',
            }),
          });
        }, []),
      );
      await executionLocked.promise;
      const accountLockRequested = deferred();
      const erasure = prisma.$transaction((tx) =>
        anonymizeStoreCustomerAccount(
          observeAccountUpdate(tx, undefined, undefined, () =>
            accountLockRequested.resolve(),
          ),
          {
            tenantId: store.tenantId,
            accountId: bound!.accountId,
            now: new Date(),
            ledgerKind: 'ADJUST',
          },
        ),
      );
      // Erasure now locks before reading the balance. Waiting for UPDATE
      // would deadlock this test barrier behind the execution's account lock.
      try {
        await Promise.race([accountLockRequested.promise, erasure]);
      } finally {
        releaseExecution.resolve();
      }
      await execution;
      await expect(erasure).resolves.toMatchObject({
        skipped: false,
        revokedSessions: 1,
        unlinkedTickets: 1,
      });
      await expect(sessions.resolve(store, bearer)).resolves.toBeNull();
      await expect(
        prisma.publicOrderTicket.findFirst({
          where: { tenantId: store.tenantId, branchId: store.branchId, id },
          select: { storeCustomerAccountId: true },
        }),
      ).resolves.toEqual({ storeCustomerAccountId: null });
    },
  );

  ti(
    'v5 execute-only locks/revalidates customer session; pre-lock revocation wins and admitted transaction prevents concurrent UPDATE',
    async () => {
      const store = await seedAccountStore(prisma, 'execution-revocation');
      const login = await loginDirect(store, '+5511988882020');
      const bearer = `Bearer ${login.sessionToken}`;
      const binding = await sessions.resolve(store, bearer);
      const contexts = new PublicOrderContextService(
        prisma,
        executionConfig(config),
        sessions,
      );
      const input = {
        customerContextRef: customerContextRefOf(binding!.accountId),
      };
      const locked = deferred();
      const release = deferred();
      const execution = prisma.$transaction((tx) =>
        prisma.runWithTransaction(tx, async () => {
          await contexts.assertCustomerExecution(store, input, binding, bearer);
          locked.resolve();
          await release.promise;
        }, []),
      );
      await locked.promise;
      try {
        await expect(
          prisma.$transaction((tx) =>
            tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "StoreCustomerSession" WHERE "tenantId" = ${store.tenantId}
          AND "id" = ${binding!.sessionId} FOR UPDATE NOWAIT
      `),
          ),
        ).rejects.toMatchObject({ code: 'P2010' });
      } finally {
        release.resolve();
      }
      await execution;
      await accounts.revokeSession({
        tenantId: store.tenantId,
        sessionId: binding!.sessionId,
      });
      await expect(
        contexts.assertCustomerExecution(store, input, binding, bearer),
      ).rejects.toMatchObject({ status: 401 });
      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: store.tenantId, branchId: store.branchId },
        }),
      ).toBe(0);
    },
  );

  /*
   * ===================================================================
   * ONDA R1 (02/10/2026) — conta resiliente: redefinir acesso pela equipe
   * (X9/c1), teto de cadastro por filial (D4), conta com senha parada ha 24
   * meses (aviso de privacidade 2026-10-02), "Excluir minha conta" (c2) e o
   * opt-in de marketing nao utilizavel sem telefone provado (D5/c5).
   * ===================================================================
   */
  function r1PasswordService(
    values: Record<string, unknown> = {},
    signals: Record<string, jest.Mock> = {},
  ) {
    const sent: SendTransactionalMailInput[] = [];
    const merged: Record<string, unknown> = {
      MAIL_PROVIDER: 'resend',
      MAIL_PROVIDER_SECRET_REF: 'sealed:v1:test',
      CUSTOMER_ACCOUNT_PUBLIC_ORIGIN: 'https://loja.example.test',
      ...values,
    };
    const passwordConfig = {
      get: (key: string, fallback?: unknown) =>
        key in merged ? merged[key] : config.get<unknown>(key, fallback),
    } as ConfigService;
    const mail = {
      isEnabled: () => true,
      send: jest.fn((input: SendTransactionalMailInput) => {
        sent.push(input);
        return Promise.resolve({ status: 'SENT' });
      }),
    };
    const service = new StoreCustomerPasswordService(
      prisma,
      passwordConfig,
      new MemoryQuoteQuotaStore(),
      {
        verify: jest.fn().mockResolvedValue('passed'),
      } as unknown as CaptchaService,
      accounts,
      mail as unknown as MailService,
      new AuditLogService(prisma),
      signals as unknown as PublicStorefrontSignalsService,
    );
    return { service, sent, mail, passwordConfig };
  }

  ti(
    'X9: a equipe gera UM link de redefinir acesso para a conta sem e-mail; pontos e enderecos ficam, sessoes caem',
    async () => {
      const store = await seedAccountStore(prisma, 'staff-reset');
      const { service } = r1PasswordService();
      const registered = await service.register(
        store,
        {
          phone: '11977776060',
          password: 'pizza de domingo',
          privacyNoticePresentedVersion: '2026-10-02',
        },
        '203.0.113.70',
      );
      const binding = (await sessions.resolve(
        store,
        `Bearer ${registered.sessionToken}`,
      ))!;
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: binding.accountId },
        data: { pointsBalance: 37 },
      });
      await prisma.storeCustomerAddress.create({
        data: {
          tenantId: store.tenantId,
          accountId: binding.accountId,
          label: 'Casa',
          postalCode: '65020000',
          street: 'Rua',
          number: '1',
          district: 'Centro',
          city: 'Sao Luis',
          state: 'MA',
          latitude: -2.5,
          longitude: -44.3,
          precision: 'GPS',
        },
      });
      const staff = {
        sub: randomUUID(),
        tenantId: store.tenantId,
        branchId: store.branchId,
      } as JwtPayload;

      // M2: o atendente confere a pessoa (4 ultimos digitos) e escreve o motivo.
      const body = {
        reason: 'Cliente no balcao, sem e-mail; conferi o documento',
        phoneLast4: '6060',
      };
      const first = await service.issueStaffReset(
        staff,
        binding.accountId,
        body,
      );
      const second = await service.issueStaffReset(
        staff,
        binding.accountId,
        body,
      );
      const url = new URL(second.resetUrl);
      expect(url.origin).toBe('https://loja.example.test');
      expect(url.pathname).toBe(`/pedir/${store.slug}`);
      expect(url.search).toBe('');
      const token = new URLSearchParams(url.hash.slice(1)).get('redefinir')!;
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const ttl = Date.parse(second.expiresAt) - Date.now();
      expect(ttl).toBeGreaterThan(29 * 60_000);
      expect(ttl).toBeLessThanOrEqual(30 * 60_000);

      // O banco guarda so o digest, marcado como emitido pela equipe.
      const rows = await prisma.storeCustomerAuthToken.findMany({
        where: { tenantId: store.tenantId, accountId: binding.accountId },
      });
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.staffIssued)).toBe(true);
      expect(JSON.stringify(rows)).not.toContain(token);
      // A trilha diz quem emitiu e ate quando — nunca o token.
      const trail = await prisma.auditLog.findMany({
        where: {
          tenantId: store.tenantId,
          action: 'customer.account.access_reset_issued',
          entityId: binding.accountId,
        },
      });
      expect(trail).toHaveLength(2);
      expect(trail[0].userId).toBe(staff.sub);
      expect(JSON.stringify(trail)).not.toContain(token);

      // O PRIMEIRO link morreu quando o segundo nasceu.
      const firstToken = new URLSearchParams(
        new URL(first.resetUrl).hash.slice(1),
      ).get('redefinir')!;
      await expect(
        service.consumeLink(
          store,
          firstToken,
          'PASSWORD_RESET',
          'feijoada no sabado',
        ),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
      });

      // Sem e-mail nenhum na conta, o link da equipe troca a senha.
      await service.consumeLink(
        store,
        token,
        'PASSWORD_RESET',
        'feijoada no sabado',
      );
      expect(
        await sessions.resolve(store, `Bearer ${registered.sessionToken}`),
      ).toBeNull();
      await expect(
        service.consumeLink(store, token, 'PASSWORD_RESET', 'outra senha 2'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_AUTH_TOKEN_INVALID' },
      });
      const relogin = await service.login(
        store,
        { phone: '11977776060', password: 'feijoada no sabado' },
        '203.0.113.71',
      );
      expect(relogin.account.customerContextRef).toBe(
        registered.account.customerContextRef,
      );
      const kept = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: binding.accountId },
      });
      expect(kept.pointsBalance).toBe(37);
      expect(kept.erasedAt).toBeNull();
      expect(
        await prisma.storeCustomerAddress.count({
          where: { tenantId: store.tenantId, accountId: binding.accountId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'X9: conta apagada, conta sem senha (codigo) e conta de outra rede nao ganham link',
    async () => {
      const store = await seedAccountStore(prisma, 'staff-reset-refusals');
      const other = await seedAccountStore(prisma, 'staff-reset-other');
      const { service } = r1PasswordService();
      const staff = {
        sub: randomUUID(),
        tenantId: store.tenantId,
        branchId: store.branchId,
      } as JwtPayload;
      const otpOnly = await prisma.storeCustomerAccount.create({
        data: {
          tenantId: store.tenantId,
          phoneE164: '+5511977776061',
          lastLoginAt: new Date(),
        },
      });
      await expect(
        service.issueStaffReset(staff, otpOnly.id, {
          reason: 'Cliente no balcao',
          phoneLast4: '6061',
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'CUSTOMER_ACCOUNT_WITHOUT_PASSWORD' },
      });
      // A conta da OUTRA rede nasce no escopo da outra rede.
      const foreignId = await tenantContext.runWithTenant(
        other.tenantId,
        async () => {
          const foreign = await service.register(
            other,
            {
              phone: '11977776062',
              password: 'pizza de domingo',
              privacyNoticePresentedVersion: '2026-10-02',
            },
            '203.0.113.72',
          );
          return (await sessions.resolve(
            other,
            `Bearer ${foreign.sessionToken}`,
          ))!.accountId;
        },
      );
      await expect(
        service.issueStaffReset(staff, foreignId, {
          reason: 'Cliente no balcao',
          phoneLast4: '6062',
        }),
      ).rejects.toMatchObject({ status: 404 });
      const erased = await service.register(
        store,
        {
          phone: '11977776063',
          password: 'pizza de domingo',
          privacyNoticePresentedVersion: '2026-10-02',
        },
        '203.0.113.73',
      );
      const erasedId = (await sessions.resolve(
        store,
        `Bearer ${erased.sessionToken}`,
      ))!.accountId;
      await dataSubject.eraseOwnStoreCustomerAccount({
        tenantId: store.tenantId,
        branchId: store.branchId,
        accountId: erasedId,
        confirmation: 'EXCLUIR',
        password: 'pizza de domingo',
      });
      await expect(
        service.issueStaffReset(staff, erasedId, {
          reason: 'Cliente no balcao',
          phoneLast4: '6063',
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'CUSTOMER_ACCOUNT_ALREADY_ERASED' },
      });
    },
  );

  ti(
    'D4: o teto de cadastro POR FILIAL avisa no patamar e recusa no teto, sem mexer nos tetos por IP e telefone',
    async () => {
      const store = await seedAccountStore(prisma, 'branch-signup-cap');
      const surge = jest.fn();
      const { service } = r1PasswordService(
        {
          CUSTOMER_REGISTRATION_BRANCH_ALERT_PER_HOUR: 2,
          CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR: 3,
        },
        { customerRegistrationSurge: surge },
      );
      const signupOf = (index: number) => ({
        phone: `1197777607${index}`,
        password: 'pizza de domingo',
        privacyNoticePresentedVersion: '2026-10-02',
      });
      // IPs diferentes: o teto que pega aqui e o da FILIAL.
      await service.register(store, signupOf(1), '203.0.113.81');
      expect(surge).not.toHaveBeenCalled();
      await service.register(store, signupOf(2), '203.0.113.82');
      expect(surge).toHaveBeenLastCalledWith(
        { tenantId: store.tenantId, branchId: store.branchId },
        expect.objectContaining({ registrations: 2, limit: 3, refused: false }),
      );
      await service.register(store, signupOf(3), '203.0.113.83');
      await expect(
        service.register(store, signupOf(4), '203.0.113.84'),
      ).rejects.toMatchObject({
        status: 429,
        response: { code: 'CUSTOMER_REGISTRATION_BRANCH_LIMIT' },
      });
      expect(surge).toHaveBeenLastCalledWith(
        { tenantId: store.tenantId, branchId: store.branchId },
        expect.objectContaining({ registrations: 3, limit: 3, refused: true }),
      );
      expect(
        await prisma.storeCustomerAccount.count({
          where: { tenantId: store.tenantId },
        }),
      ).toBe(3);
      // A OUTRA filial da mesma rede tem a propria cota.
      const sibling = await secondBranch(store, 'branch-signup-cap-2');
      await expect(
        service.register(sibling, signupOf(5), '203.0.113.85'),
      ).resolves.toMatchObject({ account: { isNew: true } });
    },
  );

  ti(
    'aviso 2026-10-02: conta com senha parada ha 24 meses sai; sessao usada ou pedido recente a mantem',
    async () => {
      const store = await seedAccountStore(prisma, 'password-retention');
      const { service } = r1PasswordService();
      const idOf = async (phone: string) => {
        const login = await service.register(
          store,
          {
            phone,
            password: 'pizza de domingo',
            privacyNoticePresentedVersion: '2026-10-02',
          },
          '203.0.113.90',
        );
        return (await sessions.resolve(store, `Bearer ${login.sessionToken}`))!
          .accountId;
      };
      const parada = await idOf('11977776091');
      const comSessao = await idOf('11977776092');
      const comPedido = await idOf('11977776093');
      const old = new Date(Date.now() - 800 * 86_400_000);
      for (const accountId of [parada, comSessao, comPedido]) {
        await prisma.storeCustomerAccount.updateMany({
          where: { tenantId: store.tenantId, id: accountId },
          data: { lastLoginAt: old, pointsBalance: 15 },
        });
        await prisma.storeCustomerSession.updateMany({
          where: { tenantId: store.tenantId, accountId },
          data: { lastSeenAt: old },
        });
      }
      // Uma sessao USADA ontem e acesso.
      await prisma.storeCustomerSession.updateMany({
        where: { tenantId: store.tenantId, accountId: comSessao },
        data: { lastSeenAt: new Date(Date.now() - 86_400_000) },
      });
      // Um pedido no ultimo ano mantem a conta.
      await prisma.publicOrderTicket.create({
        data: ticketData(store, randomUUID(), {
          storeCustomerAccountId: comPedido,
          customerPhone: '11977776093',
        }),
      });

      const result = await accounts.anonymizeInactivePasswordAccounts({
        tenantId: store.tenantId,
      });
      expect(result).toMatchObject({ anonymized: 1, failures: 0 });
      const rows = await prisma.storeCustomerAccount.findMany({
        where: { tenantId: store.tenantId },
        select: {
          id: true,
          erasedAt: true,
          phoneE164: true,
          pointsBalance: true,
        },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(parada)?.erasedAt).toBeInstanceOf(Date);
      expect(byId.get(parada)?.phoneE164).toMatch(/^#[0-9a-f]{15}$/);
      expect(byId.get(parada)?.pointsBalance).toBe(0);
      expect(byId.get(comSessao)?.erasedAt).toBeNull();
      expect(byId.get(comPedido)?.erasedAt).toBeNull();
      // A lapide expira os pontos (EXPIRE), e nao "ajusta".
      await expect(
        prisma.loyaltyLedgerEntry.findFirst({
          where: { tenantId: store.tenantId, accountId: parada },
          select: { kind: true, deltaPoints: true },
        }),
      ).resolves.toEqual({ kind: 'EXPIRE', deltaPoints: -15 });
      // Idempotente: a segunda passagem nao faz nada.
      await expect(
        accounts.anonymizeInactivePasswordAccounts({
          tenantId: store.tenantId,
        }),
      ).resolves.toMatchObject({ anonymized: 0 });
    },
  );

  ti(
    'aviso 2026-10-02: com e-mail CONFIRMADO, um aviso 30 dias antes e a conta so sai 30 dias depois dele',
    async () => {
      const store = await seedAccountStore(prisma, 'password-notice');
      const { service, sent } = r1PasswordService();
      const login = await service.register(
        store,
        {
          phone: '11977776094',
          password: 'pizza de domingo',
          email: 'ana@example.test',
          privacyNoticePresentedVersion: '2026-10-02',
        },
        '203.0.113.91',
      );
      const accountId = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!.accountId;
      await service.consumeLink(store, emailToken(sent[0]), 'VERIFY_EMAIL');
      const old = new Date(Date.now() - 735 * 86_400_000);
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: { lastLoginAt: old },
      });
      await prisma.storeCustomerSession.updateMany({
        where: { tenantId: store.tenantId, accountId },
        data: { lastSeenAt: old },
      });
      // Sem aviso ainda: a conta com e-mail confirmado NAO sai no prazo.
      await expect(
        accounts.anonymizeInactivePasswordAccounts({
          tenantId: store.tenantId,
        }),
      ).resolves.toMatchObject({ anonymized: 0 });

      const mailed: SendTransactionalMailInput[] = [];
      const notices = new StoreCustomerInactivityNoticeService(
        prisma,
        {
          get: (key: string) =>
            key === 'CUSTOMER_ACCOUNT_PUBLIC_ORIGIN'
              ? 'https://loja.example.test'
              : config.get<unknown>(key),
        } as ConfigService,
        accounts,
        {
          isEnabled: () => true,
          send: jest.fn((input: SendTransactionalMailInput) => {
            mailed.push(input);
            return Promise.resolve({ status: 'SENT' });
          }),
        } as unknown as MailService,
      );
      await expect(
        notices.notifyInactivePasswordAccounts({ tenantId: store.tenantId }),
      ).resolves.toMatchObject({ notified: 1, failures: 0 });
      expect(mailed).toHaveLength(1);
      expect(mailed[0]).toMatchObject({
        recipient: 'ana@example.test',
        template: 'customer-account-inactivity-notice',
        data: { storeName: 'Centro' },
      });
      // Um aviso por ciclo: a segunda passagem nao manda outro.
      await expect(
        notices.notifyInactivePasswordAccounts({ tenantId: store.tenantId }),
      ).resolves.toMatchObject({ notified: 0 });
      // Aviso de hoje: a conta espera os 30 dias.
      await expect(
        accounts.anonymizeInactivePasswordAccounts({
          tenantId: store.tenantId,
        }),
      ).resolves.toMatchObject({ anonymized: 0 });
      // Aviso de 31 dias atras: agora sai.
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: {
          inactivityNoticeSentAt: new Date(Date.now() - 31 * 86_400_000),
        },
      });
      await expect(
        accounts.anonymizeInactivePasswordAccounts({
          tenantId: store.tenantId,
        }),
      ).resolves.toMatchObject({ anonymized: 1 });
      const tomb = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: accountId },
      });
      expect(tomb.recoveryEmail).toBeNull();
      expect(tomb.passwordHash).toBeNull();
    },
  );

  ti(
    'c2: "Excluir minha conta" pede EXCLUIR, apaga a conta, revoga as sessoes e zera os pontos',
    async () => {
      const store = await seedAccountStore(prisma, 'self-erase');
      const { service } = r1PasswordService();
      const login = await service.register(
        store,
        {
          phone: '11977776095',
          password: 'pizza de domingo',
          privacyNoticePresentedVersion: '2026-10-02',
          marketingOptIn: true,
        },
        '203.0.113.92',
      );
      const accountId = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!.accountId;
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: { pointsBalance: 22 },
      });
      await expect(
        dataSubject.eraseOwnStoreCustomerAccount({
          tenantId: store.tenantId,
          branchId: store.branchId,
          accountId,
          confirmation: 'apagar',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'CUSTOMER_ERASURE_CONFIRMATION_MISMATCH' },
      });
      // m1: a conta de SENHA confirma a senha atual antes do ato sem volta.
      await expect(
        dataSubject.eraseOwnStoreCustomerAccount({
          tenantId: store.tenantId,
          branchId: store.branchId,
          accountId,
          confirmation: 'EXCLUIR',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'CUSTOMER_ERASURE_PASSWORD_MISMATCH' },
      });
      await expect(
        dataSubject.eraseOwnStoreCustomerAccount({
          tenantId: store.tenantId,
          branchId: store.branchId,
          accountId,
          confirmation: 'EXCLUIR',
          password: 'outra senha qualquer',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'CUSTOMER_ERASURE_PASSWORD_MISMATCH' },
      });
      const done = await dataSubject.eraseOwnStoreCustomerAccount({
        tenantId: store.tenantId,
        branchId: store.branchId,
        accountId,
        confirmation: ' excluir ',
        password: 'pizza de domingo',
      });
      expect(Object.keys(done)).toEqual(['erasedAt']);
      expect(
        await sessions.resolve(store, `Bearer ${login.sessionToken}`),
      ).toBeNull();
      const tomb = await prisma.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: store.tenantId, id: accountId },
      });
      expect(tomb.erasedAt).toBeInstanceOf(Date);
      expect(tomb.pointsBalance).toBe(0);
      expect(tomb.marketingOptInAt).toBeNull();
      const trail = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          action: 'customer.erased',
          entityId: accountId,
        },
      });
      expect(trail.userId).toBeNull();
      expect(trail.metadata).toMatchObject({
        requestedBy: 'CUSTOMER_SELF_SERVICE',
      });
      await expect(
        dataSubject.eraseOwnStoreCustomerAccount({
          tenantId: store.tenantId,
          branchId: store.branchId,
          accountId,
          confirmation: 'EXCLUIR',
        }),
      ).rejects.toMatchObject({ status: 409 });
    },
  );

  ti(
    'c2: retencao legal recusa a exclusao pela loja SEM revelar o motivo juridico',
    async () => {
      const store = await seedAccountStore(prisma, 'self-erase-hold');
      const { service } = r1PasswordService();
      const login = await service.register(
        store,
        {
          phone: '11977776096',
          password: 'pizza de domingo',
          privacyNoticePresentedVersion: '2026-10-02',
        },
        '203.0.113.93',
      );
      const accountId = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!.accountId;
      await prisma.dataRetentionHold.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          dataClass: 'PERSONAL_REGISTRY',
          reason: 'Processo sobre pedidos de setembro',
          legalReference: 'Oficio 88',
          createdBy: 'juizo',
        },
      });
      let body: unknown;
      try {
        await dataSubject.eraseOwnStoreCustomerAccount({
          tenantId: store.tenantId,
          branchId: store.branchId,
          accountId,
          confirmation: 'EXCLUIR',
          password: 'pizza de domingo',
        });
      } catch (error) {
        body = (error as { getResponse(): unknown }).getResponse();
      }
      expect(body).toMatchObject({
        code: 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD',
      });
      expect(JSON.stringify(body)).not.toContain('Oficio 88');
      expect(JSON.stringify(body)).not.toContain('Processo');
      expect(
        (
          await prisma.storeCustomerAccount.findFirstOrThrow({
            where: { tenantId: store.tenantId, id: accountId },
          })
        ).erasedAt,
      ).toBeNull();
    },
  );

  /*
   * B1 (revisao de seguranca da R1+R2): a conta de SENHA so DECLAROU o numero.
   * "Excluir minha conta" pela loja redige os pedidos LIGADOS a conta — nunca
   * os de outro canal (iFood, balcao, entrega) com o mesmo telefone, que podem
   * ser da dona do numero. E o pedido DELA em andamento nao vira um 409 que
   * contaria a um anonimo que ela esta pedindo agora.
   */
  ti(
    'B1: a conta de senha exclui so os pedidos LIGADOS a ela; o do outro canal com o mesmo numero fica, e em andamento nao bloqueia',
    async () => {
      const store = await seedAccountStore(prisma, 'self-erase-b1');
      const { service } = r1PasswordService();
      const login = await service.register(
        store,
        {
          phone: '11977776097',
          password: 'pizza de domingo',
          privacyNoticePresentedVersion: '2026-10-02',
        },
        '203.0.113.94',
      );
      const accountId = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!.accountId;
      const orderOf = (data: {
        status: 'DELIVERED' | 'SENT';
        customerName: string;
        customerPhone: string;
        fulfillmentNote: string;
      }) =>
        prisma.order.create({
          data: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            channel: 'TAKEAWAY',
            createdBy: randomUUID(),
            subtotalCents: 100,
            totalCents: 100,
            ...data,
          },
        });
      // O pedido da PROPRIA conta, pelo link, ja entregue.
      const own = await orderOf({
        status: 'DELIVERED',
        customerName: 'Quem cadastrou',
        customerPhone: '+5511977776097',
        fulfillmentNote: 'Portao azul',
      });
      await prisma.publicOrderTicket.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
          status: 'ACCEPTED',
          channel: 'TAKEAWAY',
          customerName: 'Quem cadastrou',
          customerPhone: '+5511977776097',
          paymentIntent: 'CASH_ON_DELIVERY',
          itemsSnapshot: [
            {
              productId: randomUUID(),
              name: 'Item',
              quantity: 1,
              unitPriceCents: 100,
              modifiers: [],
            },
          ],
          subtotalCents: 100,
          totalCents: 100,
          menuEtag: 'test-etag',
          expiresAt: new Date(Date.now() + 60_000),
          sourceIpHash: 'b'.repeat(64),
          orderId: own.id,
          storeCustomerAccountId: accountId,
        },
      });
      // O pedido de OUTRO canal com o MESMO numero, EM ANDAMENTO agora.
      const foreign = await orderOf({
        status: 'SENT',
        customerName: 'Dona do numero',
        customerPhone: '11977776097',
        fulfillmentNote: 'Casa 2, fundos',
      });

      const done = await dataSubject.eraseOwnStoreCustomerAccount({
        tenantId: store.tenantId,
        branchId: store.branchId,
        accountId,
        confirmation: 'EXCLUIR',
        password: 'pizza de domingo',
      });
      expect(Object.keys(done)).toEqual(['erasedAt']);
      await expect(
        prisma.order.findFirstOrThrow({
          where: { tenantId: store.tenantId, id: own.id },
        }),
      ).resolves.toMatchObject({
        customerName: ERASED_SUBJECT_NAME,
        customerPhone: null,
        fulfillmentNote: null,
      });
      await expect(
        prisma.order.findFirstOrThrow({
          where: { tenantId: store.tenantId, id: foreign.id },
        }),
      ).resolves.toMatchObject({
        customerName: 'Dona do numero',
        customerPhone: '11977776097',
        fulfillmentNote: 'Casa 2, fundos',
      });
      const trail = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          action: 'customer.erased',
          entityId: accountId,
        },
      });
      expect(trail.metadata).toMatchObject({
        requestedBy: 'CUSTOMER_SELF_SERVICE',
        orderScope: 'ACCOUNT_LINK',
        redactedOrdersByAccountLink: 1,
        redactedOrdersByPhone: 0,
        ordersByPhoneLeftForStaff: 1,
      });
    },
  );

  /*
   * M2 (revisao de seguranca da R1+R2): o link da equipe e uma troca de dono
   * nas maos erradas. Emissao com os 4 digitos e o motivo; conta com e-mail
   * confirmado recupera sozinha; o USO deixa trilha; o cliente ve que foi a loja.
   */
  ti(
    'M2: redefinir acesso confere os 4 digitos, guarda o motivo, audita o uso e recusa conta com e-mail confirmado',
    async () => {
      const store = await seedAccountStore(prisma, 'staff-reset-guard');
      const { service } = r1PasswordService();
      const registered = await service.register(
        store,
        {
          phone: '11977776064',
          password: 'pizza de domingo',
          privacyNoticePresentedVersion: '2026-10-02',
        },
        '203.0.113.74',
      );
      const accountId = (await sessions.resolve(
        store,
        `Bearer ${registered.sessionToken}`,
      ))!.accountId;
      const staff = {
        sub: randomUUID(),
        tenantId: store.tenantId,
        branchId: store.branchId,
      } as JwtPayload;
      await expect(
        service.issueStaffReset(staff, accountId, {
          reason: 'Cliente ligou',
          phoneLast4: '0000',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'CUSTOMER_RESET_PHONE_MISMATCH' },
      });
      expect(
        await prisma.storeCustomerAuthToken.count({
          where: { tenantId: store.tenantId, accountId },
        }),
      ).toBe(0);

      const issued = await service.issueStaffReset(staff, accountId, {
        reason: 'Cliente ligou do numero da conta',
        phoneLast4: '6064',
      });
      const issueTrail = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          action: 'customer.account.access_reset_issued',
          entityId: accountId,
        },
      });
      expect(issueTrail.metadata).toMatchObject({
        reason: 'Cliente ligou do numero da conta',
        identityCheck: 'LAST4_DIGITS',
      });
      expect(JSON.stringify(issueTrail.metadata)).not.toContain('6064');
      await expect(
        accounts.profile({ tenantId: store.tenantId, accountId }),
      ).resolves.toMatchObject({
        hasPassword: true,
        passwordResetByStoreAt: null,
      });

      const token = new URLSearchParams(
        new URL(issued.resetUrl).hash.slice(1),
      ).get('redefinir')!;
      await service.consumeLink(
        store,
        token,
        'PASSWORD_RESET',
        'feijoada no domingo',
        '203.0.113.75',
      );
      const used = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          action: 'customer.account.access_reset_completed',
          entityId: accountId,
        },
      });
      expect(used.userId).toBeNull();
      expect(used.metadata).toMatchObject({ staffIssued: true });
      expect(JSON.stringify(used.metadata)).not.toContain('203.0.113.75');
      expect(JSON.stringify(used.metadata)).not.toContain(token);
      const profile = await accounts.profile({
        tenantId: store.tenantId,
        accountId,
      });
      expect(Date.parse(profile?.passwordResetByStoreAt ?? '')).toBeGreaterThan(
        Date.now() - 60_000,
      );

      // A propria pessoa troca de novo (link do e-mail ou nao): a linha some,
      // porque a senha ATUAL ja nao veio da loja.
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: { passwordChangedAt: new Date(Date.now() + 1_000) },
      });
      await expect(
        accounts.profile({ tenantId: store.tenantId, accountId }),
      ).resolves.toMatchObject({ passwordResetByStoreAt: null });

      // Com e-mail confirmado, a pessoa recupera sozinha: a equipe nao emite.
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: {
          recoveryEmail: 'cliente@example.test',
          recoveryEmailVerifiedAt: new Date(),
        },
      });
      await expect(
        service.issueStaffReset(staff, accountId, {
          reason: 'Cliente ligou do numero da conta',
          phoneLast4: '6064',
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'CUSTOMER_ACCOUNT_SELF_RECOVERABLE' },
      });
    },
  );

  /*
   * M1 (revisao de seguranca da R1+R2): so o cadastro que EXISTE gasta a vaga
   * da filial. Antes, e-mail invalido e telefone repetido consumiam a cota.
   */
  ti(
    'M1: cadastro que falha (e-mail invalido, telefone repetido) nao gasta a vaga da filial',
    async () => {
      const store = await seedAccountStore(prisma, 'branch-signup-cap-valid');
      const { service } = r1PasswordService(
        {
          CUSTOMER_REGISTRATION_BRANCH_ALERT_PER_HOUR: 2,
          CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR: 2,
        },
        { customerRegistrationSurge: jest.fn() },
      );
      const signup = (phone: string, email?: string) => ({
        phone,
        password: 'pizza de domingo',
        privacyNoticePresentedVersion: '2026-10-02',
        ...(email ? { email } : {}),
      });
      await expect(
        service.register(
          store,
          signup('11977776071', 'nao-e-email'),
          '203.0.113.101',
        ),
      ).rejects.toMatchObject({ status: 400 });
      await service.register(store, signup('11977776071'), '203.0.113.102');
      await expect(
        service.register(store, signup('11977776071'), '203.0.113.103'),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'REGISTRATION_UNAVAILABLE' },
      });
      // Os dois que falharam nao contaram: ainda cabe UM cadastro de verdade.
      await expect(
        service.register(store, signup('11977776072'), '203.0.113.104'),
      ).resolves.toMatchObject({ account: { isNew: true } });
      await expect(
        service.register(store, signup('11977776073'), '203.0.113.105'),
      ).rejects.toMatchObject({
        status: 429,
        response: { code: 'CUSTOMER_REGISTRATION_BRANCH_LIMIT' },
      });
    },
  );

  ti(
    'D5: o opt-in da conta de senha e gravado, mas NAO utilizavel; o encarregado le as duas coisas',
    async () => {
      const store = await seedAccountStore(prisma, 'marketing-usable');
      const { service } = r1PasswordService();
      const login = await service.register(
        store,
        {
          phone: '11977776097',
          password: 'pizza de domingo',
          privacyNoticePresentedVersion: '2026-10-02',
          marketingOptIn: true,
        },
        '203.0.113.94',
      );
      const accountId = (await sessions.resolve(
        store,
        `Bearer ${login.sessionToken}`,
      ))!.accountId;
      await expect(
        accounts.profile({ tenantId: store.tenantId, accountId }),
      ).resolves.toMatchObject({
        marketingOptIn: true,
        marketingOptInUsable: false,
        phoneVerified: false,
      });
      const staff = {
        sub: randomUUID(),
        tenantId: store.tenantId,
        branchId: store.branchId,
      } as JwtPayload;
      await expect(
        dataSubject.searchStoreCustomerAccounts(staff, '(11) 97777-6097'),
      ).resolves.toMatchObject({
        accounts: [
          {
            id: accountId,
            hasPassword: true,
            recoveryEmailVerified: false,
            marketingOptIn: true,
            marketingOptInUsable: false,
            phoneVerified: false,
          },
        ],
      });
      // O espelho no CRM carrega a mesma trava.
      const link = await prisma.storeCustomerBranchContact.findFirstOrThrow({
        where: { tenantId: store.tenantId, accountId },
      });
      const contact = await prisma.customer.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          branchId: link.branchId,
          id: link.customerId,
        },
      });
      expect(contact.preferences).toMatchObject({
        marketingOptIn: true,
        marketingOptInUsable: false,
        phoneVerified: false,
      });
    },
  );

  afterEach(async () => {
    for (const tenantId of tenantIds) {
      await tenantContext.runWithTenant(tenantId, async () => {
        const scope = { tenantId };
        // Ticket, cupom e razao prendem a conta por RESTRICT (checado na
        // hora, e nao no fim do comando): saem antes do tenant.
        await prisma.publicOrderTicket.deleteMany({ where: scope });
        await prisma.loyaltyLedgerEntry.deleteMany({ where: scope });
        await prisma.coupon.deleteMany({ where: scope });
        await prisma.auditLog.deleteMany({ where: scope });
        // Hold de retencao prende tenant e filial por RESTRICT.
        await prisma.dataRetentionHold.deleteMany({ where: scope });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    tenantIds.clear();
    messenger.reset();
    await quota.close();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  describe('do codigo a conta, e da conta ao pedido', () => {
    ti(
      'request → verify (consentimento) → sessao → perfil → endereco do token → meus pedidos → logout',
      async () => {
        const store = await seedAccountStore(prisma, 'conta-flow');
        const phone = '(98) 98877-0142';

        // 1. O codigo sai pelo canal fake com o nome da rede.
        const requested = await otp.request(store, {
          phone,
          captchaToken: 'ok',
          ip: '203.0.113.7',
        });
        expect(requested.resendAfterSeconds).toBeGreaterThan(0);
        expect(messenger.sentMessages).toHaveLength(1);
        const code = messenger.sentMessages[0].code;
        const challenge = await prisma.storeCustomerOtp.findFirst({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: requested.challengeId,
          },
        });
        expect(challenge).toMatchObject({
          phoneE164: '+5598988770142',
          channel: 'FAKE',
          attempts: 0,
        });
        expect(JSON.stringify(challenge)).not.toContain(code);

        // 2. Conta nova sem o aceite: 400 proprio e o desafio segue valendo.
        await expect(
          otp.verify(store, { challengeId: requested.challengeId, code }),
        ).rejects.toMatchObject({
          status: 400,
          response: { code: STORE_CUSTOMER_CODES.PRIVACY_NOTICE_REQUIRED },
        });

        // 3. Com o aceite: sessao emitida, consumo por CAS, conta gravada.
        const login = await otp.verify(store, {
          challengeId: requested.challengeId,
          code,
          privacyNoticeVersion: '2026-09-29',
        });
        expect(login.account).toMatchObject({
          isNew: true,
          phoneMasked: '+55 98 •••••-0142',
        });
        const account = await prisma.storeCustomerAccount.findFirst({
          where: { tenantId: store.tenantId, phoneE164: '+5598988770142' },
        });
        expect(account).toMatchObject({
          privacyNoticeVersion: '2026-09-29',
          preferredBranchId: store.branchId,
        });
        expect(account?.privacyConsentAt).toBeInstanceOf(Date);
        expect(account?.lastLoginAt).toBeInstanceOf(Date);
        const consumed = await prisma.storeCustomerOtp.findFirst({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: requested.challengeId,
          },
        });
        expect(consumed?.consumedAt).toBeInstanceOf(Date);
        // O mesmo codigo de novo: consumido → 400 uniforme.
        await expect(
          otp.verify(store, {
            challengeId: requested.challengeId,
            code,
            privacyNoticeVersion: '2026-09-29',
          }),
        ).rejects.toMatchObject({
          response: { code: STORE_CUSTOMER_CODES.OTP_INVALID },
        });

        // 4. O Bearer resolve; o banco so tem o hash.
        const bearer = `Bearer ${login.sessionToken}`;
        const binding = await sessions.resolve(store, bearer);
        expect(binding).toEqual({
          accountId: account!.id,
          sessionId: expect.any(String) as unknown,
        });
        const session = await prisma.storeCustomerSession.findFirst({
          where: {
            tenantId: store.tenantId,
            tokenHash: hashSessionToken(login.sessionToken),
          },
        });
        expect(session?.accountId).toBe(account!.id);

        // 5. Perfil.
        await expect(
          accounts.profile({
            tenantId: store.tenantId,
            accountId: account!.id,
          }),
        ).resolves.toMatchObject({
          phoneMasked: '+55 98 •••••-0142',
          preferredBranchSlug: store.slug,
          loyalty: null,
          notifications: { whatsapp: false, push: false },
        });

        // 6. Endereco copiado de um token de cotacao DESTA loja; mascarado na
        //    lista, inteiro no "mostrar".
        const quoteToken = quotes.issueQuoteToken({
          accountId: account!.id,
          tenantId: store.tenantId,
          branchId: store.branchId,
          latitude: -2.5307,
          longitude: -44.3068,
          precisionSource: 'PIN_CONFIRMED',
          precisionMeters: 10,
          distanceMeters: 2_000,
          feeCents: 700,
          withinRange: true,
          estimated: false,
          address: {
            street: 'Rua das Flores',
            number: '120',
            complement: 'Casa 2',
            district: 'Centro',
            city: 'Sao Luis',
            state: 'MA',
            postalCode: '65020000',
            reference: 'Portao verde',
          },
          exp: Date.now() + 60_000,
          fulfillment: 'DELIVERY',
        });
        await addresses.add({
          store,
          accountId: account!.id,
          dto: { label: 'Casa', quoteToken },
        });
        const list = await addresses.list({
          tenantId: store.tenantId,
          accountId: account!.id,
        });
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({
          label: 'Casa',
          complement: 'C••••',
          reference: 'P••••',
          precision: 'PIN_CONFIRMED',
        });
        await expect(
          addresses.get({
            tenantId: store.tenantId,
            accountId: account!.id,
            addressId: list[0].id,
          }),
        ).resolves.toMatchObject({
          complement: 'Casa 2',
          reference: 'Portao verde',
        });
        // Token de OUTRA loja nao vira endereco.
        const other = await seedAccountStore(prisma, 'conta-outra');
        await expect(
          addresses.add({
            store: other,
            accountId: account!.id,
            dto: { label: 'X', quoteToken },
          }),
        ).rejects.toMatchObject({
          response: { code: STORE_CUSTOMER_CODES.ADDRESS_QUOTE_INVALID },
        });

        // 7. Um ticket ligado a conta aparece em "meus pedidos" com o token
        //    derivado; um ticket do MESMO telefone sem vinculo NAO aparece (S-09).
        const linkedId = randomUUID();
        await prisma.publicOrderTicket.create({
          data: ticketData(store, linkedId, {
            storeCustomerAccountId: account!.id,
            customerPhone: '98988770142',
          }),
        });
        await prisma.publicOrderTicket.create({
          data: ticketData(store, randomUUID(), {
            storeCustomerAccountId: null,
            customerPhone: '98988770142',
          }),
        });
        const mine = await orders.listForAccount({
          tenantId: store.tenantId,
          accountId: account!.id,
        });
        expect(mine).toHaveLength(1);
        expect(mine[0]).toMatchObject({
          trackingToken: derivedTrackingToken(linkedId, SECRET).token,
          branchSlug: store.slug,
          fulfillment: 'PICKUP',
          journeyStep: 'PENDING_REVIEW',
          itemsText: '1x Coxinha',
          phoneMasked: '+55 98 •••••-0142',
        });

        // 8. Logout revoga; o Bearer morre.
        await accounts.revokeSession({
          tenantId: store.tenantId,
          sessionId: binding!.sessionId,
        });
        await expect(sessions.resolve(store, bearer)).resolves.toBeNull();
      },
    );

    ti(
      'o Bearer de uma loja NAO entra na loja de outro tenant (S-07)',
      async () => {
        const storeA = await seedAccountStore(prisma, 'conta-a');
        const login = await loginDirect(storeA, '+5598988770001');
        const bearer = `Bearer ${login.sessionToken}`;
        await expect(sessions.resolve(storeA, bearer)).resolves.not.toBeNull();

        const storeB = await seedAccountStore(prisma, 'conta-b');
        // Sob o ESCOPO de B — e o que o `PublicStoreGuard` vincula numa
        // requisicao a loja B. A consulta leva `tenantId: B` + o hash do token
        // de A e nao encontra nada. (Sem trocar de escopo, o guard de runtime
        // recusa a consulta antes, com TENANT_ISOLATION_VIOLATION — e a outra
        // parede, provada em `tenant-guard.integration.spec.ts`.)
        await tenantContext.runWithTenant(storeB.tenantId, async () => {
          await expect(sessions.resolve(storeB, bearer)).resolves.toBeNull();
          // E a loja B nao ganhou conta nenhuma por causa disso.
          await expect(
            prisma.storeCustomerAccount.count({
              where: { tenantId: storeB.tenantId },
            }),
          ).resolves.toBe(0);
        });
      },
    );

    ti(
      'dois numeros e uma rede: a segunda filial da MESMA rede enxerga a mesma conta',
      async () => {
        const storeA = await seedAccountStore(prisma, 'rede-1');
        const login = await loginDirect(storeA, '+5598988770002');
        const branch2 = randomUUID();
        await prisma.branch.create({
          data: {
            id: branch2,
            tenantId: storeA.tenantId,
            name: 'Norte',
            slug: 'norte',
            publicOrderingEnabled: true,
          },
        });
        const storeA2: ResolvedStore = {
          ...storeA,
          branchId: branch2,
          slug: 'rede-2',
        };
        const binding = await sessions.resolve(
          storeA2,
          `Bearer ${login.sessionToken}`,
        );
        expect(binding).not.toBeNull();
      },
    );

    /*
     * O DESAFIO E DA PESSOA, NAO DA FILIAL (revisao adversarial 1b, M4a). Um
     * pedido de codigo na filial Norte substitui o codigo vivo pedido no
     * Centro: na rede so o mais novo vale, e o telefone nunca tem dois
     * codigos vivos para um atacante somar as tentativas.
     */
    ti(
      'M4a: pedir codigo em OUTRA filial da rede SUPERSEDE o codigo vivo da primeira',
      async () => {
        const storeA = await seedAccountStore(prisma, 'rede-super');
        const storeA2 = await secondBranch(storeA, 'norte-super');
        const phone = '(98) 98877-0142';

        const first = await otp.request(storeA, {
          phone,
          captchaToken: 'ok',
          ip: '203.0.113.1',
        });
        const second = await otp.request(storeA2, {
          phone,
          captchaToken: 'ok',
          ip: '203.0.113.2',
        });
        expect(messenger.sentMessages).toHaveLength(2);
        const [codeFirst, codeSecond] = messenger.sentMessages.map(
          (m) => m.code,
        );

        const superseded = await prisma.storeCustomerOtp.findFirstOrThrow({
          where: {
            tenantId: storeA.tenantId,
            branchId: storeA.branchId,
            id: first.challengeId,
          },
        });
        expect(superseded.supersededAt).toBeInstanceOf(Date);
        // O codigo velho, mesmo certo, e 400 uniforme na filial onde nasceu...
        await expect(
          otp.verify(storeA, {
            challengeId: first.challengeId,
            code: codeFirst,
            privacyNoticeVersion: '2026-09-29',
          }),
        ).rejects.toMatchObject({
          response: { code: STORE_CUSTOMER_CODES.OTP_INVALID },
        });
        // ...e o novo entra na filial nova, criando a conta da REDE.
        const login = await otp.verify(storeA2, {
          challengeId: second.challengeId,
          code: codeSecond,
          privacyNoticeVersion: '2026-09-29',
        });
        expect(login.account.isNew).toBe(true);
        await expect(
          prisma.storeCustomerAccount.count({
            where: { tenantId: storeA.tenantId, phoneE164: '+5598988770142' },
          }),
        ).resolves.toBe(1);
      },
    );

    /*
     * A CORRIDA DA CRIACAO CONTRA O POSTGRES DE VERDADE (revisao adversarial
     * 1b, M4b). Dois logins provados para o mesmo telefone NOVO, em duas
     * filiais, ao mesmo tempo: os dois leem "nao existe", o segundo `create`
     * estoura o `@@unique([tenantId, phoneE164])` e a transacao dele ABORTA
     * — o servico refaz a decisao uma vez e cai no ramo da conta existente.
     * O que se mede: nenhum erro sobe, UMA conta, DUAS sessoes.
     */
    ti(
      'M4b: dois loginVerified simultaneos para o mesmo telefone novo → uma conta, duas sessoes, zero 500',
      async () => {
        const storeA = await seedAccountStore(prisma, 'rede-corrida');
        const storeA2 = await secondBranch(storeA, 'norte-corrida');
        const phoneE164 = '+5598988770077';

        const results = await Promise.allSettled([
          loginDirect(storeA, phoneE164),
          loginDirect(storeA2, phoneE164),
        ]);
        expect(results.map((r) => r.status)).toEqual([
          'fulfilled',
          'fulfilled',
        ]);
        const logins = results.map(
          (r) =>
            (
              r as PromiseFulfilledResult<
                Awaited<ReturnType<typeof loginDirect>>
              >
            ).value,
        );
        expect(new Set(logins.map((l) => l.sessionToken)).size).toBe(2);
        // Um dos dois criou; o outro (se colidiu) entrou como existente. Como a
        // colisao depende do escalonador, o que e provado sem sorteio e o
        // resultado no banco.
        expect(logins.some((l) => l.account.isNew)).toBe(true);

        const accounts = await prisma.storeCustomerAccount.findMany({
          where: { tenantId: storeA.tenantId, phoneE164 },
          select: { id: true },
        });
        expect(accounts).toHaveLength(1);
        await expect(
          prisma.storeCustomerSession.count({
            where: {
              tenantId: storeA.tenantId,
              accountId: accounts[0].id,
              revokedAt: null,
            },
          }),
        ).resolves.toBe(2);
        for (const login of logins) {
          await expect(
            sessions.resolve(storeA, `Bearer ${login.sessionToken}`),
          ).resolves.toMatchObject({
            accountId: accounts[0].id,
          });
        }
      },
    );
  });

  describe('LGPD: anonimizacao por inatividade e eliminacao a pedido', () => {
    ti(
      'anonymizeInactiveAccounts: 730 d sem login vira lapide (CHECK do banco aceita), enderecos somem, sessoes morrem, ticket desliga; segunda passagem e no-op',
      async () => {
        const store = await seedAccountStore(prisma, 'conta-inativa');
        const login = await loginDirect(store, '+5598988770003');
        const account = await prisma.storeCustomerAccount.findFirstOrThrow({
          where: { tenantId: store.tenantId, phoneE164: '+5598988770003' },
        });
        await prisma.storeCustomerAddress.create({
          data: {
            tenantId: store.tenantId,
            accountId: account.id,
            label: 'Casa',
            postalCode: '65020000',
            street: 'Rua',
            number: '1',
            district: 'Centro',
            city: 'Sao Luis',
            state: 'MA',
            latitude: -2.5,
            longitude: -44.3,
            precision: 'GPS',
          },
        });
        const ticketId = randomUUID();
        await prisma.publicOrderTicket.create({
          data: ticketData(store, ticketId, {
            storeCustomerAccountId: account.id,
            customerPhone: '98988770003',
          }),
        });
        await prisma.storeCustomerAccount.updateMany({
          where: { tenantId: store.tenantId, id: account.id },
          data: {
            lastLoginAt: new Date(Date.now() - 800 * 86_400_000),
            pointsBalance: 40,
          },
        });

        const first = await accounts.anonymizeInactiveAccounts({
          tenantId: store.tenantId,
        });
        expect(first).toEqual({ scanned: 1, anonymized: 1, failures: 0 });

        const after = await prisma.storeCustomerAccount.findFirstOrThrow({
          where: { tenantId: store.tenantId, id: account.id },
        });
        expect(after.phoneE164).toMatch(/^#[0-9a-f]{15}$/);
        expect(after.erasedAt).toBeInstanceOf(Date);
        expect(after.name).toBeNull();
        expect(after.pointsBalance).toBe(0);
        await expect(
          prisma.storeCustomerAddress.count({
            where: { tenantId: store.tenantId, accountId: account.id },
          }),
        ).resolves.toBe(0);
        await expect(
          sessions.resolve(store, `Bearer ${login.sessionToken}`),
        ).resolves.toBeNull();
        const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: ticketId,
          },
        });
        expect(ticket.storeCustomerAccountId).toBeNull();
        const ledger = await prisma.loyaltyLedgerEntry.findMany({
          where: { tenantId: store.tenantId, accountId: account.id },
        });
        expect(ledger).toHaveLength(1);
        expect(ledger[0]).toMatchObject({ kind: 'EXPIRE', deltaPoints: -40 });

        await expect(
          accounts.anonymizeInactiveAccounts({ tenantId: store.tenantId }),
        ).resolves.toEqual({ scanned: 0, anonymized: 0, failures: 0 });

        // O telefone ficou LIVRE para uma conta nova (o `@@unique` nao colide
        // com a lapide).
        await expect(
          loginDirect(store, '+5598988770003'),
        ).resolves.toMatchObject({
          account: { isNew: true },
        });
      },
    );

    ti(
      'DataSubjectService: busca exata auditada, exportacao, eliminacao (ADJUST) e revogacao de sessoes',
      async () => {
        const store = await seedAccountStore(prisma, 'conta-lgpd');
        await loginDirect(store, '+5598988770004');
        const user = {
          sub: randomUUID(),
          tenantId: store.tenantId,
          branchId: store.branchId,
        } as unknown as JwtPayload;

        // Busca: so E.164 exato; prefixo nao vale; acerto auditado.
        await expect(
          dataSubject.searchStoreCustomerAccounts(user, '98988'),
        ).rejects.toMatchObject({ status: 400 });
        const found = await dataSubject.searchStoreCustomerAccounts(
          user,
          '(98) 98877-0004',
        );
        expect(found.accounts).toHaveLength(1);
        expect(found.accounts[0]).toMatchObject({
          phoneMasked: '+55 98 •••••-0004',
          erased: false,
        });
        const accountId = found.accounts[0].id;
        await expect(
          prisma.auditLog.count({
            where: {
              tenantId: store.tenantId,
              action: 'customer.account.searched',
              entityId: accountId,
            },
          }),
        ).resolves.toBe(1);

        // Exportacao: o documento do titular, com o telefone inteiro, auditado.
        const exported =
          await dataSubject.exportStoreCustomerAccountPersonalData(
            user,
            accountId,
          );
        expect(exported.account.phone).toBe('+5598988770004');
        expect(exported.sessions).toHaveLength(1);
        await expect(
          prisma.auditLog.count({
            where: {
              tenantId: store.tenantId,
              action: 'customer.personal_data.exported',
              entityId: accountId,
            },
          }),
        ).resolves.toBe(1);

        // Revogacao: a sessao morre.
        const revoked = await dataSubject.revokeStoreCustomerAccountSessions(
          user,
          accountId,
        );
        expect(revoked.revoked).toBe(1);

        // Eliminacao: confirmacao pelos 4 ultimos digitos, lapide, ADJUST.
        await prisma.storeCustomerAccount.updateMany({
          where: { tenantId: store.tenantId, id: accountId },
          data: { pointsBalance: 12 },
        });
        await expect(
          dataSubject.eraseStoreCustomerAccount(user, accountId, {
            confirmation: '9999',
            reason: 'titular pediu',
          }),
        ).rejects.toMatchObject({ status: 400 });
        const report = await dataSubject.eraseStoreCustomerAccount(
          user,
          accountId,
          {
            confirmation: '0004',
            reason: 'titular pediu',
          },
        );
        expect(report.redactedRows.StoreCustomerAccount).toBe(1);
        expect(report.loyalty.pointsZeroed).toBe(12);
        const erased = await prisma.storeCustomerAccount.findFirstOrThrow({
          where: { tenantId: store.tenantId, id: accountId },
        });
        expect(erased.phoneE164).toMatch(/^#[0-9a-f]{15}$/);
        const ledger = await prisma.loyaltyLedgerEntry.findFirst({
          where: { tenantId: store.tenantId, accountId },
        });
        expect(ledger).toMatchObject({ kind: 'ADJUST', deltaPoints: -12 });
        await expect(
          prisma.auditLog.count({
            where: {
              tenantId: store.tenantId,
              action: 'customer.erased',
              entityId: accountId,
            },
          }),
        ).resolves.toBe(1);
        // Segunda eliminacao: 409.
        await expect(
          dataSubject.eraseStoreCustomerAccount(user, accountId, {
            confirmation: '0004',
            reason: 'de novo',
          }),
        ).rejects.toMatchObject({ status: 409 });
      },
    );

    /*
     * A RETENCAO LEGAL DE UMA FILIAL BARRA A ELIMINACAO PEDIDA EM OUTRA
     * (revisao adversarial 1b, M2). A eliminacao da conta redige `Order` da
     * rede inteira; um hold pessoal preso a filial Norte precisa parar o
     * encarregado logado no Centro — com 409, auditoria e a conta intacta.
     */
    ti(
      'M2: hold pessoal preso a OUTRA filial bloqueia a eliminacao da conta (409 + auditoria, conta intacta)',
      async () => {
        const storeA = await seedAccountStore(prisma, 'conta-hold');
        const storeA2 = await secondBranch(storeA, 'norte-hold');
        await loginDirect(storeA, '+5598988770005');
        const user = {
          sub: randomUUID(),
          tenantId: storeA.tenantId,
          branchId: storeA.branchId,
        } as unknown as JwtPayload;
        await prisma.dataRetentionHold.create({
          data: {
            tenantId: storeA.tenantId,
            branchId: storeA2.branchId,
            dataClass: 'PERSONAL_REGISTRY',
            reason: 'Processo trabalhista sobre pedidos de setembro',
            legalReference: 'Oficio 77',
            createdBy: 'juizo',
          },
        });
        const found = await dataSubject.searchStoreCustomerAccounts(
          user,
          '(98) 98877-0005',
        );
        const accountId = found.accounts[0].id;

        await expect(
          dataSubject.eraseStoreCustomerAccount(user, accountId, {
            confirmation: '0005',
            reason: 'titular pediu',
          }),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD' },
        });
        await expect(
          prisma.auditLog.count({
            where: {
              tenantId: storeA.tenantId,
              action: 'customer.erasure.blocked_by_legal_hold',
              entityId: accountId,
            },
          }),
        ).resolves.toBe(1);
        const intact = await prisma.storeCustomerAccount.findFirstOrThrow({
          where: { tenantId: storeA.tenantId, id: accountId },
        });
        expect(intact.phoneE164).toBe('+5598988770005');
        expect(intact.erasedAt).toBeNull();
      },
    );
  });

  /**
   * O CORS DE `/api/public/v1` ACEITA `Authorization` (plano §3.2, m9 — era
   * UNVERIFIED). `api.bootstrap.ts` chama `app.enableCors` com a decisao de
   * `BrowserOriginPolicy.corsDecision`, que nao declara `allowedHeaders`; o
   * pacote `cors` entao REFLETE `Access-Control-Request-Headers` no preflight.
   * Provado num app Nest real com a MESMA ligacao (prefixo `api`, mesma
   * policy, mesmo callback), pelo socket: e o header que sai que conta.
   */
  describe('CORS da superficie publica', () => {
    @Controller('public/v1/s/:storeSlug')
    class EchoController {
      @Get('me')
      me() {
        return { ok: true };
      }

      @Post('auth/otp/request')
      otp() {
        return { ok: true };
      }
    }

    @Controller('v1/storefront/accounts')
    class AdminEchoController {
      @Get()
      list() {
        return { ok: true };
      }
    }

    let app: INestApplication;
    const publicOrigin = 'https://loja.exemplo.com.br';
    const adminOrigin = 'https://painel.exemplo.com.br';

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [EchoController, AdminEchoController],
      }).compile();
      const nest = moduleRef.createNestApplication<NestExpressApplication>();
      nest.setGlobalPrefix('api');
      // A MESMA ligacao de `api.bootstrap.ts`.
      const policy = new BrowserOriginPolicy({
        get: (key: string, fallback?: unknown) => {
          if (key === 'PUBLIC_STORE_ORIGIN') return publicOrigin;
          if (key === 'CORS_ORIGIN') return adminOrigin;
          if (key === 'FRONTEND_URL') return '';
          return fallback;
        },
      });
      nest.enableCors((req: Request, callback) => {
        callback(
          null,
          policy.corsDecision(req.originalUrl ?? req.url, req.headers.origin),
        );
      });
      await nest.init();
      app = nest;
    });

    afterAll(async () => {
      await app.close();
    });

    it('o preflight de GET /me com Authorization e aceito para a origem da loja, sem credenciais', async () => {
      const response = await request(app.getHttpServer() as Server)
        .options('/api/public/v1/s/loja/me')
        .set('Origin', publicOrigin)
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'authorization');
      expect(response.status).toBeLessThan(300);
      expect(response.headers['access-control-allow-origin']).toBe(
        publicOrigin,
      );
      expect(
        String(response.headers['access-control-allow-headers']).toLowerCase(),
      ).toContain('authorization');
      // Sem cookie: a loja nunca recebe CORS credenciado.
      expect(
        response.headers['access-control-allow-credentials'],
      ).toBeUndefined();
    });

    it.each(['orders', 'orders/receipt', 'quote'])(
      'o preflight v5 de POST %s aceita protocolo, Authorization, Content-Type e Idempotency-Key sem credenciais',
      async (route) => {
        const response = await request(app.getHttpServer() as Server)
          .options(`/api/public/v1/s/loja/${route}`)
          .set('Origin', publicOrigin)
          .set('Access-Control-Request-Method', 'POST')
          .set(
            'Access-Control-Request-Headers',
            'authorization, content-type, idempotency-key, x-public-order-protocol',
          );
        expect(response.status).toBeLessThan(300);
        expect(response.headers['access-control-allow-origin']).toBe(
          publicOrigin,
        );
        const allowed = String(
          response.headers['access-control-allow-headers'],
        ).toLowerCase();
        expect(allowed).toContain('authorization');
        expect(allowed).toContain('idempotency-key');
        expect(allowed).toContain('content-type');
        expect(allowed).toContain('x-public-order-protocol');
        expect(
          response.headers['access-control-allow-credentials'],
        ).toBeUndefined();
      },
    );

    it('a origem da loja NAO alcanca a rota administrativa, e uma origem estranha nao alcanca nada', async () => {
      const admin = await request(app.getHttpServer() as Server)
        .options('/api/v1/storefront/accounts')
        .set('Origin', publicOrigin)
        .set('Access-Control-Request-Method', 'GET')
        .set(
          'Access-Control-Request-Headers',
          'authorization, content-type, idempotency-key, x-public-order-protocol',
        );
      expect(admin.headers['access-control-allow-origin']).toBeUndefined();

      const estranha = await request(app.getHttpServer() as Server)
        .options('/api/public/v1/s/loja/orders')
        .set('Origin', 'https://atacante.exemplo')
        .set('Access-Control-Request-Method', 'POST')
        .set(
          'Access-Control-Request-Headers',
          'authorization, content-type, idempotency-key, x-public-order-protocol',
        );
      expect(estranha.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('pre-ativacao: corridas contra PostgreSQL com barreiras', () => {
    ti(
      'OTP: controle sem lock deixa dois desafios vivos; reemissao real concorrente deixa so um',
      async () => {
        const store = await seedAccountStore(prisma, 'otp-emissao-race');
        const sibling = await secondBranch(store, 'otp-emissao-race-2');
        const phoneE164 = '+5598988770142';
        const afterSupersede = barrier(2);
        // Controle do algoritmo anterior: ambos substituem zero ANTES de criar.
        await Promise.all(
          [store, sibling].map((branch) =>
            prisma.$transaction(async (tx) => {
              await tx.storeCustomerOtp.updateMany({
                where: {
                  tenantId: store.tenantId,
                  phoneE164,
                  consumedAt: null,
                  supersededAt: null,
                },
                data: { supersededAt: new Date() },
              });
              await afterSupersede();
              await tx.storeCustomerOtp.create({
                data: {
                  id: randomUUID(),
                  tenantId: store.tenantId,
                  branchId: branch.branchId,
                  phoneE164,
                  codeHash: 'ab'.repeat(32),
                  channel: 'FAKE',
                  expiresAt: new Date(Date.now() + 300_000),
                  sourceIpHash: 'cd'.repeat(32),
                },
              });
            }),
          ),
        );
        const live = {
          tenantId: store.tenantId,
          phoneE164,
          consumedAt: null,
          supersededAt: null,
        };
        expect(await prisma.storeCustomerOtp.count({ where: live })).toBe(2);
        await prisma.storeCustomerOtp.deleteMany({
          where: { tenantId: store.tenantId, phoneE164 },
        });

        // A barreira de ENTRADA abre duas transacoes juntas. O advisory lock do
        // servico serializa o trecho que o controle acima deixou intercalar.
        const concurrent = new StoreCustomerOtpService(
          simultaneousTransactions(prisma),
          config,
          quota,
          {
            customerOtpBudgetExhausted: jest.fn(),
          } as unknown as PublicStorefrontSignalsService,
          accounts,
          sessions,
          {
            verify: jest.fn().mockResolvedValue('passed'),
          } as unknown as CaptchaService,
          messenger,
        );
        await Promise.all(
          [store, sibling].map((branch) =>
            concurrent.request(branch, {
              phone: phoneE164,
              captchaToken: 'ok',
              ip: '203.0.113.1',
            }),
          ),
        );
        expect(await prisma.storeCustomerOtp.count({ where: live })).toBe(1);
        expect(
          await prisma.storeCustomerOtp.count({
            where: { tenantId: store.tenantId, phoneE164 },
          }),
        ).toBe(2);
        expect(messenger.sentMessages).toHaveLength(2);
      },
    );

    for (const change of ['superseded', 'expired'] as const) {
      ti(
        `OTP: ${change} entre reserva e consumo impede sessao, conta e consumo`,
        async () => {
          const store = await seedAccountStore(prisma, `otp-consumo-${change}`);
          const first = await otp.request(store, {
            phone: '+5598988770142',
            captchaToken: 'ok',
            ip: '203.0.113.1',
          });
          const code = messenger.sentMessages[0].code;
          const reached = deferred();
          const release = deferred();
          const originalLogin = accounts.loginVerified.bind(accounts);
          const spy = jest
            .spyOn(accounts, 'loginVerified')
            .mockImplementationOnce(async (input) => {
              reached.resolve();
              await release.promise;
              return originalLogin(input);
            });
          const result = otp
            .verify(store, {
              challengeId: first.challengeId,
              code,
              privacyNoticeVersion: '2026-09-29',
            })
            .then(
              (value) => ({ value, error: null }),
              (error: unknown) => ({ value: null, error }),
            );
          try {
            await reached.promise;
            if (change === 'superseded') {
              await otp.request(store, {
                phone: '+5598988770142',
                captchaToken: 'ok',
                ip: '203.0.113.2',
              });
            } else {
              await prisma.storeCustomerOtp.updateMany({
                where: {
                  tenantId: store.tenantId,
                  branchId: store.branchId,
                  id: first.challengeId,
                },
                data: { expiresAt: new Date(Date.now() - 1_000) },
              });
            }
            release.resolve();
            const outcome = await result;
            expect(outcome.value).toBeNull();
            expect(outcome.error).toMatchObject({
              response: { code: STORE_CUSTOMER_CODES.OTP_INVALID },
            });
            expect(
              await prisma.storeCustomerAccount.count({
                where: { tenantId: store.tenantId },
              }),
            ).toBe(0);
            expect(
              await prisma.storeCustomerSession.count({
                where: { tenantId: store.tenantId },
              }),
            ).toBe(0);
            expect(
              await prisma.storeCustomerOtp.findFirstOrThrow({
                where: {
                  tenantId: store.tenantId,
                  branchId: store.branchId,
                  id: first.challengeId,
                },
              }),
            ).toMatchObject({ consumedAt: null, attempts: 1 });
          } finally {
            release.resolve();
            await result;
            spy.mockRestore();
          }
        },
      );
    }

    ti(
      'enderecos: controle count/create chega a seis; adds reais concorrentes respeitam cinco',
      async () => {
        const store = await seedAccountStore(prisma, 'endereco-race');
        const login = await loginDirect(store, '+5598988770142');
        const binding = await sessions.resolve(
          store,
          `Bearer ${login.sessionToken}`,
        );
        const accountId = binding!.accountId;
        const quoteToken = quotes.issueQuoteToken({
          accountId,
          tenantId: store.tenantId,
          branchId: store.branchId,
          latitude: -2.5307,
          longitude: -44.3068,
          precisionSource: 'PIN_CONFIRMED',
          precisionMeters: 10,
          distanceMeters: 2_000,
          feeCents: 700,
          withinRange: true,
          estimated: false,
          address: {
            street: 'Rua das Flores',
            number: '120',
            complement: null,
            district: 'Centro',
            city: 'Sao Luis',
            state: 'MA',
            postalCode: '65020000',
            reference: null,
          },
          exp: Date.now() + 60_000,
          fulfillment: 'DELIVERY',
        });
        for (let i = 0; i < 4; i += 1)
          await addresses.add({
            store,
            accountId,
            dto: { label: `Casa ${i}`, quoteToken },
          });
        const seed = await prisma.storeCustomerAddress.findFirstOrThrow({
          where: { tenantId: store.tenantId, accountId },
        });
        const afterCount = barrier(2);
        const controlIds = [randomUUID(), randomUUID()];
        await Promise.all(
          controlIds.map((id) =>
            prisma.$transaction(async (tx) => {
              const count = await tx.storeCustomerAddress.count({
                where: { tenantId: store.tenantId, accountId },
              });
              expect(count).toBe(4);
              await afterCount();
              await tx.storeCustomerAddress.create({
                data: {
                  ...seed,
                  id,
                  label: 'Controle antigo',
                  sortOrder: count,
                },
              });
            }),
          ),
        );
        expect(
          await prisma.storeCustomerAddress.count({
            where: { tenantId: store.tenantId, accountId },
          }),
        ).toBe(6);
        await prisma.storeCustomerAddress.deleteMany({
          where: {
            tenantId: store.tenantId,
            accountId,
            id: { in: controlIds },
          },
        });

        const concurrent = new StoreCustomerAddressService(
          simultaneousTransactions(prisma),
          quotes,
        );
        const results = await Promise.allSettled(
          [0, 1].map((i) =>
            concurrent.add({
              store,
              accountId,
              dto: { label: `Quinto ${i}`, quoteToken },
            }),
          ),
        );
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const refused = results.find(
          (r) => r.status === 'rejected',
        ) as PromiseRejectedResult;
        expect(refused.reason).toMatchObject({
          response: { code: STORE_CUSTOMER_CODES.ADDRESS_LIMIT },
        });
        expect(
          await prisma.storeCustomerAddress.count({
            where: { tenantId: store.tenantId, accountId },
          }),
        ).toBe(5);
        expect(
          await addresses.list({ tenantId: store.tenantId, accountId }),
        ).toHaveLength(5);
      },
    );
  });

  // ---------------------------------------------------------------------------

  async function loginDirect(store: ResolvedStore, phoneE164: string) {
    return accounts.loginVerified({
      tenantId: store.tenantId,
      branchId: store.branchId,
      phoneE164,
      privacyNoticeVersion: '2026-09-29',
    });
  }

  /** A segunda filial da MESMA rede, publicando (com settings, para o `request`). */
  async function secondBranch(
    store: ResolvedStore,
    slug: string,
  ): Promise<ResolvedStore> {
    const branchId = randomUUID();
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId: store.tenantId,
        name: 'Norte',
        slug: `norte-${branchId.slice(0, 8)}`,
        publicOrderingEnabled: true,
      },
    });
    await prisma.branchSettings.create({
      data: {
        tenantId: store.tenantId,
        branchId,
        publicOrderAcceptsPickup: true,
        publicCustomerLoginEnabled: true,
        publicOtpHourlyCap: 30,
      },
    });
    return { ...store, branchId, slug };
  }

  function ticketData(
    store: ResolvedStore,
    id: string,
    extra: { storeCustomerAccountId: string | null; customerPhone: string },
  ) {
    return {
      id,
      tenantId: store.tenantId,
      branchId: store.branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: derivedTrackingToken(id, SECRET).hash,
      channel: 'TAKEAWAY' as const,
      customerName: 'Ana',
      customerPhone: extra.customerPhone,
      paymentIntent: 'CASH_ON_DELIVERY' as const,
      itemsSnapshot: [{ name: 'Coxinha', quantity: 1 }],
      subtotalCents: 800,
      totalCents: 800,
      menuEtag: 'etag',
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      sourceIpHash: 'ab'.repeat(32),
      storeCustomerAccountId: extra.storeCustomerAccountId,
    };
  }
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function executionConfig(config: ConfigService): ConfigService {
  const overrides: Record<string, unknown> = {
    PUBLIC_STORE_ENABLED: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_CUSTOMER_LOGIN: 'true',
    PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
    PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'test-only',
    PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'test-only',
    PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'loja.example.com',
    CUSTOMER_OTP_CHANNEL: 'sms',
    MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:test-only',
    MESSAGING_TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
    MESSAGING_TWILIO_API_KEY_SID: `SK${'a'.repeat(32)}`,
    MESSAGING_TWILIO_FROM: '+5511999990000',
  };
  return {
    get: (key: string) =>
      key in overrides ? overrides[key] : config.get<unknown>(key),
  } as ConfigService;
}

/** So observa barreiras; a rotina de eliminacao e cada query sao reais. */
function observeAccountUpdate(
  tx: Prisma.TransactionClient,
  before?: () => void | Promise<void>,
  after?: () => void | Promise<void>,
  beforeAccountLock?: () => void,
): Prisma.TransactionClient {
  const account = new Proxy(tx.storeCustomerAccount, {
    get(target, property, receiver) {
      if (property === 'updateMany') {
        return async (args: Prisma.StoreCustomerAccountUpdateManyArgs) => {
          await before?.();
          const result = await target.updateMany(args);
          await after?.();
          return result;
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return new Proxy(tx, {
    get(target, property, receiver) {
      if (property === 'storeCustomerAccount') return account;
      if (property === '$queryRaw' && beforeAccountLock) {
        return (query: TemplateStringsArray, ...values: unknown[]) => {
          const statement = query.join('');
          if (
            statement.includes('StoreCustomerAccount') &&
            statement.includes('FOR UPDATE')
          )
            beforeAccountLock();
          return target.$queryRaw(query, ...values);
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

function observeFirstContextLock(
  prisma: PrismaService,
  requested: ReturnType<typeof deferred>,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property, receiver) {
      if (property === '$transaction') {
        return (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          target.$transaction((tx) =>
            callback(
              new Proxy(tx, {
                get(txTarget, txProperty, txReceiver) {
                  if (txProperty === '$queryRaw') {
                    return (query: Prisma.Sql) => {
                      expect(query.strings.join('')).toContain(
                        'StoreCustomerAccount',
                      );
                      requested.resolve();
                      return txTarget.$queryRaw(query);
                    };
                  }
                  const value: unknown = Reflect.get(
                    txTarget,
                    txProperty,
                    txReceiver,
                  );
                  return typeof value === 'function'
                    ? (value as (...args: unknown[]) => unknown).bind(txTarget)
                    : value;
                },
              }),
            ),
          );
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

function isPgDeadlock(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === 'P2034' ||
      (error.code === 'P2010' && error.meta?.code === '40P01'))
  );
}

/** Barreira sem sleeps: cada participante continua so depois dos dois chegarem. */
function barrier(parties: number) {
  const gate = deferred();
  let arrived = 0;
  return async () => {
    arrived += 1;
    if (arrived === parties) gate.resolve();
    await gate.promise;
  };
}

/** Mantem todas as queries reais; sincroniza apenas a entrada das transacoes. */
function simultaneousTransactions(prisma: PrismaService): PrismaService {
  const enter = barrier(2);
  return new Proxy(prisma, {
    get(target, property, receiver) {
      if (property === '$transaction') {
        return (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          target.$transaction(async (tx) => {
            await enter();
            return callback(tx);
          });
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

async function seedAccountStore(
  prisma: PrismaService,
  slug: string,
): Promise<ResolvedStore> {
  const outerScope = new TenantContextService().current()?.scope;
  const tenantId =
    outerScope?.kind === 'tenant' && !tenantIds.has(outerScope.tenantId)
      ? outerScope.tenantId
      : randomUUID();
  const branchId = randomUUID();
  tenantIds.add(tenantId);
  await new TenantContextService().runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant global da fixture no banco descartavel',
    },
    () =>
      prisma.tenant.create({
        data: {
          id: tenantId,
          name: 'Restaurante',
          slug: `t-${randomUUID()}`,
          publicNetworkName: 'Rede Sabor',
        },
      }),
  );
  return new TenantContextService().runWithTenant(tenantId, async () => {
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Centro',
        slug: 'centro',
        publicOrderingEnabled: true,
      },
    });
    await prisma.branchSettings.create({
      data: {
        tenantId,
        branchId,
        publicOrderAcceptsPickup: true,
        publicCustomerLoginEnabled: true,
        publicOtpHourlyCap: 30,
      },
    });
    await prisma.branchStorefrontSlug.create({
      data: {
        slug: `${slug}-${randomUUID().slice(0, 8)}`,
        tenantId,
        branchId,
        createdBy: 'seed',
      },
    });
    const slugRow = await prisma.branchStorefrontSlug.findFirstOrThrow({
      where: { tenantId, branchId },
    });
    return {
      tenantId,
      branchId,
      name: 'Centro',
      slug: slugRow.slug,
      logoUrl: null,
      addressLabel: null,
      contactPhone: null,
      coverUrl: null,
      description: null,
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
      locale: 'pt-BR',
    };
  });
}
