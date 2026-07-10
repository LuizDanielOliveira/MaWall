import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { OrderChannel, Prisma, type DeliveryStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  haversineMeters,
  optimizeRoute,
  type RouteStop,
} from '../core-ai/routing/route-optimizer';
import { clusterByProximity, lateDeliveries } from '../core-ai/routing/delivery-intel';
import { RoutingProvider } from './routing-provider';
import { GeocodingProvider } from './geocoding-provider';
import {
  DEFAULT_DELIVERY_CONFIG,
  feeForDistance,
  normalizeConfig,
  type DeliveryConfig,
} from './delivery-zones';
import { DirectOrderService } from '../orders/direct-order.service';
import type { JwtPayload } from '../auth/auth.types';

/** Raio para sugerir agrupar entregas pendentes numa só saída. */
const BATCH_RADIUS_M = 1500;
const ACTIVE_STATUSES: DeliveryStatus[] = ['PENDING', 'ASSIGNED', 'DISPATCHED'];

export interface DeliveryDto {
  id: string;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  lat: number;
  lng: number;
  items: Array<{ name: string; qty: number }>;
  totalCents: number;
  status: DeliveryStatus;
  courierId: string | null;
  courierName: string | null;
  routeSeq: number | null;
  distanceMeters: number | null;
  etaMinutes: number | null;
  placedAt: string;
  minutesOut: number | null;
  /** Rota de rua real (OSRM) origem→endereço — [[lng,lat], …]. Só p/ DISPATCHED. */
  routeGeometry: [number, number][] | null;
  routeDurationSec: number | null;
  routeSource: string | null;
  deliveryFeeCents: number | null;
  dispatchedAt: string | null;
  /** Prazo prometido = saiu + ETA. */
  deadlineAt: string | null;
}

interface DeliveryRow {
  id: string;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  latitude: number;
  longitude: number;
  items: Prisma.JsonValue;
  totalCents: number;
  status: DeliveryStatus;
  courierId: string | null;
  routeSeq: number | null;
  distanceMeters: number | null;
  etaMinutes: number | null;
  placedAt: Date;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  routeGeometry: Prisma.JsonValue;
  routeDurationSec: number | null;
  routeSource: string | null;
  deliveryFeeCents: number | null;
}

/**
 * ROTAS & ENTREGAS — serviço. Lê o estado real das entregas + entregadores e
 * expõe a operação viva do mapa, mais a inteligência da Sinapse (rota otimizada,
 * agrupamento de pendentes próximas, atribuição sugerida, atrasadas). As ações
 * (atribuir/despachar/entregar/otimizar) são transições reais com timestamps.
 */
@Injectable()
export class DeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingProvider,
    private readonly geocoding: GeocodingProvider,
    private readonly directOrders: DirectOrderService,
  ) {}

  async overview(tenantId: string, branchId: string, now: Date = new Date()) {
    const [branch, couriers, deliveries] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: { name: true, latitude: true, longitude: true, addressLabel: true, deliveryConfig: true },
      }),
      this.prisma.courier.findMany({
        where: { tenantId, branchId },
        orderBy: { name: 'asc' },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          OR: [
            { status: { in: ACTIVE_STATUSES } },
            { status: 'DELIVERED', deliveredAt: { gte: startOfDay(now) } },
          ],
        },
        orderBy: { placedAt: 'asc' },
      }),
    ]);

    const origin =
      branch?.latitude != null && branch?.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude, name: branch.name }
        : null;

    // Rota de rua real: backfill p/ entregas em rota que ainda não têm geometria
    // (ex.: semeadas). Roteiriza origem→endereço e PERSISTE (uma vez).
    if (origin) {
      const missing = (deliveries as DeliveryRow[]).filter(
        (d) => d.status === 'DISPATCHED' && !d.routeGeometry,
      );
      for (const d of missing) {
        try {
          const route = await this.routing.route(origin, { lat: d.latitude, lng: d.longitude });
          const etaMinutes = Math.max(1, Math.round(route.durationSec / 60));
          await this.prisma.deliveryOrder.update({
            where: { id: d.id },
            data: {
              routeGeometry: route.geometry as unknown as Prisma.InputJsonValue,
              routeDurationSec: route.durationSec,
              distanceMeters: route.distanceMeters,
              routeSource: route.source,
              etaMinutes,
            },
          });
          d.routeGeometry = route.geometry as unknown as Prisma.JsonValue;
          d.routeDurationSec = route.durationSec;
          d.distanceMeters = route.distanceMeters;
          d.routeSource = route.source;
          d.etaMinutes = etaMinutes;
        } catch {
          // fica sem geometria; o front cai no traçado reto.
        }
      }
    }

    const courierName = new Map(couriers.map((c) => [c.id, c.name]));
    const activeByCourier = new Map<string, number>();

    const deliveryDtos: DeliveryDto[] = (deliveries as DeliveryRow[]).map((d) => {
      const distanceFromStore = origin
        ? Math.round(haversineMeters(origin, { lat: d.latitude, lng: d.longitude }))
        : null;
      const minutesOut = d.dispatchedAt
        ? Math.round((now.getTime() - d.dispatchedAt.getTime()) / 60_000)
        : null;
      if (d.courierId && ACTIVE_STATUSES.includes(d.status) && d.status !== 'PENDING') {
        activeByCourier.set(d.courierId, (activeByCourier.get(d.courierId) ?? 0) + 1);
      }
      return {
        id: d.id,
        code: d.code,
        customerName: d.customerName,
        phone: d.phone,
        addressLine: d.addressLine,
        neighborhood: d.neighborhood,
        lat: d.latitude,
        lng: d.longitude,
        items: (d.items as Array<{ name: string; qty: number }>) ?? [],
        totalCents: d.totalCents,
        status: d.status,
        courierId: d.courierId,
        courierName: d.courierId ? courierName.get(d.courierId) ?? null : null,
        routeSeq: d.routeSeq,
        distanceMeters: d.distanceMeters ?? distanceFromStore,
        etaMinutes: d.etaMinutes,
        placedAt: d.placedAt.toISOString(),
        minutesOut,
        routeGeometry:
          d.status === 'DISPATCHED'
            ? ((d.routeGeometry as [number, number][] | null) ?? null)
            : null,
        routeDurationSec: d.status === 'DISPATCHED' ? d.routeDurationSec : null,
        routeSource: d.status === 'DISPATCHED' ? d.routeSource : null,
        deliveryFeeCents: d.deliveryFeeCents,
        dispatchedAt: d.dispatchedAt ? d.dispatchedAt.toISOString() : null,
        deadlineAt:
          d.dispatchedAt && d.etaMinutes != null
            ? new Date(d.dispatchedAt.getTime() + d.etaMinutes * 60_000).toISOString()
            : null,
      };
    });

    const stats = {
      pending: deliveryDtos.filter((d) => d.status === 'PENDING').length,
      assigned: deliveryDtos.filter((d) => d.status === 'ASSIGNED').length,
      dispatched: deliveryDtos.filter((d) => d.status === 'DISPATCHED').length,
      deliveredToday: deliveryDtos.filter((d) => d.status === 'DELIVERED').length,
      pendingValueCents: deliveryDtos
        .filter((d) => d.status === 'PENDING')
        .reduce((s, d) => s + d.totalCents, 0),
      avgTicketCents: deliveryDtos.length
        ? Math.round(deliveryDtos.reduce((s, d) => s + d.totalCents, 0) / deliveryDtos.length)
        : 0,
      // Taxas de entrega coletadas HOJE (pedidos de hoje com taxa calculada).
      feesTodayCents: deliveryDtos
        .filter((d) => Date.parse(d.placedAt) >= startOfDay(now).getTime())
        .reduce((s, d) => s + (d.deliveryFeeCents ?? 0), 0),
    };

    const baseIntel = origin ? this.buildIntel(origin, deliveryDtos, couriers) : emptyIntel();

    // Cobertura por ZONA (distância em linha reta origem→cliente, coerente com
    // os anéis do mapa) + nota honesta da Sinapse sobre o desenho das zonas.
    const cfg = normalizeConfig(branch?.deliveryConfig);
    const zoneStats = cfg.zones.map((z) => ({ maxKm: z.maxKm, feeCents: z.feeCents, count: 0 }));
    if (origin) {
      for (const d of deliveryDtos) {
        const kmv = haversineMeters(origin, { lat: d.lat, lng: d.lng }) / 1000;
        const idx = cfg.zones.findIndex((z) => kmv <= z.maxKm);
        if (idx >= 0) zoneStats[idx].count += 1;
      }
    }
    let zoneNote: string | null = null;
    const measured = zoneStats.reduce((s, z) => s + z.count, 0);
    if (measured >= 5 && zoneStats.length >= 2) {
      const outer = zoneStats[zoneStats.length - 1];
      const inner = zoneStats[0];
      if (outer.count / measured >= 0.4) {
        zoneNote = `${outer.count} de ${measured} entregas caem na faixa mais distante (até ${outer.maxKm} km) — vale revisar a taxa dessa faixa ou reforçar entregadores.`;
      } else if (inner.count / measured >= 0.6) {
        zoneNote = `${inner.count} de ${measured} entregas ficam até ${inner.maxKm} km da loja — rotas curtas, dá para prometer prazos mais agressivos.`;
      }
    }
    const intel = { ...baseIntel, zoneStats, zoneNote };

    return {
      // Relógio do servidor: o timer ao vivo do front usa isto (evita skew).
      serverNow: now.toISOString(),
      // Há trânsito ao vivo (Mapbox) configurado? A UI mostra o selo certo.
      liveTraffic: this.routing.hasLiveTraffic,
      // Token PÚBLICO p/ o mapa usar os estilos bonitos da Mapbox (null → CartoDB).
      mapboxToken: this.routing.publicMapboxToken,
      // Zonas de entrega (raio + taxa por km) — o mapa desenha os anéis.
      deliveryConfig: normalizeConfig(branch?.deliveryConfig),
      origin: origin ? { ...origin, addressLabel: branch?.addressLabel ?? null } : null,
      couriers: couriers.map((c) => ({
        id: c.id,
        name: c.name,
        vehicle: c.vehicle,
        status: c.status,
        activeCount: activeByCourier.get(c.id) ?? 0,
      })),
      deliveries: deliveryDtos,
      stats,
      intel,
    };
  }

  private buildIntel(
    origin: { lat: number; lng: number },
    deliveries: DeliveryDto[],
    couriers: Array<{ id: string; name: string; status: string }>,
  ) {
    const pending = deliveries.filter((d) => d.status === 'PENDING');
    const availableCouriers = couriers.filter((c) => c.status === 'AVAILABLE');

    // Agrupar pendentes próximas → uma saída resolve várias.
    const pendingStops: RouteStop[] = pending.map((d) => ({ id: d.id, lat: d.lat, lng: d.lng }));
    const clusters = clusterByProximity(pendingStops, BATCH_RADIUS_M).filter((g) => g.length >= 2);
    const byId = new Map(deliveries.map((d) => [d.id, d]));
    const batches = clusters.map((group, i) => {
      const route = optimizeRoute(origin, group);
      const neighborhoods = [
        ...new Set(group.map((s) => byId.get(s.id)?.neighborhood).filter(Boolean)),
      ].slice(0, 3);
      return {
        stopIds: route.order,
        count: group.length,
        label: neighborhoods.join(' · ') || 'entregas próximas',
        totalMeters: route.totalMeters,
        totalMinutes: route.totalMinutes,
        suggestedCourierId: availableCouriers[i % Math.max(1, availableCouriers.length)]?.id ?? null,
        suggestedCourierName: availableCouriers[i % Math.max(1, availableCouriers.length)]?.name ?? null,
      };
    });

    // Rota viva por entregador (ASSIGNED/DISPATCHED).
    const routes = couriers
      .map((c) => {
        const stops: RouteStop[] = deliveries
          .filter((d) => d.courierId === c.id && (d.status === 'ASSIGNED' || d.status === 'DISPATCHED'))
          .map((d) => ({ id: d.id, lat: d.lat, lng: d.lng }));
        if (stops.length === 0) return null;
        const route = optimizeRoute(origin, stops);
        return {
          courierId: c.id,
          courierName: c.name,
          order: route.order,
          legs: route.legs,
          totalMeters: route.totalMeters,
          totalMinutes: route.totalMinutes,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    // Atrasadas: saíram e estouraram o ETA.
    const late = lateDeliveries(
      deliveries
        .filter((d) => d.status === 'DISPATCHED' && d.minutesOut != null)
        .map((d) => ({ id: d.id, minutesOut: d.minutesOut as number, etaMinutes: d.etaMinutes })),
    ).map((l) => ({ ...l, code: byId.get(l.id)?.code ?? l.id }));

    return { batches, routes, late };
  }

  // -------- Ações reais (transições + timestamps) --------

  async assign(tenantId: string, branchId: string, deliveryId: string, courierId: string) {
    const [delivery, courier] = await Promise.all([
      this.find(tenantId, branchId, deliveryId),
      this.prisma.courier.findFirst({ where: { id: courierId, tenantId, branchId } }),
    ]);
    if (!courier) throw new NotFoundException('Entregador não encontrado');
    if (delivery.status !== 'PENDING' && delivery.status !== 'ASSIGNED') {
      throw new BadRequestException('Só dá para atribuir entregas pendentes/atribuídas');
    }
    await this.prisma.deliveryOrder.update({
      where: { id: deliveryId },
      data: { status: 'ASSIGNED', courierId, assignedAt: new Date() },
    });
    return this.optimizeCourierRoute(tenantId, branchId, courierId);
  }

  async dispatch(tenantId: string, branchId: string, deliveryId: string) {
    const delivery = await this.find(tenantId, branchId, deliveryId);
    if (delivery.status !== 'ASSIGNED') {
      throw new BadRequestException('Só despacha entrega atribuída a um entregador');
    }

    // "Saiu para entrega": traça a ROTA DE RUA REAL (OSRM) origem→endereço e
    // grava a geometria + duração — é a base do timer/animação ao vivo.
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    let routeData: Prisma.DeliveryOrderUpdateInput = {};
    if (branch?.latitude != null && branch?.longitude != null) {
      const route = await this.routing.route(
        { lat: branch.latitude, lng: branch.longitude },
        { lat: delivery.latitude, lng: delivery.longitude },
      );
      routeData = {
        routeGeometry: route.geometry as unknown as Prisma.InputJsonValue,
        routeDurationSec: route.durationSec,
        distanceMeters: route.distanceMeters,
        routeSource: route.source,
        etaMinutes: Math.max(1, Math.round(route.durationSec / 60)),
      };
    }

    await this.prisma.deliveryOrder.update({
      where: { id: deliveryId },
      data: { status: 'DISPATCHED', dispatchedAt: new Date(), ...routeData },
    });
    if (delivery.courierId) {
      await this.prisma.courier.update({
        where: { id: delivery.courierId },
        data: { status: 'ON_ROUTE' },
      });
    }
    return { ok: true };
  }

  async deliver(tenantId: string, branchId: string, deliveryId: string) {
    const delivery = await this.find(tenantId, branchId, deliveryId);
    if (delivery.status !== 'DISPATCHED' && delivery.status !== 'ASSIGNED') {
      throw new BadRequestException('Só conclui entrega em rota');
    }
    await this.prisma.deliveryOrder.update({
      where: { id: deliveryId },
      data: { status: 'DELIVERED', deliveredAt: new Date() },
    });
    // Entregador sem mais entregas ativas volta a ficar disponível.
    if (delivery.courierId) {
      const remaining = await this.prisma.deliveryOrder.count({
        where: {
          courierId: delivery.courierId,
          status: { in: ['ASSIGNED', 'DISPATCHED'] },
        },
      });
      if (remaining === 0) {
        await this.prisma.courier.update({
          where: { id: delivery.courierId },
          data: { status: 'AVAILABLE' },
        });
      }
    }
    return { ok: true };
  }

  /** Otimiza (e PERSISTE) a rota do entregador: sequência + distância + ETA. */
  async optimizeCourierRoute(tenantId: string, branchId: string, courierId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const origin = { lat: branch.latitude, lng: branch.longitude };

    const stops = await this.prisma.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        courierId,
        status: { in: ['ASSIGNED', 'DISPATCHED'] },
      },
      select: { id: true, latitude: true, longitude: true },
    });
    if (stops.length === 0) return { courierId, order: [], totalMeters: 0, totalMinutes: 0 };

    const route = optimizeRoute(
      origin,
      stops.map((s) => ({ id: s.id, lat: s.latitude, lng: s.longitude })),
    );

    // Persiste a sequência/ETA/distância por entrega.
    await this.prisma.$transaction(
      route.legs.map((leg, i) =>
        this.prisma.deliveryOrder.update({
          where: { id: leg.id },
          data: {
            routeSeq: i + 1,
            distanceMeters: leg.legMeters,
            etaMinutes: leg.etaMinutes,
          },
        }),
      ),
    );

    return {
      courierId,
      order: route.order,
      legs: route.legs,
      totalMeters: route.totalMeters,
      totalMinutes: route.totalMinutes,
    };
  }

  // -------- Localização real da filial (origem das entregas) --------

  async location(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { name: true, latitude: true, longitude: true, addressLabel: true },
    });
    return {
      name: branch?.name ?? null,
      lat: branch?.latitude ?? null,
      lng: branch?.longitude ?? null,
      addressLabel: branch?.addressLabel ?? null,
    };
  }

  /** Geocodifica o endereço REAL e grava como origem das rotas desta filial. */
  async setLocation(tenantId: string, branchId: string, address: string) {
    const geo = await this.geocoding.geocode(address);
    if (!geo) {
      throw new BadRequestException('Endereço não encontrado. Tente ser mais específico (rua, número, cidade).');
    }
    await this.prisma.branch.update({
      where: { id: branchId },
      data: { latitude: geo.lat, longitude: geo.lng, addressLabel: geo.label },
    });
    return { lat: geo.lat, lng: geo.lng, addressLabel: geo.label };
  }

  // -------- Criar pedido de entrega (a partir de "Pedidos") --------

  async create(
    user: JwtPayload,
    input: {
      customerName: string;
      phone?: string;
      address: string;
      items: Array<{ productId: string; qty: number }>;
    },
  ) {
    const tenantId = user.tenantId;
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuário sem filial ativa.');
    if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 50) {
      throw new BadRequestException('A entrega deve ter entre 1 e 50 itens.');
    }
    for (const line of input.items) {
      if (!line.productId || !Number.isInteger(line.qty) || line.qty < 1 || line.qty > 100) {
        throw new BadRequestException('Produto ou quantidade inválida na entrega.');
      }
    }

    const geo = await this.geocoding.geocode(input.address);
    if (!geo) {
      throw new BadRequestException('Endereço de entrega não encontrado. Revise rua/número/cidade.');
    }

    // Taxa de entrega pela ZONA (distância real da loja até o endereço).
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true, deliveryConfig: true },
    });
    const cfg = normalizeConfig(branch?.deliveryConfig);
    let deliveryFeeCents: number | null = null;
    let distanceMeters: number | null = null;
    if (branch?.latitude != null && branch?.longitude != null) {
      distanceMeters = Math.round(haversineMeters({ lat: branch.latitude, lng: branch.longitude }, { lat: geo.lat, lng: geo.lng }));
      const q = feeForDistance(distanceMeters / 1000, cfg);
      if (q.outOfRange) {
        throw new BadRequestException(`Endereço a ${q.distanceKm} km — fora do raio de entrega (${cfg.maxKm} km).`);
      }
      deliveryFeeCents = q.feeCents;
    }

    const { extension } = await this.directOrders.create(
      user,
      {
        channel: OrderChannel.DELIVERY,
        customerName: input.customerName,
        customerPhone: input.phone,
        fulfillmentNote: geo.label,
        extraFeeCents: deliveryFeeCents ?? 0,
        items: input.items.map((item) => ({
          productId: item.productId,
          quantity: item.qty,
        })),
      },
      (tx, order) =>
        tx.deliveryOrder.create({
          data: {
            tenantId,
            branchId,
            orderId: order.orderId,
            code: order.code,
            customerName: input.customerName.trim(),
            phone: input.phone?.trim() || null,
            addressLine: geo.label,
            neighborhood: null,
            latitude: geo.lat,
            longitude: geo.lng,
            items: order.lines.map((line) => ({
              name: line.name,
              qty: line.quantity,
            })) as unknown as Prisma.InputJsonValue,
            totalCents: order.totalCents,
            deliveryFeeCents,
            distanceMeters,
            status: 'PENDING',
          },
          select: {
            id: true,
            orderId: true,
            code: true,
            totalCents: true,
            deliveryFeeCents: true,
            addressLine: true,
          },
        }),
    );
    return extension;
  }

  // -------- Zonas de entrega (raio + taxa) + cotação --------

  async getConfig(tenantId: string, branchId: string): Promise<DeliveryConfig> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { deliveryConfig: true },
    });
    return normalizeConfig(branch?.deliveryConfig ?? DEFAULT_DELIVERY_CONFIG);
  }

  async setConfig(tenantId: string, branchId: string, raw: unknown): Promise<DeliveryConfig> {
    const cfg = normalizeConfig(raw);
    await this.prisma.branch.update({
      where: { id: branchId },
      data: { deliveryConfig: cfg as unknown as Prisma.InputJsonValue },
    });
    return cfg;
  }

  /**
   * ISOCHRONE da filial ("raio inteligente"): polígonos da área alcançável em
   * 10/20/30 min pela rua COM trânsito, a partir da origem real. null sem token.
   */
  async isochrone(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const geojson = await this.routing.isochrone(
      { lat: branch.latitude, lng: branch.longitude },
      [10, 20, 30],
    );
    return { available: geojson !== null, geojson };
  }

  /** Cotação ao vivo: geocodifica e devolve distância + taxa (para o modal). */
  async quote(tenantId: string, branchId: string, address: string) {
    const [geo, branch] = await Promise.all([
      this.geocoding.geocode(address),
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: { latitude: true, longitude: true, deliveryConfig: true },
      }),
    ]);
    if (!geo) throw new BadRequestException('Endereço não encontrado.');
    if (branch?.latitude == null || branch?.longitude == null) {
      return { lat: geo.lat, lng: geo.lng, label: geo.label, distanceKm: null, feeCents: null, outOfRange: false };
    }
    const distanceKm = haversineMeters({ lat: branch.latitude, lng: branch.longitude }, { lat: geo.lat, lng: geo.lng }) / 1000;
    const q = feeForDistance(distanceKm, normalizeConfig(branch.deliveryConfig));
    return { lat: geo.lat, lng: geo.lng, label: geo.label, distanceKm: q.distanceKm, feeCents: q.feeCents, outOfRange: q.outOfRange };
  }

  private async find(tenantId: string, branchId: string, id: string) {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id, tenantId, branchId },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    return delivery;
  }
}

function startOfDay(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

function emptyIntel() {
  return {
    batches: [] as Array<{
      stopIds: string[];
      count: number;
      label: string;
      totalMeters: number;
      totalMinutes: number;
      suggestedCourierId: string | null;
      suggestedCourierName: string | null;
    }>,
    routes: [] as Array<{
      courierId: string;
      courierName: string;
      order: string[];
      totalMeters: number;
      totalMinutes: number;
    }>,
    late: [] as Array<{ id: string; overdueMin: number; code: string }>,
  };
}
