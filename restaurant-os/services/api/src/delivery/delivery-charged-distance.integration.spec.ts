import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeliveryService } from './delivery.service';

jest.setTimeout(45_000);

/**
 * A DISTANCIA COBRADA SOBREVIVE AO CLIQUE — com banco de verdade.
 *
 * O spec unitario prova a intencao das escritas; este prova o que fica GRAVADO
 * depois dos dois cliques que destruiam o dado: atribuir (que roda o otimizador)
 * e despachar (que media a rota real e gravava por cima).
 *
 * POR QUE O DESPACHO ESTA AQUI. A prova proposta no plano do link publico parava
 * na atribuicao — e sob a regra "so o despacho escreve" ela passaria com o
 * defeito de pe, so que um clique mais tarde. Um teste que passa com o bug vivo
 * e pior que nenhum teste: ele autoriza a proxima pessoa a nao olhar.
 */

/** O que o cliente pagou, medido por rota real na cotacao do link. */
const COBRADA = 4_200;
/** O que o provedor mede no despacho — diferente, para a troca ser visivel. */
const MEDIDA_NO_DESPACHO = 5_100;

describe('distancia cobrada x distancia de planejamento', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Distancia cobrada tenant',
        slug: `charged-distance-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'atribuir e despachar nao apagam o numero que sustentou a taxa',
    async () => {
      const fixture = await seedPendingDelivery(prisma, tenantId);
      const delivery = buildService(prisma);

      await delivery.assign(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        fixture.courierId,
        'operador-integration',
      );

      const depoisDoAssign = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      expect(depoisDoAssign.distanceMeters).toBe(COBRADA);
      expect(depoisDoAssign.plannedLegMeters).toBeGreaterThan(0);
      expect(depoisDoAssign.routeSeq).toBe(1);

      await delivery.dispatch(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        0,
        'operador-integration',
      );

      const depoisDoDispatch = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      // A prova do preco, intacta depois dos dois cliques.
      expect(depoisDoDispatch.distanceMeters).toBe(COBRADA);
      // E a medicao real da ida, que antes nao tinha coluna nenhuma para morar.
      expect(depoisDoDispatch.plannedLegMeters).toBe(MEDIDA_NO_DESPACHO);
      expect(depoisDoDispatch.etaMinutes).toBe(15);
      expect(depoisDoDispatch.status).toBe('DISPATCHED');
    },
  );

  ti(
    'o pedido que nasceu sem cotacao ganha a ida medida no despacho',
    async () => {
      const fixture = await seedPendingDelivery(prisma, tenantId, {
        distanceMeters: null,
      });
      const delivery = buildService(prisma);

      await delivery.assign(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        fixture.courierId,
      );
      const depoisDoAssign = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      // O otimizador NAO preenche: a haversine dele congelaria o numero pior,
      // e a coluna nao aceita segunda escrita.
      expect(depoisDoAssign.distanceMeters).toBeNull();

      await delivery.dispatch(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
      );
      const depoisDoDispatch = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      expect(depoisDoDispatch.distanceMeters).toBe(MEDIDA_NO_DESPACHO);
    },
  );

  /*
   * A entrega cancelada SAI das contas da Central. Era isto que nao existia:
   * sem escritor de `CANCELLED`, a corrida do cliente que desistiu ficava em
   * `stats.pending` e em `awaitingSettlement` para sempre.
   */
  ti('a entrega cancelada some da Central e devolve o entregador', async () => {
    const fixture = await seedPendingDelivery(prisma, tenantId);
    const delivery = buildService(prisma);

    await delivery.assign(
      fixture.tenantId,
      fixture.branchId,
      fixture.deliveryId,
      fixture.courierId,
    );
    await delivery.dispatch(
      fixture.tenantId,
      fixture.branchId,
      fixture.deliveryId,
    );

    const resultado = await delivery.cancelDelivery(
      fixture.tenantId,
      fixture.branchId,
      fixture.deliveryId,
      { reason: 'Cliente desistiu pelo telefone' },
      'gerente-integration',
    );
    expect(resultado.courierReleased).toBe(true);

    const cancelada = await prisma.deliveryOrder.findFirstOrThrow({
      where: { id: fixture.deliveryId },
    });
    expect(cancelada.status).toBe('CANCELLED');
    expect(cancelada.cancelReason).toBe('Cliente desistiu pelo telefone');
    expect(cancelada.cancelledById).toBe('gerente-integration');
    expect(cancelada.cancelledAt).not.toBeNull();

    const courier = await prisma.courier.findFirstOrThrow({
      where: { id: fixture.courierId },
    });
    expect(courier.status).toBe('AVAILABLE');

    const overview = await delivery.overview(
      fixture.tenantId,
      fixture.branchId,
    );
    expect(overview.stats.pending).toBe(0);
    expect(overview.stats.awaitingSettlement).toBe(0);
    expect(overview.deliveries).toHaveLength(0);
  });

  ti(
    'tirar o entregador devolve a entrega para a fila de pendentes',
    async () => {
      const fixture = await seedPendingDelivery(prisma, tenantId);
      const delivery = buildService(prisma);

      await delivery.assign(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        fixture.courierId,
      );
      await delivery.dispatch(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
      );

      await delivery.unassign(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
      );

      const solta = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      expect(solta.status).toBe('PENDING');
      expect(solta.courierId).toBeNull();
      expect(solta.dispatchedAt).toBeNull();
      // A geometria continua: origem e destino nao mudaram.
      expect(solta.routeGeometry).not.toBeNull();
      expect(solta.distanceMeters).toBe(COBRADA);

      const overview = await delivery.overview(
        fixture.tenantId,
        fixture.branchId,
      );
      expect(overview.stats.pending).toBe(1);
      const courier = await prisma.courier.findFirstOrThrow({
        where: { id: fixture.courierId },
      });
      expect(courier.status).toBe('AVAILABLE');
    },
  );
});

// ---------------------------------------------------------------------------

/**
 * Roteirizador dublado com numero FIXO e diferente da distancia cobrada: e a
 * unica forma de saber, olhando a linha gravada, qual dos dois caminhos
 * escreveu nela.
 */
function routingStub() {
  const route = {
    geometry: [
      [-46.63, -23.55],
      [-46.63, -23.52],
    ],
    durationSec: 900,
    distanceMeters: MEDIDA_NO_DESPACHO,
    source: 'osrm',
    liveTraffic: false,
    index: 0,
    label: 'Mais rapida',
    congestion: 'LOW',
    trafficDelaySec: null,
  };
  return {
    routes: jest.fn().mockResolvedValue([route]),
    route: jest.fn().mockResolvedValue(route),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
}

function buildService(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  return new DeliveryService(
    prisma,
    routingStub() as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    {} as never,
  );
}

async function seedPendingDelivery(
  prisma: PrismaService,
  tenantId: string,
  options: { distanceMeters?: number | null } = {},
) {
  const branchId = randomUUID();
  const courierId = randomUUID();
  const orderId = randomUUID();
  const deliveryId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `charged-distance-branch-${randomUUID()}`,
      // Sem coordenada da filial o despacho recusa (e o otimizador tambem):
      // este cenario e o da loja configurada.
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Joao da moto',
      status: 'AVAILABLE',
      isActive: true,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      // O despacho exige pedido pronto: e a regra que impede mandar a moto
      // sair antes de a cozinha terminar.
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: 5_000,
      totalCents: 5_000,
    },
  });
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente do link',
      addressLine: 'Rua das Entregas, 100',
      latitude: -23.52,
      longitude: -46.63,
      totalCents: 5_000,
      deliveryFeeCents: 890,
      distanceMeters:
        options.distanceMeters === undefined ? COBRADA : options.distanceMeters,
      status: 'PENDING',
    },
  });

  return { tenantId, branchId, courierId, orderId, deliveryId };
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
