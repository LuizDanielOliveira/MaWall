import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { AdapterRegistryService } from './adapter-registry.service';
import { ChannelAvailabilityService } from './channel-availability.service';
import { IfoodAdapter } from './adapters/ifood.adapter';
import type { AdapterContext } from './contracts/integration-adapter';
import { drainProviderCommands } from './integration-sync.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';
import { ScriptedAdapter } from '../../test/provider-harness';

/**
 * INT-PROVIDER-MANIFEST-001 — "exatamente 1 efeito" medido ONDE ELE MORA.
 *
 * Por que este arquivo existe. A prova de replay desta capability vivia num
 * diario EM MEMORIA dentro do proprio spec: ela chamava `isCommandDue` (que
 * nao tem nenhum call site de producao), reimplementava o escoamento num laco
 * do teste e contava linhas de um `Map` declarado no teste. Ou seja, media o
 * duble. O caminho REAL e outro e mora em tres pecas do banco:
 *
 *  1. ENFILEIRAR e `ChannelAvailabilityService.propagate` — decide a virada,
 *     deriva a chave de idempotencia e grava por `upsert`;
 *  2. NAO DUPLICAR e o indice `@@unique([connectionId, idempotencyKey])` do
 *     `ProviderCommandJournal`, no Postgres;
 *  3. ESCOAR e `drainProviderCommands` — kill switch, reaper do claim orfao,
 *     eleicao por `where` e o claim CAS PENDING -> IN_FLIGHT.
 *
 * O que esta capability contribui e a PORTA: quem o escoamento chama e o
 * adapter que o `AdapterRegistryService` resolve pelo `provider` gravado na
 * conexao. Por isso o adapter aqui e o `ScriptedAdapter` — ele registra cada
 * chamada, e sem um fake que REGISTRA "exatamente um efeito" nao tem medida.
 *
 *  - REPLAY_IDEMPOTENCY: o mesmo "86" pedido 3x pelo caminho de producao cria
 *    UMA linha, e drenar 3x manda UM comando.
 *  - REAL_DATABASE: a segunda linha com a mesma identidade e recusada pelo
 *    indice unico do Postgres, nao por codigo nosso.
 *  - CONCURRENCY: dois escoamentos simultaneos sobre a MESMA linha PENDING
 *    produzem um unico envio — o claim CAS decide, nao a ordem de chegada.
 *
 * Fixture nao e homologacao: tudo aqui prova o contrato local.
 */

const MERCHANT_REF = 'MERCHANT-ID-PLACEHOLDER';
const PROVIDER_REF = 'PROVIDER-REF-PLACEHOLDER';
const FAKE_PROVIDER = 'harness-fake-pos';

describe('INT-PROVIDER-MANIFEST-001 — replay do comando pelo caminho de producao', () => {
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let productId: string;
  let fake: ScriptedAdapter;
  let registry: AdapterRegistryService;

  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  const context = (): AdapterContext => ({
    tenantId,
    branchId,
    connectionId,
    secretRef: null,
    config: { merchantId: MERCHANT_REF },
  });

  const scope = () => ({ tenantId, branchId });

  const pauseKey = () =>
    deriveCommandIdempotencyKey({
      connectionId,
      merchantRef: MERCHANT_REF,
      externalId: productId,
      type: ProviderCommandType.PAUSE_CATALOG_ITEM,
      attemptEpoch: 0,
    });

  /** O escoamento REAL, com o adapter resolvido pelo registro desta capability. */
  const drain = () =>
    drainProviderCommands(
      prisma,
      registry.get(FAKE_PROVIDER),
      context(),
      { id: connectionId, tenantId },
      new Date(),
    );

  const pause = () =>
    new ChannelAvailabilityService(prisma).propagate(
      prisma,
      scope(),
      [productId],
      false,
      { reason: 'ingrediente sem lastro', requestedBy: 'estoque-sem-lastro' },
    );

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
    prisma = fixture.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    productId = randomUUID();
    fake = new ScriptedAdapter({
      provider: FAKE_PROVIDER,
      supportedCommands: [
        ProviderCommandType.PAUSE_CATALOG_ITEM,
        ProviderCommandType.RESUME_CATALOG_ITEM,
      ],
      script: { command: [{ kind: 'SUCCESS', providerRef: PROVIDER_REF }] },
    });
    // O registro e a contribuicao desta capability: o escoamento nao instancia
    // adapter nenhum, ele recebe o que o registro resolveu pelo provider.
    registry = new AdapterRegistryService([new IfoodAdapter(), fake]);

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Provider command replay tenant',
        slug: `provider-command-replay-${randomUUID()}`,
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
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId: randomUUID(),
          tenantId,
          branchId,
          provider: FAKE_PROVIDER,
          adapterVersion: 1,
          displayName: 'Canal roteirizado',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: { merchantId: MERCHANT_REF },
        },
      });
      // Sem linha na matriz o kill switch NEGA COMMAND_PROVIDER (default
      // restritivo) e o escoamento nao manda nada — o que tornaria "1 efeito"
      // verdadeiro por omissao.
      await prisma.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: IntegrationEntityType.ORDER,
          authorityMode: IntegrationAuthorityMode.ASSISTED_WRITE,
          reason: 'Fixture: escrita no provedor liberada para o teste',
        },
      });
      // O vinculo tem gatilho de escopo no banco: o alvo local precisa existir
      // no mesmo tenant/filial. Produto de mentira nao passa.
      await prisma.product.create({
        data: {
          id: productId,
          tenantId,
          branchId,
          name: 'Prato roteirizado',
          priceCents: 1990,
        },
      });
      // Publicado por nos: o vinculo carrega o NOSSO id de produto como
      // `externalId`, que e a condicao que o servico exige para enfileirar.
      await prisma.integrationMapping.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: productId,
          localEntityType: 'Product',
          localEntityId: productId,
        },
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'REPLAY_IDEMPOTENCY: o mesmo 86 pedido 3x enfileira UMA linha, e drenar 3x pelo escoamento de producao manda UM comando',
    async () => {
      const first = await pause();
      const second = await pause();
      const third = await pause();

      expect(first.enqueued).toBe(1);
      expect(first.outcomes[0]?.decision).toBe('ENQUEUED');
      // A repeticao nao e engolida por acaso: o servico DECIDE que o parceiro ja
      // esta no estado pedido e diz por que.
      expect([second.enqueued, third.enqueued]).toEqual([0, 0]);
      expect(second.outcomes[0]?.decision).toBe('ALREADY_IN_STATE');
      expect(third.outcomes[0]?.decision).toBe('ALREADY_IN_STATE');

      const rows = await prisma.providerCommandJournal.findMany({
        where: { tenantId, connectionId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: ProviderCommandType.PAUSE_CATALOG_ITEM,
        status: ProviderCommandStatus.PENDING,
        externalId: productId,
        merchantRef: MERCHANT_REF,
        idempotencyKey: pauseKey(),
        attempts: 0,
        providerRef: null,
      });

      await drain();
      await drain();
      await drain();

      // A medida de "exatamente 1 efeito": o que o adapter REGISTROU.
      expect(fake.callsOf('command')).toEqual([
        {
          kind: 'command',
          type: 'PAUSE_CATALOG_ITEM',
          externalId: productId,
          idempotencyKey: pauseKey(),
        },
      ]);

      const settled = await prisma.providerCommandJournal.findFirst({
        where: { tenantId, connectionId },
      });
      expect(settled).toMatchObject({
        status: ProviderCommandStatus.SUCCEEDED,
        attempts: 1,
        providerRef: PROVIDER_REF,
        nextAttemptAt: null,
        lastError: null,
      });
    },
    30_000,
  );

  ti(
    'REAL_DATABASE: a segunda linha com a mesma identidade e recusada pelo indice unico do banco, nao por codigo nosso',
    async () => {
      await pause();
      const key = pauseKey();

      const duplicate = await prisma.providerCommandJournal
        .create({
          data: {
            tenantId,
            branchId,
            connectionId,
            merchantRef: MERCHANT_REF,
            externalId: productId,
            type: ProviderCommandType.PAUSE_CATALOG_ITEM,
            idempotencyKey: key,
          },
        })
        .then(
          () => null,
          (error: unknown) => error,
        );

      expect(duplicate).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      // P2002 = violacao de unicidade. E o banco recusando, e nao uma checagem
      // nossa que uma corrida poderia atravessar entre o SELECT e o INSERT.
      expect((duplicate as Prisma.PrismaClientKnownRequestError).code).toBe(
        'P2002',
      );
      expect(
        await prisma.providerCommandJournal.count({
          where: { tenantId, connectionId, idempotencyKey: key },
        }),
      ).toBe(1);
    },
    30_000,
  );

  ti(
    'CONCURRENCY: dois escoamentos simultaneos sobre a MESMA linha PENDING produzem um unico envio',
    async () => {
      await pause();

      await Promise.all([drain(), drain()]);

      expect(fake.callsOf('command')).toHaveLength(1);
      expect(
        await prisma.providerCommandJournal.count({
          where: {
            tenantId,
            connectionId,
            status: ProviderCommandStatus.SUCCEEDED,
            attempts: 1,
          },
        }),
      ).toBe(1);
    },
    30_000,
  );

  ti(
    'CONTRACT: o provider gravado na conexao resolve pelo registro; um provider que ninguem registrou nao vira envio',
    async () => {
      const connection = await prisma.integrationConnection.findFirstOrThrow({
        where: { id: connectionId, tenantId },
        select: { provider: true },
      });
      expect(registry.get(connection.provider)).toBe(fake);

      await prisma.integrationConnection.update({
        where: { id: connectionId, tenantId },
        data: { provider: 'provider-fantasma' },
      });
      const orphan = await prisma.integrationConnection.findFirstOrThrow({
        where: { id: connectionId, tenantId },
        select: { provider: true },
      });
      expect(() => registry.get(orphan.provider)).toThrow(
        /Provider nao suportado/,
      );
      expect(fake.callsOf('command')).toHaveLength(0);
    },
    30_000,
  );
});

function configService(connectionString: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
