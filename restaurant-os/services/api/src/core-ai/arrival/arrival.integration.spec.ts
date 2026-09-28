import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../../testing/tenant-integration-harness';
import { ArrivalController } from './arrival.controller';
import { ArrivalDataService } from './arrival-data.service';
import { ArrivalConfigService } from './arrival-config';
import {
  ArrivalQualityConfigService,
  SINAPSE_PACKAGING_AUDIT_ACTION,
  SINAPSE_QUALITY_CHANGED_EVENT,
  SINAPSE_QUALITY_RULE_AUDIT_ACTION,
  SINAPSE_QUALITY_TARGET_NOT_FOUND,
} from './arrival-quality-config';
import { AuditLogService } from '../../audit/audit.service';
import {
  ArrivalService,
  SINAPSE_ARRIVAL_ACTOR,
  SINAPSE_ARRIVAL_DECISION_TYPE,
  SINAPSE_ARRIVAL_MODE_ENV,
  SINAPSE_PLAN_EXPIRED,
  SINAPSE_STOPS_ALREADY_ACCEPTED,
} from './arrival.service';
import { PLAN_TTL_SEC } from '../routing/run-planner';
import { isPiiKey, type DecisionRecord } from './decision-log';

/**
 * SINAPSE CHEGADA contra o Postgres descartavel: E01, E02, E03 e E05 da
 * matriz de cenarios, mais o isolamento por filial da acao do operador.
 *
 * Cada cenario semeia a PROPRIA filial (mesmo tenant): a Sinapse le a filial
 * inteira, e uma parada de outro cenario mudaria o plano.
 */
describe('Sinapse Chegada — integracao', () => {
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
    prisma = fixture.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();

    tenantId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Sinapse chegada tenant',
        slug: `sinapse-arrival-${randomUUID()}`,
      },
    });
    // 8.3: o modo efetivo e o menor de tres camadas. Este tenant liberou o
    // ASSIST; cada filial semeada pede ASSIST (`seedBranch`); o ambiente de
    // cada cenario (`services`) e o teto que decide.
    await fixture.runInTenant(tenantId, () =>
      prisma.tenantFeatureFlagEvent.create({
        data: {
          tenantId,
          key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED',
          beforeEnabled: false,
          afterEnabled: true,
          revision: 1,
          actorId: 'dono-sinapse',
          reason: 'piloto da Sinapse',
        },
      }),
    );
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  function services(mode: 'OFF' | 'OBSERVE' | 'ASSIST') {
    const config = {
      get: jest.fn((key: string) =>
        key === SINAPSE_ARRIVAL_MODE_ENV ? mode : undefined,
      ),
    } as unknown as ConfigService;
    const service = new ArrivalService(
      prisma,
      new ArrivalDataService(prisma),
      config,
    );
    const realtime = { emitToBranch: jest.fn() };
    const configService = new ArrivalConfigService(
      prisma,
      config,
      new AuditLogService(prisma),
      realtime as never,
    );
    const qualityService = new ArrivalQualityConfigService(
      prisma,
      new AuditLogService(prisma),
      realtime as never,
    );
    return {
      service,
      configService,
      qualityService,
      realtime,
      controller: new ArrivalController(service, configService, qualityService),
    };
  }

  interface BranchSeed {
    branchId: string;
    stationId: string;
    userId: string;
  }

  async function seedBranch(
    branchMode: 'OFF' | 'OBSERVE' | 'ASSIST' | null = 'ASSIST',
  ): Promise<BranchSeed> {
    const branchId = randomUUID();
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Pizzaria da Sinapse',
        slug: `sinapse-${randomUUID()}`,
        latitude: -23.55,
        longitude: -46.63,
      },
    });
    const station = await prisma.kitchenStation.create({
      data: { tenantId, branchId, name: 'Forno' },
      select: { id: true },
    });
    if (branchMode !== null) {
      await prisma.sinapseArrivalBranchConfig.create({
        data: { tenantId, branchId, mode: branchMode },
      });
    }
    return {
      branchId,
      stationId: station.id,
      userId: `operador-${randomUUID()}`,
    };
  }

  async function seedCourier(
    branchId: string,
    status: 'AVAILABLE' | 'ON_ROUTE' | 'OFFLINE',
  ) {
    return prisma.courier.create({
      data: { tenantId, branchId, name: 'Motoboy', status, isActive: true },
      select: { id: true },
    });
  }

  /**
   * Pedido de cozinha com um item (10 min de regra) + entrega PENDING.
   * `kitchen: 'ready'` deixa a comanda READY com hora; `'started'` deixa a
   * comanda IN_PREPARATION desde `startedMinutesAgo`.
   */
  async function seedDelivery(
    seed: BranchSeed,
    options: {
      kitchen: 'ready' | 'started';
      startedMinutesAgo?: number;
      readyMinutesAgo?: number;
      lat?: number;
      lng?: number;
      /** Pedido do link publico agendado para esta hora (C02). */
      scheduledFor?: Date;
      /** Vinculo de canal com esta logistica (C08). */
      deliveredBy?: 'IFOOD' | 'MERCHANT';
      /**
       * `Order.status` explicito (8.2). Padrao: o que o servico da cozinha
       * grava — READY quando a comanda esta pronta, IN_PREPARATION senao.
       */
      orderStatus?: 'IN_PREPARATION' | 'READY';
      /** Entrega ja atribuida a este entregador (ASSIGNED). */
      courierId?: string;
      /** Quantidade do item (a carga da parada, em itens). */
      quantity?: number;
      /** Produto ja semeado (8.5: alvo de regra); senao, um novo. */
      productId?: string;
      /** Categoria do produto novo (8.5). */
      categoryId?: string;
    },
  ) {
    const kitchenReady = options.kitchen === 'ready';
    const orderStatus =
      options.orderStatus ?? (kitchenReady ? 'READY' : 'IN_PREPARATION');
    const product = options.productId
      ? { id: options.productId }
      : await prisma.product.create({
          data: {
            tenantId,
            branchId: seed.branchId,
            kitchenStationId: seed.stationId,
            name: 'Pizza',
            priceCents: 5_000,
            preparationTimeMinutes: 10,
            ...(options.categoryId ? { categoryId: options.categoryId } : {}),
          },
          select: { id: true },
        });
    const order = await prisma.order.create({
      data: {
        tenantId,
        branchId: seed.branchId,
        channel: 'DELIVERY',
        status: orderStatus,
        createdBy: seed.userId,
        customerName: 'Cliente Sigiloso',
        customerPhone: '11999990000',
      },
      select: { id: true },
    });
    await prisma.orderItem.create({
      data: {
        tenantId,
        branchId: seed.branchId,
        orderId: order.id,
        productId: product.id,
        kitchenStationId: seed.stationId,
        quantity: options.quantity ?? 1,
        unitPriceCents: 5_000,
        status: kitchenReady ? 'READY' : 'IN_PREPARATION',
      },
    });
    await prisma.kitchenTicket.create({
      data: {
        tenantId,
        branchId: seed.branchId,
        orderId: order.id,
        kitchenStationId: seed.stationId,
        createdAt: at(-(options.startedMinutesAgo ?? 12) - 1),
        ...(options.kitchen === 'ready'
          ? {
              status: 'READY',
              startedAt: at(-(options.readyMinutesAgo ?? 3) - 9),
              readyAt: at(-(options.readyMinutesAgo ?? 3)),
            }
          : {
              status: 'IN_PREPARATION',
              startedAt: at(-(options.startedMinutesAgo ?? 4)),
            }),
      },
    });
    const delivery = await prisma.deliveryOrder.create({
      data: {
        tenantId,
        branchId: seed.branchId,
        orderId: order.id,
        code: `#D-${randomUUID().slice(0, 4)}`,
        customerName: 'Cliente Sigiloso',
        phone: '11999990000',
        addressLine: 'Rua Secreta, 123',
        neighborhood: 'Centro',
        latitude: options.lat ?? -23.552,
        longitude: options.lng ?? -46.632,
        items: [{ name: 'Pizza', qty: 1 }],
        totalCents: 5_000,
        status: options.courierId ? 'ASSIGNED' : 'PENDING',
        courierId: options.courierId ?? null,
        promisedDeadlineAt: at(40),
      },
      select: { id: true },
    });
    if (options.scheduledFor) {
      await prisma.publicOrderTicket.create({
        data: {
          tenantId,
          branchId: seed.branchId,
          orderId: order.id,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID(),
          channel: 'DELIVERY',
          customerName: 'Cliente Sigiloso',
          customerPhone: '11999990000',
          paymentIntent: 'CASH_ON_DELIVERY',
          itemsSnapshot: [],
          subtotalCents: 5_000,
          totalCents: 5_000,
          menuEtag: 'etag-sinapse',
          scheduledFor: options.scheduledFor,
          expiresAt: new Date(options.scheduledFor.getTime() + 3_600_000),
          sourceIpHash: 'hash-sinapse',
          status: 'ACCEPTED',
        },
      });
    }
    if (options.deliveredBy) {
      const connection = await prisma.integrationConnection.create({
        data: {
          tenantId,
          branchId: seed.branchId,
          provider: 'ifood',
          displayName: 'iFood da Sinapse',
        },
        select: { id: true },
      });
      await prisma.channelOrderLink.create({
        data: {
          tenantId,
          branchId: seed.branchId,
          connectionId: connection.id,
          merchantRef: 'merchant-sinapse',
          externalId: randomUUID(),
          orderId: order.id,
          externalStatus: 'CONFIRMED',
          authorityMode: 'CONTROL_PLANE_READ',
          sourceChecksum: 'checksum-sinapse',
          orderTiming: 'IMMEDIATE',
          deliveredBy: options.deliveredBy,
        },
      });
    }
    return { orderId: order.id, deliveryId: delivery.id };
  }

  function actor(seed: BranchSeed) {
    return {
      sub: seed.userId,
      tenantId,
      branchId: seed.branchId,
      email: 'operador@example.com',
    };
  }

  async function conflictBody(
    pending: Promise<unknown>,
  ): Promise<Record<string, unknown>> {
    try {
      await pending;
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      return (error as ConflictException).getResponse() as Record<
        string,
        unknown
      >;
    }
    throw new Error('esperava 409');
  }

  ti(
    'E01: dois pedidos prontos e um entregador disponivel -> DEPART_NOW com os dois',
    async () => {
      const seed = await seedBranch();
      const courier = await seedCourier(seed.branchId, 'AVAILABLE');
      const a = await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.552,
        lng: -46.632,
      });
      const b = await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.553,
        lng: -46.634,
      });

      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);

      expect(out.mode).toBe('ASSIST');
      expect(out.plan?.status).toBe('FEASIBLE');
      expect(out.plan?.runs).toHaveLength(1);
      expect(out.plan?.dataQuality.matrixSource).toBe('estimate');
      expect(out.suggestion).toMatchObject({
        kind: 'DEPART_NOW',
        courierId: courier.id,
        departAt: NOW.toISOString(),
        waitingForStopIds: [],
      });
      expect([...out.suggestion!.stopIds].sort()).toEqual(
        [a.deliveryId, b.deliveryId].sort(),
      );
      expect(out.stops.map((s) => s.readyBasis)).toEqual([
        'observed',
        'observed',
      ]);
      expect(out.stops.every((s) => s.quality === 'UNKNOWN')).toBe(true);
      expect(out.missing).toEqual([]);
      expect(out.decisionId).toEqual(expect.any(String));
    },
  );

  ti(
    'E02: um pronto e um previsto para daqui a 6 min -> WAIT_FOR_READY com waitingForStopIds',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      const ready = await seedDelivery(seed, { kitchen: 'ready' });
      const cooking = await seedDelivery(seed, {
        kitchen: 'started',
        startedMinutesAgo: 4,
        lat: -23.553,
        lng: -46.634,
      });

      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);

      expect(out.plan?.runs).toHaveLength(1);
      expect(out.suggestion).toMatchObject({
        kind: 'WAIT_FOR_READY',
        departAt: at(6).toISOString(),
        waitingForStopIds: [cooking.deliveryId],
      });
      expect([...out.suggestion!.stopIds].sort()).toEqual(
        [ready.deliveryId, cooking.deliveryId].sort(),
      );
      const forecast = out.stops.find((s) => s.id === cooking.deliveryId);
      expect(forecast).toMatchObject({
        readyBasis: 'forecast',
        readyAt: at(6).toISOString(),
      });
      expect(out.stops.find((s) => s.id === ready.deliveryId)?.readyBasis).toBe(
        'observed',
      );

      // A cozinha recebe a dica derivada do MESMO plano: a parada em preparo e
      // a que segura a saida; pronta ate a saida menos a folga de coleta.
      // 26/09/2026 (B4): a parada ja PRONTA (observada) deixou de ganhar
      // dica — nao ha o que pedir a cozinha. Eram duas dicas; e uma.
      const hints = await service.departureHints(tenantId, seed.branchId, NOW);
      expect(hints.hints).toHaveLength(1);
      expect(
        hints.hints.find((h) => h.deliveryId === cooking.deliveryId),
      ).toMatchObject({
        orderId: cooking.orderId,
        departAt: at(6).toISOString(),
        readyBy: at(4).toISOString(),
        runStopCount: 2,
        blocking: true,
      });
      expect(
        hints.hints.find((h) => h.deliveryId === ready.deliveryId),
      ).toBeUndefined();
      // E a doca e a cozinha apontam para a MESMA parada (M3).
      expect(out.suggestion?.waitingForStopIds).toEqual([cooking.deliveryId]);
    },
  );

  ti(
    'E-novo (M1, 26/09/2026): entregador NA RUA com retorno previsto vencido nunca vira DEPART_NOW; o motivo diz a hora no fuso da filial',
    async () => {
      const seed = await seedBranch();
      const courier = await seedCourier(seed.branchId, 'ON_ROUTE');
      // A corrida aberta dele deveria ter voltado as 17:53Z (14:53 em Sao
      // Paulo, o fuso padrao da filial); agora sao 18:00Z e ele nao voltou.
      const corrida = await prisma.deliveryRun.create({
        data: {
          tenantId,
          branchId: seed.branchId,
          courierId: courier.id,
          dispatchedAt: at(-30),
          returnDueAt: at(-7),
        },
        select: { id: true },
      });
      // A corrida e a FISICAMENTE ativa (Entregas V3, 5.1): a parada dela foi
      // entregue (relato do motoboy) e ninguem registrou a volta — ele esta
      // VOLTANDO. Uma corrida sem parada nenhuma nao prende ninguem.
      await prisma.deliveryOrder.create({
        data: {
          tenantId,
          branchId: seed.branchId,
          code: `#D-${randomUUID().slice(0, 4)}`,
          customerName: 'Cliente Sigiloso',
          addressLine: 'Rua Secreta, 456',
          latitude: -23.56,
          longitude: -46.64,
          totalCents: 4_000,
          status: 'DELIVERED',
          courierId: courier.id,
          runId: corrida.id,
          dispatchedAt: at(-30),
          deliveredAt: at(-16),
          courierReportedDeliveredAt: at(-16),
        },
      });
      const a = await seedDelivery(seed, { kitchen: 'ready' });

      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);

      expect(out.plan?.status).toBe('FEASIBLE');
      expect(out.plan?.runs).toHaveLength(1);
      // O planner calcula a saida a partir de agora e diz que a previsao
      // venceu — sem inventar atraso.
      expect(out.plan?.runs[0].departAt).toBe(NOW.toISOString());
      expect(out.plan?.runs[0].reasons.join(' ')).toContain(
        `retorno previsto de ${courier.id} (14:53) vencido`,
      );
      // A doca NAO ouve "sair agora": a pessoa nao esta na loja.
      expect(out.suggestion).toMatchObject({
        kind: 'WAIT_FOR_READY',
        courierId: courier.id,
        stopIds: [a.deliveryId],
        departAt: NOW.toISOString(),
        waitingForStopIds: [],
      });
      expect(out.suggestion?.reasons).toContain(
        `retorno previsto (14:53) vencido; entregador ${courier.id} ainda em rota`,
      );
      expect(out.suggestion?.reasons.join(' ')).not.toContain(
        'disponivel agora',
      );
      // Parada pronta (observada): a cozinha nao recebe dica (B4).
      const hints = await service.departureHints(tenantId, seed.branchId, NOW);
      expect(hints.hints).toEqual([]);
      // O registro guarda a sugestao que a doca viu.
      const row = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: out.decisionId!, tenantId, branchId: seed.branchId },
      });
      const record = row.decisionData as unknown as DecisionRecord;
      expect(
        (record.recommendation as { suggestion: { kind: string } }).suggestion
          .kind,
      ).toBe('WAIT_FOR_READY');
      expect(record.dataQuality.notes).not.toContain(
        'fuso da filial ausente ou nao reconhecido: horas dos motivos em UTC',
      );
    },
  );

  ti(
    'E03: sem entregador (todos OFFLINE) -> NO_COURIER; plano INFEASIBLE com o motivo',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'OFFLINE');
      const a = await seedDelivery(seed, { kitchen: 'ready' });

      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);

      expect(out.plan?.status).toBe('INFEASIBLE');
      expect(out.plan?.runs).toEqual([]);
      expect(out.suggestion).toMatchObject({
        kind: 'NO_COURIER',
        courierId: null,
        stopIds: [a.deliveryId],
        departAt: null,
      });
      expect(out.plan?.violations[0]).toMatchObject({
        code: 'NO_COURIER',
        stopId: a.deliveryId,
      });
    },
  );

  ti(
    'OBSERVE: calcula e registra, mas a doca e a cozinha nao veem sugestao',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      await seedDelivery(seed, { kitchen: 'ready' });

      const { service } = services('OBSERVE');
      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(out.mode).toBe('OBSERVE');
      expect(out.suggestion).toBeNull();
      expect(out.plan?.runs).toHaveLength(1);
      expect(out.decisionId).toEqual(expect.any(String));
      const hints = await service.departureHints(tenantId, seed.branchId, NOW);
      expect(hints.hints).toEqual([]);

      const row = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: out.decisionId!, tenantId, branchId: seed.branchId },
      });
      expect((row.decisionData as unknown as DecisionRecord).mode).toBe(
        'OBSERVE',
      );
    },
  );

  ti(
    'E05: registro persistido e redigido; a acao do operador entra pela rota POST; dedupe por inputsDigest',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      await seedDelivery(seed, { kitchen: 'ready' });

      const { service, controller } = services('ASSIST');
      const first = await service.departures(tenantId, seed.branchId, NOW);
      const again = await service.departures(
        tenantId,
        seed.branchId,
        new Date(NOW.getTime() + 20_000),
      );
      expect(again.decisionId).toBe(first.decisionId);
      await expect(
        prisma.aiDecisionLog.count({
          where: {
            tenantId,
            branchId: seed.branchId,
            decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
          },
        }),
      ).resolves.toBe(1);

      const stored = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: first.decisionId!, tenantId, branchId: seed.branchId },
      });
      expect(stored.decidedBy).toBe(SINAPSE_ARRIVAL_ACTOR);
      const record = stored.decisionData as unknown as DecisionRecord;
      expect(record).toMatchObject({
        kind: 'RUN_PLAN',
        mode: 'ASSIST',
        tenantId,
        branchId: seed.branchId,
        operatorAction: null,
        inputsVersion: 'sinapse.arrival.run-plan.v3',
      });
      const keys = new Set<string>();
      collectKeys(record, keys);
      expect([...keys].filter((k) => isPiiKey(k))).toEqual([]);
      const json = JSON.stringify(record);
      for (const forbidden of [
        'Cliente Sigiloso',
        '11999990000',
        'Rua Secreta',
        '-23.55',
        '-46.63',
      ]) {
        expect(json).not.toContain(forbidden);
      }

      const acted = await controller.action(
        {
          sub: seed.userId,
          tenantId,
          branchId: seed.branchId,
          email: 'operador@example.com',
        },
        first.decisionId!,
        { action: 'OVERRIDDEN', overrideReason: 'cliente pediu para esperar' },
      );
      expect(acted).toEqual({
        decisionId: first.decisionId,
        operatorAction: 'OVERRIDDEN',
        overrideReason: 'cliente pediu para esperar',
      });
      const after = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: first.decisionId!, tenantId, branchId: seed.branchId },
      });
      expect(after.decidedBy).toBe(seed.userId);
      expect(after.decisionData).toMatchObject({
        operatorAction: 'OVERRIDDEN',
        overrideReason: 'cliente pediu para esperar',
        inputsDigest: record.inputsDigest,
      });
    },
  );

  ti(
    'C02 (27/09/2026): pedido do link agendado alem da janela de preparo nao entra no plano de agora; dentro da janela entra',
    async () => {
      const seed = await seedBranch();
      const courier = await seedCourier(seed.branchId, 'AVAILABLE');
      const agora = await seedDelivery(seed, { kitchen: 'ready' });
      const amanha = await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.553,
        lng: -46.634,
        scheduledFor: at(24 * 60),
      });
      // 30 min a frente e a janela padrao e 40: o preparo ja comecou.
      const logo = await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.554,
        lng: -46.633,
        scheduledFor: at(30),
      });

      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);

      expect(out.stops.map((s) => s.id).sort()).toEqual(
        [agora.deliveryId, logo.deliveryId].sort(),
      );
      expect(out.stops.some((s) => s.id === amanha.deliveryId)).toBe(false);
      expect(out.missing).toContain('stops:scheduled:1');
      expect(out.suggestion).toMatchObject({
        kind: 'DEPART_NOW',
        courierId: courier.id,
      });
      expect(out.suggestion?.stopIds).not.toContain(amanha.deliveryId);
      const row = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: out.decisionId!, tenantId, branchId: seed.branchId },
      });
      const record = row.decisionData as unknown as DecisionRecord;
      expect(record.dataQuality.notes).toContain(
        'agendamento: 1 entrega(s) com pedido agendado cujo preparo ainda nao comecou fora do plano (link publico: janela de 40 min; canal: inicio do preparo do parceiro)',
      );
      // R2-B6: os codigos viajam na resposta e no registro.
      expect(out.suggestion?.reasonCodes).toEqual([
        { code: 'DEPART_NOW', params: { courierId: courier.id, count: 2 } },
      ]);
    },
  );

  ti(
    'C08 (27/09/2026): entrega com logistica do parceiro (deliveredBy IFOOD) nao entra no plano; MERCHANT e frota propria',
    async () => {
      const seed = await seedBranch();
      const courier = await seedCourier(seed.branchId, 'AVAILABLE');
      const parceiro = await seedDelivery(seed, {
        kitchen: 'ready',
        deliveredBy: 'IFOOD',
      });
      const casa = await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.553,
        lng: -46.634,
        deliveredBy: 'MERCHANT',
      });

      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);

      expect(out.stops.map((s) => s.id)).toEqual([casa.deliveryId]);
      expect(out.missing).toContain('stops:partner-logistics:1');
      expect(out.suggestion).toMatchObject({
        kind: 'DEPART_NOW',
        courierId: courier.id,
        stopIds: [casa.deliveryId],
      });
      expect(out.suggestion?.stopIds).not.toContain(parceiro.deliveryId);
      const hints = await service.departureHints(tenantId, seed.branchId, NOW);
      expect(hints.hints.map((h) => h.deliveryId)).not.toContain(
        parceiro.deliveryId,
      );
      const row = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: out.decisionId!, tenantId, branchId: seed.branchId },
      });
      expect(
        (row.decisionData as unknown as DecisionRecord).dataQuality.notes,
      ).toContain(
        'logistica do parceiro: 1 entrega(s) com entregador do parceiro (iFood) fora do plano; a frota da casa nao as leva',
      );
    },
  );

  ti(
    'E05 (27/09/2026): aceitar plano expirado e 409 SINAPSE_PLAN_EXPIRED sem gravar; sobrescrever continua aceito',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      await seedDelivery(seed, { kitchen: 'ready' });
      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);

      const body = await conflictBody(
        service.recordAction(
          tenantId,
          seed.branchId,
          out.decisionId!,
          'ACCEPTED',
          undefined,
          seed.userId,
          new Date(NOW.getTime() + PLAN_TTL_SEC * 1000),
        ),
      );
      expect(body).toMatchObject({
        code: SINAPSE_PLAN_EXPIRED,
        decisionId: out.decisionId,
      });
      const untouched = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: out.decisionId!, tenantId, branchId: seed.branchId },
      });
      expect(untouched.decidedBy).toBe(SINAPSE_ARRIVAL_ACTOR);
      expect(
        (untouched.decisionData as unknown as DecisionRecord).operatorAction,
      ).toBeNull();

      // Pela rota (relogio de verdade, plano de 26/09): o mesmo 409.
      const { controller } = services('ASSIST');
      await expect(
        controller.action(actor(seed), out.decisionId!, {
          action: 'ACCEPTED',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        controller.action(actor(seed), out.decisionId!, {
          action: 'OVERRIDDEN',
          overrideReason: 'saiu com outro entregador',
        }),
      ).resolves.toMatchObject({ operatorAction: 'OVERRIDDEN' });
    },
  );

  ti(
    'E05 (27/09/2026): duas decisoes com parada em comum — a segunda aceitacao e 409; a mesma decisao aceita duas vezes da o mesmo resultado',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      const a = await seedDelivery(seed, { kitchen: 'ready' });
      const b = await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.553,
        lng: -46.634,
      });
      const { service } = services('ASSIST');
      const d1 = await service.departures(tenantId, seed.branchId, NOW);
      await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.554,
        lng: -46.633,
      });
      const d2 = await service.departures(
        tenantId,
        seed.branchId,
        new Date(NOW.getTime() + 10_000),
      );
      expect(d2.decisionId).not.toBe(d1.decisionId);

      // A mesma decisao, duas aceitacoes simultaneas: o mesmo resultado.
      const acceptAt = new Date(NOW.getTime() + 20_000);
      const [one, two] = await Promise.all(
        [seed.userId, `outro-${seed.userId}`].map((user) =>
          service.recordAction(
            tenantId,
            seed.branchId,
            d1.decisionId!,
            'ACCEPTED',
            undefined,
            user,
            acceptAt,
          ),
        ),
      );
      expect(two).toEqual(one);
      expect(one).toEqual({
        decisionId: d1.decisionId,
        operatorAction: 'ACCEPTED',
        overrideReason: null,
      });

      const body = await conflictBody(
        service.recordAction(
          tenantId,
          seed.branchId,
          d2.decisionId!,
          'ACCEPTED',
          undefined,
          seed.userId,
          new Date(NOW.getTime() + 25_000),
        ),
      );
      expect(body).toMatchObject({
        code: SINAPSE_STOPS_ALREADY_ACCEPTED,
        decisionId: d2.decisionId,
        acceptedDecisionId: d1.decisionId,
      });
      expect([...(body.stopIds as string[])].sort()).toEqual(
        [a.deliveryId, b.deliveryId].sort(),
      );
      const second = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: d2.decisionId!, tenantId, branchId: seed.branchId },
      });
      expect(
        (second.decisionData as unknown as DecisionRecord).operatorAction,
      ).toBeNull();
    },
  );

  ti(
    'E05 (27/09/2026): duas decisoes com parada em comum aceitas AO MESMO TEMPO — a trava da filial deixa passar uma so',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      await seedDelivery(seed, { kitchen: 'ready' });
      const { service } = services('ASSIST');
      const d1 = await service.departures(tenantId, seed.branchId, NOW);
      await seedDelivery(seed, {
        kitchen: 'ready',
        lat: -23.553,
        lng: -46.634,
      });
      const d2 = await service.departures(
        tenantId,
        seed.branchId,
        new Date(NOW.getTime() + 10_000),
      );
      const acceptAt = new Date(NOW.getTime() + 20_000);
      const results = await Promise.allSettled(
        [d1.decisionId!, d2.decisionId!].map((id) =>
          service.recordAction(
            tenantId,
            seed.branchId,
            id,
            'ACCEPTED',
            undefined,
            seed.userId,
            acceptAt,
          ),
        ),
      );
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);
      expect(
        (rejected[0].reason as ConflictException).getResponse(),
      ).toMatchObject({ code: SINAPSE_STOPS_ALREADY_ACCEPTED });
      await expect(
        prisma.aiDecisionLog.count({
          where: {
            tenantId,
            branchId: seed.branchId,
            decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
            decisionData: { path: ['operatorAction'], equals: 'ACCEPTED' },
          },
        }),
      ).resolves.toBe(1);
    },
  );

  /**
   * 8.2 (V3-AI04): uma corrida desta filial para o entregador — na rua (sem
   * `returnedAt`, com uma parada DISPATCHED) ou recolhida (`returnedAt`).
   */
  async function seedRun(
    seed: BranchSeed,
    courierId: string,
    options: { returnDueAt: Date; returnedAt: Date | null },
  ) {
    const run = await prisma.deliveryRun.create({
      data: {
        tenantId,
        branchId: seed.branchId,
        courierId,
        dispatchedAt: at(-30),
        returnDueAt: options.returnDueAt,
        returnedAt: options.returnedAt,
        returnSource: options.returnedAt ? 'COLLECT' : null,
        closedAt: options.returnedAt,
      },
      select: { id: true },
    });
    await prisma.deliveryOrder.create({
      data: {
        tenantId,
        branchId: seed.branchId,
        code: `#R-${randomUUID().slice(0, 4)}`,
        customerName: 'Cliente Sigiloso',
        phone: '11999990000',
        addressLine: 'Rua Secreta, 456',
        neighborhood: 'Centro',
        latitude: -23.556,
        longitude: -46.636,
        items: [{ name: 'Pizza', qty: 1 }],
        totalCents: 5_000,
        courierId,
        runId: run.id,
        dispatchedAt: at(-30),
        status: options.returnedAt ? 'DELIVERED' : 'DISPATCHED',
        ...(options.returnedAt
          ? { deliveredAt: at(-20), returnedAt: options.returnedAt }
          : {}),
      },
    });
    return run;
  }

  ti(
    '8.2 predicado unico: comanda pronta com o pedido ainda nao PRONTO (o despacho recusaria) nao e "sair agora"',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      await seedDelivery(seed, {
        kitchen: 'ready',
        orderStatus: 'IN_PREPARATION',
      });
      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(out.stops[0].readyBasis).toBe('forecast');
      expect(out.suggestion?.kind).not.toBe('DEPART_NOW');
      expect(out.suggestion?.applicable).toBe(false);
    },
  );

  ti(
    '8.2 comanda em preparo ha 40 min (regra de 10) e entregador com volta vencida ha 5 min: WAIT com os dois bloqueios, fora da virada do minuto; a cozinha ouve que quem segura e o entregador',
    async () => {
      const seed = await seedBranch();
      const courier = await seedCourier(seed.branchId, 'ON_ROUTE');
      await seedRun(seed, courier.id, {
        returnDueAt: at(-5),
        returnedAt: null,
      });
      const pedido = await seedDelivery(seed, {
        kitchen: 'started',
        startedMinutesAgo: 40,
      });
      // 18:00:30: a previsao vencida fica presa no PROXIMO minuto (18:01);
      // pela hora ela seria futura — so `forecastExpired` diz que venceu.
      const later = new Date(NOW.getTime() + 30_000);
      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, later);
      expect(out.stops[0]).toMatchObject({
        id: pedido.deliveryId,
        readyBasis: 'forecast',
        forecastExpired: true,
      });
      expect(out.suggestion).toMatchObject({
        kind: 'WAIT_FOR_READY',
        courierId: courier.id,
        applicable: false,
      });
      expect(out.suggestion?.blockers.map((b) => b.kind)).toEqual([
        'KITCHEN_FORECAST_EXPIRED',
        'COURIER_RETURN_OVERDUE',
      ]);
      const hints = await service.departureHints(
        tenantId,
        seed.branchId,
        later,
      );
      expect(hints.hints).toHaveLength(1);
      expect(hints.hints[0]).toMatchObject({
        deliveryId: pedido.deliveryId,
        blockedBy: 'COURIER',
      });
    },
  );

  ti(
    '8.2 entregador recolhido que ja tem a proxima parada ATRIBUIDA (continua ON_ROUTE) esta presente no plano: DEPART_NOW com ele',
    async () => {
      const seed = await seedBranch();
      const courier = await seedCourier(seed.branchId, 'ON_ROUTE');
      await seedRun(seed, courier.id, {
        returnDueAt: at(-10),
        returnedAt: at(-2),
      });
      const proxima = await seedDelivery(seed, {
        kitchen: 'ready',
        courierId: courier.id,
      });
      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(out.missing).not.toContain(`courier:${courier.id}:availableAt`);
      expect(out.plan?.runs.map((r) => r.courierId)).toEqual([courier.id]);
      expect(out.suggestion).toMatchObject({
        kind: 'DEPART_NOW',
        courierId: courier.id,
        stopIds: [proxima.deliveryId],
        applicable: true,
      });
    },
  );

  ti(
    '8.3 duas filiais, modos diferentes: sugestao e dica so na ASSIST; /action na OBSERVE e 409 SINAPSE_DECISION_NOT_SHOWN',
    async () => {
      const assist = await seedBranch('ASSIST');
      const observe = await seedBranch('OBSERVE');
      for (const seed of [assist, observe]) {
        await seedCourier(seed.branchId, 'AVAILABLE');
        await seedDelivery(seed, { kitchen: 'ready' });
        await seedDelivery(seed, { kitchen: 'started', startedMinutesAgo: 2 });
      }
      const { service, controller } = services('ASSIST');
      const a = await service.departures(tenantId, assist.branchId, NOW);
      const b = await service.departures(tenantId, observe.branchId, NOW);
      expect(a.mode).toBe('ASSIST');
      expect(a.suggestion).not.toBeNull();
      expect(b.mode).toBe('OBSERVE');
      expect(b.suggestion).toBeNull();
      expect(b.decisionId).toEqual(expect.any(String));
      expect(
        (await service.departureHints(tenantId, assist.branchId, NOW)).hints
          .length,
      ).toBeGreaterThan(0);
      expect(
        (await service.departureHints(tenantId, observe.branchId, NOW)).hints,
      ).toEqual([]);
      const body = await conflictBody(
        controller.action(actor(observe), b.decisionId!, {
          action: 'ACCEPTED',
        }),
      );
      expect(body).toMatchObject({ code: 'SINAPSE_DECISION_NOT_SHOWN' });
      const row = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: b.decisionId!, tenantId, branchId: observe.branchId },
      });
      expect(row.decidedBy).toBe(SINAPSE_ARRIVAL_ACTOR);
      expect(
        (row.decisionData as unknown as DecisionRecord).operatorAction,
      ).toBeNull();
    },
  );

  ti(
    '8.3 interruptor global: ambiente OFF grava ZERO registros e a acao e recusada; filial em OFF tambem',
    async () => {
      const seed = await seedBranch('ASSIST');
      await seedCourier(seed.branchId, 'AVAILABLE');
      await seedDelivery(seed, { kitchen: 'ready' });
      const { service, controller } = services('OFF');
      const before = await prisma.aiDecisionLog.count({
        where: { tenantId, branchId: seed.branchId },
      });
      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(out).toMatchObject({
        mode: 'OFF',
        plan: null,
        decisionId: null,
        missing: ['sinapse:off'],
      });
      await service.departureHints(tenantId, seed.branchId, NOW);
      expect(
        await prisma.aiDecisionLog.count({
          where: { tenantId, branchId: seed.branchId },
        }),
      ).toBe(before);
      const body = await conflictBody(
        controller.action(actor(seed), randomUUID(), { action: 'IGNORED' }),
      );
      expect(body).toMatchObject({ code: 'SINAPSE_MODE_OFF' });

      const offBranch = await seedBranch('OFF');
      await seedCourier(offBranch.branchId, 'AVAILABLE');
      await seedDelivery(offBranch, { kitchen: 'ready' });
      const assist = services('ASSIST');
      const off = await assist.service.departures(
        tenantId,
        offBranch.branchId,
        NOW,
      );
      expect(off.mode).toBe('OFF');
      expect(
        await prisma.aiDecisionLog.count({
          where: { tenantId, branchId: offBranch.branchId },
        }),
      ).toBe(0);
    },
  );

  ti(
    '8.3 configuracao da filial: padroes sem linha, If-Match cria e sobe revisao, 412 velho, motivo no modo, ASSIST acima do teto e 400, trilha na mesma transacao e aviso so depois do commit',
    async () => {
      const seed = await seedBranch(null);
      const other = await seedBranch(null);
      const { configService, realtime } = services('ASSIST');

      const initial = await configService.read(tenantId, seed.branchId);
      expect(initial).toMatchObject({
        revision: 0,
        source: 'DEFAULT',
        mode: {
          effective: 'OBSERVE',
          limitedBy: 'BRANCH',
          env: 'ASSIST',
          tenantAssist: true,
          branch: 'OBSERVE',
          ceiling: 'ASSIST',
        },
        rules: { waitAtStoreForReadyMaxSec: 900, serviceSec: 180 },
      });

      // Modo sem motivo: 400, nada gravado.
      await expect(
        configService.update(
          tenantId,
          seed.branchId,
          0,
          { mode: 'ASSIST' },
          seed.userId,
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(
        await prisma.sinapseArrivalBranchConfig.count({
          where: { tenantId, branchId: seed.branchId },
        }),
      ).toBe(0);

      const created = await configService.update(
        tenantId,
        seed.branchId,
        0,
        { mode: 'ASSIST', reason: 'piloto da doca', serviceSec: 240 },
        seed.userId,
      );
      expect(created).toMatchObject({
        changed: true,
        revision: 1,
        source: 'BRANCH',
        mode: { effective: 'ASSIST', limitedBy: null, branch: 'ASSIST' },
        rules: { serviceSec: 240 },
      });
      expect(realtime.emitToBranch).toHaveBeenCalledWith(
        tenantId,
        seed.branchId,
        'delivery.sinapse.config.changed',
        { revision: 1 },
      );
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          branchId: seed.branchId,
          action: 'sinapse.arrival.config.changed',
        },
      });
      expect(audit.metadata).toMatchObject({
        changed: ['mode', 'serviceSec'],
        reason: 'piloto da doca',
      });
      expect(audit.before).toMatchObject({ mode: 'OBSERVE', serviceSec: 180 });
      expect(audit.after).toMatchObject({ mode: 'ASSIST', serviceSec: 240 });

      // Revisao velha: 412 com a atual, nada muda e nada e anunciado.
      realtime.emitToBranch.mockClear();
      await expect(
        configService.update(
          tenantId,
          seed.branchId,
          0,
          { serviceSec: 300 },
          seed.userId,
        ),
      ).rejects.toMatchObject({
        status: 412,
        response: { code: 'SINAPSE_CONFIG_STALE', currentRevision: 1 },
      });
      expect(realtime.emitToBranch).not.toHaveBeenCalled();

      // Regra sem modo nao pede motivo; mesma coisa de novo nao sobe nada.
      const bumped = await configService.update(
        tenantId,
        seed.branchId,
        1,
        { pickupSlackSec: 60 },
        seed.userId,
      );
      expect(bumped).toMatchObject({ changed: true, revision: 2 });
      const same = await configService.update(
        tenantId,
        seed.branchId,
        2,
        { pickupSlackSec: 60 },
        seed.userId,
      );
      expect(same).toMatchObject({ changed: false, revision: 2 });

      // A outra filial nao viu nada disso.
      expect(await configService.read(tenantId, other.branchId)).toMatchObject({
        revision: 0,
        source: 'DEFAULT',
      });

      // Teto do ambiente em OBSERVE: pedir ASSIST e 400 nomeando a camada;
      // pedir OBSERVE com o teto em OFF e preferencia valida.
      const observeEnv = services('OBSERVE');
      await expect(
        observeEnv.configService.update(
          tenantId,
          other.branchId,
          0,
          { mode: 'ASSIST', reason: 'tentar ligar' },
          other.userId,
        ),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'SINAPSE_MODE_ABOVE_CEILING', limitedBy: 'ENV' },
      });
      const offEnv = services('OFF');
      await expect(
        offEnv.configService.update(
          tenantId,
          other.branchId,
          0,
          { mode: 'OFF', reason: 'filial fechada para teste' },
          other.userId,
        ),
      ).resolves.toMatchObject({
        revision: 1,
        mode: { effective: 'OFF', limitedBy: 'ENV', branch: 'OFF' },
      });
    },
  );

  ti(
    '8.3 ligar o ASSIST e rodar a doca nao muda nada comercial nem financeiro: filial, configuracao da loja, pedido, entrega, cobrancas e pedidos ao parceiro iguais',
    async () => {
      const seed = await seedBranch(null);
      await seedCourier(seed.branchId, 'AVAILABLE');
      const pedido = await seedDelivery(seed, { kitchen: 'ready' });
      const read = async () => ({
        branch: await prisma.branch.findFirstOrThrow({
          where: { tenantId, id: seed.branchId },
          select: { deliveryConfig: true, latitude: true, longitude: true },
        }),
        settings: await prisma.branchSettings.findMany({
          where: { tenantId, branchId: seed.branchId },
        }),
        order: await prisma.order.findFirstOrThrow({
          where: { tenantId, branchId: seed.branchId, id: pedido.orderId },
          select: {
            status: true,
            promisedAt: true,
            promisedDeadlineAt: true,
          },
        }),
        delivery: await prisma.deliveryOrder.findFirstOrThrow({
          where: { tenantId, branchId: seed.branchId, id: pedido.deliveryId },
          select: {
            status: true,
            courierId: true,
            totalCents: true,
            promisedAt: true,
            promisedDeadlineAt: true,
            routeSeq: true,
          },
        }),
        payments: await prisma.externalPaymentRecord.count({
          where: { tenantId, branchId: seed.branchId },
        }),
        driverRequests: await prisma.channelDriverRequest.count({
          where: { tenantId, branchId: seed.branchId },
        }),
      });
      const before = await read();
      const { service, configService } = services('ASSIST');
      await configService.update(
        tenantId,
        seed.branchId,
        0,
        { mode: 'ASSIST', reason: 'piloto da doca' },
        seed.userId,
      );
      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(out.suggestion?.kind).toBe('DEPART_NOW');
      await service.departureHints(tenantId, seed.branchId, NOW);
      expect(await read()).toEqual(before);
    },
  );

  ti(
    '8.4 capacidade por entregador: com 2 e 8 itens, a parada de 5 vai para o de 8, e a corrida diz a carga com a unidade, o limite e a fonte',
    async () => {
      const seed = await seedBranch();
      const small = await seedCourier(seed.branchId, 'AVAILABLE');
      const big = await seedCourier(seed.branchId, 'AVAILABLE');
      await prisma.courier.updateMany({
        where: { tenantId, branchId: seed.branchId, id: small.id },
        data: { capacityUnits: 2 },
      });
      await prisma.courier.updateMany({
        where: { tenantId, branchId: seed.branchId, id: big.id },
        data: { capacityUnits: 8, maxStops: 3 },
      });
      const pedido = await seedDelivery(seed, {
        kitchen: 'ready',
        quantity: 5,
      });
      const { service } = services('ASSIST');
      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(out.plan?.runs).toHaveLength(1);
      expect(out.plan?.runs[0]).toMatchObject({
        courierId: big.id,
        loadUnits: 5,
        capacity: {
          unit: 'ITEMS_APPROX',
          load: 5,
          limit: 8,
          limitSource: 'COURIER',
          stops: 1,
          maxStops: 3,
          maxStopsSource: 'COURIER',
        },
      });
      expect(out.suggestion).toMatchObject({
        kind: 'DEPART_NOW',
        courierId: big.id,
        stopIds: [pedido.deliveryId],
      });

      // Sem o entregador grande, a parada nao cabe: o motivo diz quanto.
      await prisma.courier.updateMany({
        where: { tenantId, branchId: seed.branchId, id: big.id },
        data: { status: 'OFFLINE' },
      });
      const later = new Date(NOW.getTime() + 60_000);
      const tight = await service.departures(tenantId, seed.branchId, later);
      expect(tight.plan?.runs).toEqual([]);
      expect(tight.suggestion?.reasonCodes).toContainEqual({
        code: 'STOP_UNPLACED',
        params: {
          violation: 'CAPACITY',
          stopId: pedido.deliveryId,
          unit: 'ITEMS_APPROX',
          units: 5,
          limit: 2,
        },
      });
    },
  );

  ti(
    'isolamento por filial: agir sobre decisao de outra filial e 404',
    async () => {
      const seedA = await seedBranch();
      await seedCourier(seedA.branchId, 'AVAILABLE');
      await seedDelivery(seedA, { kitchen: 'ready' });
      const seedB = await seedBranch();

      const { service, controller } = services('ASSIST');
      const decisionOfA = await service.departures(
        tenantId,
        seedA.branchId,
        NOW,
      );

      await expect(
        controller.action(
          {
            sub: seedB.userId,
            tenantId,
            branchId: seedB.branchId,
            email: 'operador-b@example.com',
          },
          decisionOfA.decisionId!,
          { action: 'ACCEPTED' },
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      const untouched = await prisma.aiDecisionLog.findFirstOrThrow({
        where: {
          id: decisionOfA.decisionId!,
          tenantId,
          branchId: seedA.branchId,
        },
      });
      expect(untouched.decidedBy).toBe(SINAPSE_ARRIVAL_ACTOR);
      expect(
        (untouched.decisionData as unknown as DecisionRecord).operatorAction,
      ).toBeNull();
    },
  );

  // ===================================================================
  // 8.5 (V3-AI05 / V3-AI06): qualidade na chegada, do cadastro ao plano.
  // ===================================================================

  async function seedCategory(seed: BranchSeed, name: string) {
    return prisma.category.create({
      data: { tenantId, branchId: seed.branchId, name },
      select: { id: true },
    });
  }

  function stopOf(
    out: Awaited<ReturnType<ArrivalService['departures']>>,
    id: string,
  ) {
    const stop = out.stops.find((s) => s.id === id);
    if (!stop) throw new Error(`parada ${id} fora do retrato`);
    return stop;
  }

  ti(
    '8.5 AI05/AI06: regra de 10 min na categoria com a parada pronta ha 17: de UNKNOWN para ALTO pela regra, aviso na corrida, e o cadastro com trilha e aviso depois do commit',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      const pizzas = await seedCategory(seed, 'Pizzas');
      const pedido = await seedDelivery(seed, {
        kitchen: 'ready',
        readyMinutesAgo: 17,
        categoryId: pizzas.id,
      });
      const { service, qualityService, realtime } = services('ASSIST');

      const before = await service.departures(tenantId, seed.branchId, NOW);
      const { minutesAfterReady: sinceReady, ...unknown } = stopOf(
        before,
        pedido.deliveryId,
      ).qualityDetail;
      // O tempo depois de pronto e medido mesmo sem regra; o NIVEL nao.
      expect(typeof sinceReady).toBe('number');
      expect(unknown).toEqual({
        level: 'UNKNOWN',
        source: 'NONE',
        confidence: 'INSUFFICIENT',
        limitMinutes: null,
        sampleSize: 0,
        minSamples: 20,
        observedIssueRate: null,
        incompatibleTags: [],
      });

      const created = await qualityService.createRule(
        tenantId,
        seed.branchId,
        {
          targetType: 'CATEGORY',
          targetId: pizzas.id,
          maxMinutesAfterReady: 10,
        },
        seed.userId,
      );
      expect(created.item).toMatchObject({
        targetName: 'Pizzas',
        targetMissing: false,
        revision: 1,
      });
      expect(realtime.emitToBranch).toHaveBeenCalledWith(
        tenantId,
        seed.branchId,
        SINAPSE_QUALITY_CHANGED_EVENT,
        { kind: 'RULE', id: created.item.id, revision: 1 },
      );
      const trail = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          branchId: seed.branchId,
          action: SINAPSE_QUALITY_RULE_AUDIT_ACTION,
          entityId: created.item.id,
        },
      });
      expect(trail.after).toMatchObject({ maxMinutesAfterReady: 10 });

      const after = await service.departures(tenantId, seed.branchId, NOW);
      // A regra mudou a pergunta: outra decisao, nao o registro reaproveitado.
      expect(after.decisionId).not.toBe(before.decisionId);
      const detail = stopOf(after, pedido.deliveryId).qualityDetail;
      expect(detail).toMatchObject({
        level: 'HIGH',
        source: 'CONFIG',
        confidence: 'RULE',
        limitMinutes: 10,
        observedIssueRate: null,
        sampleSize: 0,
      });
      expect(detail.minutesAfterReady).toBeGreaterThan(10);
      const run = after.plan!.runs[0];
      expect(run.stops.map((s) => s.id)).toEqual([pedido.deliveryId]);
      const limitWarn = run.reasonCodes.find(
        (r) => r.code === 'QUALITY_LIMIT_WARN',
      );
      expect(limitWarn?.params).toMatchObject({
        stopId: pedido.deliveryId,
        limitMinutes: 10,
      });
      expect(Number(limitWarn?.params.minutesAfterReady)).toBeGreaterThan(10);
      const record = (
        await prisma.aiDecisionLog.findFirstOrThrow({
          where: { tenantId, branchId: seed.branchId, id: after.decisionId! },
        })
      ).decisionData as unknown as DecisionRecord;
      expect(record.inputsVersion).toBe('sinapse.arrival.run-plan.v3');
      expect(record.dataQuality).toMatchObject({
        quality: {
          profiles: 1,
          stopsWithProfile: 1,
          limitPolicy: 'WARN',
          loadPolicy: 'WARN',
        },
      });
    },
  );

  ti(
    '8.5 AI05: o retrato leva perfis de verdade (nunca vazios com regra) e a regra do PRODUTO vence a da CATEGORIA',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      const pizzas = await seedCategory(seed, 'Pizzas');
      const especial = await prisma.product.create({
        data: {
          tenantId,
          branchId: seed.branchId,
          kitchenStationId: seed.stationId,
          categoryId: pizzas.id,
          name: 'Pizza especial',
          priceCents: 6_000,
          preparationTimeMinutes: 10,
        },
        select: { id: true },
      });
      const comum = await seedDelivery(seed, {
        kitchen: 'ready',
        readyMinutesAgo: 17,
        categoryId: pizzas.id,
      });
      const especialDelivery = await seedDelivery(seed, {
        kitchen: 'ready',
        readyMinutesAgo: 17,
        productId: especial.id,
        lat: -23.553,
      });
      const { service, qualityService } = services('ASSIST');
      await qualityService.createRule(
        tenantId,
        seed.branchId,
        {
          targetType: 'CATEGORY',
          targetId: pizzas.id,
          maxMinutesAfterReady: 10,
        },
        seed.userId,
      );
      await qualityService.createRule(
        tenantId,
        seed.branchId,
        {
          targetType: 'PRODUCT',
          targetId: especial.id,
          maxMinutesAfterReady: 90,
        },
        seed.userId,
      );

      const snapshot = await new ArrivalDataService(prisma).loadBranchSnapshot(
        tenantId,
        seed.branchId,
        NOW,
      );
      expect(snapshot.qualityProfiles.length).toBeGreaterThan(0);
      for (const stop of snapshot.stops) {
        expect(stop.quality.packagingIds.length).toBeGreaterThan(0);
      }
      const limitOf = (id: string) =>
        snapshot.stops.find((s) => s.id === id)!.quality.qualityLimitSec;
      expect(limitOf(comum.deliveryId)).toBe(600);
      expect(limitOf(especialDelivery.deliveryId)).toBe(5400);

      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(stopOf(out, comum.deliveryId).qualityDetail.level).toBe('HIGH');
      expect(
        stopOf(out, especialDelivery.deliveryId).qualityDetail,
      ).toMatchObject({ level: 'LOW', limitMinutes: 90 });
    },
  );

  ti(
    '8.5 AI05: ENFORCE muda o plano — a parada que ja passou do limite sai do plano com o limite nomeado; WARN so avisava',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      const pizzas = await seedCategory(seed, 'Pizzas');
      const pedido = await seedDelivery(seed, {
        kitchen: 'ready',
        readyMinutesAgo: 17,
        categoryId: pizzas.id,
      });
      const { service, qualityService, configService } = services('ASSIST');
      await qualityService.createRule(
        tenantId,
        seed.branchId,
        {
          targetType: 'CATEGORY',
          targetId: pizzas.id,
          maxMinutesAfterReady: 10,
        },
        seed.userId,
      );
      const warn = await service.departures(tenantId, seed.branchId, NOW);
      expect(warn.plan!.runs[0].stops.map((s) => s.id)).toEqual([
        pedido.deliveryId,
      ]);

      const current = await configService.read(tenantId, seed.branchId);
      await configService.update(
        tenantId,
        seed.branchId,
        current.revision,
        { qualityLimitPolicy: 'ENFORCE' },
        seed.userId,
      );
      const enforce = await service.departures(tenantId, seed.branchId, NOW);
      expect(enforce.plan!.runs).toEqual([]);
      expect(enforce.plan!.unassigned.map((u) => u.id)).toEqual([
        pedido.deliveryId,
      ]);
      expect(enforce.suggestion?.reasonCodes).toContainEqual({
        code: 'STOP_UNPLACED',
        params: {
          violation: 'QUALITY_LIMIT',
          stopId: pedido.deliveryId,
          limitMinutes: 10,
        },
      });
    },
  );

  ti(
    '8.5 AI05: QUENTE e CONGELADO na mesma corrida — WARN anota; SEPARATE separa (um entregador: uma parada fica de fora, nomeada)',
    async () => {
      const seed = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      const pizzas = await seedCategory(seed, 'Pizzas');
      const sobremesas = await seedCategory(seed, 'Sobremesas');
      const { service, qualityService, configService, realtime } =
        services('ASSIST');
      const hot = await qualityService.createPackaging(
        tenantId,
        seed.branchId,
        {
          name: 'Caixa termica',
          tags: ['quente'],
          incompatibleTags: ['congelado'],
        },
        seed.userId,
      );
      const cold = await qualityService.createPackaging(
        tenantId,
        seed.branchId,
        {
          name: 'Bolsa gelada',
          tags: ['congelado'],
          incompatibleTags: ['quente'],
        },
        seed.userId,
      );
      expect(hot.item.tags).toEqual(['QUENTE']);
      expect(realtime.emitToBranch).toHaveBeenCalledWith(
        tenantId,
        seed.branchId,
        SINAPSE_QUALITY_CHANGED_EVENT,
        { kind: 'PACKAGING', id: hot.item.id, revision: 1 },
      );
      await expect(
        prisma.auditLog.count({
          where: {
            tenantId,
            branchId: seed.branchId,
            action: SINAPSE_PACKAGING_AUDIT_ACTION,
          },
        }),
      ).resolves.toBe(2);
      for (const [category, pack] of [
        [pizzas.id, hot.item.id],
        [sobremesas.id, cold.item.id],
      ]) {
        await qualityService.createRule(
          tenantId,
          seed.branchId,
          {
            targetType: 'CATEGORY',
            targetId: category,
            packagingProfileId: pack,
          },
          seed.userId,
        );
      }
      const pizza = await seedDelivery(seed, {
        kitchen: 'ready',
        readyMinutesAgo: 2,
        categoryId: pizzas.id,
      });
      const sorvete = await seedDelivery(seed, {
        kitchen: 'ready',
        readyMinutesAgo: 2,
        categoryId: sobremesas.id,
        lat: -23.553,
      });

      const warn = await service.departures(tenantId, seed.branchId, NOW);
      expect(warn.plan!.runs).toHaveLength(1);
      expect(warn.plan!.runs[0].stops.map((s) => s.id).sort()).toEqual(
        [pizza.deliveryId, sorvete.deliveryId].sort(),
      );
      const clash = warn.plan!.runs[0].reasonCodes.find(
        (r) => r.code === 'LOAD_INCOMPATIBLE_WARN',
      );
      expect(clash?.params.tags).toBe('CONGELADO,QUENTE');
      expect([clash?.params.stopId, clash?.params.otherStopId].sort()).toEqual(
        [pizza.deliveryId, sorvete.deliveryId].sort(),
      );

      const current = await configService.read(tenantId, seed.branchId);
      await configService.update(
        tenantId,
        seed.branchId,
        current.revision,
        { loadCompatibilityPolicy: 'SEPARATE' },
        seed.userId,
      );
      const separate = await service.departures(tenantId, seed.branchId, NOW);
      const planned = separate.plan!.runs.flatMap((r) => r.stops);
      expect(planned).toHaveLength(1);
      expect(separate.plan!.unassigned).toHaveLength(1);
      expect(
        separate.plan!.violations.some((v) => v.code === 'LOAD_INCOMPATIBLE'),
      ).toBe(true);
    },
  );

  ti(
    '8.5: regra cujo alvo sumiu e ignorada e dita; alvo de outra filial e recusado na escrita',
    async () => {
      const seed = await seedBranch();
      const other = await seedBranch();
      await seedCourier(seed.branchId, 'AVAILABLE');
      const temporaria = await seedCategory(seed, 'Temporaria');
      const alheia = await seedCategory(other, 'Da outra filial');
      await seedDelivery(seed, { kitchen: 'ready' });
      const { service, qualityService } = services('ASSIST');
      const refused = await qualityService
        .createRule(
          tenantId,
          seed.branchId,
          {
            targetType: 'CATEGORY',
            targetId: alheia.id,
            maxMinutesAfterReady: 10,
          },
          seed.userId,
        )
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(refused).toBeInstanceOf(BadRequestException);
      expect((refused as BadRequestException).getResponse()).toMatchObject({
        code: SINAPSE_QUALITY_TARGET_NOT_FOUND,
      });
      await expect(
        prisma.sinapseQualityRule.count({
          where: { tenantId, branchId: seed.branchId },
        }),
      ).resolves.toBe(0);
      const rule = await qualityService.createRule(
        tenantId,
        seed.branchId,
        {
          targetType: 'CATEGORY',
          targetId: temporaria.id,
          maxMinutesAfterReady: 10,
        },
        seed.userId,
      );
      await prisma.category.delete({
        where: { id: temporaria.id, tenantId, branchId: seed.branchId },
      });
      const out = await service.departures(tenantId, seed.branchId, NOW);
      expect(out.missing).toContain(
        `quality:rule:${rule.item.id}:target-missing`,
      );
      const read = await qualityService.read(tenantId, seed.branchId);
      expect(read.rules[0]).toMatchObject({
        id: rule.item.id,
        targetMissing: true,
        targetName: null,
      });
    },
  );
});

function collectKeys(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      out.add(key);
      collectKeys(inner, out);
    }
  }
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
