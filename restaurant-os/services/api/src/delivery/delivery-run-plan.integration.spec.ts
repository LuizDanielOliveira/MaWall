import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  Prisma,
  type CourierStatus,
  type DeliveryStatus,
} from '@prisma/client';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeliveryService } from './delivery.service';

jest.setTimeout(60_000);

/**
 * O PLANO DA CORRIDA NO DESPACHO, CONTRA O POSTGRES DE VERDADE (Entregas V3,
 * subpasso 5.2).
 *
 *   - O despacho grava a revisao 1 do plano (sequencia, pernas medidas, volta)
 *     na mesma transacao da corrida, e a proveniencia de cada perna nas
 *     paradas (`legFromKind`, `legFromDeliveryId`, `legPlanRevision`,
 *     `legTarget*`), mais a origem da volta (`returnRouteSource`).
 *   - Volta em linha reta fica marcada `straight`; o plano nao guarda a linha
 *     reta como geometria.
 *   - `expectedStopIds` diferente da composicao atual: 409
 *     `DELIVERY_DISPATCH_COMPOSITION_CHANGED`, zero escrita e zero chamada ao
 *     roteirizador (V2-U05).
 *   - As linhas ASSIGNED nao ficam travadas durante a roteirizacao, mesmo com
 *     o despacho dentro da transacao ambiente da idempotencia.
 */
describe('plano da corrida no despacho (integracao, Entregas V3 5.2)', () => {
  let prisma: PrismaService;
  let prismaB: PrismaService;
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
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Plano da corrida',
        slug: `run-plan-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prisma.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'grava a revisao 1 (sequencia, pernas e volta) e a proveniencia de cada perna nas paradas',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.53,
      });
      const b = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.5,
      });
      const routing = legRouter('osrm');
      const delivery = buildDelivery(prisma, routing);
      await delivery.assign(tenantId, f.branchId, a, f.courierId);
      await delivery.assign(tenantId, f.branchId, b, f.courierId);

      const despacho = await delivery.dispatch(tenantId, f.branchId, a);
      const runId = despacho.runId as string;
      expect(despacho.stops.map((stop) => stop.id)).toEqual([a, b]);

      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: runId, tenantId, branchId: f.branchId },
      });
      expect(run.planRevision).toBe(1);

      const revisoes = await prisma.deliveryRunPlanRevision.findMany({
        where: { tenantId, branchId: f.branchId, runId },
      });
      expect(revisoes).toHaveLength(1);
      const [r1] = revisoes;
      expect(r1).toMatchObject({
        courierId: f.courierId,
        revision: 1,
        baseRevision: 0,
        state: 'APPLIED',
        reason: 'DISPATCH',
        validUntil: null,
      });
      expect(r1.appliedAt?.toISOString()).toBe(run.dispatchedAt.toISOString());
      expect(r1.startPoint).toEqual({
        kind: 'STORE',
        at: run.dispatchedAt.toISOString(),
      });
      const paradas = await prisma.deliveryOrder.findMany({
        where: { tenantId, branchId: f.branchId, runId },
      });
      const porId = new Map(paradas.map((parada) => [parada.id, parada]));
      expect(r1.sequence).toEqual([
        {
          deliveryId: a,
          code: porId.get(a)?.code,
          attemptNo: 1,
          sequence: 1,
        },
        {
          deliveryId: b,
          code: porId.get(b)?.code,
          attemptNo: 1,
          sequence: 2,
        },
      ]);
      // Tres pernas: loja->A, A->B e a volta B->loja, com a geometria [lng, lat]
      // que o roteirizador devolveu para cada trecho.
      expect(r1.legs).toEqual([
        leg(
          { kind: 'STORE' },
          { kind: 'STOP', deliveryId: a },
          LOJA,
          [-46.63, -23.53],
        ),
        leg(
          { kind: 'STOP', deliveryId: a },
          { kind: 'STOP', deliveryId: b },
          [-46.63, -23.53],
          [-46.63, -23.5],
        ),
        leg(
          { kind: 'STOP', deliveryId: b },
          { kind: 'STORE' },
          [-46.63, -23.5],
          LOJA,
        ),
      ]);

      expect(porId.get(a)).toMatchObject({
        attemptNo: 1,
        legFromKind: 'STORE',
        legFromDeliveryId: null,
        legPlanRevision: 1,
        legTargetLatitude: -23.53,
        legTargetLongitude: -46.63,
        returnRouteSource: null,
        routeSeq: 1,
      });
      expect(porId.get(b)).toMatchObject({
        attemptNo: 1,
        legFromKind: 'STOP',
        legFromDeliveryId: a,
        legPlanRevision: 1,
        legTargetLatitude: -23.5,
        legTargetLongitude: -46.63,
        returnRouteSource: 'osrm',
        routeSeq: 2,
      });
    },
  );

  ti(
    'volta em linha reta fica marcada `straight`, e o plano nao guarda linha reta como rua',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.53,
      });
      const delivery = buildDelivery(prisma, legRouter('straight'));
      await delivery.assign(tenantId, f.branchId, a, f.courierId);
      const despacho = await delivery.dispatch(tenantId, f.branchId, a);

      const parada = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: a, tenantId, branchId: f.branchId },
      });
      expect(parada.returnRouteSource).toBe('straight');
      expect(parada.routeSource).toBe('straight');
      const r1 = await prisma.deliveryRunPlanRevision.findFirstOrThrow({
        where: {
          tenantId,
          branchId: f.branchId,
          runId: despacho.runId as string,
        },
      });
      expect(r1.legs).toEqual([
        expect.objectContaining({
          geometry: null,
          geometrySource: 'straight',
          estimateBasis: 'STRAIGHT_LINE_ESTIMATE',
        }),
        expect.objectContaining({
          geometry: null,
          geometrySource: 'straight',
          estimateBasis: 'STRAIGHT_LINE_ESTIMATE',
        }),
      ]);
    },
  );

  ti(
    'U05: composicao diferente da conferida recusa com 409, sem escrita nenhuma e sem chamar o roteirizador; a conferida sai',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.53,
      });
      const b = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.5,
      });
      const routing = legRouter('osrm');
      const delivery = buildDelivery(prisma, routing);
      await delivery.assign(tenantId, f.branchId, a, f.courierId);
      // O operador conferiu a saida com UMA parada; outro tablet atribuiu B
      // ao mesmo entregador antes do clique.
      await delivery.assign(tenantId, f.branchId, b, f.courierId);
      const antes = await retrato(prisma, f);

      const recusa = await refused(
        delivery.dispatch(tenantId, f.branchId, a, 0, 'operador', null, {
          expectedStopIds: [a],
        }),
      );
      expect(recusa.status).toBe(409);
      expect(recusa.body).toMatchObject({
        code: 'DELIVERY_DISPATCH_COMPOSITION_CHANGED',
        current: [a, b],
        skipped: [],
      });
      expect(routing.routes).not.toHaveBeenCalled();
      expect(await retrato(prisma, f)).toEqual(antes);

      // A composicao certa, em qualquer ordem, sai.
      const despacho = await delivery.dispatch(
        tenantId,
        f.branchId,
        a,
        0,
        'operador',
        null,
        { expectedStopIds: [b, a] },
      );
      expect(despacho.stops.map((stop) => stop.id)).toEqual([a, b]);
    },
  );

  ti(
    'U05 (5.6): as opcoes de rota trazem a composicao do despacho — quem sai e quem fica, com o motivo; ela despacha, e a que mudou depois recusa',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.53,
      });
      const b = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.5,
      });
      // B tem pedido ainda no forno: fica na bancada, nomeada.
      const pedidoDeB = randomUUID();
      await prisma.order.create({
        data: {
          id: pedidoDeB,
          tenantId,
          branchId: f.branchId,
          createdBy: 'integration',
          channel: 'DELIVERY',
          status: 'IN_PREPARATION',
        },
      });
      await prisma.deliveryOrder.update({
        where: { id: b },
        data: { orderId: pedidoDeB },
      });
      const routing = legRouter('osrm');
      const delivery = buildDelivery(prisma, routing);
      // Sem entregador ainda nao ha corrida para compor.
      expect(
        (await delivery.routeOptions(tenantId, f.branchId, a)).composition,
      ).toBeNull();
      await delivery.assign(tenantId, f.branchId, a, f.courierId);
      await delivery.assign(tenantId, f.branchId, b, f.courierId);
      const antes = await retrato(prisma, f);

      const opcoes = await delivery.routeOptions(tenantId, f.branchId, a);
      const codigoDe = async (id: string) =>
        (
          await prisma.deliveryOrder.findFirstOrThrow({
            where: { id, tenantId },
            select: { code: true },
          })
        ).code;
      expect(opcoes.composition).toEqual({
        stops: [
          { id: a, code: await codigoDe(a), customerName: 'Cliente da parada' },
        ],
        skipped: [
          {
            id: b,
            code: await codigoDe(b),
            customerName: 'Cliente da parada',
            reason: 'ORDER_NOT_READY',
          },
        ],
      });
      // Ler a composicao nao escreve nada (a fila planejada nao e gravada).
      expect(await retrato(prisma, f)).toEqual(antes);

      // B ficou pronta entre a tela e o clique: a conferida nao sai mais.
      await prisma.order.update({
        where: { id: pedidoDeB },
        data: { status: 'READY' },
      });
      const expected = opcoes.composition?.stops.map((stop) => stop.id) ?? [];
      const recusa = await refused(
        delivery.dispatch(tenantId, f.branchId, a, 0, 'operador', null, {
          expectedStopIds: expected,
        }),
      );
      expect(recusa.body).toMatchObject({
        code: 'DELIVERY_DISPATCH_COMPOSITION_CHANGED',
        current: [a, b],
        skipped: [],
      });
      expect(await retrato(prisma, f)).toEqual(antes);

      // A tela pede as opcoes de novo e despacha a composicao nova.
      const denovo = await delivery.routeOptions(tenantId, f.branchId, a);
      expect(denovo.composition?.stops.map((stop) => stop.id)).toEqual([a, b]);
      expect(denovo.composition?.skipped).toEqual([]);
      const despacho = await delivery.dispatch(
        tenantId,
        f.branchId,
        a,
        0,
        'operador',
        null,
        {
          expectedStopIds:
            denovo.composition?.stops.map((stop) => stop.id) ?? [],
        },
      );
      expect(despacho.stops.map((stop) => stop.id)).toEqual([a, b]);
    },
  );

  ti(
    'as CHECKs da revisao recusam as formas proibidas, inclusive as que dariam NULL',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const runId = randomUUID();
      await prisma.deliveryRun.create({
        data: {
          id: runId,
          tenantId,
          branchId: f.branchId,
          courierId: f.courierId,
          dispatchedAt: new Date(),
        },
      });
      const base = {
        tenantId,
        branchId: f.branchId,
        runId,
        courierId: f.courierId,
        startPoint: { kind: 'STORE', at: new Date().toISOString() },
        sequence: [],
        legs: [],
      };
      const recusas: Array<
        [string, Prisma.DeliveryRunPlanRevisionUncheckedCreateInput]
      > = [
        // Aplicada sem numero (NULL nao passa).
        [
          'state_check',
          {
            ...base,
            baseRevision: 0,
            state: 'APPLIED',
            reason: 'DISPATCH',
            appliedAt: new Date(),
          },
        ],
        // Aplicada sem hora de aplicacao.
        [
          'state_check',
          {
            ...base,
            revision: 1,
            baseRevision: 0,
            state: 'APPLIED',
            reason: 'DISPATCH',
          },
        ],
        // Numero que nao segue a base.
        [
          'state_check',
          {
            ...base,
            revision: 3,
            baseRevision: 1,
            state: 'APPLIED',
            reason: 'OPERATOR',
            appliedAt: new Date(),
          },
        ],
        // Previa sem validade.
        [
          'state_check',
          { ...base, baseRevision: 1, state: 'PREVIEW', reason: 'OPERATOR' },
        ],
        // Previa com numero.
        [
          'state_check',
          {
            ...base,
            revision: 2,
            baseRevision: 1,
            state: 'PREVIEW',
            reason: 'OPERATOR',
            validUntil: new Date(),
          },
        ],
        // DISPATCH so na base 0; base 0 so no DISPATCH.
        [
          'reason_check',
          {
            ...base,
            revision: 2,
            baseRevision: 1,
            state: 'APPLIED',
            reason: 'DISPATCH',
            appliedAt: new Date(),
          },
        ],
        [
          'reason_check',
          {
            ...base,
            revision: 1,
            baseRevision: 0,
            state: 'APPLIED',
            reason: 'OPERATOR',
            appliedAt: new Date(),
          },
        ],
        // Motivo fora da lista.
        [
          'reason_check',
          {
            ...base,
            baseRevision: 1,
            state: 'PREVIEW',
            reason: 'CAPRICHO',
            validUntil: new Date(),
          },
        ],
        // Ciencia sem recebido; ciencia sem canal.
        [
          'document_check',
          {
            ...base,
            revision: 1,
            baseRevision: 0,
            state: 'APPLIED',
            reason: 'DISPATCH',
            appliedAt: new Date(),
            portalAcknowledgedAt: new Date(),
            acknowledgedVia: 'PORTAL',
          },
        ],
        [
          'document_check',
          {
            ...base,
            revision: 1,
            baseRevision: 0,
            state: 'APPLIED',
            reason: 'DISPATCH',
            appliedAt: new Date(),
            portalReceivedAt: new Date(),
            portalAcknowledgedAt: new Date(),
          },
        ],
        // Documento sem forma de lista.
        [
          'document_check',
          {
            ...base,
            legs: {},
            revision: 1,
            baseRevision: 0,
            state: 'APPLIED',
            reason: 'DISPATCH',
            appliedAt: new Date(),
          },
        ],
      ];
      for (const [constraint, data] of recusas) {
        await expect(
          prisma.deliveryRunPlanRevision.create({ data }),
        ).rejects.toThrow(`DeliveryRunPlanRevision_${constraint}`);
      }
      // As formas que os escritores gravam passam.
      await prisma.deliveryRunPlanRevision.create({
        data: {
          ...base,
          revision: 1,
          baseRevision: 0,
          state: 'APPLIED',
          reason: 'DISPATCH',
          appliedAt: new Date(),
        },
      });
      await prisma.deliveryRunPlanRevision.create({
        data: {
          ...base,
          baseRevision: 1,
          state: 'PREVIEW',
          reason: 'STOP_CANCELLED',
          validUntil: new Date(),
        },
      });
      await expect(
        prisma.deliveryRun.updateMany({
          where: { id: runId, tenantId, branchId: f.branchId },
          data: { planRevision: 0 },
        }),
      ).rejects.toThrow('DeliveryRun_planRevision_check');
    },
  );

  ti(
    'a fila nao fica travada enquanto o roteirizador responde, mesmo dentro da transacao ambiente',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.53,
      });
      const b = await seedStop(prisma, f, {
        status: 'PENDING',
        latitude: -23.5,
      });
      await buildDelivery(prisma, legRouter('osrm')).assign(
        tenantId,
        f.branchId,
        a,
        f.courierId,
      );
      await buildDelivery(prisma, legRouter('osrm')).assign(
        tenantId,
        f.branchId,
        b,
        f.courierId,
      );
      // A fila "velha": B antes de A. O plano do despacho reordena (A e mais
      // perto da loja), e e essa escrita que antes travava as linhas.
      await prisma.deliveryOrder.updateMany({
        where: { id: b, tenantId, branchId: f.branchId },
        data: { routeSeq: 1 },
      });
      await prisma.deliveryOrder.updateMany({
        where: { id: a, tenantId, branchId: f.branchId },
        data: { routeSeq: 2 },
      });

      const portao = createGate();
      const routing = legRouter('osrm', () => portao.waitIfArmed());
      const delivery = buildDelivery(prisma, routing);
      // O despacho dentro de uma unidade de trabalho ambiente, como o
      // interceptor da idempotencia o executa em producao.
      const despachando = prisma.$transaction((tx) =>
        prisma.runWithTransaction(tx, () =>
          delivery.dispatch(tenantId, f.branchId, a),
        ),
      );
      await portao.hit;

      // Com o roteirizador parado, outra sessao trava as duas linhas ASSIGNED
      // SEM esperar: nenhuma esta presa pelo despacho.
      const livres = await prismaB.$transaction(async (tx) => {
        const linhas: string[] = [];
        for (const id of [a, b]) {
          const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            SELECT "id" FROM "DeliveryOrder"
            WHERE "id" = ${id}
              AND "tenantId" = ${tenantId}
              AND "branchId" = ${f.branchId}
            FOR UPDATE NOWAIT
          `);
          linhas.push(...rows.map((row) => row.id));
        }
        return linhas;
      });
      expect(livres.sort()).toEqual([a, b].sort());

      portao.release();
      const despacho = await despachando;
      // A ordem planejada foi gravada na transacao da saida.
      expect(despacho.stops.map((stop) => [stop.id, stop.routeSeq])).toEqual([
        [a, 1],
        [b, 2],
      ]);
    },
  );
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type Branch = { tenantId: string; branchId: string; courierId: string };

const LOJA: [number, number] = [-46.63, -23.55];

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  status: CourierStatus = 'AVAILABLE',
): Promise<Branch> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina do Plano',
      slug: `run-plan-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const courierId = randomUUID();
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Joao da moto',
      status,
      isActive: true,
    },
  });
  return { tenantId, branchId, courierId };
}

async function seedStop(
  prisma: PrismaService,
  f: Branch,
  seed: { status: DeliveryStatus; latitude: number },
): Promise<string> {
  const id = randomUUID();
  await prisma.deliveryOrder.create({
    data: {
      id,
      tenantId: f.tenantId,
      branchId: f.branchId,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente da parada',
      addressLine: 'Rua das Paradas, 10',
      latitude: seed.latitude,
      longitude: -46.63,
      totalCents: 3_000,
      status: seed.status,
    },
  });
  return id;
}

/** O que um despacho recusado nao pode ter mudado. */
async function retrato(prisma: PrismaService, f: Branch) {
  const scope = { tenantId: f.tenantId, branchId: f.branchId };
  const [stops, runs, planos, couriers] = await Promise.all([
    prisma.deliveryOrder.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.deliveryRun.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.deliveryRunPlanRevision.findMany({
      where: scope,
      orderBy: { id: 'asc' },
    }),
    prisma.courier.findMany({ where: scope, orderBy: { id: 'asc' } }),
  ]);
  return { stops, runs, planos, couriers };
}

function leg(
  from: Record<string, unknown>,
  to: Record<string, unknown>,
  de: [number, number],
  para: [number, number],
) {
  return {
    from,
    to,
    geometry: [de, para],
    geometrySource: 'osrm',
    durationSec: 600,
    distanceMeters: 2_400,
    estimateBasis: 'ROUTER',
  };
}

/**
 * Roteirizador que devolve, para cada trecho, a linha [origem, destino] em
 * [lng, lat] — pernas distintas, para a prova saber qual trecho foi gravado.
 */
function legRouter(source: string, beforeAnswer?: () => Promise<void>) {
  return {
    routes: jest.fn(
      async (
        de: { lat: number; lng: number },
        para: { lat: number; lng: number },
      ) => {
        if (beforeAnswer) await beforeAnswer();
        return [
          {
            geometry: [
              [de.lng, de.lat],
              [para.lng, para.lat],
            ],
            durationSec: 600,
            distanceMeters: 2_400,
            source,
            liveTraffic: false,
            index: 0,
            label: 'Mais rapida',
            congestion: 'LOW',
            trafficDelaySec: null,
          },
        ];
      },
    ),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
}

function buildAudit() {
  return {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
}

const realtimeStub = {
  emitToBranch: jest.fn(),
  emitToSession: jest.fn(),
} as unknown as RealtimeService;

function buildDelivery(
  prisma: PrismaService,
  routing: ReturnType<typeof legRouter>,
): DeliveryService {
  return new DeliveryService(
    prisma,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    buildAudit() as unknown as AuditLogService,
    realtimeStub,
    {} as never,
    new IdempotencyService(prisma),
  );
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}

async function refused(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return {
        status: error.getStatus(),
        body: error.getResponse() as Record<string, unknown>,
      };
    }
    throw error;
  }
  throw new Error('esperava recusa');
}

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

/** Portao de um lado so: a PRIMEIRA chamada espera; as outras nao. */
function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((resolve) => (resolveHit = resolve));
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
  return {
    hit,
    async waitIfArmed() {
      if (!armed) return;
      armed = false;
      resolveHit();
      await released;
    },
    release: () => resolveRelease(),
  };
}
