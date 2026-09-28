import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { DeliveryStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  runLegacyRunsCli,
  type LegacyRunsDryRunReport,
} from './legacy-runs-inventory.cli';
import { DeliveryLegacyRunsInventory } from './legacy-runs-inventory';
import { DeliveryLegacyRunsMaterializer } from './legacy-runs-materialize';

jest.setTimeout(60_000);

const HORA = 60 * 60_000;

/**
 * O INVENTARIO DO LEGADO DA CORRIDA (Entregas V3, 5.0) CONTRA O POSTGRES.
 *
 * Duas filiais de um tenant com todos os casos que o adaptador legado encontra
 * — grupo aberto (na rua, entregue sem retorno, retornado sem acerto), grupo
 * fechado (acertado, cancelado), grupo AMBIGUO (a mesma saida com e sem
 * `runId`, aberto e fechado), corrida persistida pura, parada sem entregador
 * e parada sem saida — mais um SEGUNDO tenant com legado aberto. O que se
 * prova: as contagens sao EXATAS por filial e no total, o outro tenant nao
 * entra, o relatorio nao carrega dado pessoal, o CLI roda dentro do escopo do
 * tenant pedido e NADA e escrito.
 */
describe('delivery:legacy-runs --dry-run (integracao, Entregas V3 5.0)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };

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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await harness.createTenant(prisma, {
        data: {
          id,
          name: 'Inventario do legado',
          slug: `legacy-runs-${randomUUID()}`,
        },
      });
    }
  });

  afterEach(async () => {
    for (const id of [tenantId, otherTenantId]) {
      await harness.runInTenant(id, async () => {
        await prisma.deliveryOrder.deleteMany({ where: { tenantId: id } });
        // O plano da corrida (Entregas V3 5.2) restringe a exclusao da corrida.
        await prisma.deliveryRunPlanRevision.deleteMany({
          where: { tenantId: id },
        });
        await prisma.deliveryRun.deleteMany({ where: { tenantId: id } });
        await prisma.courier.deleteMany({ where: { tenantId: id } });
        await prisma.tenant.deleteMany({ where: { id } });
      });
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('conta exato por filial e no total, so do tenant pedido, sem PII, dentro do escopo do tenant e sem escrever nada', async () => {
    const agora = Date.now();
    const t = (horasAtras: number) => new Date(agora - horasAtras * HORA);
    const seed = await tenantFixture.runInTenant(async () => {
      const b1 = await seedBranch(prisma, tenantId, 'Filial Um');
      const b2 = await seedBranch(prisma, tenantId, 'Filial Dois');
      const [k1, k2] = [
        await addCourier(prisma, tenantId, b1),
        await addCourier(prisma, tenantId, b1),
      ];
      const k3 = await addCourier(prisma, tenantId, b2);
      const legacy = (
        branchId: string,
        courierId: string | null,
        dispatchedAt: Date | null,
        status: DeliveryStatus,
        extra: Partial<StopExtra> = {},
      ) =>
        seedStop(prisma, tenantId, branchId, {
          courierId,
          dispatchedAt,
          status,
          ...extra,
        });
      const feito = { returnedAt: t(0.5), settledAt: t(0.5) };

      // G1 (k1, 2h): na rua + entregue sem retorno -> ABERTO, 2 paradas.
      await legacy(b1, k1, t(2), 'DISPATCHED');
      await legacy(b1, k1, t(2), 'DELIVERED', { settledAt: t(1) });
      // G2 (k2, 5h): retornada sem acerto (aberta) + acertada (fechada).
      await legacy(b1, k2, t(5), 'DELIVERED', { returnedAt: t(4) });
      await legacy(b1, k2, t(5), 'DELIVERED', feito);
      // G3 (k1, 30h): acertada + cancelada na rua -> FECHADO, 2 paradas.
      await legacy(b1, k1, t(30), 'DELIVERED', feito);
      await legacy(b1, k1, t(30), 'CANCELLED');
      // G4 (k2, 3h): AMBIGUO e aberto — legado na rua + parada com runId.
      const r4 = await seedRun(prisma, tenantId, b1, k2, t(3));
      await legacy(b1, k2, t(3), 'DISPATCHED');
      await legacy(b1, k2, t(3), 'DISPATCHED', { runId: r4 });
      // G5 (k1, 40h): AMBIGUO e fechado.
      const r5 = await seedRun(prisma, tenantId, b1, k1, t(40));
      await legacy(b1, k1, t(40), 'DELIVERED', feito);
      await legacy(b1, k1, t(40), 'DELIVERED', { ...feito, runId: r5 });
      // Corrida persistida pura: nao e legado.
      const r6 = await seedRun(prisma, tenantId, b1, k1, t(1));
      await legacy(b1, k1, t(1), 'DISPATCHED', { runId: r6 });
      // Fora do legado: sem entregador (parceiro) e sem saida (fila).
      await legacy(b1, null, t(6), 'DELIVERED');
      await legacy(b1, k1, null, 'ASSIGNED');
      await legacy(b1, null, null, 'PENDING');
      // Filial 2: um grupo aberto (k3, 1h).
      await legacy(b2, k3, t(1), 'DISPATCHED');
      return { b1, b2 };
    });
    // O OUTRO tenant tem legado aberto mais antigo que tudo: nao pode entrar.
    await harness.runInTenant(otherTenantId, async () => {
      const outra = await seedBranch(prisma, otherTenantId, 'Outra casa');
      const k = await addCourier(prisma, otherTenantId, outra);
      await seedStop(prisma, otherTenantId, outra, {
        courierId: k,
        dispatchedAt: t(100),
        status: 'DISPATCHED',
      });
    });

    const antes = await tenantFixture.runInTenant(() =>
      retrato(prisma, tenantId),
    );
    const escopos: string[] = [];
    const saida: string[] = [];
    const stdout = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        saida.push(String(chunk));
        return true;
      });
    const stderr = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    // FORA de qualquer escopo: quem abre o escopo do tenant e o CLI.
    // Desde o 5.8 o dry-run traz tambem o plano da materializacao — e
    // continua sem escrever nada (o retrato do fim).
    const report = (await runLegacyRunsCli(
      ['--tenant=' + tenantId, '--dry-run'],
      () =>
        Promise.resolve({
          inventory: new DeliveryLegacyRunsInventory(prisma),
          materializer: new DeliveryLegacyRunsMaterializer(prisma),
          tenantContext: {
            runWithTenant: <T>(id: string, callback: () => T): T => {
              escopos.push(id);
              return harness.runInTenant(id, callback);
            },
          },
          close: () => Promise.resolve(),
        }),
    ).finally(() => {
      stdout.mockRestore();
      stderr.mockRestore();
    })) as LegacyRunsDryRunReport;
    expect(escopos).toEqual([tenantId]);
    expect(report.materialization).toMatchObject({
      mode: 'dry-run',
      totals: { materialize: 3, skippedAmbiguous: 1, linkedStops: 0 },
    });

    const porFilial = Object.fromEntries(
      report.branches.map((row) => [row.branchId, row]),
    );
    expect(porFilial[seed.b1]).toEqual({
      branchId: seed.b1,
      openLegacy: {
        stops: 4,
        groups: 3,
        oldestDispatchedAt: t(5).toISOString(),
      },
      ambiguous: { groups: 2, openGroups: 1 },
      closedHistorical: { stops: 4, groups: 2 },
    });
    expect(porFilial[seed.b2]).toEqual({
      branchId: seed.b2,
      openLegacy: {
        stops: 1,
        groups: 1,
        oldestDispatchedAt: t(1).toISOString(),
      },
      ambiguous: { groups: 0, openGroups: 0 },
      closedHistorical: { stops: 0, groups: 0 },
    });
    expect(report.branches).toHaveLength(2);
    expect(report).toMatchObject({
      mode: 'dry-run',
      tenantId,
      totals: {
        openLegacyStops: 5,
        openLegacyGroups: 4,
        oldestOpenDispatchedAt: t(5).toISOString(),
        ambiguousGroups: 2,
        ambiguousOpenGroups: 1,
        closedHistoricalStops: 4,
        closedHistoricalGroups: 2,
      },
      openLegacyIsZero: false,
    });
    // O que saiu no stdout e o proprio relatorio, sem dado de cliente.
    const impresso = saida.join('');
    expect(JSON.parse(impresso)).toEqual(report);
    expect(impresso).not.toMatch(/Cliente|Rua |1199|#D-|Joao/);
    expect(impresso).not.toContain(otherTenantId);

    // NADA escrito: as linhas do tenant, byte a byte.
    expect(
      await tenantFixture.runInTenant(() => retrato(prisma, tenantId)),
    ).toEqual(antes);
  });

  it('tenant sem legado aberto: zero em tudo e openLegacyIsZero', async () => {
    await tenantFixture.runInTenant(async () => {
      const b = await seedBranch(prisma, tenantId, 'Filial nova');
      const k = await addCourier(prisma, tenantId, b);
      const run = await seedRun(prisma, tenantId, b, k, new Date());
      await seedStop(prisma, tenantId, b, {
        courierId: k,
        dispatchedAt: new Date(),
        status: 'DISPATCHED',
        runId: run,
      });
    });
    const report = await tenantFixture.runInTenant(() =>
      new DeliveryLegacyRunsInventory(prisma).run({ tenantId }),
    );
    expect(report.totals).toEqual({
      openLegacyStops: 0,
      openLegacyGroups: 0,
      oldestOpenDispatchedAt: null,
      ambiguousGroups: 0,
      ambiguousOpenGroups: 0,
      closedHistoricalStops: 0,
      closedHistoricalGroups: 0,
    });
    expect(report.openLegacyIsZero).toBe(true);
  });
});

// ---------------------------------------------------------------------------

type StopExtra = {
  runId: string | null;
  returnedAt: Date;
  settledAt: Date;
};

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  name: string,
): Promise<string> {
  const id = randomUUID();
  await prisma.branch.create({
    data: {
      id,
      tenantId,
      name,
      slug: `legacy-runs-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  return id;
}

async function addCourier(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
): Promise<string> {
  const id = randomUUID();
  await prisma.courier.create({
    data: {
      id,
      tenantId,
      branchId,
      name: 'Joao da moto',
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  return id;
}

async function seedRun(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  courierId: string,
  dispatchedAt: Date,
): Promise<string> {
  const id = randomUUID();
  await prisma.deliveryRun.create({
    data: { id, tenantId, branchId, courierId, dispatchedAt },
  });
  return id;
}

async function seedStop(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  seed: {
    courierId: string | null;
    dispatchedAt: Date | null;
    status: DeliveryStatus;
  } & Partial<StopExtra>,
): Promise<string> {
  const id = randomUUID();
  await prisma.deliveryOrder.create({
    data: {
      id,
      tenantId,
      branchId,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente do legado',
      phone: '11999990000',
      addressLine: 'Rua do Legado, 10',
      latitude: -23.53,
      longitude: -46.63,
      totalCents: 3_000,
      ...seed,
    },
  });
  return id;
}

async function retrato(prisma: PrismaService, tenantId: string) {
  const [stops, runs] = await Promise.all([
    prisma.deliveryOrder.findMany({
      where: { tenantId },
      orderBy: { id: 'asc' },
    }),
    prisma.deliveryRun.findMany({
      where: { tenantId },
      orderBy: { id: 'asc' },
    }),
  ]);
  return { stops, runs };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
