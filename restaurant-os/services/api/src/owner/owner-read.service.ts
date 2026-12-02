import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertStatus, OrderStatus, type Prisma } from '@prisma/client';
import type { AuthUser, JwtPayload } from '../auth/auth.types';
import { resolveBuildIdentity } from '../config/build-identity';
import {
  resolveReleaseCapabilitiesFrom,
  type ReleaseCapabilities,
} from '../config/release-capabilities';
import { PrismaService } from '../database/prisma.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import { canMask, ownerCan } from './owner-can';
import { LATE_ORDER_TYPES, needOf, type NeedAlert } from './owner-need';
import {
  dayTotal,
  needsItems,
  salesBlock,
  salesOf,
  type LeanItem,
  type LeanOrder,
} from './owner-sales';
import {
  buildStores,
  sellingCount,
  storeFrames,
  storeIssues,
} from './owner-stores.model';
import { OwnerStoresReader, type OpenSchedule } from './owner-stores.reader';
import {
  shiftDateKey,
  storeDay,
  todayKeyOf,
  type StoreDay,
} from './owner-time';
import {
  MAIN_STORE_ID,
  type OwnerBootstrap,
  type OwnerCan,
  type OwnerHome,
  type OwnerStores,
} from './owner.types';

/** O inicio fica 5 s em memoria por (conta, loja, marca, o que a pessoa pode ver). */
export const HOME_CACHE_TTL_MS = 5_000;
const HOME_CACHE_MAX_ENTRIES = 500;
const NEED_TOP = 3;
const HOT_TOP = 3;

/** Pedido "em andamento": enviado e ainda nao entregue nem cancelado. */
export const LIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.SENT,
  OrderStatus.IN_PREPARATION,
  OrderStatus.PARTIALLY_READY,
  OrderStatus.READY,
];

const ACTIVE_ALERT: AlertStatus[] = [
  AlertStatus.OPEN,
  AlertStatus.ACKNOWLEDGED,
];

type CacheEntry = { expiresAt: number; value: Promise<OwnerHome> };

/**
 * AS LEITURAS DO APP DO DONO (`/owner/bootstrap`, `/owner/home`,
 * `/owner/stores`).
 *
 * Nenhuma tabela nova e nenhum SQL cru: consultas enxutas sobre o que ja
 * existe. "Vendido" segue `reports/sold-value.ts` (ver `owner-sales.ts`), as
 * lojas seguem a central por loja (ver `owner-stores.reader.ts`) e os avisos
 * saem do `OperationalAlertsService.list`, com a MESMA visibilidade por cargo
 * da Central.
 */
@Injectable()
export class OwnerReadService {
  private readonly homeCache = new Map<string, CacheEntry>();
  /** O commit do processo nao muda enquanto ele vive: le uma vez. */
  private version: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly stores: OwnerStoresReader,
    private readonly alerts: OperationalAlertsService,
  ) {}

  release(): ReleaseCapabilities {
    return resolveReleaseCapabilitiesFrom((key) => this.config.get(key));
  }

  canOf(permissions: readonly string[]): OwnerCan {
    return ownerCan(permissions, this.release());
  }

  /** Commit curto da API (o mesmo que `/health/version` le); `dev` sem procedencia. */
  private appVersion(): string {
    if (this.version === null) {
      const identity = resolveBuildIdentity({
        APP_GIT_SHA: this.config.get<string>('APP_GIT_SHA', ''),
        RAILWAY_GIT_COMMIT_SHA: this.config.get<string>(
          'RAILWAY_GIT_COMMIT_SHA',
          '',
        ),
      });
      this.version = identity.commit ? identity.commit.slice(0, 7) : 'dev';
    }
    return this.version;
  }

  /** Apaga o inicio guardado da loja (depois de pausar ou reabrir). */
  forgetHome(tenantId: string, branchId: string) {
    const prefix = `${tenantId}:${branchId}:`;
    for (const key of this.homeCache.keys()) {
      if (key.startsWith(prefix)) this.homeCache.delete(key);
    }
  }

  async bootstrap(
    user: JwtPayload,
    authUser: Pick<AuthUser, 'id' | 'name' | 'email'> | null,
    permissions: readonly string[],
  ): Promise<OwnerBootstrap> {
    const scope = this.stores.scope(user);
    const [region, branch, brands] = await Promise.all([
      readBranchRegionalization(this.prisma, scope),
      this.prisma.branch.findUnique({
        where: {
          tenantId_id: { tenantId: scope.tenantId, id: scope.branchId },
        },
        select: { id: true, name: true },
      }),
      this.prisma.brand.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { id: true, name: true, logoUrl: true, isActive: true },
        orderBy: [{ createdAt: 'asc' }],
      }),
    ]);
    return {
      serverTime: new Date().toISOString(),
      appVersion: this.appVersion(),
      user: {
        id: authUser?.id ?? user.sub,
        name: authUser?.name ?? '',
        email: authUser?.email ?? user.email,
      },
      branch: { id: scope.branchId, name: branch?.name ?? '' },
      region: {
        timeZone: region.timeZone,
        currency: region.currency,
        locale: region.locale,
      },
      can: this.canOf(permissions),
      brands: brands.map((brand) => ({
        id: brand.id,
        name: brand.name,
        logoUrl: brand.logoUrl ?? null,
        isActive: brand.isActive,
      })),
    };
  }

  async storesView(
    user: JwtPayload,
    permissions: readonly string[],
    now = new Date(),
  ): Promise<OwnerStores> {
    const can = this.canOf(permissions);
    const schedule = await this.stores.schedule(user, now);
    const input = await this.stores.read(user, can, now, {
      onlineEnabled: this.release().PUBLIC_STOREFRONT,
      schedule,
    });
    return {
      asOf: now.toISOString(),
      stores: buildStores(input),
      closesAt: schedule.closesAt?.toISOString() ?? null,
    };
  }

  /**
   * O inicio. Cinco segundos em memoria por (conta, loja, marca, mascara do
   * que a pessoa pode ver): duas abas, ou o app e o painel, nao refazem a
   * mesma rodada de consultas. A chave leva a mascara para que quem nao ve
   * dinheiro nunca receba a copia de quem ve.
   */
  home(
    user: JwtPayload,
    permissions: readonly string[],
    brandId?: string,
  ): Promise<OwnerHome> {
    const scope = this.stores.scope(user);
    const can = this.canOf(permissions);
    const key = `${scope.tenantId}:${scope.branchId}:${brandId ?? '*'}:${canMask(can)}`;
    const nowMs = Date.now();
    const cached = this.homeCache.get(key);
    if (cached && cached.expiresAt > nowMs) return cached.value;
    if (this.homeCache.size >= HOME_CACHE_MAX_ENTRIES) {
      for (const [entryKey, entry] of this.homeCache) {
        if (entry.expiresAt <= nowMs) this.homeCache.delete(entryKey);
      }
      if (this.homeCache.size >= HOME_CACHE_MAX_ENTRIES) this.homeCache.clear();
    }
    const value = this.computeHome(user, can, brandId, new Date(nowMs));
    this.homeCache.set(key, { expiresAt: nowMs + HOME_CACHE_TTL_MS, value });
    // Falha nao fica guardada: a proxima chamada tenta de novo.
    value.catch(() => {
      if (this.homeCache.get(key)?.value === value) this.homeCache.delete(key);
    });
    return value;
  }

  private async computeHome(
    user: JwtPayload,
    can: OwnerCan,
    brandId: string | undefined,
    now: Date,
  ): Promise<OwnerHome> {
    const scope = this.stores.scope(user);
    const region = await readBranchRegionalization(this.prisma, scope);
    const timeZone = region.timeZone;
    const todayKey = todayKeyOf(now, timeZone);
    const today = storeDay(todayKey, timeZone);
    const lastWeek = storeDay(shiftDateKey(todayKey, -7), timeZone);
    const brandWhere = ownerBrandWhere(brandId);

    const schedule = await this.stores.schedule(user, now);
    const [sales, live, need, stores] = await Promise.all([
      can.sales
        ? this.salesToday(scope, brandWhere, { now, timeZone, today, lastWeek })
        : Promise.resolve(null),
      can.orders
        ? this.liveToday(scope, brandWhere, today)
        : Promise.resolve({ active: 0, late: 0 }),
      can.alerts
        ? this.needNow(user, scope, brandId, timeZone, now)
        : Promise.resolve({ open: 0, top: [] }),
      can.stores
        ? this.storesBlock(user, can, brandId, now, schedule)
        : Promise.resolve({ selling: 0, total: 0, issues: [] }),
    ]);

    const open = openOf(schedule);
    const salesValue = sales?.block ?? emptySales();
    const yesterday =
      can.sales && open.state !== 'open' && salesValue.orders === 0
        ? await this.yesterday(scope, brandWhere, todayKey, timeZone)
        : null;

    return {
      asOf: now.toISOString(),
      day: todayKey,
      open,
      stores,
      need,
      sales: salesValue,
      live,
      hot: sales?.hot ?? [],
      yesterday,
    };
  }

  /**
   * As vendas de hoje e do mesmo dia da semana passada numa consulta so, com
   * os campos minimos do pedido (sem itens, sem receita). Os itens so vem
   * para a mesa sem total, que vale pelos itens.
   */
  private async salesToday(
    scope: { tenantId: string; branchId: string },
    brandWhere: Prisma.OrderWhereInput,
    days: { now: Date; timeZone: string; today: StoreDay; lastWeek: StoreDay },
  ) {
    const orders = await this.leanOrders(scope, brandWhere, [
      days.lastWeek,
      days.today,
    ]);
    const items = await this.itemsFor(scope, orders);
    const { sales, cancelled } = salesOf(orders, items);
    const inToday = (at: Date) => at >= days.today.start && at < days.today.end;
    const block = salesBlock({
      now: days.now,
      timeZone: days.timeZone,
      today: days.today,
      lastWeek: days.lastWeek,
      sales,
      cancelledToday: cancelled.filter((order) => inToday(order.createdAt))
        .length,
    });
    const soldToday = sales
      .filter((sale) => inToday(sale.at))
      .map((sale) => sale.id);
    return { block, hot: await this.hotToday(scope, soldToday) };
  }

  private leanOrders(
    scope: { tenantId: string; branchId: string },
    brandWhere: Prisma.OrderWhereInput,
    days: StoreDay[],
  ): Promise<LeanOrder[]> {
    return this.prisma.order.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        ...brandWhere,
        // Rascunho nunca conta; cancelado vem para ser contado a parte.
        status: { not: OrderStatus.DRAFT },
        OR: days.map((day) => ({
          createdAt: { gte: day.start, lt: day.end },
        })),
      },
      select: {
        id: true,
        createdAt: true,
        status: true,
        channel: true,
        totalCents: true,
      },
    });
  }

  private async itemsFor(
    scope: { tenantId: string; branchId: string },
    orders: readonly LeanOrder[],
  ): Promise<LeanItem[]> {
    const ids = orders.filter(needsItems).map((order) => order.id);
    if (ids.length === 0) return [];
    return this.prisma.orderItem.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId: { in: ids },
      },
      select: {
        orderId: true,
        quantity: true,
        unitPriceCents: true,
        cancelledAt: true,
      },
    });
  }

  /** Os mais pedidos de hoje: uma agregacao por produto sobre os vendidos. */
  private async hotToday(
    scope: { tenantId: string; branchId: string },
    soldOrderIds: string[],
  ): Promise<OwnerHome['hot']> {
    if (soldOrderIds.length === 0) return [];
    const rows = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId: { in: soldOrderIds },
        cancelledAt: null,
      },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: HOT_TOP,
    });
    if (rows.length === 0) return [];
    const products = await this.prisma.product.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: { in: rows.map((row) => row.productId) },
      },
      select: { id: true, name: true, imageUrl: true },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    return rows
      .map((row) => {
        const product = byId.get(row.productId);
        return product
          ? {
              productId: product.id,
              name: product.name,
              thumbUrl: product.imageUrl ?? null,
              qty: row._sum.quantity ?? 0,
            }
          : null;
      })
      .filter((row): row is OwnerHome['hot'][number] => row !== null);
  }

  /**
   * Pedidos em andamento SO DO DIA da loja (com filtro de data: nunca o
   * historico) e quantos deles tem aviso de atraso aberto: o pronto que
   * passou do prazo (`ORDER_READY_OVERDUE`, um por pedido) ou a comanda
   * atrasada da cozinha/bar (`*_TICKET_LATE`/`*_CRITICAL`, a regra de
   * `lateOrderThresholdMinutes` do motor de alertas).
   */
  private async liveToday(
    scope: { tenantId: string; branchId: string },
    brandWhere: Prisma.OrderWhereInput,
    today: StoreDay,
  ): Promise<OwnerHome['live']> {
    const [orders, alerts] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          ...brandWhere,
          status: { in: [...LIVE_ORDER_STATUSES] },
          createdAt: { gte: today.start, lt: today.end },
        },
        select: { id: true },
      }),
      this.prisma.operationalAlert.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: { in: ACTIVE_ALERT },
          type: { in: [...LATE_ORDER_TYPES] },
        },
        select: { entity: true, entityId: true },
      }),
    ]);
    const active = new Set(orders.map((order) => order.id));
    const late = new Set<string>();
    const ticketIds: string[] = [];
    for (const alert of alerts) {
      if (!alert.entityId) continue;
      if (alert.entity === 'Order') {
        if (active.has(alert.entityId)) late.add(alert.entityId);
      } else if (alert.entity === 'KitchenTicket') {
        ticketIds.push(alert.entityId);
      }
    }
    if (ticketIds.length > 0) {
      const tickets = await this.prisma.kitchenTicket.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: { in: ticketIds },
        },
        select: { orderId: true },
      });
      for (const ticket of tickets) {
        if (active.has(ticket.orderId)) late.add(ticket.orderId);
      }
    }
    return { active: active.size, late: late.size };
  }

  private async needNow(
    user: JwtPayload,
    scope: { tenantId: string; branchId: string },
    brandId: string | undefined,
    timeZone: string,
    now: Date,
  ): Promise<OwnerHome['need']> {
    const [alerts, brands] = await Promise.all([
      this.alerts.list(user, {}),
      this.prisma.brand.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { id: true, name: true },
      }),
    ]);
    const lens = brandId === MAIN_STORE_ID ? null : (brandId ?? undefined);
    const visible = alerts.filter((alert) => {
      // Adiado pelo operador nao pede nada agora.
      if (alert.snoozedUntil && alert.snoozedUntil.getTime() > now.getTime()) {
        return false;
      }
      if (lens === undefined) return true;
      const alertBrand = brandOfAlert(alert.metadata);
      return alertBrand === null || alertBrand === lens;
    });
    const top = visible.slice(0, NEED_TOP) as NeedAlert[];
    const ticketIds = top
      .filter((alert) => alert.entity === 'KitchenTicket' && alert.entityId)
      .map((alert) => alert.entityId as string);
    const tickets =
      ticketIds.length > 0
        ? await this.prisma.kitchenTicket.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              id: { in: ticketIds },
            },
            select: { id: true, orderId: true },
          })
        : [];
    const branch = await this.prisma.branch.findUnique({
      where: { tenantId_id: { tenantId: scope.tenantId, id: scope.branchId } },
      select: { name: true },
    });
    const storeNames = new Map<string, string>([
      [MAIN_STORE_ID, branch?.name ?? ''],
      ...brands.map((brand): [string, string] => [brand.id, brand.name]),
    ]);
    return {
      open: visible.length,
      top: top.map((alert) =>
        needOf(alert, {
          timeZone,
          storeNames,
          ticketOrders: new Map(
            tickets.map((ticket) => [ticket.id, ticket.orderId]),
          ),
        }),
      ),
    };
  }

  private async storesBlock(
    user: JwtPayload,
    can: OwnerCan,
    brandId: string | undefined,
    now: Date,
    schedule: OpenSchedule,
  ): Promise<OwnerHome['stores']> {
    const input = await this.stores.read(user, can, now, {
      onlineEnabled: this.release().PUBLIC_STOREFRONT,
      schedule,
    });
    const frames = storeFrames(input).filter(
      (frame) => brandId === undefined || frame.id === brandId,
    );
    const ids = new Set(frames.map((frame) => frame.id));
    const stores = buildStores(input).filter((store) => ids.has(store.id));
    return {
      ...sellingCount(stores, frames),
      issues: storeIssues(stores, frames),
    };
  }

  /** Ontem inteiro, contra o mesmo dia da semana anterior. */
  private async yesterday(
    scope: { tenantId: string; branchId: string },
    brandWhere: Prisma.OrderWhereInput,
    todayKey: string,
    timeZone: string,
  ): Promise<OwnerHome['yesterday']> {
    const day = storeDay(shiftDateKey(todayKey, -1), timeZone);
    const before = storeDay(shiftDateKey(todayKey, -8), timeZone);
    const orders = await this.leanOrders(scope, brandWhere, [before, day]);
    const { sales } = salesOf(orders, await this.itemsFor(scope, orders));
    const total = dayTotal(sales, day);
    return {
      revenueCents: total.cents,
      orders: total.orders,
      compareCents: dayTotal(sales, before).cents,
    };
  }
}

/** `main` e a loja sem marca; uuid e a marca; sem valor, a casa inteira. */
export function ownerBrandWhere(brandId?: string): Prisma.OrderWhereInput {
  if (!brandId) return {};
  return { brandId: brandId === MAIN_STORE_ID ? null : brandId };
}

function brandOfAlert(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }
  const value = (metadata as Record<string, unknown>).brandId;
  return typeof value === 'string' && value ? value : null;
}

export function openOf(schedule: OpenSchedule): OwnerHome['open'] {
  return {
    state: schedule.state,
    opensAt: schedule.opensAt?.toISOString() ?? null,
    closesAt: schedule.closesAt?.toISOString() ?? null,
  };
}

function emptySales(): OwnerHome['sales'] {
  return {
    revenueCents: 0,
    orders: 0,
    avgTicketCents: 0,
    cancelled: 0,
    compare: null,
    hours: [],
  };
}
