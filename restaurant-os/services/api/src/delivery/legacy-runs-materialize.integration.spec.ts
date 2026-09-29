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
  type LegacyRunsApplyReport,
  type LegacyRunsDryRunReport,
  type LegacyRunsInfra,
} from './legacy-runs-inventory.cli';
import { DeliveryLegacyRunsInventory } from './legacy-runs-inventory';
import {
  DeliveryLegacyRunsMaterializer,
  type LegacyMaterializeRow,
} from './legacy-runs-materialize';

jest.setTimeout(90_000);

const HORA = 60 * 60_000;

/**
 * A MATERIALIZACAO DO LEGADO DA CORRIDA (Entregas V3 5.8) CONTRA O POSTGRES.
 *
 * O mesmo desenho do inventario (5.0): grupos abertos, fechado, AMBIGUO,
 * corrida persistida pura, uma segunda filial e um SEGUNDO tenant com legado
 * aberto. O que se prova:
 *  - o dry-run mostra o plano e nao escreve nada;
 *  - o apply cria UMA corrida por grupo aberto e nao ambiguo, com autor nulo,
 *    revisao 1 e sem troco, e carimba TODA parada do par ainda sem corrida;
 *  - o ambiguo, o fechado, a corrida persistida e o outro tenant ficam como
 *    estavam, e o inventario depois so ve o ambiguo;
 *  - rodar de novo nao cria nada, e dois applies ao mesmo tempo criam uma
 *    corrida por grupo.
 */
describe('delivery:legacy-runs --apply (integracao, Entregas V3 5.8)', () => {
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
          name: 'Materializacao do legado',
          slug: `legacy-apply-${randomUUID()}`,
        },
      });
    }
  });

  afterEach(async () => {
    for (const id of [tenantId, otherTenantId]) {
      await harness.runInTenant(id, async () => {
        await prisma.deliveryOrder.deleteMany({ where: { tenantId: id } });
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

  function infra(): LegacyRunsInfra {
    return {
      inventory: new DeliveryLegacyRunsInventory(prisma),
      materializer: new DeliveryLegacyRunsMaterializer(prisma),
      tenantContext: {
        runWithTenant: <T>(id: string, callback: () => T): T =>
          harness.runInTenant(id, callback),
      },
      close: () => Promise.resolve(),
    };
  }

  async function cli<T>(argv: string[]): Promise<{ report: T; out: string }> {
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
    try {
      const report = (await runLegacyRunsCli(argv, () =>
        Promise.resolve(infra()),
      )) as T;
      return { report, out: saida.join('') };
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  }

  async function seedScenario() {
    const agora = Date.now();
    const t = (horasAtras: number) => new Date(agora - horasAtras * HORA);
    const feito = { returnedAt: t(0.5), settledAt: t(0.5) };
    const seed = await tenantFixture.runInTenant(async () => {
      const b1 = await seedBranch(prisma, tenantId, 'Filial Um');
      const b2 = await seedBranch(prisma, tenantId, 'Filial Dois');
      const k1 = await addCourier(prisma, tenantId, b1);
      const k2 = await addCourier(prisma, tenantId, b1);
      const k3 = await addCourier(prisma, tenantId, b2);
      const stop = (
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
      // G1 (k1, 2h): na rua + entregue sem retorno + UMA fechada no mesmo
      // par — as tres entram na corrida.
      const g1 = [
        await stop(b1, k1, t(2), 'DISPATCHED'),
        await stop(b1, k1, t(2), 'DELIVERED', { settledAt: t(1) }),
        await stop(b1, k1, t(2), 'DELIVERED', feito),
      ];
      // G2 (k2, 5h): retornada sem acerto.
      const g2 = [await stop(b1, k2, t(5), 'DELIVERED', { returnedAt: t(4) })];
      // G3 (k1, 30h): FECHADO — fora do plano.
      const g3 = [
        await stop(b1, k1, t(30), 'DELIVERED', feito),
        await stop(b1, k1, t(30), 'CANCELLED'),
      ];
      // G4 (k2, 3h): AMBIGUO e aberto — fica de fora, com nome.
      const r4 = await seedRun(prisma, tenantId, b1, k2, t(3));
      const g4 = [
        await stop(b1, k2, t(3), 'DISPATCHED'),
        await stop(b1, k2, t(3), 'DISPATCHED', { runId: r4 }),
      ];
      // Corrida persistida pura.
      const r6 = await seedRun(prisma, tenantId, b1, k1, t(1));
      await stop(b1, k1, t(1), 'DISPATCHED', { runId: r6 });
      // Filial 2: um grupo aberto.
      const g5 = [await stop(b2, k3, t(1), 'DISPATCHED')];
      return { b1, b2, k1, k2, k3, g1, g2, g3, g4, g5, r4, r6, t };
    });
    await harness.runInTenant(otherTenantId, async () => {
      const outra = await seedBranch(prisma, otherTenantId, 'Outra casa');
      const k = await addCourier(prisma, otherTenantId, outra);
      await seedStop(prisma, otherTenantId, outra, {
        courierId: k,
        dispatchedAt: t(100),
        status: 'DISPATCHED',
      });
    });
    return seed;
  }

  const planOf = (rows: readonly LegacyMaterializeRow[]) =>
    rows.map((row) => ({
      branchId: row.branchId,
      courierId: row.courierId,
      dispatchedAt: row.dispatchedAt,
      legacyStops: row.legacyStops,
      openStops: row.openStops,
      plan: row.plan,
    }));

  it('dry-run: o plano (abertos a materializar, ambiguo de fora) sem escrever nada', async () => {
    const s = await seedScenario();
    const antes = await tenantFixture.runInTenant(() =>
      retrato(prisma, tenantId),
    );
    const outroAntes = await harness.runInTenant(otherTenantId, () =>
      retrato(prisma, otherTenantId),
    );

    const { report, out } = await cli<LegacyRunsDryRunReport>([
      `--tenant=${tenantId}`,
    ]);

    // O inventario do 5.0 continua igual, com o plano junto.
    expect(report.totals.openLegacyStops).toBe(5);
    expect(report.materialization.mode).toBe('dry-run');
    const [primeira, segunda] = [s.b1, s.b2].sort();
    const esperado = [
      ...(primeira === s.b1 ? b1Plan(s) : b2Plan(s)),
      ...(segunda === s.b1 ? b1Plan(s) : b2Plan(s)),
    ];
    expect(planOf(report.materialization.rows)).toEqual(esperado);
    expect(report.materialization.totals).toEqual({
      materialize: 3,
      skippedAmbiguous: 1,
      skippedAlreadyLinked: 0,
      skippedChanged: 0,
      failed: 0,
      linkedStops: 0,
    });
    expect(
      report.materialization.rows.every(
        (row) => row.runId === null && !row.applied,
      ),
    ).toBe(true);
    expect(out).not.toMatch(/Cliente|Rua |1199|#D-|Joao/);
    expect(out).not.toContain(otherTenantId);

    expect(
      await tenantFixture.runInTenant(() => retrato(prisma, tenantId)),
    ).toEqual(antes);
    expect(
      await harness.runInTenant(otherTenantId, () =>
        retrato(prisma, otherTenantId),
      ),
    ).toEqual(outroAntes);
  });

  it('apply: uma corrida por grupo aberto e nao ambiguo, toda parada do par carimbada; o resto intacto; de novo, nada', async () => {
    const s = await seedScenario();
    const antes = await tenantFixture.runInTenant(() =>
      retrato(prisma, tenantId),
    );
    const outroAntes = await harness.runInTenant(otherTenantId, () =>
      retrato(prisma, otherTenantId),
    );

    // Sem a confirmacao, nada abre.
    await expect(cli([`--tenant=${tenantId}`, '--apply'])).rejects.toThrow(
      /--confirm-tenant/,
    );

    const { report } = await cli<LegacyRunsApplyReport>([
      `--tenant=${tenantId}`,
      '--apply',
      `--confirm-tenant=${tenantId}`,
    ]);
    expect(report.mode).toBe('apply');
    expect(report.materialization.totals).toEqual({
      materialize: 3,
      skippedAmbiguous: 1,
      skippedAlreadyLinked: 0,
      skippedChanged: 0,
      failed: 0,
      linkedStops: 5,
    });

    const depois = await tenantFixture.runInTenant(() =>
      retrato(prisma, tenantId),
    );
    const runOf = (id: string) =>
      depois.stops.find((row) => row.id === id)?.runId ?? null;
    const aplicadas = report.materialization.rows.filter((row) => row.applied);
    expect(aplicadas).toHaveLength(3);
    for (const [grupo, courierId, branchId, dispatchedAt] of [
      [s.g1, s.k1, s.b1, s.t(2)],
      [s.g2, s.k2, s.b1, s.t(5)],
      [s.g5, s.k3, s.b2, s.t(1)],
    ] as const) {
      const runId = runOf(grupo[0]);
      expect(runId).not.toBeNull();
      // O par inteiro na MESMA corrida, inclusive a parada ja fechada.
      expect(grupo.map(runOf)).toEqual(grupo.map(() => runId));
      const run = depois.runs.find((row) => row.id === runId);
      expect(run).toMatchObject({
        tenantId,
        branchId,
        courierId,
        dispatchedAt,
        dispatchedBy: null,
        changeFundCents: null,
        planRevision: 1,
        version: 0,
        collectedAt: null,
        closedAt: null,
      });
      const linha = aplicadas.find((row) => row.runId === runId);
      expect(linha).toMatchObject({
        branchId,
        courierId,
        dispatchedAt: dispatchedAt.toISOString(),
        linkedStops: grupo.length,
        plan: 'MATERIALIZE',
        failure: null,
      });
    }
    // Tres corridas novas, nenhuma linha de revisao inventada.
    expect(depois.runs).toHaveLength(antes.runs.length + 3);
    expect(depois.revisions).toEqual(antes.revisions);
    // O ambiguo, o fechado e a persistida: byte a byte.
    const intocadas = [...s.g3, ...s.g4];
    const linha = (rows: typeof antes.stops, id: string) =>
      rows.find((row) => row.id === id);
    for (const id of intocadas) {
      expect(linha(depois.stops, id)).toEqual(linha(antes.stops, id));
    }
    for (const id of [s.r4, s.r6]) {
      expect(depois.runs.find((row) => row.id === id)).toEqual(
        antes.runs.find((row) => row.id === id),
      );
    }
    // Nas carimbadas, so o runId (e o carimbo de atualizacao do Prisma).
    for (const id of [...s.g1, ...s.g2, ...s.g5]) {
      const antesDela = linha(antes.stops, id)!;
      const depoisDela = linha(depois.stops, id)!;
      expect({ ...depoisDela, runId: null, updatedAt: null }).toEqual({
        ...antesDela,
        runId: null,
        updatedAt: null,
      });
      expect(depoisDela.updatedAt.getTime()).toBeGreaterThanOrEqual(
        antesDela.updatedAt.getTime(),
      );
    }
    // O inventario depois: so o ambiguo aberto segura o adaptador.
    expect(report.after.totals).toEqual({
      openLegacyStops: 1,
      openLegacyGroups: 1,
      oldestOpenDispatchedAt: s.t(3).toISOString(),
      ambiguousGroups: 1,
      ambiguousOpenGroups: 1,
      closedHistoricalStops: 2,
      closedHistoricalGroups: 1,
    });
    // O outro tenant nem foi lido.
    expect(
      await harness.runInTenant(otherTenantId, () =>
        retrato(prisma, otherTenantId),
      ),
    ).toEqual(outroAntes);

    // DE NOVO: so o ambiguo e candidato, nada e criado.
    const { report: denovo } = await cli<LegacyRunsApplyReport>([
      `--tenant=${tenantId}`,
      '--apply',
      `--confirm-tenant=${tenantId}`,
    ]);
    expect(denovo.materialization.totals).toMatchObject({
      materialize: 0,
      skippedAmbiguous: 1,
      linkedStops: 0,
    });
    expect(
      await tenantFixture.runInTenant(() => retrato(prisma, tenantId)),
    ).toEqual(depois);
  });

  it('dois applies ao mesmo tempo: uma corrida por grupo, o segundo acha o grupo ja ligado', async () => {
    const s = await seedScenario();
    const materializer = new DeliveryLegacyRunsMaterializer(prisma);
    const apply = () =>
      tenantFixture.runInTenant(() =>
        materializer.run({
          tenantId,
          mode: 'apply',
          confirmTenant: tenantId,
          max: 200,
        }),
      );
    const [a, b] = await Promise.all([apply(), apply()]);
    const materialized = [a, b].map((report) => report.totals.materialize);
    expect(materialized[0] + materialized[1]).toBe(3);
    expect(a.totals.failed + b.totals.failed).toBe(0);
    for (const report of [a, b]) {
      for (const row of report.rows) {
        expect([
          'MATERIALIZE',
          'SKIPPED_AMBIGUOUS',
          'SKIPPED_ALREADY_LINKED',
        ]).toContain(row.plan);
      }
    }
    const depois = await tenantFixture.runInTenant(() =>
      retrato(prisma, tenantId),
    );
    // Duas corridas semeadas + uma por grupo aberto, nunca duas.
    expect(depois.runs).toHaveLength(2 + 3);
    for (const grupo of [s.g1, s.g2, s.g5]) {
      const runs = new Set(
        grupo.map(
          (id) => depois.stops.find((row) => row.id === id)?.runId ?? null,
        ),
      );
      expect(runs.size).toBe(1);
      expect([...runs][0]).not.toBeNull();
    }
  });

  it('--max limita os grupos da execucao, dos mais antigos para os mais novos', async () => {
    const s = await seedScenario();
    const report = await tenantFixture.runInTenant(() =>
      new DeliveryLegacyRunsMaterializer(prisma).run({
        tenantId,
        mode: 'apply',
        confirmTenant: tenantId,
        max: 1,
      }),
    );
    expect(report.max).toBe(1);
    expect(report.candidates).toBe(1);
    // A primeira filial por id, e nela o grupo mais antigo.
    const primeira = [s.b1, s.b2].sort()[0];
    expect(report.rows[0]).toMatchObject(
      primeira === s.b1
        ? {
            branchId: s.b1,
            courierId: s.k2,
            plan: 'MATERIALIZE',
            applied: true,
          }
        : {
            branchId: s.b2,
            courierId: s.k3,
            plan: 'MATERIALIZE',
            applied: true,
          },
    );
  });
});

// ---------------------------------------------------------------------------

/** O que o plano esperado le do cenario semeado. */
type Scenario = {
  b1: string;
  b2: string;
  k1: string;
  k2: string;
  k3: string;
  t: (horasAtras: number) => Date;
};

function b1Plan(s: Scenario) {
  // Na filial 1, do mais antigo ao mais novo: G2 (5h), G4 ambiguo (3h), G1 (2h).
  return [
    {
      branchId: s.b1,
      courierId: s.k2,
      dispatchedAt: s.t(5).toISOString(),
      legacyStops: 1,
      openStops: 1,
      plan: 'MATERIALIZE',
    },
    {
      branchId: s.b1,
      courierId: s.k2,
      dispatchedAt: s.t(3).toISOString(),
      legacyStops: 1,
      openStops: 1,
      plan: 'SKIPPED_AMBIGUOUS',
    },
    {
      branchId: s.b1,
      courierId: s.k1,
      dispatchedAt: s.t(2).toISOString(),
      legacyStops: 3,
      openStops: 2,
      plan: 'MATERIALIZE',
    },
  ];
}

function b2Plan(s: Scenario) {
  return [
    {
      branchId: s.b2,
      courierId: s.k3,
      dispatchedAt: s.t(1).toISOString(),
      legacyStops: 1,
      openStops: 1,
      plan: 'MATERIALIZE',
    },
  ];
}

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
      slug: `legacy-apply-branch-${randomUUID()}`,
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
  const [stops, runs, revisions] = await Promise.all([
    prisma.deliveryOrder.findMany({
      where: { tenantId },
      orderBy: { id: 'asc' },
    }),
    prisma.deliveryRun.findMany({
      where: { tenantId },
      orderBy: { id: 'asc' },
    }),
    prisma.deliveryRunPlanRevision.findMany({
      where: { tenantId },
      orderBy: { id: 'asc' },
    }),
  ]);
  return { stops, runs, revisions };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
