import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { StationType } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { DocumentsService } from '../documents/documents.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { renderEnvelopeToEscPos } from '../printing/escpos-documents';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH } from './delivery-fulfillment-note';
import { DeliveryService } from './delivery.service';

jest.setTimeout(45_000);

/**
 * A OBSERVACAO LIVRE DA ENTREGA DO PAINEL — CONTRA O BANCO (08/11/2026).
 *
 * Ate aqui `DeliveryService.create` gravava em `Order.fulfillmentNote` o
 * rotulo do endereco (mais o motivo de fora do raio) e nao havia onde o
 * operador escrever "deixar na portaria". Agora a nota e
 * `[endereco, fora do raio, "Obs.: " + observacao]` unida por " · ", ate 300.
 *
 * O que este spec cobra, com os servicos reais e o banco de verdade:
 *  - a observacao grava DEPOIS do endereco, que continua primeiro;
 *  - junto do fora do raio, a ordem e endereco, motivo, observacao — e a taxa
 *    continua sendo a da faixa mais distante;
 *  - o teto de 300 corta com marca, e o endereco INTEIRO continua na entrega
 *    (`DeliveryOrder.addressLine`);
 *  - os leitores de hoje continuam lendo o mesmo: a comanda imprime a nota
 *    inteira em "OBSERVACOES DO PEDIDO" e a via do entregador le o endereco da
 *    entrega, nao da nota;
 *  - sem observacao, a nota e so o endereco, como sempre foi.
 */
describe('observacao livre da entrega do painel contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let deliveries: DeliveryService;
  let documents: DocumentsService;
  let tenantId: string;
  let branchId: string;
  let cozinhaId: string;
  let pizzaId: string;
  /** Metros de rua que o roteirizador dublado mede na proxima cotacao. */
  let routeMeters = 2_000;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  const ADDRESS = 'Rua das Flores, 123 - Centro, Sorocaba';

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    const audit = new AuditLogService(prisma);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
    } as unknown as RealtimeService;
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    const directOrders = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
    const route = () =>
      Promise.resolve({
        geometry: [
          [-46.63, -23.55],
          [-46.63, -23.52],
        ],
        durationSec: 900,
        distanceMeters: routeMeters,
        source: 'osrm',
        liveTraffic: false,
        index: 0,
        label: 'Mais rapida',
        congestion: 'LOW',
        trafficDelaySec: null,
      });
    deliveries = new DeliveryService(
      prisma,
      { route, routes: async () => [await route()] } as never,
      {} as never,
      {} as never,
      directOrders,
      audit,
      realtime,
      {} as never,
    );
    documents = new DocumentsService(prisma, audit, {} as never);
  });

  beforeEach(async () => {
    routeMeters = 2_000;
    tenantId = randomUUID();
    branchId = randomUUID();
    cozinhaId = randomUUID();
    pizzaId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Dom Vitorio',
          slug: `dom-${randomUUID()}`,
          latitude: -23.55,
          longitude: -46.63,
          // Faixas da casa: ate 3 km R$ 5, ate 10 km R$ 12. Teto 10 km.
          deliveryConfig: {
            maxKm: 10,
            zones: [
              { maxKm: 3, feeCents: 500 },
              { maxKm: 10, feeCents: 1_200 },
            ],
          },
        },
      });
      await prismaControl.kitchenStation.create({
        data: {
          ...scope,
          id: cozinhaId,
          name: 'Cozinha',
          type: StationType.KITCHEN,
        },
      });
      await prismaControl.product.create({
        data: {
          ...scope,
          id: pizzaId,
          kitchenStationId: cozinhaId,
          name: 'Pizza Calabresa',
          priceCents: 5_000,
        },
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      const dono = { tenantId };
      await prismaControl.outboxEvent.deleteMany({ where: dono });
      await prismaControl.eventStoreEntry.deleteMany({ where: dono });
      await prismaControl.stockMovement.deleteMany({ where: dono });
      await prismaControl.deliveryOrder.deleteMany({ where: dono });
      await prismaControl.order.deleteMany({ where: dono });
      await prismaControl.product.deleteMany({ where: dono });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  const operador = (): JwtPayload => ({
    sub: randomUUID(),
    tenantId,
    branchId,
    email: 'caixa@dom.tld',
  });

  const entregar = async (input: {
    address?: string;
    outOfRangeReason?: string;
    note?: string;
  }) => {
    const extension = await deliveries.create(operador(), {
      customerName: 'Marina',
      phone: '15999990000',
      address: input.address ?? ADDRESS,
      lat: -23.52,
      lng: -46.63,
      ...(input.outOfRangeReason
        ? { outOfRangeReason: input.outOfRangeReason }
        : {}),
      ...(input.note ? { note: input.note } : {}),
      items: [{ productId: pizzaId, qty: 1 }],
    });
    const orderId = (extension as { orderId: string }).orderId;
    const [order, entrega] = await Promise.all([
      prisma.order.findFirstOrThrow({
        where: { tenantId, branchId, id: orderId },
        select: { fulfillmentNote: true },
      }),
      prisma.deliveryOrder.findFirstOrThrow({
        where: { tenantId, branchId, orderId },
        select: { addressLine: true, deliveryFeeCents: true },
      }),
    ]);
    return { orderId, note: order.fulfillmentNote, entrega };
  };

  /** A comanda (com a via do entregador), como a termica a recebe. */
  const comanda = async (orderId: string) => {
    const ticket = await prisma.kitchenTicket.findFirstOrThrow({
      where: { tenantId, branchId, orderId },
      select: { id: true },
    });
    const envelope = await documents.ticket(operador(), ticket.id, 'KITCHEN');
    return { envelope, paper: paperText(renderEnvelopeToEscPos(envelope)) };
  };

  ti(
    'a observacao grava depois do endereco, e os leitores continuam lendo o mesmo',
    async () => {
      const { orderId, note, entrega } = await entregar({
        note: '  deixar na portaria ',
      });

      expect(note).toBe(`${ADDRESS} · Obs.: deixar na portaria`);
      expect(entrega).toEqual({ addressLine: ADDRESS, deliveryFeeCents: 500 });

      const { envelope, paper } = await comanda(orderId);
      // A comanda imprime a nota inteira, endereco primeiro, como sempre.
      expect(envelope.data.orderNotes).toBe(note);
      expect(paper).toContain('OBSERVA');
      expect(paper).toContain('Obs.: deixar na portaria');
      // A via do entregador le o endereco da entrega, nao a nota.
      expect(envelope.data.courier?.address.line).toBe(ADDRESS);
    },
  );

  ti(
    'fora do raio liberado: endereco, motivo e observacao, com a taxa da faixa mais distante',
    async () => {
      routeMeters = 15_000;
      const { note, entrega } = await entregar({
        outOfRangeReason: 'cliente fiel',
        note: 'tocar o interfone',
      });

      expect(note).toBe(
        `${ADDRESS} · Fora do raio liberado: cliente fiel · Obs.: tocar o interfone`,
      );
      expect(entrega).toEqual({
        addressLine: ADDRESS,
        deliveryFeeCents: 1_200,
      });
    },
  );

  ti(
    'fora do raio sem motivo continua recusado, com ou sem observacao',
    async () => {
      routeMeters = 15_000;
      await expect(entregar({ note: 'tocar o interfone' })).rejects.toThrow(
        BadRequestException,
      );
      expect(await prisma.order.count({ where: { tenantId, branchId } })).toBe(
        0,
      );
    },
  );

  ti(
    'o teto de 300 corta com marca, e o endereco inteiro fica na entrega',
    async () => {
      routeMeters = 15_000;
      const longAddress = `${ADDRESS}, Bloco B, Apartamento 1204, Condominio Jardim das Palmeiras, Portaria 2`;
      const { orderId, note, entrega } = await entregar({
        address: longAddress,
        outOfRangeReason: 'r'.repeat(200),
        note: 'n'.repeat(200),
      });

      expect(note).not.toBeNull();
      expect(Array.from(note ?? '')).toHaveLength(
        DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH,
      );
      expect(note?.startsWith(`${longAddress} · Fora do raio liberado: `)).toBe(
        true,
      );
      expect(note?.endsWith('...')).toBe(true);
      expect(entrega.addressLine).toBe(longAddress);

      const { envelope } = await comanda(orderId);
      expect(envelope.data.orderNotes).toBe(note);
    },
  );

  ti('sem observacao, a nota continua sendo so o endereco', async () => {
    const { note, entrega } = await entregar({});

    expect(note).toBe(ADDRESS);
    expect(entrega.addressLine).toBe(ADDRESS);
  });
});

/** O papel como texto: controles do ESC/POS viram espaco, espaco colapsa. */
function paperText(bytes: Uint8Array): string {
  // Byte a byte (latin1): abaixo de 0x20 e o 0x7f sao comandos da impressora.
  return Array.from(bytes, (byte) =>
    byte < 0x20 || byte === 0x7f ? ' ' : String.fromCharCode(byte),
  )
    .join('')
    .replace(/\s+/g, ' ');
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
