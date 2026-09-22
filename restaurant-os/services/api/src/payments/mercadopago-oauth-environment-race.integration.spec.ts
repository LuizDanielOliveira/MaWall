import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { FakeMasterKeyProvider } from '../../test/provider-harness';
import type { PrismaService } from '../database/prisma.service';
import type {
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { MercadoPagoOAuthService } from './mercadopago-oauth.service';

jest.setTimeout(60_000);

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

class PausedExchange implements IntegrationHttpTransport {
  readonly entered = latch();
  readonly resume = latch();
  constructor(private readonly tokens: Record<string, unknown>) {}
  async request(input: HttpRequest): Promise<HttpResponse> {
    if (input.method === 'GET')
      return {
        status: 200,
        headers: {},
        body: { nickname: 'TESTUSER2996191980' },
      };
    this.entered.resolve();
    await this.resume.promise;
    return { status: 200, headers: {}, body: this.tokens };
  }
}

const prodPair = {
  accessToken: 'APP_USR-existing-access-fixture',
  refreshToken: 'TG-existing-refresh-fixture',
};
const testPair = {
  accessToken: 'TEST-new-access-fixture',
  refreshToken: 'TG-new-refresh-fixture',
};
const accountRef = '2996191980';

describe('OAuth environment: PostgreSQL protege callback e refresh em voo', () => {
  const harness = new TenantIntegrationHarness();
  const keys = new FakeMasterKeyProvider(
    { current: 1, previous: null },
    { 1: 'a'.repeat(64) },
  );
  const config = new ConfigService({
    DATABASE_URL: process.env.DATABASE_URL,
    MERCADOPAGO_CLIENT_ID: 'application-fixture',
    MERCADOPAGO_CLIENT_SECRET: 'secret-fixture-not-real',
    MERCADOPAGO_REDIRECT_URI: 'https://example.test/oauth/callback',
  });
  const secrets = new SecretResolverService(config, keys);
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let accountId: string;

  const credential = (pair: typeof prodPair) =>
    secrets.sealScoped(JSON.stringify(pair), {
      tenantId,
      branchId,
      provider: 'mercadopago',
    });
  const service = (http: IntegrationHttpTransport) =>
    new MercadoPagoOAuthService(
      prisma,
      config,
      secrets,
      keys,
      http,
      harness.tenantContext,
    );
  const current = () =>
    harness.runInTenant(tenantId, () =>
      prisma.paymentProviderAccount.findFirstOrThrow({
        where: { id: accountId, tenantId, branchId },
      }),
    );

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'OAuth race fixture',
        slug: `oauth-env-${randomUUID()}`,
      },
    });
    await harness.runInTenant(tenantId, async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Test branch',
          slug: `oauth-env-branch-${randomUUID()}`,
        },
      });
      const row = await prisma.paymentProviderAccount.create({
        data: {
          tenantId,
          branchId,
          provider: 'mercadopago',
          status: 'ACTIVE',
          environment: 'production',
          externalAccountRef: accountRef,
          publicKey: 'APP_USR-existing-public-fixture',
          credentialRef: credential(prodPair),
          credentialExpiresAt: new Date(Date.now() + 86_400_000),
          authorizedAt: new Date(),
          createdBy: 'fixture',
        },
      });
      accountId = row.id;
    });
  });

  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await prisma.paymentProviderAccount.deleteMany({
        where: { tenantId, branchId },
      });
      await prisma.branch.deleteMany({ where: { tenantId, id: branchId } });
    });
  });
  afterAll(async () => {
    await prisma?.onModuleDestroy();
  });

  it('revogação durante troca do código vence: callback não reativa nem troca ambiente', async () => {
    const http = new PausedExchange({
      access_token: testPair.accessToken,
      refresh_token: testPair.refreshToken,
      public_key: 'TEST-new-public-fixture',
      user_id: accountRef,
      live_mode: false,
      expires_in: 15_552_000,
    });
    const oauth = service(http);
    const start = await harness.runInTenant(tenantId, () =>
      oauth.beginLink({
        tenantId,
        branchId,
        userId: 'fixture',
        environment: 'sandbox',
      }),
    );
    const state = new URL(start.authorizationUrl).searchParams.get('state')!;
    const callback = oauth.completeLink({
      code: 'authorization-fixture',
      state,
    });
    try {
      await http.entered.promise;
      await harness.runInTenant(tenantId, () =>
        prisma.paymentProviderAccount.updateMany({
          where: { id: accountId, tenantId, branchId },
          data: {
            status: 'REVOKED',
            credentialRef: null,
            revokedAt: new Date(),
          },
        }),
      );
    } finally {
      http.resume.resolve();
    }
    await expect(callback).rejects.toMatchObject({ reason: 'STATE_STALE' });
    const row = await current();
    expect(row).toMatchObject({
      status: 'REVOKED',
      credentialRef: null,
      environment: 'production',
      publicKey: 'APP_USR-existing-public-fixture',
      externalAccountRef: accountRef,
    });
  });

  it('revínculo sandbox durante refresh vence: resposta antiga não sobrepõe credencial e chave novas', async () => {
    const http = new PausedExchange({
      access_token: 'APP_USR-stale-refresh-access-fixture',
      refresh_token: 'TG-stale-refresh-fixture',
      public_key: 'APP_USR-stale-refresh-public-fixture',
      user_id: accountRef,
      live_mode: true,
      expires_in: 15_552_000,
    });
    const oauth = service(http);
    const refresh = harness.runInTenant(tenantId, () =>
      oauth.freshAccount({ tenantId, branchId, accountId }),
    );
    try {
      await http.entered.promise;
      await harness.runInTenant(tenantId, () =>
        prisma.paymentProviderAccount.updateMany({
          where: { id: accountId, tenantId, branchId },
          data: {
            environment: 'sandbox',
            credentialRef: credential(testPair),
            publicKey: 'TEST-new-public-fixture',
            credentialExpiresAt: new Date(Date.now() + 86_400_000 * 90),
          },
        }),
      );
    } finally {
      http.resume.resolve();
    }
    await expect(refresh).resolves.toEqual({
      accountId,
      accountRef,
      accessToken: testPair.accessToken,
      publicKey: 'TEST-new-public-fixture',
    });
    const row = await current();
    expect(row).toMatchObject({
      status: 'ACTIVE',
      environment: 'sandbox',
      publicKey: 'TEST-new-public-fixture',
    });
    expect(
      await secrets.resolve(row.credentialRef!, {
        tenantId,
        branchId,
        provider: 'mercadopago',
      }),
    ).toBe(JSON.stringify(testPair));
  });
});
