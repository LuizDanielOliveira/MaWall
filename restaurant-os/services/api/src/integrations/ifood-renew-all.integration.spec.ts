import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  IntegrationMode,
  IntegrationSyncRunStatus,
} from '@prisma/client';
import { Client } from 'pg';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { ScriptedSecretResolver } from '../../test/provider-harness';
import { AdapterRegistryService } from './adapter-registry.service';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { InMemoryIfoodOrderReadStore } from './ifood-order-read-ledger';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationSyncService } from './integration-sync.service';
import { IntegrationsPlatformController } from './integrations-platform.controller';

/**
 * RENOVAR TODAS DESTA CONTA, CONTRA O POSTGRES REAL (04/11/2026).
 *
 * Os dubles de `ifood-production-grants-renew-all.spec` nao provam o que so o
 * banco decide: que a transacao da linha desfaz o que `test()` gravou, que as
 * outras linhas ficam, que a escrita da sonda abandonada nao volta, e o indice
 * unico do run ativo. Aqui rodam a rota, o servico de grants, o de conexoes, o
 * adapter, a auditoria e o `claimNextRun` de producao.
 *
 * DUBLES, ditos por inteiro: o fio do iFood (`FakeIfood`), o cofre
 * (`ScriptedSecretResolver`), os entitlements e o escopo do segredo.
 */
const CREDENTIALS = {
  clientId: 'CLIENT-PLACEHOLDER',
  clientSecret: 'SECRET-PLACEHOLDER',
};
const GRANT_KEY = Buffer.alloc(32, 9).toString('base64');
const SECRET_REF = 'secret://ifood/renew-all';
const REASON = 'Renovacao mensal das lojas da conta.';
const ROUTE =
  'POST /platform/tenants/:tenantId/integrations/ifood-production-grants/renew-all';
const days = (count: number) =>
  new Date(Date.now() + count * 86_400_000).toISOString();

function configService(
  connectionString: string,
  nodeEnv: string,
  grantKey = '',
) {
  return {
    getOrThrow: (key: string) => {
      if (key === 'DATABASE_URL') return connectionString;
      throw new Error(`Missing test config: ${key}`);
    },
    get: (key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return connectionString;
      if (key === 'NODE_ENV') return nodeEnv;
      if (key === 'IFOOD_PRODUCTION_GRANT_KEY') return grantKey;
      return fallback;
    },
  } as unknown as ConfigService;
}

type FakeResponse = { status: number; headers: object; body: unknown };

/** O fio: token sempre bom; a lista de lojas responde o que o caso mandar. */
class FakeIfood {
  merchants: string[] = [];
  merchantCalls = 0;
  onMerchants: ((call: number) => Promise<void>) | null = null;
  respond: ((call: number) => FakeResponse | null) | null = null;

  async request(request: { method: string; url: string }) {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/oauth/token'))
      return {
        status: 200,
        headers: {},
        body: { accessToken: 't', expiresIn: 21600 },
      };
    if (path.endsWith('/merchant/v1.0/merchants')) {
      const call = ++this.merchantCalls;
      if (this.onMerchants) await this.onMerchants(call);
      const custom = this.respond?.(call);
      if (custom) return custom;
      return {
        status: 200,
        headers: {},
        body: this.merchants.map((id) => ({ id })),
      };
    }
    return { status: 200, headers: {}, body: [] };
  }
}

type Store = {
  key: string;
  brandId: string | null;
  connectionId: string;
  publicId: string;
  merchant: string;
};

type RenewResult = {
  totals: { renewed: number; skipped: number; failed: number };
  incomplete: boolean;
  lines: Array<{
    displayName: string;
    module: string;
    outcome: string;
    code: string | null;
  }>;
};

const brief = (result: RenewResult) =>
  result.lines.map(
    (line) =>
      `${line.displayName}/${line.module}:${line.outcome}${line.code ? `:${line.code}` : ''}`,
  );

describe('Renovar todas desta conta (banco real)', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  let prisma: PrismaService;
  let raw: Client;
  let tenantId: string;
  let branchId: string;
  let userId: string;
  let stores: Store[];

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = fixture.createPrisma(configService(connectionString, 'test'));
    await prisma.onModuleInit();
    raw = new Client({ connectionString });
    await raw.connect();
  });

  afterAll(async () => {
    await raw?.end();
    if (prisma) await prisma.onModuleDestroy();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    userId = randomUUID();
    const suffix = randomUUID();
    const helena = randomUUID();
    const vitorio = randomUUID();
    stores = [
      { key: 'principal', brandId: null },
      { key: 'helena', brandId: helena },
      { key: 'vitorio', brandId: vitorio },
    ].map((row) => ({
      ...row,
      connectionId: randomUUID(),
      publicId: randomUUID(),
      merchant: `M-${row.key}-${suffix}`,
    }));
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Renovar real', slug: `renew-${suffix}` },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `p-${suffix}`,
        },
      });
      await prisma.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          email: `a-${suffix}@t.local`,
          name: 'Adm',
          passwordHash: 'x',
        },
      });
      await prisma.brand.createMany({
        data: [
          { id: helena, tenantId, branchId, name: 'Sabor que Vicia' },
          { id: vitorio, tenantId, branchId, name: 'Dom Vitorio' },
        ],
      });
      for (const item of stores) {
        await prisma.integrationConnection.create({
          data: {
            id: item.connectionId,
            brandId: item.brandId,
            publicId: item.publicId,
            tenantId,
            branchId,
            provider: 'ifood',
            adapterVersion: 1,
            displayName: `iFood ${item.key}`,
            mode: IntegrationMode.READ_ONLY,
            status: IntegrationConnectionStatus.ACTIVE,
            executionRevision: 1,
            externalAccountRef: item.merchant,
            ifoodMerchantProbe: 'OWNED',
            secretRef: SECRET_REF,
            config: { merchantId: item.merchant },
          },
        });
      }
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    // O banco e da suite: conexao viva ou run em aberto entrariam na varredura
    // de outro spec, porque o agendador e global.
    await tenantFixture.runInTenant(async () => {
      await prisma.integrationConnection.updateMany({
        where: { tenantId },
        data: { status: IntegrationConnectionStatus.PAUSED },
      });
      await prisma.integrationSyncRun.updateMany({
        where: {
          tenantId,
          status: {
            in: [
              IntegrationSyncRunStatus.PENDING,
              IntegrationSyncRunStatus.RUNNING,
            ],
          },
        },
        data: {
          status: IntegrationSyncRunStatus.FAILED,
          leaseToken: null,
          leaseUntil: null,
          finishedAt: new Date(),
        },
      });
    });
  });

  function build() {
    const transport = new FakeIfood();
    transport.merchants = stores.map((store) => store.merchant);
    const secrets = new ScriptedSecretResolver(JSON.stringify(CREDENTIALS));
    const adapter = new IfoodAdapter(
      secrets,
      transport as never,
      undefined,
      undefined,
      new InMemoryIfoodOrderReadStore(),
    );
    const registry = new AdapterRegistryService([adapter]);
    const audit = new AuditLogService(prisma);
    const entitlements = {
      resolveWithin: jest.fn(() =>
        Promise.resolve({ enabled: true, limit: null }),
      ),
      resolveMany: jest
        .fn()
        .mockResolvedValue([
          { capability: 'integrations.connections.max', enabled: true },
        ]),
    };
    const production = configService('unused', 'production', GRANT_KEY);
    const grants = new IfoodProductionGrantsService(
      prisma,
      production,
      secrets as never,
      audit,
    );
    const connections = new IntegrationConnectionsService(
      prisma,
      registry,
      entitlements as never,
      { isScopedFor: jest.fn(() => true) } as never,
      audit,
      fixture.tenantContext,
      production,
      grants,
    );
    const controller = new IntegrationsPlatformController(connections, grants);
    // O agendador de producao: o que importa aqui e o `claimNextRun` real.
    const sync = new IntegrationSyncService(
      prisma,
      connections,
      registry,
      entitlements as never,
      { emitToBranch: jest.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      production,
      grants,
    );
    return { transport, grants, connections, controller, sync };
  }

  const grantInput = (store: Store, extra: Record<string, unknown> = {}) => ({
    tenantId,
    branchId,
    publicId: store.publicId,
    actorId: userId,
    expectedExecutionRevision: 1,
    clientId: CREDENTIALS.clientId,
    merchantId: store.merchant,
    expiresAt: days(20),
    applicationApprovalEvidence: 'Aprovacao do aplicativo no portal.',
    merchantAuthorizationEvidence: 'Autorizacao da loja no portal.',
    reason: 'Emissao inicial do grant.',
    ...extra,
  });

  const elevate = () =>
    fixture.tenantContext.elevateToPlatform({
      subject: 'IntegrationsPlatformController.renewAllIfoodOrders',
      route: ROUTE,
    });

  const renew = (
    controller: IntegrationsPlatformController,
    body: { expiresAt: string; reason: string } = {
      expiresAt: days(29),
      reason: REASON,
    },
  ) =>
    controller.renewAllIfoodOrders(
      { sub: userId } as never,
      tenantId,
      body,
    ) as Promise<RenewResult>;

  const grantOf = (store: Store, module = 'ORDERS') =>
    prisma.integrationProductionGrant.findFirstOrThrow({
      where: { tenantId, connectionId: store.connectionId, module },
    });

  const connectionOf = (store: Store) =>
    prisma.integrationConnection.findFirstOrThrow({
      where: { tenantId, id: store.connectionId },
      select: {
        status: true,
        lastErrorCode: true,
        ifoodMerchantProbe: true,
        lastHealthAt: true,
      },
    });

  const batchEntries = () =>
    prisma.auditLog.findMany({
      where: { tenantId, action: 'ifood.production.renew_all' },
    });

  ti(
    'feliz: tres lojas com o quadro real, uma trilha por grant, uma do lote e nenhum grant novo',
    async () => {
      const { grants, controller, transport } = build();
      for (const store of stores) await grants.issue(grantInput(store));
      elevate();
      const view = await grants.overview(tenantId);
      expect(
        view.renewalPlan.map((line) => [
          line.displayName,
          line.brandName,
          line.mainStore,
          line.module,
          line.code,
        ]),
      ).toEqual([
        ['iFood principal', null, true, 'ORDERS', null],
        ['iFood helena', 'Sabor que Vicia', false, 'ORDERS', null],
        ['iFood vitorio', 'Dom Vitorio', false, 'ORDERS', null],
      ]);
      const before = await prisma.integrationProductionGrant.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      });

      const body = { expiresAt: days(29), reason: REASON };
      const result = await renew(controller, body);

      expect(result.totals).toEqual({ renewed: 3, skipped: 0, failed: 0 });
      expect(transport.merchantCalls).toBe(3);
      const after = await prisma.integrationProductionGrant.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      });
      expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
      after.forEach((row, index) => {
        expect(row.expiresAt.toISOString()).toBe(body.expiresAt);
        expect(row.reason).toBe(REASON);
        expect(row.grantedAt).toEqual(before[index].grantedAt);
        expect(row.applicationApprovalEvidence).toBe(
          before[index].applicationApprovalEvidence,
        );
      });
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'ifood.production.renewed' },
        }),
      ).resolves.toBe(3);
      const [batch, ...others] = await batchEntries();
      expect(others).toEqual([]);
      expect(batch.userId).toBe(userId);
      expect(batch.metadata).toMatchObject({
        totals: { renewed: 3, skipped: 0, failed: 0 },
        expiresAt: body.expiresAt,
        reason: REASON,
        incomplete: false,
        skipped: {},
        failed: {},
      });
    },
    60_000,
  );

  ti(
    'isolamento: a recusa de posse numa loja nao mexe na conexao dela nem nas outras',
    async () => {
      const { grants, controller, transport } = build();
      for (const store of stores) await grants.issue(grantInput(store));
      elevate();
      transport.respond = (call) =>
        call === 2
          ? { status: 200, headers: {}, body: [{ id: 'outra-loja' }] }
          : null;
      const before = await grantOf(stores[1]);

      const result = await renew(controller);

      expect(result.totals).toEqual({ renewed: 2, skipped: 0, failed: 1 });
      const refused = result.lines.find((line) => line.outcome === 'FAILED');
      expect(refused?.displayName).toBe('iFood helena');
      expect(refused?.code).toBe('IFOOD_MERCHANT_NOT_OWNED');
      const after = await grantOf(stores[1]);
      expect(after.expiresAt).toEqual(before.expiresAt);
      expect(after.reason).toBe(before.reason);
      // Sem a transacao da linha, `test()` teria devolvido a loja ao rascunho.
      await expect(connectionOf(stores[1])).resolves.toMatchObject({
        status: 'ACTIVE',
        lastErrorCode: null,
        ifoodMerchantProbe: 'OWNED',
      });
      const [batch] = await batchEntries();
      expect(batch.metadata).toMatchObject({
        totals: { renewed: 2, skipped: 0, failed: 1 },
        failed: {
          IFOOD_MERCHANT_NOT_OWNED: [
            { publicId: stores[1].publicId, module: 'ORDERS' },
          ],
        },
      });
    },
    60_000,
  );

  ti(
    'corrida com o polling durante a sonda: a linha tenta de novo e renova',
    async () => {
      const { grants, controller, transport } = build();
      for (const store of stores) await grants.issue(grantInput(store));
      elevate();
      transport.onMerchants = async (call) => {
        if (call !== 1) return;
        // O que o polling faz ao terminar uma rodada boa.
        await raw.query(
          `UPDATE "IntegrationConnection" SET "lastSuccessfulSyncAt" = now(), "updatedAt" = now() WHERE id = $1`,
          [stores[0].connectionId],
        );
      };

      const result = await renew(controller);

      expect(brief(result)).toEqual([
        'iFood principal/ORDERS:RENEWED',
        'iFood helena/ORDERS:RENEWED',
        'iFood vitorio/ORDERS:RENEWED',
      ]);
      // 3 lojas + a segunda sonda da que cruzou com o polling.
      expect(transport.merchantCalls).toBe(4);
    },
    60_000,
  );

  ti(
    'corrida que se repete: falha com o codigo, sem terceira sonda, e a proxima loja segue',
    async () => {
      const { grants, controller, transport } = build();
      for (const store of stores) await grants.issue(grantInput(store));
      elevate();
      transport.onMerchants = async (call) => {
        if (call > 2) return;
        await raw.query(
          `UPDATE "IntegrationConnection" SET "updatedAt" = now() WHERE id = $1`,
          [stores[0].connectionId],
        );
      };

      const result = await renew(controller);

      expect(brief(result)).toEqual([
        'iFood principal/ORDERS:FAILED:INTEGRATION_CONNECTION_STATE_CHANGED',
        'iFood helena/ORDERS:RENEWED',
        'iFood vitorio/ORDERS:RENEWED',
      ]);
      expect(transport.merchantCalls).toBe(4);
    },
    60_000,
  );

  ti(
    'grant revogado durante a sonda: nao revive e nao emite',
    async () => {
      const { grants, controller, transport } = build();
      for (const store of stores) await grants.issue(grantInput(store));
      elevate();
      transport.onMerchants = async (call) => {
        if (call !== 1) return;
        await raw.query(
          `UPDATE "IntegrationProductionGrant" SET "revokedAt" = now(), "revokedBy" = 'x', "revocationReason" = 'revogado no meio' WHERE "connectionId" = $1`,
          [stores[0].connectionId],
        );
      };

      const result = await renew(controller);

      expect(brief(result)[0]).toBe(
        'iFood principal/ORDERS:FAILED:IFOOD_RENEWAL_GRANT_NOT_LIVE',
      );
      const rows = await prisma.integrationProductionGrant.findMany({
        where: { tenantId, connectionId: stores[0].connectionId },
        select: { revokedAt: true },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].revokedAt).not.toBeNull();
      await expect(connectionOf(stores[0])).resolves.toMatchObject({
        status: 'ACTIVE',
      });
    },
    60_000,
  );

  ti(
    'A2: grant com dispensa numa loja que o polling disse nao autorizada fica de fora, sem sonda',
    async () => {
      const { grants, controller, transport } = build();
      const [store] = stores;
      await prisma.integrationConnection.update({
        where: { id: store.connectionId },
        data: { ifoodMerchantProbe: 'MODULE_REFUSED' },
      });
      await grants.issue(
        grantInput(store, {
          merchantProbeWaiver: {
            reason: 'O app aprovado so tem Order e Events.',
          },
        }),
      );
      await prisma.integrationConnection.update({
        where: { id: store.connectionId },
        data: {
          status: 'DEGRADED',
          lastErrorCode: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
        },
      });
      elevate();
      const view = await grants.overview(tenantId);
      expect(
        view.renewalPlan.find((line) => line.publicId === store.publicId)?.code,
      ).toBe('IFOOD_MERCHANT_NOT_AUTHORIZED');
      const before = await grantOf(store);

      const result = await renew(controller);

      expect(
        brief(result).filter((line) => line.startsWith('iFood principal')),
      ).toEqual([
        'iFood principal/ORDERS:SKIPPED:IFOOD_MERCHANT_NOT_AUTHORIZED',
      ]);
      expect(transport.merchantCalls).toBe(0);
      const after = await grantOf(store);
      expect(after.expiresAt).toEqual(before.expiresAt);
      expect(after.merchantAuthorizationEvidence).toBe(
        before.merchantAuthorizationEvidence,
      );
      await expect(connectionOf(store)).resolves.toMatchObject({
        status: 'DEGRADED',
        lastErrorCode: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
      });
    },
    60_000,
  );

  ti(
    'A3: a data que encurtaria fica de fora; a que alonga renova, na mesma rodada',
    async () => {
      const { grants, controller, transport } = build();
      await grants.issue(grantInput(stores[0], { expiresAt: days(20) }));
      await grants.issue(grantInput(stores[1], { expiresAt: days(20) }));
      await grants.issue(grantInput(stores[2], { expiresAt: days(2) }));
      elevate();
      const before = await grantOf(stores[0]);
      const body = { expiresAt: days(5), reason: REASON };

      const result = await renew(controller, body);

      expect(brief(result)).toEqual([
        'iFood principal/ORDERS:SKIPPED:WOULD_SHORTEN_EXPIRY',
        'iFood helena/ORDERS:SKIPPED:WOULD_SHORTEN_EXPIRY',
        'iFood vitorio/ORDERS:RENEWED',
      ]);
      expect(transport.merchantCalls).toBe(1);
      const kept = await grantOf(stores[0]);
      expect(kept.expiresAt).toEqual(before.expiresAt);
      expect(kept.reason).toBe(before.reason);
      expect((await grantOf(stores[2])).expiresAt.toISOString()).toBe(
        body.expiresAt,
      );
      const [batch] = await batchEntries();
      expect(batch.metadata).toMatchObject({
        totals: { renewed: 1, skipped: 2, failed: 0 },
        skipped: {
          WOULD_SHORTEN_EXPIRY: [
            { publicId: stores[0].publicId },
            { publicId: stores[1].publicId },
          ],
        },
      });
    },
    60_000,
  );

  ti(
    'A5: o orcamento abandona a sonda lenta, nada dela volta, e o clique de novo termina o que faltou',
    async () => {
      const { grants, controller, transport } = build();
      for (const store of stores) await grants.issue(grantInput(store));
      elevate();
      let finishSlowProbe: () => void = () => undefined;
      const slowProbe = new Promise<void>((resolve) => {
        finishSlowProbe = resolve;
      });
      transport.onMerchants = (call) =>
        call === 2 ? slowProbe : Promise.resolve();
      const renewAllLive = grants.renewAllLive.bind(grants);
      const shortBudget = jest
        .spyOn(grants, 'renewAllLive')
        .mockImplementation((input, now) =>
          renewAllLive({ ...input, budgetMs: 2_500 }, now),
        );
      const body = { expiresAt: days(29), reason: REASON };
      const before = await connectionOf(stores[1]);
      const startedAt = Date.now();

      const first = await renew(controller, body);

      const elapsed = Date.now() - startedAt;
      expect(brief(first)).toEqual([
        'iFood principal/ORDERS:RENEWED',
        'iFood helena/ORDERS:SKIPPED:TIME_BUDGET_EXHAUSTED',
        'iFood vitorio/ORDERS:SKIPPED:TIME_BUDGET_EXHAUSTED',
      ]);
      expect(first.incomplete).toBe(true);
      expect(elapsed).toBeLessThan(10_000);
      const [batch] = await batchEntries();
      expect(batch.metadata).toMatchObject({
        incomplete: true,
        totals: { renewed: 1, skipped: 2, failed: 0 },
      });

      // A sonda abandonada termina depois: a transacao dela ja foi desfeita.
      transport.onMerchants = null;
      finishSlowProbe();
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect(connectionOf(stores[1])).resolves.toMatchObject({
        status: before.status,
        lastHealthAt: before.lastHealthAt,
      });
      expect((await grantOf(stores[1])).reason).toBe(
        'Emissao inicial do grant.',
      );

      // O clique de novo, com a mesma data: quem renovou nao gasta sonda.
      shortBudget.mockRestore();
      const callsBefore = transport.merchantCalls;
      const second = await renew(controller, body);
      expect(brief(second)).toEqual([
        'iFood principal/ORDERS:SKIPPED:ALREADY_AT_EXPIRY',
        'iFood helena/ORDERS:RENEWED',
        'iFood vitorio/ORDERS:RENEWED',
      ]);
      expect(second.incomplete).toBe(false);
      expect(transport.merchantCalls - callsBefore).toBe(2);
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'ifood.production.renewed' },
        }),
      ).resolves.toBe(3);
    },
    60_000,
  );

  ti(
    'A1 registrado: iFood lento segura a trava da conta, e o lote termina mesmo assim',
    async () => {
      const { grants, controller, connections, transport } = build();
      for (const store of stores) await grants.issue(grantInput(store));
      elevate();
      let started: () => void = () => undefined;
      const hold = new Promise<void>((resolve) => {
        started = resolve;
      });
      const holdMs = 3_000;
      let lockFreeDuringHttp: boolean | null = null;
      transport.onMerchants = async (call) => {
        if (call !== 1) return;
        const lock = await raw.query<{ got: boolean }>(
          'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS got',
          [`commercial:${tenantId}:integration-connections`],
        );
        lockFreeDuringHttp = lock.rows[0].got;
        started();
        await new Promise((resolve) => setTimeout(resolve, holdMs));
      };

      const batch = renew(controller);
      await hold;
      // O diagnostico roda dentro da transacao da linha, como na rota unitaria:
      // a segunda operacao de conexao da conta espera o iFood da primeira. Passou
      // do `statement_timeout` (10 s), ela morre com 57014; a do lote nao sente.
      expect(lockFreeDuringHttp).toBe(false);
      const startedAt = Date.now();
      await expect(
        connections.test(tenantId, branchId, stores[2].publicId),
      ).resolves.toMatchObject({ ok: true });
      expect(Date.now() - startedAt).toBeGreaterThan(holdMs - 1_000);
      expect(brief(await batch)).toEqual([
        'iFood principal/ORDERS:RENEWED',
        'iFood helena/ORDERS:RENEWED',
        'iFood vitorio/ORDERS:RENEWED',
      ]);
    },
    90_000,
  );

  describe('grant reemitido nao pode prender a loja', () => {
    const scheduler = <T>(callback: () => Promise<T>) =>
      fixture.tenantContext.runWithSystemScope(
        {
          name: 'background-job-execution',
          owner: 'BackgroundJobProcessor.process',
          subject: 'integration.sync',
          reason: 'Pegar o proximo run como o agendador de producao',
        },
        callback,
      );

    type ClaimedRun = { run: { id: string } } | null;
    const claimNext = (sync: IntegrationSyncService) =>
      scheduler(() =>
        (
          sync as unknown as { claimNextRun(): Promise<ClaimedRun> }
        ).claimNextRun(),
      );

    const activeRun = (
      store: Store,
      data: {
        status: IntegrationSyncRunStatus;
        leaseToken?: string;
        leaseUntil?: Date;
        createdAt?: Date;
      },
    ) =>
      prisma.integrationSyncRun.create({
        data: {
          tenantId,
          branchId,
          connectionId: store.connectionId,
          stream: 'orders',
          trigger: 'schedule:channel-poll',
          adapterVersion: 1,
          executionRevision: 1,
          availableAt: new Date(Date.now() - 1_000),
          ...data,
        },
      });

    const replaceGrant = async (
      grants: IfoodProductionGrantsService,
      store: Store,
    ) => {
      const issued = await grants.issue(grantInput(store));
      await grants.revoke({
        tenantId,
        branchId,
        grantId: issued.id,
        actorId: userId,
        reason: 'Revogado para emitir de novo.',
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
    };

    ti(
      'run PENDING mais velho que o grant novo: sem o encerramento a loja nao le nunca mais',
      async () => {
        const { grants, sync } = build();
        const [store] = stores;
        await replaceGrant(grants, store);
        const stale = await activeRun(store, {
          status: IntegrationSyncRunStatus.PENDING,
        });
        await new Promise((resolve) => setTimeout(resolve, 5));

        const fresh = await grants.issue(grantInput(store));

        expect(fresh.renewed).toBe(false);
        const closed = await prisma.integrationSyncRun.findFirstOrThrow({
          where: { id: stale.id, tenantId },
        });
        expect(closed).toMatchObject({
          status: 'FAILED',
          errorCode: 'IFOOD_SYNC_RUN_SUPERSEDED_BY_GRANT',
          leaseToken: null,
          leaseUntil: null,
        });
        expect(closed.finishedAt).not.toBeNull();
        const trail = await prisma.auditLog.findFirstOrThrow({
          where: {
            tenantId,
            action: 'ifood.production.granted',
            entityId: fresh.id,
          },
        });
        expect(trail.metadata).toMatchObject({ closedSyncRuns: 1 });

        // O indice unico libera, e o agendador de producao pega o run novo.
        await new Promise((resolve) => setTimeout(resolve, 5));
        const next = await activeRun(store, {
          status: IntegrationSyncRunStatus.PENDING,
        });
        const claimed = await claimNext(sync);
        expect(claimed?.run.id).toBe(next.id);
      },
      60_000,
    );

    ti(
      'autorizacao vencida de uma loja nao para a leitura das outras',
      async () => {
        const { grants, sync } = build();
        expect(stores.length).toBeGreaterThanOrEqual(3);
        const [expired, ...healthy] = stores;
        for (const store of stores) await grants.issue(grantInput(store));
        const pastGrant = new Date(Date.now() - 40 * 86_400_000);
        await prisma.integrationProductionGrant.updateMany({
          where: { tenantId, connectionId: expired.connectionId },
          data: {
            grantedAt: pastGrant,
            expiresAt: new Date(Date.now() - 86_400_000),
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 5));
        const expiredRun = await activeRun(expired, {
          status: IntegrationSyncRunStatus.PENDING,
        });
        const healthyRuns = await Promise.all(
          healthy.map((store) =>
            activeRun(store, { status: IntegrationSyncRunStatus.PENDING }),
          ),
        );

        const claimed: string[] = [];
        for (let turn = 0; turn < stores.length; turn += 1) {
          const next = await claimNext(sync);
          if (next) claimed.push(next.run.id);
        }

        expect(claimed.sort()).toEqual(healthyRuns.map((run) => run.id).sort());
        expect(claimed).not.toContain(expiredRun.id);
      },
      60_000,
    );

    ti(
      'o defeito que este encerramento cura: run velho sob grant novo nao e pego',
      async () => {
        const { grants, sync } = build();
        const [store] = stores;
        const issued = await grants.issue(grantInput(store));
        const stale = await activeRun(store, {
          status: IntegrationSyncRunStatus.PENDING,
          createdAt: new Date(issued.expiresAt.getTime() - 40 * 86_400_000),
        });

        await expect(claimNext(sync)).resolves.toBeNull();
        // O indice unico impede nascer outro.
        await expect(
          activeRun(store, { status: IntegrationSyncRunStatus.PENDING }),
        ).rejects.toThrow();
        await expect(
          prisma.integrationSyncRun.findFirstOrThrow({
            where: { id: stale.id, tenantId },
            select: { status: true },
          }),
        ).resolves.toEqual({ status: 'PENDING' });
      },
      60_000,
    );

    for (const [label, leaseOffset] of [
      ['com lease vencido', -60_000],
      ['com lease vivo', 60_000],
    ] as const) {
      ti(
        `run RUNNING ${label}: encerra, tira o registro nao efetivado e mantem o efetivado`,
        async () => {
          const { grants } = build();
          const [store] = stores;
          await replaceGrant(grants, store);
          const stale = await activeRun(store, {
            status: IntegrationSyncRunStatus.RUNNING,
            leaseToken: randomUUID(),
            leaseUntil: new Date(Date.now() + leaseOffset),
          });
          const record = (externalId: string, committedAt: Date | null) => ({
            tenantId,
            branchId,
            connectionId: store.connectionId,
            syncRunId: stale.id,
            sourceStream: 'orders',
            entityType: 'ORDER' as const,
            externalId,
            adapterVersion: 1,
            executionRevision: 1,
            checksum: externalId,
            payload: {},
            committedAt,
          });
          await prisma.integrationExternalRecord.createMany({
            data: [
              record('nao-efetivado', null),
              record('efetivado', new Date()),
            ],
          });
          await new Promise((resolve) => setTimeout(resolve, 5));

          await grants.issue(grantInput(store));

          await expect(
            prisma.integrationSyncRun.findFirstOrThrow({
              where: { id: stale.id, tenantId },
              select: { status: true, errorCode: true, leaseToken: true },
            }),
          ).resolves.toEqual({
            status: 'FAILED',
            errorCode: 'IFOOD_SYNC_RUN_SUPERSEDED_BY_GRANT',
            leaseToken: null,
          });
          const records = await prisma.integrationExternalRecord.findMany({
            where: { tenantId, syncRunId: stale.id },
            select: { externalId: true },
          });
          expect(records).toEqual([{ externalId: 'efetivado' }]);
        },
        60_000,
      );
    }

    ti(
      'a transacao que falha nao encerra nada',
      async () => {
        const { grants } = build();
        const [store] = stores;
        await replaceGrant(grants, store);
        const stale = await activeRun(store, {
          status: IntegrationSyncRunStatus.PENDING,
        });
        jest
          .spyOn(AuditLogService.prototype, 'createWithin')
          .mockRejectedValueOnce(new Error('auditoria fora'));

        await expect(grants.issue(grantInput(store))).rejects.toThrow();

        await expect(
          prisma.integrationSyncRun.findFirstOrThrow({
            where: { id: stale.id, tenantId },
            select: { status: true },
          }),
        ).resolves.toEqual({ status: 'PENDING' });
      },
      60_000,
    );

    ti(
      'renovacao mantem o grantedAt: o run que o grant ja cobria continua e e pego',
      async () => {
        const { grants, sync } = build();
        const [store] = stores;
        const issued = await grants.issue(grantInput(store));
        const before = await grantOf(store);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const run = await activeRun(store, {
          status: IntegrationSyncRunStatus.PENDING,
        });

        const renewed = await grants.issue(
          grantInput(store, { expiresAt: days(25) }),
        );

        expect(renewed).toMatchObject({ renewed: true, id: issued.id });
        expect((await grantOf(store)).grantedAt).toEqual(before.grantedAt);
        const claimed = await claimNext(sync);
        expect(claimed?.run.id).toBe(run.id);
      },
      60_000,
    );

    ti(
      'grant novo de gestao nao encerra o run de Pedidos',
      async () => {
        const { grants, sync } = build();
        const [store] = stores;
        await grants.issue(grantInput(store));
        await new Promise((resolve) => setTimeout(resolve, 5));
        const run = await activeRun(store, {
          status: IntegrationSyncRunStatus.PENDING,
        });

        await grants.issue(grantInput(store, { module: 'REVIEW' }));

        const claimed = await claimNext(sync);
        expect(claimed?.run.id).toBe(run.id);
      },
      60_000,
    );

    ti(
      'run criado depois do grant novo nao e tocado',
      async () => {
        const { grants } = build();
        const [store] = stores;
        await replaceGrant(grants, store);
        const later = await activeRun(store, {
          status: IntegrationSyncRunStatus.PENDING,
          createdAt: new Date(Date.now() + 60_000),
        });

        await grants.issue(grantInput(store));

        await expect(
          prisma.integrationSyncRun.findFirstOrThrow({
            where: { id: later.id, tenantId },
            select: { status: true },
          }),
        ).resolves.toEqual({ status: 'PENDING' });
      },
      60_000,
    );
  });
});
