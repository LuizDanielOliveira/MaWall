import { buildDispatchWrites, type DispatchStop } from './delivery.service';
import type { RouteOption } from './routing-provider';

/**
 * A DISTANCIA COBRADA SOBREVIVE AO DESPACHO — executada (auditoria de testes,
 * item 12, fase 2, continuacao).
 *
 * `public-store/charged-distance-lives-on-the-ticket.spec.ts` recortava o
 * texto de `dispatch(` e de `buildDispatchWrites` e procurava
 * `plannedLegMeters: x.distanceMeters`, a ausencia de `distanceMeters:` no
 * payload e um `x.distanceMeters == null` a menos de 240 caracteres de uma
 * escrita. Aqui a funcao pura que monta as escritas das paradas — a mesma do
 * despacho manual e da aplicacao do plano da Sinapse — roda sobre uma corrida
 * de duas paradas, e a escrita e lida campo a campo:
 *
 * - a perna medida vai para `plannedLegMeters`, sempre;
 * - a parada que JA tem distancia cobrada (pedido do link publico, cotado e
 *   pago) sai sem nenhuma escrita em `distanceMeters`;
 * - a parada que nasceu sem cotacao recebe a medicao LOJA -> CASA (nunca a
 *   perna, que sai da parada anterior), e so quando ela existe.
 *
 * O otimizador da fila e o aceite do link ja tem prova executada propria
 * (`courier-queue-order.spec.ts` e `public-order-inbox-delivery-run.spec.ts`).
 */
const rota = (distanceMeters: number, durationSec = 600): RouteOption => ({
  geometry: [
    [-46.63, -23.55],
    [-46.62, -23.54],
  ],
  durationSec,
  distanceMeters,
  source: 'osrm',
  liveTraffic: false,
  index: 0,
  label: 'principal',
  congestion: 'LOW',
  trafficDelaySec: null,
});

const parada = (
  id: string,
  distanceMeters: number | null,
  latitude: number,
): DispatchStop => ({
  id,
  code: `D-${id}`,
  customerName: `Cliente ${id}`,
  orderId: `order-${id}`,
  latitude,
  longitude: -46.62,
  distanceMeters,
  totalCents: 5_000,
  paymentStatus: 'PAID',
  paymentMethod: null,
  routeSeq: null,
  attemptNo: 0,
});

const semCodigo = { exige: false, motivo: null };
const agora = new Date('2026-10-11T12:00:00.000Z');

function despachar(
  stops: DispatchStop[],
  outboundFromStore: Array<RouteOption[] | null>,
) {
  // Perna 1: loja -> A (3.900 m). Perna 2: A -> B (1.100 m). Loja -> B: 4.700 m.
  return buildDispatchWrites({
    stops,
    firstLeg: rota(3_900),
    measured: {
      legs: [[rota(3_900)], [rota(1_100, 300)]],
      returnLeg: rota(4_800),
      outboundFromStore,
    },
    codes: stops.map(() => semCodigo),
    now: agora,
  });
}

describe('as escritas do despacho nunca sobrescrevem a distancia cobrada', () => {
  it('parada com distancia cobrada: a perna vai para o planejamento e a cobrada fica intocada', () => {
    const [a, b] = despachar(
      [parada('a', 4_200, -23.54), parada('b', 5_000, -23.53)],
      [null, null],
    );
    expect(a.data.plannedLegMeters).toBe(3_900);
    expect(b.data.plannedLegMeters).toBe(1_100);
    expect(a.data).not.toHaveProperty('distanceMeters');
    expect(b.data).not.toHaveProperty('distanceMeters');
    expect(a.chargedDistanceKept).toBe(4_200);
    expect(b.chargedDistanceKept).toBe(5_000);
    // A volta da ultima parada soma a COBRADA, nao a perna.
    expect(b.data.totalTravelMeters).toBe(5_000 + 4_800);
  });

  it('parada sem cotacao: a primeira medicao loja -> casa preenche a cobrada, nunca a perna', () => {
    const [a, b] = despachar(
      [parada('a', null, -23.54), parada('b', null, -23.53)],
      [null, [rota(4_700)]],
    );
    // Parada 1: a perna sai da loja, entao ela E a medicao loja -> casa.
    expect(a.data).toMatchObject({
      distanceMeters: 3_900,
      plannedLegMeters: 3_900,
    });
    // Parada 2: a perna sai da parada A (1.100 m); a cobrada e loja -> B.
    expect(b.data).toMatchObject({
      distanceMeters: 4_700,
      plannedLegMeters: 1_100,
    });
  });

  it('sem medicao loja -> casa, a parada sem cotacao continua sem cobrada (nada inventado)', () => {
    const [, b] = despachar(
      [parada('a', 4_200, -23.54), parada('b', null, -23.53)],
      [null, null],
    );
    expect(b.data).not.toHaveProperty('distanceMeters');
    expect(b.data.plannedLegMeters).toBe(1_100);
  });
});
