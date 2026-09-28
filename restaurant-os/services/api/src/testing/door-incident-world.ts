import { randomUUID } from 'node:crypto';
import { HttpException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  Prisma,
  UnitOfMeasure,
  type PublicOrderPaymentIntent,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import type { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { CourierLinkPublicController } from '../delivery/courier-link-public.controller';
import {
  CourierLinkGuard,
  type CourierRunContext,
  type CourierRunRequest,
} from '../delivery/courier-link.guard';
import {
  CourierLinkService,
  type CourierPortalView,
} from '../delivery/courier-link.service';
import { DeliveryIncidentService } from '../delivery/delivery-incident.service';
import { DeliveryRunService } from '../delivery/delivery-run.service';
import { DeliveryService } from '../delivery/delivery.service';

/**
 * O MUNDO DAS PORTAS E DAS OCORRENCIAS (Entregas V3 4.4/4.5) — infraestrutura
 * de teste, fora do build (`tsconfig.build.json` exclui `src/testing`).
 *
 * O mesmo desenho de `door-payment-commands.integration.spec.ts` (4.3):
 * servicos e kernels de verdade sobre o Postgres descartavel, o portal pelo
 * controller publico com o contexto que o `CourierLinkGuard` resolve de um
 * link EMITIDO pela Central — nenhum JWT fabricado. Os specs do 4.4 e do 4.5
 * partilham este arquivo em vez de copiar outra vez as sementes.
 */

export const TOTAL = 7_000;
export const FUNDO = 3_000;

export type World = {
  tenantId: string;
  branchId: string;
  stationId: string;
  productId: string;
  ingredientId: string;
};

export type SeededStop = {
  courierId: string;
  runId: string;
  deliveryId: string;
  orderId: string;
  billId: string;
  itemIds: string[];
  code: string;
};

export function actor(w: World): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

export function newIntent(): string {
  return randomUUID().replaceAll('-', '');
}

/** A chave do envelope v2, como o portal a monta (`commandKey`). */
export function v2Key(
  kind: 'deliver' | 'payment' | 'incident' | 'incident-ack' | 'return',
  s: { runId: string; deliveryId: string },
  intentId: string,
  attempt = 1,
): string {
  return `courier.v2.${kind}.${s.runId}.${s.deliveryId}.${attempt}.${intentId}`;
}

export function identity(s: SeededStop, attempt = 1) {
  return { runId: s.runId, attempt };
}

export function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key in extra) return extra[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}

export async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina das Ocorrencias',
      slug: `ocorrencias-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
  });
  const ingredientId = randomUUID();
  const productId = randomUUID();
  const recipeId = randomUUID();
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Insumo do prato',
      unit: UnitOfMeasure.UNIT,
      currentStock: new Prisma.Decimal(20),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 100,
    },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Prato',
      priceCents: TOTAL,
    },
  });
  await prisma.recipe.create({
    data: { id: recipeId, tenantId, branchId, productId },
  });
  await prisma.recipeItem.create({
    data: {
      tenantId,
      branchId,
      recipeId,
      ingredientId,
      quantity: new Prisma.Decimal(1),
    },
  });
  return { tenantId, branchId, stationId, productId, ingredientId };
}

/**
 * Uma parada NA RUA (tentativa 1), com pedido, comanda, item
 * `ON_ITEM_DELIVERED`, conta e — no link publico — o ticket com a intencao.
 * `courierId`/`runId` permitem duas paradas na MESMA corrida.
 */
export async function seedStop(
  prisma: PrismaService,
  w: World,
  options: {
    intent?: PublicOrderPaymentIntent | null;
    changeFundCents?: number;
    courierId?: string;
    runId?: string;
    routeSeq?: number;
  } = {},
): Promise<SeededStop> {
  const { tenantId, branchId } = w;
  const courierId = options.courierId ?? randomUUID();
  if (!options.courierId) {
    await prisma.courier.create({
      data: {
        id: courierId,
        tenantId,
        branchId,
        name: `Entregador ${courierId.slice(0, 4)}`,
        status: 'ON_ROUTE',
        isActive: true,
      },
    });
  }
  const runId = options.runId ?? randomUUID();
  if (!options.runId) {
    await prisma.deliveryRun.create({
      data: {
        id: runId,
        tenantId,
        branchId,
        courierId,
        dispatchedAt: new Date(Date.now() - 45 * 60_000),
        dispatchedBy: 'operador-despacho',
        changeFundCents: options.changeFundCents ?? null,
      },
    });
  }
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      origin: 'PUBLIC_LINK',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
    },
  });
  const itemId = randomUUID();
  await prisma.orderItem.create({
    data: {
      id: itemId,
      tenantId,
      branchId,
      orderId,
      productId: w.productId,
      kitchenStationId: w.stationId,
      quantity: 1,
      unitPriceCents: TOTAL,
      status: OrderItemStatus.READY,
      stockTimingSnapshot: 'ON_ITEM_DELIVERED',
      recipeSnapshot: [
        {
          ingredientId: w.ingredientId,
          ingredientName: 'Insumo do prato',
          quantityPerUnit: '1',
          unitCostCents: 100,
        },
      ],
    },
  });
  await prisma.kitchenTicket.create({
    data: {
      tenantId,
      branchId,
      orderId,
      kitchenStationId: w.stationId,
      status: 'READY',
      readyAt: new Date(Date.now() - 30 * 60_000),
      items: { create: [{ orderItemId: itemId }] },
    },
  });
  const bill = await prisma.bill.create({
    data: {
      tenantId,
      branchId,
      orderId,
      channel: 'DELIVERY',
      status: 'PAYMENT_REQUESTED',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
      paidCents: 0,
    },
    select: { id: true },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId: bill.id,
      nameSnapshot: 'Prato',
      quantity: 1,
      unitPriceCents: TOTAL,
      totalCents: TOTAL,
    },
  });
  const intent =
    options.intent === undefined ? 'CASH_ON_DELIVERY' : options.intent;
  if (intent !== null) {
    await prisma.publicOrderTicket.create({
      data: {
        tenantId,
        branchId,
        orderId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
        channel: 'DELIVERY',
        status: 'ACCEPTED',
        customerName: 'Cliente',
        customerPhone: '11999990000',
        itemsSnapshot: [],
        subtotalCents: TOTAL,
        totalCents: TOTAL,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        paymentIntent: intent,
      },
    });
  }
  const deliveryId = randomUUID();
  const code = `#D-${randomUUID().slice(0, 4)}`;
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code,
      customerName: 'Cliente',
      addressLine: 'Rua Um, 100',
      latitude: -23.52,
      longitude: -46.63,
      items: [{ name: 'Prato', qty: 1 }],
      totalCents: TOTAL,
      courierId,
      runId,
      attemptNo: 1,
      routeSeq: options.routeSeq ?? 1,
      distanceMeters: 2_000,
      returnDistanceMeters: 2_000,
      dispatchedAt: new Date(Date.now() - 40 * 60_000),
      status: 'DISPATCHED',
      paymentStatus: 'PENDING',
      version: 1,
    },
  });
  return {
    courierId,
    runId,
    deliveryId,
    orderId,
    billId: bill.id,
    itemIds: [itemId],
    code,
  };
}

export async function openCashRegister(prisma: PrismaService, w: World) {
  const id = randomUUID();
  await prisma.cashRegister.create({
    data: {
      id,
      tenantId: w.tenantId,
      branchId: w.branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
  return id;
}

/**
 * Servicos, kernel e controller — os mesmos objetos que o Nest monta. Com o
 * porteiro, os servicos falam com o Prisma dublado e os kernels com o de
 * verdade (`kernelPrisma`).
 */
export function buildServices(
  prisma: PrismaService,
  kernelPrisma: PrismaService = prisma,
  /**
   * O roteador dublado (4.5): so quem DESPACHA de novo precisa dele — a
   * segunda tentativa de uma parada que voltou para a fila.
   */
  options: { routing?: unknown } = {},
) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      // O alerta do encaminhamento (4.5) nasce pelo servico de alertas real.
      enableOperationalAlerts: true,
      allowNegativeStock: true,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      lowStockAlertEnabled: true,
      blockBillRequestWithPendingProduction: false,
      allowCourtesy: false,
      requireCourtesyReason: true,
      requireOpenCashRegisterForPayments: false,
      allowPartialPayments: true,
      allowOverpayment: false,
      allowDiscounts: true,
      requireDiscountReason: false,
      defaultDiscountLimitPercent: 100,
      serviceFeePercent: 0,
    }),
  } as unknown as SettingsService;
  const stock = new StockService(prisma, audit, realtime, settings);
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(kernelPrisma),
  );
  const delivery = new DeliveryService(
    prisma,
    (options.routing ?? {
      hasLiveTraffic: false,
      publicMapboxToken: null,
    }) as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    bills,
    new IdempotencyService(kernelPrisma),
    undefined,
    undefined,
    stock,
    NOOP_DOMAIN_EVENTS,
  );
  const alerts = new OperationalAlertsService(
    prisma,
    audit,
    realtime,
    settings,
  );
  const incidents = new DeliveryIncidentService(
    prisma,
    realtime,
    audit,
    alerts,
  );
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-das-ocorrencias',
    }),
    audit,
    realtime,
    delivery,
    incidents,
  );
  const runs = new DeliveryRunService(
    prisma,
    delivery,
    audit,
    realtime,
    new IdempotencyService(kernelPrisma),
    undefined,
    incidents,
  );
  return {
    links,
    portal: new CourierLinkPublicController(
      links,
      new IdempotencyService(kernelPrisma),
    ),
    runs,
    bills,
    delivery,
    incidents,
    alerts,
    realtime,
    audit,
  };
}

/** O link emitido pela Central, resolvido pelo guard DE VERDADE. */
export async function courierRun(
  links: CourierLinkService,
  w: World,
  courierId: string,
  guardContext: TenantContextService,
): Promise<CourierRunContext> {
  const issued = await links.issue(actor(w), courierId);
  const token = issued.href.slice(issued.href.lastIndexOf('/') + 1);
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await new CourierLinkGuard(
    (links as unknown as { prisma: PrismaService }).prisma,
    guardContext,
  ).canActivate(context);
  return request.courierRun!;
}

export function stopOf(view: CourierPortalView, deliveryId: string) {
  const stop = view.run.stops.find((item) => item.deliveryId === deliveryId);
  if (!stop) throw new Error(`parada ${deliveryId} fora da vista`);
  return stop;
}

/** A recusa HTTP do comando: status e corpo, como a tela os recebe. */
export async function refusalOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return { status: error.getStatus(), body: error.getResponse() };
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
  throw new Error('o comando deveria ter sido recusado');
}

export function corpo(visto: {
  collect: { summaryVersion: string; expectedCashCents: number | null };
}) {
  return {
    summaryVersion: visto.collect.summaryVersion,
    expectedCashCents: visto.collect.expectedCashCents,
  };
}

// O porteiro de um lado so (o molde de
// `physical-completion-concurrency.integration.spec.ts`).

export type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

export function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((done) => (resolveHit = done));
  const released = new Promise<void>((done) => (resolveRelease = done));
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

type GatedDelegate = Record<string, (args: unknown) => Promise<unknown>>;

function gatedTx(
  tx: Prisma.TransactionClient,
  gate: Gate,
  model: string,
  method: string,
) {
  return new Proxy(tx, {
    get(target, property) {
      if (property !== model) {
        return Reflect.get(target, property, target) as unknown;
      }
      const delegate = Reflect.get(target, property, target) as GatedDelegate;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (innerProperty !== method) {
            return Reflect.get(inner, innerProperty, inner) as unknown;
          }
          return async (args: unknown) => {
            await gate.waitIfArmed();
            return inner[method](args);
          };
        },
      });
    },
  });
}

export function gatedPrisma(
  prisma: PrismaService,
  gate: Gate,
  model: string,
  method: string,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return (
        handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          maxWait?: number;
          timeout?: number;
          isolationLevel?: Prisma.TransactionIsolationLevel;
        },
      ) =>
        target.$transaction(
          (tx) => handler(gatedTx(tx, gate, model, method)),
          options,
        );
    },
  });
}

export function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

export function expectNoFailure(result: unknown) {
  if (result instanceof Error) {
    expect(result.message).not.toMatch(/deadlock|40P01/i);
    throw result;
  }
}

export async function stillPending(
  promise: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  const pending = Symbol('pending');
  const result = await Promise.race([
    promise.then(
      () => 'settled',
      () => 'settled',
    ),
    new Promise<symbol>((done) => setTimeout(() => done(pending), ms)),
  ]);
  return result === pending;
}

/** A limpeza de um tenant de teste, na ordem das chaves RESTRICT. */
export async function purgeDoorIncidentWorld(
  prisma: PrismaService,
  tenantId: string,
) {
  await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
  await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
  await prisma.deliveryDoorDeclaration.deleteMany({ where: { tenantId } });
  await prisma.outboxEvent.deleteMany({ where: { tenantId } });
  await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
  await prisma.stockMovement.deleteMany({ where: { tenantId } });
  await prisma.operationalAlert.deleteMany({ where: { tenantId } });
  await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
  await prisma.courierDeliveryTrace.deleteMany({ where: { tenantId } });
  // O estorno aponta para a cobranca (RESTRICT): sai antes dela.
  await prisma.refundIntent.deleteMany({ where: { tenantId } });
  await prisma.paymentCharge.deleteMany({ where: { tenantId } });
  await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
  await prisma.cashMovement.deleteMany({ where: { tenantId } });
  await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
  await prisma.deliveryRun.deleteMany({ where: { tenantId } });
  await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
  await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
  await prisma.billItem.deleteMany({ where: { tenantId } });
  await prisma.bill.deleteMany({ where: { tenantId } });
  await prisma.cashRegister.deleteMany({ where: { tenantId } });
  await prisma.courierRunToken.deleteMany({ where: { tenantId } });
  await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
  await prisma.courier.deleteMany({ where: { tenantId } });
  await prisma.orderItem.deleteMany({ where: { tenantId } });
  await prisma.order.deleteMany({ where: { tenantId } });
  await prisma.recipeItem.deleteMany({ where: { tenantId } });
  await prisma.recipe.deleteMany({ where: { tenantId } });
  await prisma.product.deleteMany({ where: { tenantId } });
  await prisma.kitchenStation.deleteMany({ where: { tenantId } });
  await prisma.ingredient.deleteMany({ where: { tenantId } });
  await prisma.branchSettings.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
}
