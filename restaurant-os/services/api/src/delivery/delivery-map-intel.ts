import {
  optimizeRoute,
  type RouteStop,
} from '../core-ai/routing/route-optimizer';
import {
  clusterByProximity,
  lateDeliveries,
} from '../core-ai/routing/delivery-intel';

interface MapDelivery {
  id: string;
  code: string;
  lat: number;
  lng: number;
  neighborhood: string | null;
  status: string;
  courierId: string | null;
  minutesOut: number | null;
  etaMinutes: number | null;
  /** A tentativa encerrada pela loja (4.5): ninguem vai mais ao cliente. */
  attemptEndedAt?: string | null;
}

interface MapCourier {
  id: string;
  name: string;
  status: string;
}

type Origin = { lat: number; lng: number };
const BATCH_RADIUS_M = 1500;
const MAX_CACHED_STOPS = 1000;

function buildRoutingIntel(
  origin: Origin,
  deliveries: MapDelivery[],
  couriers: MapCourier[],
) {
  const available = couriers.filter((c) => c.status === 'AVAILABLE');
  const byId = new Map(deliveries.map((d) => [d.id, d]));
  const pending: RouteStop[] = [];
  const byCourier = new Map<string, RouteStop[]>();
  for (const d of deliveries) {
    const stop = { id: d.id, lat: d.lat, lng: d.lng };
    if (d.status === 'PENDING') pending.push(stop);
    if (d.courierId && (d.status === 'ASSIGNED' || d.status === 'DISPATCHED')) {
      const stops = byCourier.get(d.courierId) ?? [];
      stops.push(stop);
      byCourier.set(d.courierId, stops);
    }
  }

  const batches = clusterByProximity(pending, BATCH_RADIUS_M)
    .filter((group) => group.length >= 2)
    .map((group, index) => {
      const route = optimizeRoute(origin, group);
      const neighborhoods = [
        ...new Set(
          group.map((stop) => byId.get(stop.id)?.neighborhood).filter(Boolean),
        ),
      ].slice(0, 3);
      const suggested = available[index % Math.max(1, available.length)];
      return {
        stopIds: route.order,
        count: group.length,
        label: neighborhoods.join(' · ') || 'entregas próximas',
        totalMeters: route.totalMeters,
        totalMinutes: route.totalMinutes,
        suggestedCourierId: suggested?.id ?? null,
        suggestedCourierName: suggested?.name ?? null,
      };
    });

  const routes = couriers.flatMap((courier) => {
    const stops = byCourier.get(courier.id);
    if (!stops?.length) return [];
    const route = optimizeRoute(origin, stops);
    return [
      {
        courierId: courier.id,
        courierName: courier.name,
        order: route.order,
        legs: route.legs,
        totalMeters: route.totalMeters,
        totalMinutes: route.totalMinutes,
      },
    ];
  });
  return { batches, routes };
}

/** Late flags depend on the current clock and must never enter the route cache. */
export function deliveryMapLate(deliveries: MapDelivery[]) {
  const codes = new Map(deliveries.map((d) => [d.id, d.code]));
  return lateDeliveries(
    deliveries
      // A parada VOLTANDO com a comida (tentativa encerrada, Entregas V3 4.8)
      // nao esta atrasada para o cliente: a Central mostra a ocorrencia e a
      // mercadoria voltando, nao um atraso de entrega que nao vai acontecer.
      .filter(
        (d) =>
          d.status === 'DISPATCHED' &&
          !d.attemptEndedAt &&
          d.minutesOut != null,
      )
      .map((d) => ({
        id: d.id,
        minutesOut: d.minutesOut as number,
        etaMinutes: d.etaMinutes,
      })),
  ).map((late) => ({ ...late, code: codes.get(late.id) ?? late.id }));
}

/**
 * Cache only the deterministic optimization, keyed by the exact inputs used
 * above. A mutation in another process is observed on the next DB read, without
 * a local invalidation event. One entry per tenant/branch, bounded LRU + TTL.
 */
export class DeliveryMapIntel {
  private readonly entries = new Map<
    string,
    {
      fingerprint: string;
      expiresAt: number;
      value: ReturnType<typeof buildRoutingIntel>;
    }
  >();

  constructor(
    private readonly maxEntries = 64,
    private readonly ttlMs = 60_000,
    private readonly clock: () => number = Date.now,
  ) {}

  get(
    tenantId: string,
    branchId: string,
    origin: Origin,
    deliveries: MapDelivery[],
    couriers: MapCourier[],
  ) {
    const active = deliveries.filter((d) =>
      ['PENDING', 'ASSIGNED', 'DISPATCHED'].includes(d.status),
    );
    const key = JSON.stringify([tenantId, branchId]);
    const fingerprint = JSON.stringify([
      origin.lat,
      origin.lng,
      active.map((d) => [
        d.id,
        d.lat,
        d.lng,
        d.neighborhood,
        d.status,
        d.courierId,
      ]),
      couriers.map((c) => [c.id, c.name, c.status]),
    ]);
    const now = this.clock();
    for (const [entryKey, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(entryKey);
    }
    const cached = this.entries.get(key);
    let value: ReturnType<typeof buildRoutingIntel>;
    if (cached?.fingerprint === fingerprint) {
      value = cached.value;
      // Move the hit to the end without extending its freshness deadline.
      this.entries.delete(key);
      this.entries.set(key, cached);
    } else {
      value = buildRoutingIntel(origin, active, couriers);
      this.entries.delete(key);
      if (active.length <= MAX_CACHED_STOPS && this.maxEntries > 0) {
        this.entries.set(key, {
          fingerprint,
          expiresAt: now + this.ttlMs,
          value,
        });
        while (this.entries.size > this.maxEntries) {
          const [oldest] = this.entries.keys();
          if (oldest === undefined) break;
          this.entries.delete(oldest);
        }
      }
    }
    return { ...value, late: deliveryMapLate(deliveries) };
  }
}
