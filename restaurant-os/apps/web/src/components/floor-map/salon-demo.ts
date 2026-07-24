import type { RestaurantTable } from "../../lib/api";

/**
 * Demonstração operacional VIVA do Mapa do salão (?demo=1).
 *
 * Composição base da spec: 2 livres, 2 ocupadas, 1 aguardando atendimento,
 * 1 com pedido em produção, 1 solicitando conta, 1 em limpeza. Cada mesa
 * percorre o ciclo livre → ocupada → produção → pronto → conta → limpeza →
 * livre com fases DEFASADAS: a cada tick (~4s) uma mesa muda, nunca a tela
 * inteira. Ciclo completo ≈ 32s. Sem mutações reais.
 */

const TENANT = "demo-tenant";
const BRANCH = "demo-branch";
const AREA_SALON = { id: "demo-area-salao", name: "Salão" };
const AREA_DECK = { id: "demo-area-varanda", name: "Varanda" };

const WAITERS = ["demo-w-rafa", "demo-w-ana", "demo-w-bruno"];

/** Fases do ciclo de vida de uma mesa na demonstração (1 fase ≈ 1 tick). */
type DemoPhase =
  | "free"
  | "occupied"
  | "producing"
  | "ready"
  | "payment"
  | "cleaning";

const CYCLE: DemoPhase[] = [
  "free",
  "occupied",
  "occupied",
  "producing",
  "producing",
  "ready",
  "payment",
  "cleaning",
];

type DemoTableSeed = {
  code: string;
  capacity: number;
  area?: { id: string; name: string };
  waiter: number;
  partySize: number;
  /** Deslocamento no ciclo — garante a composição inicial da spec. */
  phaseOffset: number;
};

// Offsets escolhidos para o tick 0 reproduzir exatamente a composição pedida:
// free(0), free(0)… ver CYCLE: índice 0=free, 1-2=occupied, 3-4=producing,
// 5=ready, 6=payment, 7=cleaning.
const SEEDS: DemoTableSeed[] = [
  { code: "01", capacity: 2, waiter: 0, partySize: 2, phaseOffset: 0 }, // livre
  { code: "04", capacity: 4, waiter: 1, partySize: 3, phaseOffset: 0 }, // livre
  { code: "02", capacity: 4, waiter: 0, partySize: 3, phaseOffset: 1 }, // ocupada
  { code: "06", capacity: 4, waiter: 2, partySize: 4, phaseOffset: 2, area: AREA_DECK }, // ocupada
  { code: "03", capacity: 4, waiter: 1, partySize: 2, phaseOffset: 1 }, // aguardando*
  { code: "05", capacity: 4, waiter: 1, partySize: 4, phaseOffset: 3 }, // produção
  { code: "08", capacity: 6, waiter: 2, partySize: 5, phaseOffset: 6, area: AREA_DECK }, // conta
  { code: "07", capacity: 4, waiter: 0, partySize: 3, phaseOffset: 7 }, // limpeza
];

/** A mesa 03 representa "aguardando atendimento" na fase occupied inicial. */
const WAITING_TABLE_CODE = "03";

function phaseFor(seed: DemoTableSeed, tick: number): DemoPhase {
  return CYCLE[(tick + seed.phaseOffset) % CYCLE.length];
}

export function buildSalonDemoTables(
  tick = 0,
  now = Date.now(),
): RestaurantTable[] {
  return SEEDS.map((seed, index) => {
    const phase = phaseFor(seed, tick);
    const area = seed.area ?? AREA_SALON;

    // "Aguardando atendimento" vive na primeira fase ocupada da mesa 03.
    const waiting =
      seed.code === WAITING_TABLE_CODE &&
      phase === "occupied" &&
      (tick + seed.phaseOffset) % CYCLE.length === 1;

    const status: RestaurantTable["status"] =
      phase === "free"
        ? "AVAILABLE"
        : phase === "cleaning"
          ? "DIRTY"
          : phase === "payment"
            ? "WAITING_PAYMENT"
            : waiting
              ? "WAITING_SERVICE"
              : "OCCUPIED";

    const hasSession = status !== "AVAILABLE" && status !== "DIRTY";
    const sessionId = hasSession ? `demo-fs-${seed.code}` : null;
    // Tempo decorrido cresce com a fase (5-45 min plausíveis).
    const phaseIndex = (tick + seed.phaseOffset) % CYCLE.length;
    const openedAgoMin = 5 + phaseIndex * 6;
    const openedAt = hasSession
      ? new Date(now - openedAgoMin * 60_000).toISOString()
      : null;
    const billCents =
      phase === "payment"
        ? 21_400
        : phase === "ready" || phase === "producing"
          ? 9_800 + phaseIndex * 1_700
          : phase === "occupied" && !waiting
            ? 4_600
            : 0;

    const orders =
      phase === "producing"
        ? (["IN_PREPARATION"] as const)
        : phase === "ready"
          ? (["READY"] as const)
          : phase === "payment" || (phase === "occupied" && !waiting)
            ? (["DELIVERED"] as const)
            : ([] as const);

    return {
      id: `demo-ftable-${seed.code}`,
      tenantId: TENANT,
      branchId: BRANCH,
      floorAreaId: area.id,
      code: seed.code,
      name: `Mesa ${Number(seed.code)}`,
      capacity: seed.capacity,
      minCapacity: null,
      status,
      currentSessionId: sessionId,
      sortOrder: index,
      floorArea: { id: area.id, name: area.name },
      sessions: hasSession
        ? [
            {
              id: sessionId as string,
              partySize: seed.partySize,
              waiterId: WAITERS[seed.waiter],
              openedAt: openedAt as string,
              status: "OPEN" as const,
              customer: null,
              bill: billCents
                ? {
                    id: `demo-fbill-${seed.code}`,
                    status: "OPEN" as never,
                    totalCents: billCents,
                    paidCents: 0,
                  }
                : null,
              orders: orders.map((orderStatus, orderIndex) => ({
                id: `demo-forder-${seed.code}-${orderIndex}`,
                status: orderStatus as never,
                createdAt: new Date(now - 4 * 60_000).toISOString(),
              })),
            },
          ]
        : [],
    } as RestaurantTable;
  });
}

/** Intervalo entre transições da demonstração (uma mesa por vez). */
export const SALON_DEMO_TICK_MS = 4_000;

export function isSalonDemoTable(tableId: string): boolean {
  return tableId.startsWith("demo-ftable-");
}
