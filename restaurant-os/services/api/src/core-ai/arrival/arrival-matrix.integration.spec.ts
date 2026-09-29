import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { MemoryQuoteQuotaStore } from '../../common/quota-window.store';
import { PrismaService } from '../../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../../testing/tenant-integration-harness';
import { ArrivalDataService } from './arrival-data.service';
import {
  ArrivalMatrixProvider,
  type MatrixHttpResponse,
  type MatrixHttpTransport,
} from './arrival-matrix-provider';
import { ArrivalService, SINAPSE_ARRIVAL_MODE_ENV } from './arrival.service';

/**
 * A MATRIZ DO ROTEIRIZADOR NO PLANO, contra o Postgres descartavel (Entregas
 * V3 8.6, V3-AI01 e V3-AI02). O provedor e roteirizado: responde pela
 * COORDENADA de cada ponto do pedido (loja, A, B), entao o teste nao depende
 * da ordem em que o retrato lista as paradas. Nenhuma chamada de rede.
 */
describe('Sinapse Chegada — matriz do roteirizador (integracao)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  const NOW = new Date('2026-09-26T18:00:00.000Z');
  const at = (minutes: number): Date =>
    new Date(NOW.getTime() + minutes * 60_000);
  const STORE = { lat: -23.55, lng: -46.63 };
  const A = { lat: -23.56, lng: -46.63 };
  const B = { lat: -23.553, lng: -46.63 };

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
    prisma = fixture.createPrisma(prismaConfig(databaseUrl));
    await prisma.onModuleInit();
    tenantId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Sinapse matriz tenant',
        slug: `sinapse-matrix-${randomUUID()}`,
      },
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  /** Tempos DIRIGIDOS por rotulo; `null` = o provedor diz que nao ha rota. */
  type Table = Record<string, Record<string, number | null>>;

  class CoordinateMatrix implements MatrixHttpTransport {
    readonly urls: string[] = [];
    constructor(private readonly reply: Table | number) {}
    get(url: string): Promise<MatrixHttpResponse> {
      this.urls.push(url);
      if (typeof this.reply === 'number') {
        return Promise.resolve({ status: this.reply, headers: {}, body: null });
      }
      const path = new URL(url).pathname.split('/').at(-1) ?? '';
      const labels = decodeURIComponent(path)
        .split(';')
        .map((pair) => {
          const [lng, lat] = pair.split(',').map(Number);
          for (const [label, point] of Object.entries({ STORE, A, B })) {
            if (
              Math.abs(point.lat - lat) < 1e-6 &&
              Math.abs(point.lng - lng) < 1e-6
            )
              return label;
          }
          throw new Error(`coordenada fora do roteiro: ${pair}`);
        });
      const table = this.reply;
      const durations = labels.map((from) =>
        labels.map((to) => (from === to ? 0 : table[from][to])),
      );
      return Promise.resolve({
        status: 200,
        headers: {},
        body: {
          code: 'Ok',
          durations,
          distances: durations.map((row) =>
            row.map((d) => (d === null ? null : d * 7)),
          ),
        },
      });
    }
  }

  function configOf(values: Record<string, string | number | undefined>) {
    return {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;
  }

  function services(transport: MatrixHttpTransport) {
    const config = configOf({
      [SINAPSE_ARRIVAL_MODE_ENV]: 'OBSERVE',
      SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE: 1_000,
      MAPBOX_TOKEN: 'tk-integracao',
    });
    const matrix = new ArrivalMatrixProvider(
      config,
      new MemoryQuoteQuotaStore(),
      transport,
      {
        now: () => Date.now(),
        sleep: () => Promise.resolve(),
        random: () => 0,
      },
    );
    const service = new ArrivalService(
      prisma,
      new ArrivalDataService(prisma, matrix),
      config,
    );
    return { service, matrix };
  }

  async function seedBranch(matrixProvider: 'OFF' | 'MAPBOX') {
    const branchId = randomUUID();
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Filial da matriz',
        slug: `sinapse-matrix-${randomUUID()}`,
        latitude: STORE.lat,
        longitude: STORE.lng,
      },
    });
    await prisma.sinapseArrivalBranchConfig.create({
      data: {
        tenantId,
        branchId,
        mode: 'OBSERVE',
        matrixProvider,
        matrixDailyElementBudget: matrixProvider === 'MAPBOX' ? 1_000 : 0,
      },
    });
    await prisma.courier.create({
      data: {
        tenantId,
        branchId,
        name: 'Motoboy',
        status: 'AVAILABLE',
        isActive: true,
      },
    });
    return branchId;
  }

  /** Entrega sem pedido de cozinha: a prontidao nao importa aqui, a matriz sim. */
  async function seedStop(
    branchId: string,
    point: { lat: number; lng: number },
  ) {
    const delivery = await prisma.deliveryOrder.create({
      data: {
        tenantId,
        branchId,
        code: `#M-${randomUUID().slice(0, 4)}`,
        customerName: 'Cliente Sigiloso',
        addressLine: 'Rua Secreta, 1',
        latitude: point.lat,
        longitude: point.lng,
        items: [{ name: 'Pizza', qty: 1 }],
        totalCents: 5_000,
        status: 'PENDING',
        promisedDeadlineAt: at(40),
      },
      select: { id: true },
    });
    return delivery.id;
  }

  // Mao unica: loja -> A -> B -> loja custa 260 s; o sentido contrario, 1.700.
  const ONE_WAY: Table = {
    STORE: { A: 100, B: 400 },
    A: { STORE: 400, B: 60 },
    B: { STORE: 100, A: 900 },
  };
  const TRANSPOSED: Table = {
    STORE: { A: 400, B: 100 },
    A: { STORE: 100, B: 900 },
    B: { STORE: 400, A: 60 },
  };

  ti(
    '8.6 AI01: a primeira leitura nao espera o provedor; quando as celulas chegam, a ordem segue a mao unica, o digest muda e a decisao e outra; transposta, a ordem inverte',
    async () => {
      for (const [table, expected] of [
        [ONE_WAY, ['A', 'B']],
        [TRANSPOSED, ['B', 'A']],
      ] as const) {
        const branchId = await seedBranch('MAPBOX');
        const ids = {
          A: await seedStop(branchId, A),
          B: await seedStop(branchId, B),
        };
        const transport = new CoordinateMatrix(table);
        const { service, matrix } = services(transport);

        const first = await service.departures(tenantId, branchId, NOW);
        expect(first.plan!.dataQuality).toMatchObject({
          matrixSource: 'estimate',
          providerArcs: 0,
          estimatedArcs: 6,
          matrixProvider: { status: 'PARTIAL' },
        });
        await matrix.pending(tenantId, branchId);
        expect(transport.urls).toHaveLength(1);
        const url = new URL(transport.urls[0]);
        expect(url.searchParams.has('fallback_speed')).toBe(false);

        const second = await service.departures(tenantId, branchId, NOW);
        expect(second.decisionId).not.toBe(first.decisionId);
        expect(second.plan!.dataQuality).toMatchObject({
          matrixSource: 'provider',
          providerArcs: 6,
          estimatedArcs: 0,
          unreachableArcs: 0,
          matrixProvider: { status: 'OK' },
        });
        const order = second.plan!.runs[0].stops.map((s) => s.id);
        expect(order).toEqual(expected.map((label) => ids[label]));
        // O trecho da corrida e o tempo do provedor, exatamente.
        expect(second.plan!.runs[0].stops[1].travelSecFromPrev).toBe(60);
        expect(second.missing).not.toContain('matrix:provider:unavailable');
      }
    },
  );

  ti(
    '8.6 AI01: sem rota da loja ate a parada, a parada fica de fora com MISSING_ARC — o null nunca vira estimativa',
    async () => {
      const branchId = await seedBranch('MAPBOX');
      const stopId = await seedStop(branchId, A);
      const transport = new CoordinateMatrix({
        STORE: { A: null, B: 100 },
        A: { STORE: 200, B: 60 },
        B: { STORE: 100, A: 900 },
      });
      const { service, matrix } = services(transport);
      await service.departures(tenantId, branchId, NOW);
      await matrix.pending(tenantId, branchId);
      const out = await service.departures(tenantId, branchId, NOW);
      expect(out.plan!.runs).toEqual([]);
      expect(out.plan!.unassigned.map((u) => u.id)).toEqual([stopId]);
      expect(out.plan!.violations.map((v) => v.code)).toContain('MISSING_ARC');
      expect(out.plan!.dataQuality).toMatchObject({
        unreachableArcs: 1,
        providerArcs: 1,
      });
    },
  );

  ti(
    '8.6 AI02: roteirizador fora (503 duas vezes) — a doca responde com matriz estimada, diz por que, e houve UMA retentativa',
    async () => {
      const branchId = await seedBranch('MAPBOX');
      await seedStop(branchId, A);
      const transport = new CoordinateMatrix(503);
      const { service, matrix } = services(transport);
      const first = await service.departures(tenantId, branchId, NOW);
      expect(first.plan).not.toBeNull();
      await matrix.pending(tenantId, branchId);
      expect(transport.urls).toHaveLength(2);
      const out = await service.departures(tenantId, branchId, NOW);
      expect(out.missing).toContain('matrix:provider:unavailable');
      expect(out.plan!.dataQuality).toMatchObject({
        matrixSource: 'estimate',
        matrixProvider: { status: 'UNAVAILABLE' },
      });
      expect(out.plan!.runs).toHaveLength(1);
    },
  );

  ti(
    '8.6: filial com o roteirizador desligado (o padrao) — nenhuma chamada, a matriz de sempre',
    async () => {
      const branchId = await seedBranch('OFF');
      await seedStop(branchId, A);
      const transport = new CoordinateMatrix(ONE_WAY);
      const { service, matrix } = services(transport);
      const out = await service.departures(tenantId, branchId, NOW);
      await matrix.pending(tenantId, branchId);
      expect(transport.urls).toEqual([]);
      expect(out.plan!.dataQuality.matrixProvider).toEqual({
        status: 'DISABLED',
        disabledBy: 'BRANCH',
        until: null,
        oldestCellAgeSec: null,
      });
      expect(out.plan!.dataQuality.providerArcs).toBeUndefined();
    },
  );
});

function prismaConfig(databaseUrl: string): ConfigService {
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
