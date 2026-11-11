import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { OrderChannel, StationType } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { DeliveryService } from '../delivery/delivery.service';
import { DocumentsService } from '../documents/documents.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { renderEnvelopeToEscPos } from '../printing/escpos-documents';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DirectOrderService } from './direct-order.service';

jest.setTimeout(45_000);

/**
 * A OBSERVACAO DO ITEM NO PEDIDO MANUAL — CONTRA O BANCO (08/11/2026).
 *
 * O balcao, a retirada e a entrega do painel passam a aceitar `notes` por item
 * (S1 do modal "Novo pedido"). A coluna `OrderItem.notes` ja existia e ja saia
 * na comanda e no KDS; o que faltava era o caminho ate ela. Aqui a prova vai
 * ate o PAPEL: o pedido e criado pelos servicos reais, a comanda e montada por
 * `DocumentsService.ticket` a partir do banco, e o ESC/POS e renderizado — o
 * mesmo caminho da termica.
 *
 * Tres caminhos:
 *  1. balcao: a observacao grava, imprime so no item dela, e o item sem
 *     observacao continua sem;
 *  2. a observacao CONVIVE com o aviso de praca desviada (pedido ja pago com a
 *     praca do produto desligada): os dois na mesma nota, recado primeiro;
 *  3. entrega do painel (`DeliveryService.create`): a observacao chega ao
 *     pedido que a entrega cria e sai na comanda que leva a via do entregador.
 */
describe('observacao do item no pedido manual contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let directOrders: DirectOrderService;
  let deliveries: DeliveryService;
  let documents: DocumentsService;
  let tenantId: string;
  let branchId: string;
  let cozinhaId: string;
  let barId: string;
  let burgerId: string;
  let refriId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    // O emissor e um duble: o que se prova aqui e o que ficou GRAVADO e o que
    // sai no papel, nao quem foi avisado.
    const realtime = {
      emitToBranch: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
    } as unknown as RealtimeService;
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    directOrders = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
    deliveries = new DeliveryService(
      prisma,
      routingStub() as never,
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
    tenantId = randomUUID();
    branchId = randomUUID();
    cozinhaId = randomUUID();
    barId = randomUUID();
    burgerId = randomUUID();
    refriId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Caserita',
          slug: `caserita-${randomUUID()}`,
          // A entrega so mede (e cobra) com o ponto da loja marcado.
          latitude: -23.55,
          longitude: -46.63,
        },
      });
      await prismaControl.kitchenStation.createMany({
        data: [
          {
            ...scope,
            id: cozinhaId,
            name: 'Cozinha',
            type: StationType.KITCHEN,
          },
          { ...scope, id: barId, name: 'Bar', type: StationType.BAR },
        ],
      });
      await prismaControl.product.createMany({
        data: [
          {
            ...scope,
            id: burgerId,
            kitchenStationId: cozinhaId,
            name: 'X-Burger',
            priceCents: 3_000,
          },
          {
            ...scope,
            id: refriId,
            kitchenStationId: barId,
            name: 'Refrigerante',
            priceCents: 800,
          },
        ],
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // Pedido, entrega, movimento de estoque e eventos seguram a exclusao em
      // cascata do tenant: apagar na ordem dos vizinhos (`coupon-redemption`).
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
    email: 'caixa@caserita.tld',
  });

  /** A nota gravada de cada item do pedido, pelo nome do produto. */
  const notesOf = async (orderId: string) => {
    const items = await prisma.orderItem.findMany({
      where: { tenantId, branchId, orderId },
      select: { notes: true, product: { select: { name: true } } },
    });
    return Object.fromEntries(
      items.map((item) => [item.product.name, item.notes]),
    );
  };

  /** A comanda da praca, como o servidor a monta e como a termica a imprime. */
  const comanda = async (
    orderId: string,
    stationId: string,
    kind: 'KITCHEN' | 'BAR',
  ) => {
    const ticket = await prisma.kitchenTicket.findFirstOrThrow({
      where: { tenantId, branchId, orderId, kitchenStationId: stationId },
      select: { id: true },
    });
    const envelope = await documents.ticket(operador(), ticket.id, kind);
    return { envelope, paper: paperText(renderEnvelopeToEscPos(envelope)) };
  };

  ti(
    'balcao: a observacao grava, sai na comanda do item e so nele',
    async () => {
      const { order } = await directOrders.create(operador(), {
        channel: OrderChannel.COUNTER,
        customerName: 'Joana',
        items: [
          { productId: burgerId, quantity: 1, notes: '  sem cebola ' },
          { productId: refriId, quantity: 2 },
        ],
      });
      const orderId = order!.id;

      expect(await notesOf(orderId)).toEqual({
        'X-Burger': 'sem cebola',
        Refrigerante: null,
      });

      const cozinha = await comanda(orderId, cozinhaId, 'KITCHEN');
      expect(cozinha.envelope.data.items).toEqual([
        expect.objectContaining({ name: 'X-Burger', notes: 'sem cebola' }),
      ]);
      expect(cozinha.paper).toContain('Obs: sem cebola');

      const bar = await comanda(orderId, barId, 'BAR');
      expect(bar.envelope.data.items).toEqual([
        expect.objectContaining({ name: 'Refrigerante', notes: null }),
      ]);
      expect(bar.paper).not.toContain('Obs:');
    },
  );

  ti(
    'a observacao convive com o aviso de praca desviada, recado primeiro',
    async () => {
      // O Bar desligou depois de o cliente pagar: o item pago desvia para a
      // Cozinha com o aviso, e o recado do cliente nao pode sumir por isso.
      await prismaControl.kitchenStation.updateMany({
        where: { tenantId, branchId, id: barId },
        data: { isActive: false },
      });
      const { order } = await directOrders.create(operador(), {
        channel: OrderChannel.TAKEAWAY,
        alreadyPaid: true,
        items: [
          { productId: refriId, quantity: 1, notes: 'sem gelo' },
          { productId: burgerId, quantity: 1 },
        ],
      });
      const orderId = order!.id;

      expect(await notesOf(orderId)).toEqual({
        Refrigerante: 'sem gelo · Praça Bar desligada: veio para Cozinha.',
        'X-Burger': null,
      });
      const cozinha = await comanda(orderId, cozinhaId, 'KITCHEN');
      expect(cozinha.paper).toContain('Obs: sem gelo');
      expect(cozinha.paper).toContain('desligada: veio para Cozinha.');
    },
  );

  ti(
    'entrega do painel: a observacao chega ao pedido e a comanda com a via do entregador',
    async () => {
      const extension = await deliveries.create(operador(), {
        customerName: 'Marina',
        phone: '15999990000',
        address: 'Rua das Flores, 123 - Centro',
        lat: -23.52,
        lng: -46.63,
        items: [
          { productId: burgerId, qty: 2, notes: 'bem passado' },
          { productId: refriId, qty: 1 },
        ],
      });
      const orderId = (extension as { orderId: string }).orderId;

      expect(await notesOf(orderId)).toEqual({
        'X-Burger': 'bem passado',
        Refrigerante: null,
      });
      const entrega = await prisma.deliveryOrder.findFirstOrThrow({
        where: { tenantId, branchId, orderId },
        select: { addressLine: true, status: true },
      });
      expect(entrega).toEqual({
        addressLine: 'Rua das Flores, 123 - Centro',
        status: 'PENDING',
      });

      const cozinha = await comanda(orderId, cozinhaId, 'KITCHEN');
      expect(cozinha.envelope.data.items).toEqual([
        expect.objectContaining({ name: 'X-Burger', notes: 'bem passado' }),
      ]);
      expect(cozinha.paper).toContain('Obs: bem passado');
      const bar = await comanda(orderId, barId, 'BAR');
      expect(bar.paper).not.toContain('Obs:');
      // UMA das duas comandas (a primeira do pedido) leva a via do
      // entregador, e o endereco dela continua vindo da entrega.
      const vias = [cozinha, bar].flatMap(({ envelope }) =>
        envelope.data.courier ? [envelope.data.courier] : [],
      );
      expect(vias).toHaveLength(1);
      expect(vias[0].address.line).toBe('Rua das Flores, 123 - Centro');
    },
  );
});

/**
 * O papel como texto: latin1, controles do ESC/POS viram espaco e o espaco e
 * colapsado — a quebra de linha da termica (42 colunas, por palavra) nao
 * esconde a frase.
 */
function paperText(bytes: Uint8Array): string {
  // Byte a byte (latin1): abaixo de 0x20 e o 0x7f sao comandos da impressora.
  return Array.from(bytes, (byte) =>
    byte < 0x20 || byte === 0x7f ? ' ' : String.fromCharCode(byte),
  )
    .join('')
    .replace(/\s+/g, ' ');
}

/** Roteirizador dublado: 2 km de rua, dentro da primeira faixa. */
function routingStub() {
  const route = {
    geometry: [
      [-46.63, -23.55],
      [-46.63, -23.52],
    ],
    durationSec: 600,
    distanceMeters: 2_000,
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
