import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { OrderChannel, PublicOrderPaymentIntent } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DocumentsService } from '../documents/documents.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { DirectOrderService } from '../orders/direct-order.service';
import type { PaymentChargesService } from '../payments/payment-charges.service';
import { renderEnvelopeToEscPos } from '../printing/escpos-documents';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { PublicOrderInboxService } from './public-order-inbox.service';

jest.setTimeout(60_000);

/**
 * A OBSERVACAO DO ITEM DO CARDAPIO DIGITAL ATRAVESSA O ACEITE (08/11/2026).
 *
 * O cliente escreve "sem cebola" no item, a loja grava em
 * `PublicOrderTicket.itemsSnapshot[].note` (ja saneada, `sanitize.ts`), e o
 * operador ve a nota na fila. No ACEITE de entrega e de retirada o recado
 * morria: `aceitarTicket` montava os itens do `DirectOrderService` so com
 * produto, quantidade e complementos, e a cozinha recebia o hamburguer com
 * cebola. O caminho da MESA (`createSentForSession`) sempre passou a nota;
 * os outros dois, nunca.
 *
 * O aceite aqui e o de PRODUCAO, com os servicos reais contra o Postgres, e a
 * comanda e montada por `DocumentsService.ticket` e renderizada em ESC/POS —
 * o mesmo papel da termica. Cada recado tem de sair UMA vez: embaixo do item,
 * e nao repetido na observacao do pedido nem na via do entregador.
 */
describe('observacao do item no aceite do cardapio digital (banco real)', () => {
  let prisma: PrismaService;
  let config: ConfigService;
  let tenantContext: TenantContextService;
  const tenantIds = new Set<string>();

  function ti(name: string, callback: () => Promise<void>) {
    it(name, () => tenantContext.runWithTenant(randomUUID(), callback));
  }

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
    config = configService(databaseUrl);
    tenantContext = new TenantContextService();
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();
  });

  afterEach(async () => {
    for (const tenantId of tenantIds) {
      await tenantContext.runWithTenant(tenantId, async () => {
        const scope = { tenantId };
        await prisma.paymentCharge.deleteMany({ where: scope });
        await prisma.outboxEvent.deleteMany({ where: scope });
        await prisma.eventStoreEntry.deleteMany({ where: scope });
        await prisma.stockMovement.deleteMany({ where: scope });
        await prisma.deliveryOrder.deleteMany({ where: scope });
        await prisma.publicOrderTicket.deleteMany({ where: scope });
        await prisma.order.deleteMany({ where: scope });
        await prisma.auditLog.deleteMany({ where: scope });
        await prisma.product.deleteMany({ where: scope });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'retirada: cada observacao chega ao seu item e sai na comanda uma vez so',
    async () => {
      const loja = await seed(prisma);
      tenantIds.add(loja.tenantId);
      const ticket = await seedTicket(prisma, loja, {
        customerNote: 'chego em 10 min',
        lines: [
          { produto: 'hamburguer', quantity: 1, note: 'sem cebola' },
          // O MESMO produto em outra linha, com outro recado: a nota e da
          // LINHA, nao do produto.
          { produto: 'hamburguer', quantity: 1, note: 'bem passado' },
          { produto: 'refrigerante', quantity: 2, note: null },
        ],
      });

      const { inbox, documents } = montar(prisma, config);
      const aceito = await inbox.accept(operador(loja), ticket.id);

      expect(await notasGravadas(prisma, loja, aceito.orderId)).toEqual([
        ['Hamburguer', 'bem passado'],
        ['Hamburguer', 'sem cebola'],
        ['Refrigerante', null],
      ]);

      const { envelope, paper } = await comanda(
        prisma,
        documents,
        loja,
        aceito.orderId,
      );
      expect(
        envelope.data.items.map((item) => [item.name, item.notes]).sort(),
      ).toEqual([
        ['Hamburguer', 'bem passado'],
        ['Hamburguer', 'sem cebola'],
        ['Refrigerante', null],
      ]);
      expect(ocorrencias(paper, 'Obs: sem cebola')).toBe(1);
      expect(ocorrencias(paper, 'Obs: bem passado')).toBe(1);
      expect(ocorrencias(paper, 'sem cebola')).toBe(1);
      // A observacao do PEDIDO continua sendo so a do pedido.
      expect(envelope.data.orderNotes).toBe('chego em 10 min');
    },
  );

  ti(
    'entrega: a observacao chega ao item e a via do entregador nao a repete',
    async () => {
      const loja = await seed(prisma);
      tenantIds.add(loja.tenantId);
      const ticket = await seedTicket(prisma, loja, {
        entrega: true,
        customerNote: 'deixar na portaria',
        lines: [
          { produto: 'hamburguer', quantity: 2, note: 'sem cebola' },
          { produto: 'refrigerante', quantity: 1, note: null },
        ],
      });

      const { inbox, documents } = montar(prisma, config);
      const aceito = await inbox.accept(operador(loja), ticket.id);
      expect(aceito.deliveryCreated).toBe(true);

      expect(await notasGravadas(prisma, loja, aceito.orderId)).toEqual([
        ['Hamburguer', 'sem cebola'],
        ['Refrigerante', null],
      ]);

      const { envelope, paper } = await comanda(
        prisma,
        documents,
        loja,
        aceito.orderId,
      );
      // A primeira (e unica) comanda da entrega leva a via do entregador no
      // mesmo papel: o recado do item sai uma vez, embaixo do item.
      expect(envelope.data.courier).toBeDefined();
      expect(ocorrencias(paper, 'Obs: sem cebola')).toBe(1);
      expect(ocorrencias(paper, 'sem cebola')).toBe(1);
      expect(envelope.data.orderNotes).toBe(
        'Rua das Acacias, 412 - Vila Mariana\nObs. do cliente: deixar na portaria',
      );
    },
  );

  /*
   * UM PEDIDO PAGO NUNCA E RECUSADO POR CAUSA DE UM RECADO. A loja corta a
   * nota na entrada (`ITEM_NOTE_MAX`), mas o ticket e um instantaneo: um
   * ticket gravado antes de um teto mais curto ainda pode chegar ao aceite com
   * nota maior. `DirectOrderService` nao tem teto de nota de proposito, e a
   * nota entra INTEIRA.
   */
  ti(
    'pedido ja pago com observacao longa entra inteiro, sem recusa',
    async () => {
      const loja = await seed(prisma);
      tenantIds.add(loja.tenantId);
      const longa = `sem cebola, ${'molho a parte '.repeat(14)}`.trim();
      expect(longa.length).toBeGreaterThan(140);
      const ticket = await seedTicket(prisma, loja, {
        pago: true,
        lines: [{ produto: 'hamburguer', quantity: 1, note: longa }],
      });

      const { inbox } = montar(prisma, config);
      const aceito = await inbox.accept(operador(loja), ticket.id);

      expect(await notasGravadas(prisma, loja, aceito.orderId)).toEqual([
        ['Hamburguer', longa],
      ]);
    },
  );
});

type Loja = {
  tenantId: string;
  branchId: string;
  produtos: Record<
    'hamburguer' | 'refrigerante',
    { id: string; price: number }
  >;
};

const operador = (loja: Loja): JwtPayload => ({
  sub: randomUUID(),
  tenantId: loja.tenantId,
  branchId: loja.branchId,
  email: 'gerente@loja.tld',
});

function montar(prisma: PrismaService, config: ConfigService) {
  const realtime = {
    emitToBranch: jest.fn(),
    emitToTenant: jest.fn(),
    emitToKitchen: jest.fn(),
    emitToBar: jest.fn(),
    emitToUser: jest.fn(),
  } as unknown as RealtimeService;
  const audit = new AuditLogService(prisma);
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
  const charges = {
    refundSettledCharge: jest.fn(),
    settleMigratedCharges: jest.fn().mockResolvedValue(undefined),
  } as unknown as PaymentChargesService;
  const signals = {
    ticketAccepted: jest.fn(),
    ticketRejectedByOperator: jest.fn(),
    ticketCancelledByCustomer: jest.fn(),
  } as unknown as PublicStorefrontSignalsService;
  const route = {
    geometry: [] as [number, number][],
    durationSec: 720,
    distanceMeters: 2_000,
    source: 'mapbox' as const,
    liveTraffic: true,
  };
  const inbox = new PublicOrderInboxService(
    prisma,
    directOrders,
    realtime,
    audit,
    charges,
    signals,
    { route: jest.fn().mockResolvedValue(route) } as never,
    undefined,
    config,
  );
  const documents = new DocumentsService(prisma, audit, {} as never);
  return { inbox, documents };
}

/** As notas gravadas, uma por LINHA do pedido, em ordem estavel. */
async function notasGravadas(
  prisma: PrismaService,
  loja: Loja,
  orderId: string,
) {
  const items = await prisma.orderItem.findMany({
    where: { tenantId: loja.tenantId, branchId: loja.branchId, orderId },
    select: { notes: true, product: { select: { name: true } } },
  });
  return items
    .map((item) => [item.product.name, item.notes] as const)
    .sort((a, b) =>
      `${a[0]}|${a[1] ?? ''}`.localeCompare(`${b[0]}|${b[1] ?? ''}`),
    );
}

/** A comanda da cozinha como o servidor a monta e a termica a imprime. */
async function comanda(
  prisma: PrismaService,
  documents: DocumentsService,
  loja: Loja,
  orderId: string,
) {
  const ticket = await prisma.kitchenTicket.findFirstOrThrow({
    where: { tenantId: loja.tenantId, branchId: loja.branchId, orderId },
    select: { id: true },
  });
  const envelope = await documents.ticket(operador(loja), ticket.id, 'KITCHEN');
  return { envelope, paper: paperText(renderEnvelopeToEscPos(envelope)) };
}

function ocorrencias(text: string, fragment: string): number {
  return text.split(fragment).length - 1;
}

/** O papel como texto: controles do ESC/POS viram espaco, espaco colapsa. */
function paperText(bytes: Uint8Array): string {
  // Byte a byte (latin1): abaixo de 0x20 e o 0x7f sao comandos da impressora.
  return Array.from(bytes, (byte) =>
    byte < 0x20 || byte === 0x7f ? ' ' : String.fromCharCode(byte),
  )
    .join('')
    .replace(/\s+/g, ' ');
}

async function seed(prisma: PrismaService): Promise<Loja> {
  const scope = new TenantContextService().current()?.scope;
  if (scope?.kind !== 'tenant')
    throw new Error('TenantScope de fixture ausente');
  const tenantId = scope.tenantId;
  const branchId = randomUUID();
  const categoryId = randomUUID();
  const kitchenStationId = randomUUID();
  const hamburguer = { id: randomUUID(), price: 5_000 };
  const refrigerante = { id: randomUUID(), price: 800 };

  await new TenantContextService().runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant global da fixture no banco descartavel',
    },
    () =>
      prisma.tenant.create({
        data: { id: tenantId, name: 'Restaurante', slug: `t-${randomUUID()}` },
      }),
  );
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Centro',
      slug: 'centro',
      publicOrderingEnabled: true,
      latitude: -23.5505,
      longitude: -46.6333,
    },
  });
  await prisma.branchSettings.create({
    data: {
      tenantId,
      branchId,
      publicOrderAcceptsPickup: true,
      publicOrderAcceptsDelivery: true,
    },
  });
  await prisma.category.create({
    data: { id: categoryId, tenantId, branchId, name: 'Principais' },
  });
  await prisma.kitchenStation.create({
    data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
  });
  await prisma.product.createMany({
    data: [
      {
        id: hamburguer.id,
        tenantId,
        branchId,
        categoryId,
        kitchenStationId,
        name: 'Hamburguer',
        priceCents: hamburguer.price,
      },
      {
        id: refrigerante.id,
        tenantId,
        branchId,
        categoryId,
        kitchenStationId,
        name: 'Refrigerante',
        priceCents: refrigerante.price,
      },
    ],
  });
  await prisma.shift.create({
    data: {
      tenantId,
      branchId,
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: randomUUID(),
    },
  });

  return { tenantId, branchId, produtos: { hamburguer, refrigerante } };
}

/**
 * O ticket como `PublicOrderService.create` o grava: itens congelados com a
 * nota de cada linha, e `totalCents = subtotal + taxa` (a restricao `money01`
 * do banco nao deixa gravar outra coisa).
 */
async function seedTicket(
  prisma: PrismaService,
  loja: Loja,
  options: {
    entrega?: boolean;
    pago?: boolean;
    customerNote?: string;
    lines: Array<{
      produto: keyof Loja['produtos'];
      quantity: number;
      note: string | null;
    }>;
  },
) {
  const deliveryFeeCents = options.entrega ? 800 : 0;
  const itemsSnapshot = options.lines.map((line) => {
    const produto = loja.produtos[line.produto];
    return {
      productId: produto.id,
      name: line.produto === 'hamburguer' ? 'Hamburguer' : 'Refrigerante',
      quantity: line.quantity,
      unitPriceCents: produto.price,
      note: line.note,
      modifiers: [],
    };
  });
  const subtotalCents = itemsSnapshot.reduce(
    (sum, line) => sum + line.unitPriceCents * line.quantity,
    0,
  );
  const totalCents = subtotalCents + deliveryFeeCents;
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID(),
      channel: options.entrega ? OrderChannel.DELIVERY : OrderChannel.TAKEAWAY,
      customerName: 'Cliente',
      customerPhone: '11988887777',
      customerNote: options.customerNote ?? null,
      paymentIntent: options.pago
        ? PublicOrderPaymentIntent.PIX_ONLINE
        : PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      ...(options.pago ? { releasedToStoreAt: new Date() } : {}),
      ...(options.entrega
        ? {
            addressLabel: 'Rua das Acacias, 412 - Vila Mariana',
            addressDistrict: 'Vila Mariana',
            latitude: -23.5885,
            longitude: -46.6345,
            distanceMeters: 2_000,
          }
        : {}),
      itemsSnapshot,
      subtotalCents,
      deliveryFeeCents,
      discountCents: 0,
      totalCents,
      menuEtag: 'etag-de-teste',
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      sourceIpHash: randomUUID(),
    },
    select: { id: true },
  });
  if (options.pago) {
    await prisma.paymentCharge.create({
      data: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        publicOrderTicketId: ticket.id,
        provider: 'mercadopago',
        amountCents: totalCents,
        status: 'PAID',
        paidAt: new Date(),
        createdBy: 'nota-do-item',
      },
    });
  }
  return ticket;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'PUBLIC_STORE_ENABLED') return 'true';
      if (key === 'PUBLIC_STOREFRONT') return 'true';
      if (key === 'PUBLIC_PICKUP') return 'true';
      if (key === 'DELIVERY_ENABLED') return 'true';
      if (key === 'PUBLIC_DELIVERY') return 'true';
      if (key === 'PUBLIC_PIX_ONLINE') return 'false';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
