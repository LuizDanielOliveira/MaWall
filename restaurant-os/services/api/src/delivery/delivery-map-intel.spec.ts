import { DeliveryMapIntel, deliveryMapLate } from './delivery-map-intel';

const origin = { lat: -23.5, lng: -47.4 };
const couriers = [{ id: 'courier', name: 'João', status: 'AVAILABLE' }];
const deliveries = [
  {
    id: 'one',
    code: '#1',
    lat: -23.501,
    lng: -47.401,
    neighborhood: 'Centro',
    status: 'PENDING',
    courierId: null as string | null,
    minutesOut: null as number | null,
    etaMinutes: 10,
  },
  {
    id: 'two',
    code: '#2',
    lat: -23.502,
    lng: -47.402,
    neighborhood: 'Centro',
    status: 'PENDING',
    courierId: null as string | null,
    minutesOut: null as number | null,
    etaMinutes: 10,
  },
];

describe('delivery map routing cache', () => {
  it('reuses routing while recomputing late flags and codes from fresh rows', () => {
    const cache = new DeliveryMapIntel();
    const rows = deliveries.map((d) => ({
      ...d,
      status: 'DISPATCHED',
      courierId: 'courier',
      minutesOut: 15,
    }));
    const first = cache.get('tenant', 'branch', origin, rows, couriers);
    expect(first.late).toEqual([]);
    const next = cache.get(
      'tenant',
      'branch',
      origin,
      rows.map((d) => ({ ...d, minutesOut: 18, code: `new-${d.code}` })),
      couriers,
    );
    expect(next.routes).toBe(first.routes);
    /*
     * 18 minutos na rua contra uma PROMESSA de 10: 8 de atraso.
     *
     * Media 3 até 17/09/2026, porque o cálculo descontava do número exibido a
     * folga de 5 minutos que só deveria decidir QUEM APARECE. A tela rotula
     * este número como "atrasou", e o cliente cobra a promessa, não a folga.
     */
    expect(next.late).toEqual([
      { id: 'one', overdueMin: 8, code: 'new-#1' },
      { id: 'two', overdueMin: 8, code: 'new-#2' },
    ]);
    const changedEta = cache.get(
      'tenant',
      'branch',
      origin,
      rows.map((d) => ({ ...d, minutesOut: 18, etaMinutes: 30 })),
      couriers,
    );
    expect(changedEta.routes).toBe(first.routes);
    expect(changedEta.late).toEqual([]);
  });

  it.each([
    { id: 'changed-id' },
    { lat: -23.6 },
    { lng: -47.6 },
    { neighborhood: 'Norte' },
    { status: 'ASSIGNED' },
    { courierId: 'other' },
  ])(
    'invalidates routing when a relevant delivery field changes: %j',
    (patch) => {
      const cache = new DeliveryMapIntel();
      const first = cache.get('t', 'b', origin, deliveries, couriers);
      const next = cache.get(
        't',
        'b',
        origin,
        [{ ...deliveries[0], ...patch }, deliveries[1]],
        couriers,
      );
      expect(next.batches).not.toBe(first.batches);
    },
  );

  it.each([{ id: 'other' }, { name: 'Ana' }, { status: 'BUSY' }])(
    'invalidates when courier assignment inputs change: %j',
    (patch) => {
      const cache = new DeliveryMapIntel();
      const first = cache.get('t', 'b', origin, deliveries, couriers);
      const next = cache.get('t', 'b', origin, deliveries, [
        { ...couriers[0], ...patch },
      ]);
      expect(next.batches).not.toBe(first.batches);
    },
  );

  it('invalidates origin and additions/removals, but ignores completed history', () => {
    const cache = new DeliveryMapIntel();
    const first = cache.get('t', 'b', origin, deliveries, couriers);
    const history = cache.get(
      't',
      'b',
      origin,
      [...deliveries, { ...deliveries[0], id: 'old', status: 'DELIVERED' }],
      couriers,
    );
    expect(history.batches).toBe(first.batches);
    const moved = cache.get(
      't',
      'b',
      { ...origin, lat: -23.7 },
      deliveries,
      couriers,
    );
    expect(moved.batches).not.toBe(first.batches);
    const removed = cache.get('t', 'b', origin, [deliveries[0]], couriers);
    expect(removed.batches).toEqual([]);
    const restored = cache.get('t', 'b', origin, deliveries, couriers);
    expect(restored.batches).toHaveLength(1);
  });

  it('isolates tenant and branch, evicts LRU entries and expires without extending TTL', () => {
    let clock = 0;
    const cache = new DeliveryMapIntel(2, 100, () => clock);
    const a = cache.get('a', 'one', origin, deliveries, couriers);
    const b = cache.get('b', 'one', origin, deliveries, couriers);
    expect(b.batches).not.toBe(a.batches);
    clock = 50;
    expect(cache.get('a', 'one', origin, deliveries, couriers).batches).toBe(
      a.batches,
    );
    const c = cache.get('a', 'two', origin, deliveries, couriers);
    expect(c.batches).not.toBe(a.batches);
    expect(
      cache.get('b', 'one', origin, deliveries, couriers).batches,
    ).not.toBe(b.batches);
    const fresh = cache.get('a', 'one', origin, deliveries, couriers);
    clock = 149;
    expect(cache.get('a', 'one', origin, deliveries, couriers).batches).toBe(
      fresh.batches,
    );
    clock = 150;
    expect(
      cache.get('a', 'one', origin, deliveries, couriers).batches,
    ).not.toBe(fresh.batches);
  });
});

/**
 * O ATRASO DO MAPA DA CENTRAL NAO CONTA A PARADA VOLTANDO (Entregas V3 4.8).
 *
 * Com a tentativa encerrada pela loja (`attemptEndedAt`, 4.5), a parada segue
 * DISPATCHED com a comida na moto, mas ninguem vai mais ao cliente: dizer
 * "atrasada" para ela seria prometer uma entrega que nao vai acontecer. A
 * Central mostra a ocorrencia e a mercadoria voltando.
 */
describe('deliveryMapLate (Entregas V3 4.8)', () => {
  const onRoad = (extra: { attemptEndedAt?: string | null } = {}) => ({
    ...deliveries[0],
    status: 'DISPATCHED',
    courierId: 'courier' as string | null,
    minutesOut: 60 as number | null,
    attemptEndedAt: null as string | null,
    ...extra,
  });

  it('a parada na rua passou da previsao: atrasada', () => {
    expect(deliveryMapLate([onRoad()]).map((late) => late.code)).toEqual([
      '#1',
    ]);
  });

  it('a mesma parada com a tentativa encerrada nao e atraso de entrega', () => {
    expect(
      deliveryMapLate([onRoad({ attemptEndedAt: '2026-09-28T12:00:00.000Z' })]),
    ).toEqual([]);
  });
});
