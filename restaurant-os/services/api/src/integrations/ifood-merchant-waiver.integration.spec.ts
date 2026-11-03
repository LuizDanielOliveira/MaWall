import { randomUUID } from 'node:crypto';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  IntegrationMode,
  IntegrationSyncRunStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { AdapterRegistryService } from './adapter-registry.service';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import type { AdapterContext } from './contracts/integration-adapter';
import { ifoodCredentialFingerprint } from './ifood-production-policy';
import { InMemoryIfoodOrderReadStore } from './ifood-order-read-ledger';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationSyncService } from './integration-sync.service';
import {
  ScriptedSecretResolver,
  ScriptedTransport,
  goldenJson,
  type ScriptEntry,
} from '../../test/provider-harness';

/**
 * O iFood SO COM ORDER E EVENTS, contra o Postgres real (26/09/2026).
 *
 * O app de producao aprovado nao tem o modulo Merchant. O caminho inteiro
 * que este spec prova, sobre as pecas de producao (servico de conexoes,
 * servico de grants, adapter, scheduler e sync) e o banco descartavel:
 *
 *   1. Verificar acesso: token OK, `GET /merchants` 403 → 502 com
 *      IFOOD_MERCHANT_MODULE_REFUSED; a conexao fica DRAFT com o code e a
 *      sonda gravada fora do `lastErrorCode`;
 *   2. grant SEM dispensa nesse estado → 400 IFOOD_MERCHANT_WAIVER_REQUIRED;
 *   3. grant COM dispensa → ACTIVE, `lastErrorCode` limpo, dispensa no grant
 *      e na trilha de auditoria; renovar sem dispensa nova mantem a que ha;
 *   4. polling 204 → run SUCCEEDED e `merchantAuthorizationConfirmedAt`
 *      gravado UMA vez (a segunda leitura nao o move);
 *   5. polling 403 → run FAILED e a conexao DEGRADED com
 *      IFOOD_MERCHANT_NOT_AUTHORIZED, sem apagar a confirmacao anterior;
 *      renovar o grant nesse estado nao a reativa (a proxima leitura boa
 *      do polling e que reativa);
 *   6. (segundo caso) a linha LEGADA viva, nunca sondada: a primeira recusa
 *      por modulo a degrada e o grant SEM dispensa e recusado — com a
 *      dispensa, ativa como no rascunho.
 *
 * DUBLES, ditos por inteiro: o fio (`ScriptedTransport`), o resolvedor de
 * segredo (`ScriptedSecretResolver`: nada e selado), entitlements (sempre
 * habilitados), escopo do segredo (`isScopedFor` sempre verdadeiro) e o
 * realtime. Apenas a eleicao global de conexoes do sweep e restrita a esta
 * fixture; `drainConnectionNow` continua real. A frota cross-tenant nao e
 * objeto desta prova e o banco e compartilhado com outras suites.
 * O servico de grants roda como em producao (NODE_ENV) porque
 * `issue()` so existe la; o de conexoes e o sync rodam em `test`, entao o
 * grant NAO e exigido no polling — o que este spec prova e a confirmacao e
 * a degradacao, nao a politica de producao (ifood-production-policy.spec).
 */
describe('iFood so com Order e Events: dispensa da sonda e confirmacao pela leitura (banco real)', () => {
  const CREDENTIALS = {
    clientId: 'IFOOD-CLIENT-ID-PLACEHOLDER',
    clientSecret: 'IFOOD-CLIENT-SECRET-PLACEHOLDER',
  };
  const SECRET_REF = 'secret://ifood/waiver-placeholder';
  const GRANT_KEY = Buffer.alloc(32, 9).toString('base64');
  const EXECUTION_REVISION = 2;
  const WAIVER_REASON =
    'O app aprovado so tem Order e Events; a loja foi conferida pelo dono.';

  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let publicId: string;
  let userId: string;
  // Uma loja por teste: a conexao viva reserva o merchantId no banco
  // descartavel (INTEGRATION_MERCHANT_CLAIMED) e os testes compartilham o banco.
  let MERCHANT_REF: string;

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
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    // O banco descartavel e compartilhado pela suite: uma conexao viva
    // deixada aqui entraria no `drainDueConnections()` global de outro spec
    // (ifood-polling-pilot). Pausar e o que o dono faria ao encerrar.
    await tenantFixture.runInTenant(() =>
      prisma.integrationConnection.updateMany({
        where: { id: connectionId, tenantId },
        data: { status: IntegrationConnectionStatus.PAUSED },
      }),
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    publicId = randomUUID();
    userId = randomUUID();
    MERCHANT_REF = `merchant-placeholder-${randomUUID()}`;
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Loja so com Order e Events',
        slug: `ifood-waiver-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          email: `dono-${randomUUID()}@test.local`,
          name: 'Dono',
          passwordHash: 'x',
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId,
          tenantId,
          branchId,
          provider: 'ifood',
          adapterVersion: 1,
          displayName: 'Loja do dono',
          mode: IntegrationMode.READ_ONLY,
          status: IntegrationConnectionStatus.DRAFT,
          executionRevision: EXECUTION_REVISION,
          externalAccountRef: MERCHANT_REF,
          secretRef: SECRET_REF,
          config: { merchantId: MERCHANT_REF },
        },
      });
    });
  });

  /**
   * O roteiro do fio. `GET /merchants` sempre 403 (o modulo nao existe para
   * o app). O polling responde na ordem dada e a ultima entrada repete.
   */
  function build(polling: ScriptEntry[]) {
    const transport = new ScriptedTransport({
      '/oauth/token': [
        { status: 200, body: goldenJson('ifood', 'token-ok.json') },
      ],
      '/merchant/v1.0/merchants': [
        { status: 403, body: { message: 'Forbidden: module not enabled' } },
      ],
      'events:polling': polling,
    });
    const secrets = new ScriptedSecretResolver(JSON.stringify(CREDENTIALS));
    const adapter = new IfoodAdapter(
      secrets,
      transport,
      undefined,
      undefined,
      new InMemoryIfoodOrderReadStore(),
    );
    const registry = new AdapterRegistryService([adapter]);
    const audit = new AuditLogService(prisma);
    const entitlement = { enabled: true, limit: null };
    const entitlements = {
      resolveWithin: jest.fn(() => Promise.resolve(entitlement)),
      resolveMany: jest
        .fn()
        .mockResolvedValue([
          { capability: 'integrations.connections.max', enabled: true },
        ]),
    };
    const grants = new IfoodProductionGrantsService(
      prisma,
      configService('unused', 'production', GRANT_KEY),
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
      configService('unused', 'test'),
      grants,
    );
    const sync = new IntegrationSyncService(
      prisma,
      connections,
      registry,
      entitlements as never,
      { emitToBranch: jest.fn() } as never,
    );
    const scope = { tenantId, connectionId };
    const scopedDrain = jest.spyOn(sync, 'drainConnectionNow');
    const scopedSweep = jest
      .spyOn(sync, 'drainDueConnections')
      .mockImplementation(async (nowValue = new Date()) => {
        const drained = await sync.drainConnectionNow(
          scope.connectionId,
          scope.tenantId,
          nowValue,
        );
        return { drained: drained ? 1 : 0, connections: 1 };
      });
    return {
      transport,
      connections,
      grants,
      sync,
      scope,
      scopedDrain,
      scopedSweep,
    };
  }

  function scheduler<T>(callback: () => Promise<T>) {
    return fixture.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        subject: 'integration.sync',
        reason: 'Executar o scheduler global de sincronizacao no piloto',
      },
      callback,
    );
  }

  async function poll(pilot: ReturnType<typeof build>) {
    const { sync } = pilot;
    const pending = await sync.start({
      tenantId,
      branchId,
      publicId,
      stream: 'orders',
      trigger: 'piloto-waiver',
    });
    // O piso de 30 s entre pollings tem prova propria
    // (integration-sync.service.spec); aqui a leitura e adiantada a mao.
    await prisma.integrationSyncRun.update({
      where: { id: pending.id },
      data: { availableAt: new Date() },
    });
    const [run] = await scheduler(() => sync.processPending(1));
    expect(pilot.scopedSweep).toHaveBeenCalled();
    expect(pilot.scopedDrain).toHaveBeenCalledTimes(
      pilot.scopedSweep.mock.calls.length,
    );
    for (const call of pilot.scopedDrain.mock.calls) {
      expect(call).toEqual([
        pilot.scope.connectionId,
        pilot.scope.tenantId,
        expect.any(Date),
      ]);
    }
    await expect(pilot.scopedSweep.mock.results[0].value).resolves.toEqual({
      drained: 1,
      connections: 1,
    });
    expect(run.id).toBe(pending.id);
    return run;
  }

  function row() {
    return prisma.integrationConnection.findUniqueOrThrow({
      where: { id: connectionId },
      select: {
        status: true,
        lastErrorCode: true,
        executionRevision: true,
        ifoodMerchantProbe: true,
        ifoodMerchantProbeAt: true,
        merchantAuthorizationConfirmedAt: true,
      },
    });
  }

  function managementGrants() {
    const baseConfig = configService('unused', 'production', GRANT_KEY);
    return new IfoodProductionGrantsService(
      prisma,
      {
        get: <T>(key: string, fallback?: T) =>
          key === 'IFOOD_MANAGEMENT_ENABLED' ||
          key === 'INTEGRATION_SYNC_ENABLED'
            ? ('true' as T)
            : key === 'IFOOD_ORDERS_ENABLED'
              ? ('false' as T)
              : baseConfig.get<T>(key, fallback as T),
      } as ConfigService,
      new ScriptedSecretResolver(JSON.stringify(CREDENTIALS)) as never,
      new AuditLogService(prisma),
    );
  }

  async function ownedSource() {
    return prisma.integrationConnection.update({
      where: { id: connectionId, tenantId },
      data: {
        status: IntegrationConnectionStatus.ACTIVE,
        ifoodMerchantProbe: 'OWNED',
        ifoodMerchantProbeAt: new Date(),
      },
    });
  }

  function managementContext(): AdapterContext {
    return {
      tenantId,
      branchId,
      connectionId,
      executionRevision: EXECUTION_REVISION,
      adapterVersion: 1,
      secretRef: SECRET_REF,
      config: { merchantId: MERCHANT_REF },
      ifoodProductionExecution: true,
    };
  }

  ti(
    'grants por modulo renovam e revogam isoladamente sem ampliar Orders',
    async () => {
      const source = await ownedSource();
      const grants = managementGrants();
      const orders = await grants.issue(grantInput());
      const [firstReview, secondReview] = await Promise.all([
        grants.issue({ ...grantInput(), module: 'REVIEW' }),
        grants.issue({ ...grantInput(), module: 'REVIEW' }),
      ]);
      expect(firstReview.id).toBe(secondReview.id);
      expect([firstReview.renewed, secondReview.renewed].sort()).toEqual([
        false,
        true,
      ]);
      const catalog = await grants.issue({
        ...grantInput(),
        module: 'CATALOG',
      });
      const merchant = await grants.issue({
        ...grantInput(),
        module: 'MERCHANT',
      });
      expect(
        await prisma.integrationProductionGrant.count({
          where: { tenantId, branchId, connectionId, revokedAt: null },
        }),
      ).toBe(4);

      await grants.revoke({
        tenantId,
        branchId,
        grantId: firstReview.id,
        actorId: userId,
        reason: 'Revogar somente o modulo de avaliacoes deste teste.',
      });
      expect(await grants.hasGrant(source, undefined, 'REVIEW')).toBe(false);
      for (const module of ['ORDERS', 'CATALOG', 'MERCHANT'] as const)
        expect(await grants.hasGrant(source, undefined, module)).toBe(true);
      for (const id of [orders.id, catalog.id, merchant.id]) {
        expect(
          await prisma.integrationProductionGrant.findFirst({
            where: { tenantId, branchId, id },
          }),
        ).toMatchObject({ revokedAt: null });
      }
      expect(
        await prisma.auditLog.findFirst({
          where: {
            tenantId,
            entityId: firstReview.id,
            action: 'ifood.production.revoked',
          },
        }),
      ).toMatchObject({ metadata: { module: 'REVIEW', connectionId } });
      expect(await row()).toMatchObject({
        executionRevision: EXECUTION_REVISION,
        status: 'ACTIVE',
      });
    },
  );

  ti(
    'transporte relê grant, expiração, filial e revisão com token já disponível',
    async () => {
      const source = await ownedSource();
      const grants = managementGrants();
      const review = await grants.issue({ ...grantInput(), module: 'REVIEW' });
      // The legacy worker does not filter `module`; its original HMAC still
      // must not find this management grant on the upgraded schema.
      expect(
        await prisma.integrationProductionGrant.findFirst({
          where: {
            tenantId,
            branchId,
            connectionId,
            provider: 'ifood',
            clientId: CREDENTIALS.clientId,
            merchantId: MERCHANT_REF,
            adapterVersion: 1,
            executionRevision: EXECUTION_REVISION,
            credentialFingerprint: ifoodCredentialFingerprint(
              CREDENTIALS,
              GRANT_KEY,
            ),
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        }),
      ).toBeNull();
      const request = {
        method: 'GET' as const,
        url: `https://merchant-api.ifood.com.br/review/v2.0/merchants/${MERCHANT_REF}/reviews`,
      };
      const context = managementContext();
      const authentication = {
        method: 'POST' as const,
        url: 'https://merchant-api.ifood.com.br/authentication/v1.0/oauth/token',
      };
      await expect(
        grants.assertRequest(context, CREDENTIALS, authentication),
      ).resolves.toBeUndefined();
      await expect(
        grants.assertRequest(context, CREDENTIALS, request),
      ).resolves.toBeUndefined();
      for (const stale of [
        { ...context, branchId: randomUUID() },
        { ...context, executionRevision: EXECUTION_REVISION + 1 },
      ])
        await expect(
          grants.assertRequest(stale, CREDENTIALS, request),
        ).rejects.toThrow('IFOOD_PRODUCTION_SOURCE_CHANGED');
      // TenantContext rejects a forged tenant before the grant lookup.
      await expect(
        grants.assertRequest(
          { ...context, tenantId: randomUUID() },
          CREDENTIALS,
          request,
        ),
      ).rejects.toThrow();
      await expect(
        grants.assertRequest(context, CREDENTIALS, {
          method: 'GET',
          url: `https://merchant-api.ifood.com.br/catalog/v2.0/merchants/${MERCHANT_REF}/catalogs`,
        }),
      ).rejects.toThrow('IFOOD_PRODUCTION_GRANT_REQUIRED');
      await expect(
        grants.assertRequest(context, CREDENTIALS, {
          method: 'GET',
          url: 'https://merchant-api.ifood.com.br/events/v1.0/events:polling',
          headers: { 'x-polling-merchants': MERCHANT_REF },
        }),
      ).rejects.toThrow('IFOOD_PRODUCTION_DISABLED');

      await prisma.integrationProductionGrant.update({
        where: { tenantId, branchId, id: review.id },
        data: {
          grantedAt: new Date(Date.now() - 2_000),
          expiresAt: new Date(Date.now() - 1_000),
        },
      });
      expect(await grants.hasGrant(source, undefined, 'REVIEW')).toBe(false);
      await expect(
        grants.assertRequest(context, CREDENTIALS, request),
      ).rejects.toThrow('IFOOD_PRODUCTION_GRANT_REQUIRED');
      const renewed = await grants.issue({ ...grantInput(), module: 'REVIEW' });
      await expect(
        grants.assertRequest(context, CREDENTIALS, request),
      ).resolves.toBeUndefined();
      await grants.revoke({
        tenantId,
        branchId,
        grantId: renewed.id,
        actorId: userId,
        reason: 'Revogar a autorizacao e impedir reutilizacao do token.',
      });
      await expect(
        grants.assertRequest(context, CREDENTIALS, authentication),
      ).rejects.toThrow('IFOOD_PRODUCTION_GRANT_REQUIRED');
      await expect(
        grants.assertRequest(context, CREDENTIALS, request),
      ).rejects.toThrow('IFOOD_PRODUCTION_GRANT_REQUIRED');
    },
  );

  function grantInput(extra: Record<string, unknown> = {}) {
    return {
      tenantId,
      branchId,
      publicId,
      actorId: userId,
      expectedExecutionRevision: EXECUTION_REVISION,
      clientId: CREDENTIALS.clientId,
      merchantId: MERCHANT_REF,
      expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
      applicationApprovalEvidence:
        'E-mail "Homologacao aprovada" do iFood, 22/09/2026.',
      merchantAuthorizationEvidence:
        'Loja autorizou o app no Portal do Parceiro, 26/09/2026.',
      reason: 'Piloto de pedidos so com Order e Events.',
      ...extra,
    };
  }

  ti(
    'MODULE_REFUSED mantem DRAFT; grant exige a dispensa; com ela a conexao ativa; o 204 confirma uma vez; o 403 degrada com NOT_AUTHORIZED',
    async () => {
      const pilot = build([{ status: 204 }, { status: 204 }, { status: 403 }]);

      // ===== 1. Verificar acesso: recusa POR MODULO, conexao fica DRAFT =====
      let refusal: unknown;
      try {
        await pilot.connections.test(tenantId, branchId, publicId);
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(BadGatewayException);
      expect((refusal as BadGatewayException).getResponse()).toMatchObject({
        code: 'IFOOD_MERCHANT_MODULE_REFUSED',
        retryable: false,
      });
      const drafted = await row();
      expect(drafted).toMatchObject({
        status: IntegrationConnectionStatus.DRAFT,
        lastErrorCode: 'IFOOD_MERCHANT_MODULE_REFUSED',
        ifoodMerchantProbe: 'MODULE_REFUSED',
        executionRevision: EXECUTION_REVISION,
        merchantAuthorizationConfirmedAt: null,
      });
      expect(drafted.ifoodMerchantProbeAt).toBeInstanceOf(Date);
      // O fio: token e a lista de merchants; nenhum polling no diagnostico.
      expect(pilot.transport.callsTo('/oauth/token')).toHaveLength(1);
      expect(pilot.transport.callsTo('/merchant/v1.0/merchants')).toHaveLength(
        1,
      );
      expect(pilot.transport.callsTo('events:polling')).toHaveLength(0);

      // ===== 2. Grant SEM a dispensa nesse estado: recusado, nada muda =====
      let required: unknown;
      try {
        await pilot.grants.issue(grantInput());
      } catch (error) {
        required = error;
      }
      expect(required).toBeInstanceOf(BadRequestException);
      expect((required as BadRequestException).getResponse()).toMatchObject({
        code: 'IFOOD_MERCHANT_WAIVER_REQUIRED',
      });
      await expect(
        prisma.integrationProductionGrant.count({ where: { connectionId } }),
      ).resolves.toBe(0);
      expect((await row()).status).toBe(IntegrationConnectionStatus.DRAFT);

      // ===== 3. Grant COM a dispensa: ACTIVE, dispensa gravada e auditada =====
      const issued = await pilot.grants.issue(
        grantInput({ merchantProbeWaiver: { reason: WAIVER_REASON } }),
      );
      expect(issued).toMatchObject({
        renewed: false,
        executionRevision: EXECUTION_REVISION,
        merchantProbeWaiver: { reason: WAIVER_REASON },
      });
      const grant = await prisma.integrationProductionGrant.findFirstOrThrow({
        where: { tenantId, branchId, connectionId, revokedAt: null },
      });
      expect(grant).toMatchObject({
        id: issued.id,
        merchantId: MERCHANT_REF,
        executionRevision: EXECUTION_REVISION,
        merchantProbeWaiverReason: WAIVER_REASON,
      });
      expect(grant.merchantProbeWaiverAt).toBeInstanceOf(Date);
      expect(await row()).toMatchObject({
        status: IntegrationConnectionStatus.ACTIVE,
        lastErrorCode: null,
        ifoodMerchantProbe: 'MODULE_REFUSED',
        merchantAuthorizationConfirmedAt: null,
      });
      const trail = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          action: 'ifood.production.granted',
          entityId: issued.id,
        },
      });
      expect(trail.metadata).toMatchObject({
        merchantId: MERCHANT_REF,
        merchantProbeWaiver: { reason: WAIVER_REASON },
      });
      const overview = await pilot.grants.overview(tenantId);
      expect(overview.connections).toEqual([
        expect.objectContaining({
          publicId,
          status: 'ACTIVE',
          merchantProbe: 'MODULE_REFUSED',
          merchantAuthorizationConfirmedAt: null,
        }),
      ]);
      expect(overview.connections[0].grant?.merchantProbeWaiver).toMatchObject({
        reason: WAIVER_REASON,
      });

      // Renovar o grant (a cada 30 dias) sem dispensa nova: a conexao esta
      // viva, a dispensa existente continua e nada volta para DRAFT.
      const renewed = await pilot.grants.issue(grantInput());
      expect(renewed).toMatchObject({
        renewed: true,
        id: issued.id,
        merchantProbeWaiver: { reason: WAIVER_REASON },
      });
      expect((await row()).status).toBe(IntegrationConnectionStatus.ACTIVE);

      // ===== 4. Primeira leitura (204): a autorizacao fica confirmada, uma vez =====
      const first = await poll(pilot);
      expect(first).toMatchObject({
        status: IntegrationSyncRunStatus.SUCCEEDED,
        received: 0,
      });
      const confirmed = await row();
      expect(confirmed.status).toBe(IntegrationConnectionStatus.ACTIVE);
      expect(confirmed.merchantAuthorizationConfirmedAt).toBeInstanceOf(Date);
      expect(
        pilot.transport.callsTo('events:polling')[0].headers,
      ).toMatchObject({ 'x-polling-merchants': MERCHANT_REF });
      // A listagem da tela le o mesmo instante, com o nome do contrato.
      const [listed] = await pilot.connections.list(tenantId, branchId);
      expect(listed).toMatchObject({
        merchantProbe: 'MODULE_REFUSED',
        merchantAuthorizationConfirmedAt:
          confirmed.merchantAuthorizationConfirmedAt,
      });

      const second = await poll(pilot);
      expect(second.status).toBe(IntegrationSyncRunStatus.SUCCEEDED);
      expect((await row()).merchantAuthorizationConfirmedAt?.getTime()).toBe(
        confirmed.merchantAuthorizationConfirmedAt?.getTime(),
      );

      // ===== 5. 403 no polling: a loja nao autorizou o app → DEGRADED =====
      const third = await poll(pilot);
      expect(third).toMatchObject({
        status: IntegrationSyncRunStatus.FAILED,
        errorCode: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
      });
      expect(await row()).toMatchObject({
        status: IntegrationConnectionStatus.DEGRADED,
        lastErrorCode: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
        merchantAuthorizationConfirmedAt:
          confirmed.merchantAuthorizationConfirmedAt,
      });
      expect(pilot.transport.callsTo('events:polling')).toHaveLength(3);

      // Renovar o grant com a loja ainda sem autorizar NAO e sinal novo do
      // parceiro: a dispensa continua, a conexao fica DEGRADED e so a
      // proxima leitura boa do polling a reativa.
      const renewedDegraded = await pilot.grants.issue(grantInput());
      expect(renewedDegraded).toMatchObject({
        renewed: true,
        id: issued.id,
        merchantProbeWaiver: { reason: WAIVER_REASON },
      });
      expect(await row()).toMatchObject({
        status: IntegrationConnectionStatus.DEGRADED,
        lastErrorCode: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
      });
    },
  );

  ti(
    'marca da conexao: uma loja viva por marca, e editar o nome nao apaga a marca',
    async () => {
      const { connections } = build([{ status: 204 }]);
      const brandOf = async (id: string) =>
        (
          await prisma.integrationConnection.findUniqueOrThrow({
            where: { id },
            select: { brandId: true },
          })
        ).brandId;
      const pizza = await prisma.brand.create({
        data: { tenantId, branchId, name: 'Pizza da Vila' },
      });
      const burger = await prisma.brand.create({
        data: { tenantId, branchId, name: 'Burger Bom' },
      });
      const segunda = await prisma.integrationConnection.create({
        data: {
          tenantId,
          branchId,
          brandId: burger.id,
          provider: 'ifood',
          adapterVersion: 1,
          displayName: 'Loja do burger',
          mode: IntegrationMode.READ_ONLY,
          status: IntegrationConnectionStatus.DRAFT,
          executionRevision: EXECUTION_REVISION,
        },
        select: { id: true, publicId: true },
      });

      await connections.update(tenantId, branchId, publicId, {
        brandId: pizza.id,
      });
      expect(await brandOf(connectionId)).toBe(pizza.id);

      // Mandar so o nome deixa a marca como esta.
      await connections.update(tenantId, branchId, publicId, {
        displayName: 'Loja da pizza',
      });
      expect(await brandOf(connectionId)).toBe(pizza.id);

      // A marca da outra loja esta ocupada: recusa e nada muda.
      await expect(
        connections.update(tenantId, branchId, segunda.publicId, {
          brandId: pizza.id,
        }),
      ).rejects.toMatchObject({
        response: { code: 'INTEGRATION_BRAND_ALREADY_CONNECTED' },
      });
      expect(await brandOf(segunda.id)).toBe(burger.id);

      // Soltar a marca libera a outra loja para ocupa-la.
      await connections.update(tenantId, branchId, publicId, { brandId: null });
      expect(await brandOf(connectionId)).toBeNull();
      await connections.update(tenantId, branchId, segunda.publicId, {
        brandId: pizza.id,
      });
      expect(await brandOf(segunda.id)).toBe(pizza.id);
    },
  );

  ti(
    'linha legada viva (sonda nula): a primeira recusa por modulo degrada e o grant sem dispensa e recusado; com a dispensa, ativa',
    async () => {
      const pilot = build([{ status: 204 }]);
      // Conexao viva de antes da coluna da sonda (a migration a cria nula).
      await prisma.integrationConnection.update({
        where: { id: connectionId },
        data: { status: IntegrationConnectionStatus.ACTIVE },
      });
      expect(await row()).toMatchObject({
        status: IntegrationConnectionStatus.ACTIVE,
        ifoodMerchantProbe: null,
      });

      // A rota do grant repete o diagnostico: primeira recusa por modulo
      // numa conexao viva segue a regra geral (DEGRADED) e grava a sonda.
      await expect(
        pilot.connections.test(tenantId, branchId, publicId),
      ).rejects.toMatchObject({
        response: { code: 'IFOOD_MERCHANT_MODULE_REFUSED' },
      });
      expect(await row()).toMatchObject({
        status: IntegrationConnectionStatus.DEGRADED,
        lastErrorCode: 'IFOOD_MERCHANT_MODULE_REFUSED',
        ifoodMerchantProbe: 'MODULE_REFUSED',
      });

      // Sem dispensa: recusado, nenhum grant, a conexao nao volta a ACTIVE.
      let required: unknown;
      try {
        await pilot.grants.issue(grantInput());
      } catch (error) {
        required = error;
      }
      expect(required).toBeInstanceOf(BadRequestException);
      expect((required as BadRequestException).getResponse()).toMatchObject({
        code: 'IFOOD_MERCHANT_WAIVER_REQUIRED',
      });
      await expect(
        prisma.integrationProductionGrant.count({ where: { connectionId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'ifood.production.granted' },
        }),
      ).resolves.toBe(0);
      expect((await row()).status).toBe(IntegrationConnectionStatus.DEGRADED);

      // Com a dispensa: o mesmo que no rascunho.
      const issued = await pilot.grants.issue(
        grantInput({ merchantProbeWaiver: { reason: WAIVER_REASON } }),
      );
      expect(issued).toMatchObject({
        renewed: false,
        merchantProbeWaiver: { reason: WAIVER_REASON },
      });
      expect(await row()).toMatchObject({
        status: IntegrationConnectionStatus.ACTIVE,
        lastErrorCode: null,
        ifoodMerchantProbe: 'MODULE_REFUSED',
        merchantAuthorizationConfirmedAt: null,
      });
      const trail = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          action: 'ifood.production.granted',
          entityId: issued.id,
        },
      });
      expect(trail.metadata).toMatchObject({
        merchantProbeWaiver: { reason: WAIVER_REASON },
      });

      // E a linha legada tambem e confirmada pela primeira leitura.
      const run = await poll(pilot);
      expect(run.status).toBe(IntegrationSyncRunStatus.SUCCEEDED);
      expect((await row()).merchantAuthorizationConfirmedAt).toBeInstanceOf(
        Date,
      );
    },
  );

  ti(
    'sem dispensa no grant, a primeira leitura NAO grava a confirmacao (a posse veio da lista)',
    async () => {
      const pilot = build([{ status: 204 }]);
      // A conexao provou a posse por outro caminho: sonda OWNED e ACTIVE.
      await prisma.integrationConnection.update({
        where: { id: connectionId },
        data: {
          status: IntegrationConnectionStatus.ACTIVE,
          ifoodMerchantProbe: 'OWNED',
          ifoodMerchantProbeAt: new Date(),
        },
      });
      await pilot.grants.issue(grantInput());
      const run = await poll(pilot);
      expect(run.status).toBe(IntegrationSyncRunStatus.SUCCEEDED);
      expect(await row()).toMatchObject({
        status: IntegrationConnectionStatus.ACTIVE,
        merchantAuthorizationConfirmedAt: null,
      });
    },
  );
});

function configService(
  connectionString: string,
  nodeEnv: 'test' | 'production',
  grantKey = '',
): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return nodeEnv as T;
      if (key === 'IFOOD_PRODUCTION_GRANT_KEY') return grantKey as T;
      return fallback as T;
    },
  } as ConfigService;
}
