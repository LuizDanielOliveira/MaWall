/**
 * FIXTURES SINTETICAS DA CENTRAL DE ENTREGAS (26/09/2026).
 *
 * POR QUE EXISTE. Os benchmarks da doca e do geo-sim precisam de instantaneos
 * grandes (centenas de paradas, milhares de retornadas) no formato EXATO de
 * `GET /delivery/map-snapshot`, e precisam do MESMO instantaneo em duas
 * execucoes — sem isso um p95 de hoje nao se compara ao de amanha. Nenhum dado
 * real entra aqui: cliente e "Cliente 0042", telefone tem DDD 00 (invalido de
 * proposito), endereco e "Rua Sintetica". Quem ler o JSON sabe que e fixture.
 *
 * O CONTRATO E COPIADO, NAO INVENTADO. Cada campo de `deliveries[]`,
 * `couriers[]`, `runs[]`, `stats` e `intel` segue a montagem de
 * `services/api/src/delivery/delivery.service.ts#readOverview` e de
 * `delivery-run-collect.ts#buildDeliveryRunDto`, inclusive as regras que o
 * servidor aplica sobre a linha do banco:
 *
 *  - `routeGeometry` e a PERNA (parada anterior -> esta; a primeira sai da
 *    loja) e so viaja para quem esta NA RUA (DISPATCHED, ou DELIVERED sem
 *    `returnedAt`); `returnGeometry` so na ULTIMA parada da corrida;
 *  - `routeDurationSec` e `routeSource` so em DISPATCHED (o servidor zera
 *    nas demais); `etaMinutes` e CUMULATIVO desde a loja; `routeSeq` 1..n;
 *  - `returnLate` e o SERVIDOR dizendo que `returnDueAt` + 10 min passou sem
 *    `returnedAt` (`courier-run.ts#returnIsLate`), nunca a tela;
 *  - `stats` segue exatamente os predicados de `readOverview` (em rota =
 *    DISPATCHED ou DELIVERED sem `settledAt`; acerto pendente pergunta pelo
 *    carimbo de dinheiro; retornadas do dia entram em `deliveredToday` mesmo
 *    fora de `deliveries` quando `includeReturned=false`);
 *  - `runs[]` traz so as corridas NA RUA (como `readRunSnapshots`), com o
 *    resumo `collect` calculado pela MESMA regra de `buildCollectSummary`
 *    (especie esperada = vendas em dinheiro + fundo de troco; `null` quando
 *    ha parada de forma desconhecida; bloqueios STOP_PENDING, CODE_PENDING,
 *    PAYMENT_UNKNOWN) e `phase` por `deriveRunPhase`.
 *
 * O QUE NAO DA PARA INFERIR FICA DOCUMENTADO, nao chutado:
 *  - `summaryVersion` e um hash FNV-1a das mesmas entradas que o servidor
 *    canoniza, e nao o sha256 dele: para a tela ele e opaco (so viaja de
 *    volta no POST), e um hash sem `node:crypto` mantem este modulo puro;
 *  - `intel.batches`/`intel.routes` usam ordem por vizinho mais proximo e
 *    420 m/min (o mesmo fallback de `readOverview`), nao o otimizador da
 *    Sinapse; `intel.late` segue `lateDeliveries` (5 min de tolerancia);
 *  - `collectedAt`, `collectionReceiptId`, `settlementPendingReason` e
 *    `closedAt` sao `null` em toda corrida do instantaneo: uma corrida
 *    recolhida tem `returnedAt` em todas as paradas e, portanto, nao esta na
 *    rua — o servidor nao a manda. Recibo e acerto pendente sao contratos de
 *    `GET /delivery/runs/:id`, fora deste instantaneo;
 *  - `routeSource` e `"fixture-grid"`: a rua aqui e uma grade sintetica com
 *    ruido, nao OSRM nem Mapbox, e dizer `osrm` seria mentir sobre a origem;
 *  - `runs[].progress` (Entregas V3 5.4) sai da MESMA funcao do servidor
 *    (`services/api/src/delivery/run-progress.ts`, transpilada por
 *    `server-runs.mjs`) sobre as colunas que o banco teria. Ela so anima perna
 *    de roteirizador (`mapbox`/`osrm`, D4/D5); a grade sintetica e a rua
 *    medida DESTA fixture, entao para a referencia ela conta como rota medida
 *    (`PROGRESS_ROUTE_SOURCE`). O DTO continua dizendo `fixture-grid`.
 *
 * NULO E NULO. Parada do meio nao tem volta (`returnGeometry: null`,
 * `returnDistanceMeters: null`); pendente nao tem despacho; forma de pagamento
 * desconhecida fica `null` e vira bloqueio no resumo, nunca zero.
 *
 * DETERMINISMO. Toda aleatoriedade sai de UM `mulberry32(seed)`; nenhum
 * `Math.random`, nenhum relogio: `now` e parametro (padrao `FIXTURE_NOW`).
 * Mesma semente, mesmo perfil, mesmo `now` -> mesmo JSON, byte a byte.
 */

import { computeRunProgress, progressStopOf } from "./server-runs.mjs";

// ---- PRNG ---------------------------------------------------------------

/** mulberry32: 32 bits de estado, periodo 2^32, saida em [0, 1). */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Inteiro uniforme em [0, n). */
const int = (rng, n) => Math.floor(rng() * n);
/** Inteiro uniforme em [lo, hi]. */
const between = (rng, lo, hi) => lo + int(rng, hi - lo + 1);
/** Um item por peso (lista de [valor, peso]). */
function weighted(rng, entries) {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return entries[entries.length - 1][0];
}
const pad = (value, width) => String(value).padStart(width, "0");

// ---- geografia ----------------------------------------------------------

/** Meia hora do almoco em Sao Paulo (12:00 local, UTC-3, sem horario de verao). */
export const FIXTURE_NOW = "2026-09-26T15:00:00.000Z";

/** A loja: Avenida Paulista. Fixa para os aneis e as pernas serem comparaveis. */
export const FIXTURE_ORIGIN = Object.freeze({
  lat: -23.5614,
  lng: -46.6559,
  name: "Loja Sintetica · Paulista",
  addressLabel: "Avenida Paulista, 1000 · endereco sintetico de fixture",
});

/** Raio maximo das paradas e as faixas de taxa (a mesma forma de `DeliveryConfig`). */
export const FIXTURE_MAX_KM = 8;
const FIXTURE_ZONES = Object.freeze([
  { maxKm: 3, feeCents: 600 },
  { maxKm: 6, feeCents: 900 },
  { maxKm: 8, feeCents: 1200 },
]);

const toRad = (degrees) => (degrees * Math.PI) / 180;
const METERS_PER_DEGREE_LAT = 110_574;
const metersPerDegreeLng = (lat) => 111_320 * Math.cos(toRad(lat));
const round6 = (value) => Math.round(value * 1e6) / 1e6;

/** Distancia em linha reta (m) entre dois {lat, lng} — a mesma conta do servidor. */
export function haversineMeters(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Comprimento (m) de uma polilinha [lng, lat][]. */
export function polylineMeters(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += haversineMeters(
      { lat: points[i - 1][1], lng: points[i - 1][0] },
      { lat: points[i][1], lng: points[i][0] },
    );
  }
  return total;
}

/** Um ponto a `meters` do centro, no rumo `bearingRad`, ja arredondado. */
function offsetPoint(center, meters, bearingRad) {
  return {
    lat: round6(
      center.lat + (meters * Math.cos(bearingRad)) / METERS_PER_DEGREE_LAT,
    ),
    lng: round6(
      center.lng +
        (meters * Math.sin(bearingRad)) / metersPerDegreeLng(center.lat),
    ),
  };
}

/** Um ponto uniforme em AREA dentro do anel [minKm, maxKm] da origem. */
function pointInRing(rng, center, minKm, maxKm) {
  const min2 = minKm * minKm;
  const max2 = maxKm * maxKm;
  const km = Math.sqrt(min2 + rng() * (max2 - min2));
  return offsetPoint(center, km * 1000, rng() * Math.PI * 2);
}

/**
 * A PERNA SINTETICA: ruas em grade + ruido. Sai EXATAMENTE de `from` e chega
 * EXATAMENTE em `to` (os extremos sao os pontos arredondados das paradas, e e
 * essa igualdade que `planRuns` usa para emendar as pernas sem duplicar o
 * vertice). Entre eles, 5-12 quarteiroes alternando eixo leste-oeste e
 * norte-sul, com pequenos desvios (rua lateral) e ruido perpendicular de
 * poucos metros, densificados em 100-400 vertices — o bastante para o
 * Douglas-Peucker e a assinatura da corrida terem trabalho real.
 */
export function gridPolyline(rng, from, to) {
  const targetVertices = between(rng, 100, 400);
  const turns = between(rng, 5, 12);
  const kx = metersPerDegreeLng(from.lat);
  const ky = METERS_PER_DEGREE_LAT;
  const end = { x: (to.lng - from.lng) * kx, y: (to.lat - from.lat) * ky };
  const waypoints = [{ x: 0, y: 0 }];
  let cursor = waypoints[0];
  let axis = rng() < 0.5 ? "x" : "y";
  for (let step = 0; step < turns - 1; step += 1) {
    const remainingSegments = turns - step;
    const remaining = { x: end.x - cursor.x, y: end.y - cursor.y };
    const share = (1 / remainingSegments) * (0.6 + rng() * 1.2);
    let move = remaining[axis] * share;
    // Um desvio por rua lateral de vez em quando: e o que gera curvas de
    // verdade e nao so uma escada monotona.
    if (rng() < 0.25) move += (rng() - 0.5) * 300;
    const next = { ...cursor };
    next[axis] += move;
    waypoints.push(next);
    cursor = next;
    axis = axis === "x" ? "y" : "x";
  }
  waypoints.push(end);

  const lengths = [];
  let totalLength = 0;
  for (let i = 1; i < waypoints.length; i += 1) {
    const length = Math.hypot(
      waypoints[i].x - waypoints[i - 1].x,
      waypoints[i].y - waypoints[i - 1].y,
    );
    lengths.push(length);
    totalLength += length;
  }
  // Maior resto: a soma das alocacoes e exatamente `targetVertices - 1`.
  const interior = targetVertices - 1;
  const segments = lengths.length;
  const raw = lengths.map((length) =>
    totalLength > 0 ? (interior * length) / totalLength : interior / segments,
  );
  const allocation = raw.map((value) => Math.max(1, Math.floor(value)));
  let allocated = allocation.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => [value - Math.floor(value), index])
    .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  let cursorOrder = 0;
  while (allocated < interior) {
    allocation[order[cursorOrder % order.length][1]] += 1;
    allocated += 1;
    cursorOrder += 1;
  }
  while (allocated > interior) {
    const index = allocation.findIndex((value) => value > 1);
    if (index < 0) break;
    allocation[index] -= 1;
    allocated -= 1;
  }

  const points = [[from.lng, from.lat]];
  for (let s = 0; s < segments; s += 1) {
    const a = waypoints[s];
    const b = waypoints[s + 1];
    const n = allocation[s];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = lengths[s] || 1;
    const nx = -dy / length;
    const ny = dx / length;
    const amplitude = 1.5 + rng() * 6;
    const frequency = 1 + int(rng, 3);
    const jitter = 1 + rng() * 3;
    for (let k = 1; k <= n; k += 1) {
      const t = k / n;
      const isEnd = k === n;
      const wobble = isEnd
        ? 0
        : amplitude * Math.sin(t * Math.PI * frequency) +
          (rng() - 0.5) * jitter;
      const x = a.x + dx * t + nx * wobble;
      const y = a.y + dy * t + ny * wobble;
      points.push([round6(from.lng + x / kx), round6(from.lat + y / ky)]);
    }
  }
  points[points.length - 1] = [to.lng, to.lat];
  return points;
}

// ---- perfis -------------------------------------------------------------

/**
 * Os perfis: paradas ATIVAS (pendentes + atribuidas + na rua), entregadores e
 * quantas retornadas do dia vao para o historico (`history`).
 */
export const PROFILES = Object.freeze({
  vazio: Object.freeze({
    stops: 0,
    couriers: 3,
    history: 0,
    description: "sem entrega; tres entregadores disponiveis",
  }),
  pequeno: Object.freeze({
    stops: 10,
    couriers: 3,
    history: 0,
    description: "10 paradas, 3 entregadores",
  }),
  operacao: Object.freeze({
    stops: 60,
    couriers: 15,
    history: 0,
    description: "60 paradas, 15 entregadores",
  }),
  pico: Object.freeze({
    stops: 250,
    couriers: 60,
    history: 0,
    description: "250 paradas, 60 entregadores",
  }),
  estresse: Object.freeze({
    stops: 1000,
    couriers: 200,
    history: 0,
    description: "1000 paradas, 200 entregadores",
  }),
  historico: Object.freeze({
    stops: 10,
    couriers: 3,
    history: 10_000,
    description: "10 paradas ativas + 10.000 retornadas no dia",
  }),
});

export const PROFILE_NAMES = Object.freeze(Object.keys(PROFILES));

// ---- constantes do dominio espelhadas -----------------------------------

/** `courier-run.ts#COURIER_RETURN_GRACE_MINUTES`. */
const RETURN_GRACE_MS = 10 * 60_000;
/** A fonte que a referencia do servidor le para a rua sintetica (ver o topo). */
const PROGRESS_ROUTE_SOURCE = "osrm";
/** `courier-run.ts#COURIER_POSITION_FRESH_MS`. */
const POSITION_FRESH_MS = 3 * 60_000;
/** `delivery-door-code.ts`: cinco tentativas antes de so a loja resolver. */
const MAX_CODE_ATTEMPTS = 5;
/** Velocidade media urbana por veiculo (m/s) para converter perna em segundos. */
const SPEED_MPS = Object.freeze({ MOTO: 7.5, BIKE: 4.5, CAR: 7 });
/** `readOverview`: metros por minuto do fallback de ETA. */
const METERS_PER_MINUTE = 420;

const NO_COURIER_LINK = Object.freeze({
  linkActive: false,
  lastSeenAt: null,
  lastPositionAt: null,
  position: null,
});

// ---- utilidades de tempo ------------------------------------------------

const iso = (ms) => new Date(Math.round(ms / 1000) * 1000).toISOString();

/** Meia-noite LOCAL de Sao Paulo (UTC-3, sem horario de verao desde 2019). */
export function saoPauloDayStartMs(nowMs) {
  const shifted = new Date(nowMs - 3 * 3_600_000);
  return (
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
    ) +
    3 * 3_600_000
  );
}

// ---- hash opaco do resumo -----------------------------------------------

/** FNV-1a de 64 bits (duas metades de 32) em hex — opaco para a tela. */
function opaqueHash(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x811c9dc5) >>> 0;
  }
  return pad(h1.toString(16), 8) + pad(h2.toString(16), 8);
}

// ---- pagamento (modelo interno) -----------------------------------------

/**
 * O que a linha SABE sobre o pagamento, alem do que o DTO carrega: a intencao
 * do ticket publico (`PublicOrderPaymentIntent`) so existe para reproduzir
 * `resolveMethod` no resumo — o DTO nao a transporta, e o servidor a le em
 * outra tabela.
 */
function drawPayment(rng, totalCents) {
  const kind = weighted(rng, [
    ["PREPAID", 35],
    ["CASH", 35],
    ["CARD", 18],
    ["VOUCHER", 5],
    ["PIX_DOOR", 7],
  ]);
  const hasTicket = kind !== "CASH" || rng() < 0.6;
  switch (kind) {
    case "PREPAID":
      return {
        kind,
        paymentMethod: "PIX_EXTERNAL",
        intent: hasTicket ? "PIX_ONLINE" : null,
        cashTendered: null,
        bill: { totalCents, paidCents: totalCents },
      };
    case "CASH": {
      const partial = rng() < 0.1;
      const paid = partial ? Math.min(totalCents - 100, 1500) : 0;
      const remaining = totalCents - paid;
      const tendered =
        rng() < 0.5 ? Math.ceil(remaining / 5000) * 5000 : remaining;
      return {
        kind,
        paymentMethod: hasTicket ? null : "CASH",
        intent: hasTicket ? "CASH_ON_DELIVERY" : null,
        cashTendered: hasTicket ? tendered : null,
        bill: { totalCents, paidCents: paid },
      };
    }
    case "CARD":
      return {
        kind,
        paymentMethod: null,
        intent: "CARD_ON_DELIVERY",
        cashTendered: null,
        bill: { totalCents, paidCents: 0 },
      };
    case "VOUCHER":
      return {
        kind,
        paymentMethod: hasTicket ? null : "VOUCHER",
        intent: hasTicket ? "VOUCHER_ON_DELIVERY" : null,
        cashTendered: null,
        bill: { totalCents, paidCents: 0 },
      };
    default:
      return {
        kind: "PIX_DOOR",
        paymentMethod: hasTicket ? null : "PIX_EXTERNAL",
        intent: hasTicket ? "PIX_ON_DELIVERY" : null,
        cashTendered: null,
        bill: { totalCents, paidCents: 0 },
      };
  }
}

const RUN_SETTLEMENT_METHODS = new Set([
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
]);

/** `delivery-run-collect.ts#resolveMethod`, na mesma ordem de quem sabe mais. */
function resolveMethod(stop) {
  if (RUN_SETTLEMENT_METHODS.has(stop.courierDeclaredPaymentMethod)) {
    return {
      method: stop.courierDeclaredPaymentMethod,
      declared: true,
      unknownReason: null,
    };
  }
  const intent = stop.ticket?.paymentIntent ?? null;
  if (intent !== null) {
    switch (intent) {
      case "CASH_ON_DELIVERY":
        return { method: "CASH", declared: false, unknownReason: null };
      case "PIX_ON_DELIVERY":
        return { method: "PIX_EXTERNAL", declared: false, unknownReason: null };
      case "VOUCHER_ON_DELIVERY":
        return { method: "VOUCHER", declared: false, unknownReason: null };
      case "CARD_ON_DELIVERY":
        return {
          method: null,
          declared: false,
          unknownReason: "CARD_BRAND_UNKNOWN",
        };
      default:
        return {
          method: null,
          declared: false,
          unknownReason: "ONLINE_NOT_CONFIRMED",
        };
    }
  }
  if (RUN_SETTLEMENT_METHODS.has(stop.paymentMethod)) {
    return { method: stop.paymentMethod, declared: false, unknownReason: null };
  }
  return { method: null, declared: false, unknownReason: "NO_METHOD" };
}

/** `delivery-run-collect.ts#planStop`, sem resolucoes do operador. */
function planStop(stop) {
  const remaining = stop.bill
    ? Math.max(0, stop.bill.totalCents - stop.bill.paidCents)
    : stop.totalCents;
  if (stop.status === "CANCELLED")
    return {
      kind: "CANCELLED",
      remaining: 0,
      parts: [],
      declared: false,
      unknownReason: null,
    };
  if (stop.settledAt)
    return {
      kind: "SETTLED",
      remaining: 0,
      parts: [],
      declared: false,
      unknownReason: null,
    };
  const prepaidProven = stop.bill
    ? remaining === 0
    : stop.paymentStatus === "PREPAID" || stop.partnerPrepaid;
  if (prepaidProven)
    return {
      kind: "PREPAID",
      remaining: 0,
      parts: [],
      declared: false,
      unknownReason: null,
    };
  if (!stop.bill)
    return {
      kind: "UNKNOWN",
      remaining,
      parts: [],
      declared: false,
      unknownReason: "NO_ACCOUNT",
    };
  if (remaining === 0)
    return {
      kind: "PREPAID",
      remaining: 0,
      parts: [],
      declared: false,
      unknownReason: null,
    };
  const resolved = resolveMethod(stop);
  if (resolved.method === null) {
    return {
      kind: "UNKNOWN",
      remaining,
      parts: [],
      declared: false,
      unknownReason: resolved.unknownReason,
    };
  }
  if (resolved.method === "CASH") {
    const declared =
      stop.courierDeclaredTenderedCents ??
      stop.ticket?.cashTenderedCents ??
      remaining;
    const tendered = Math.max(declared, remaining);
    return {
      kind: "CASH",
      remaining,
      parts: [
        {
          method: "CASH",
          amountCents: remaining,
          tenderedCents: tendered,
          changeCents: tendered - remaining,
        },
      ],
      declared: resolved.declared,
      unknownReason: null,
    };
  }
  return {
    kind: "ELECTRONIC",
    remaining,
    parts: [
      {
        method: resolved.method,
        amountCents: remaining,
        tenderedCents: remaining,
        changeCents: 0,
      },
    ],
    declared: resolved.declared,
    unknownReason: null,
  };
}

const compareRunStops = (left, right) =>
  (left.routeSeq ?? Number.MAX_SAFE_INTEGER) -
    (right.routeSeq ?? Number.MAX_SAFE_INTEGER) ||
  left.deliveryId.localeCompare(right.deliveryId);

/**
 * `delivery-run-collect.ts#buildCollectSummary`, sobre as entradas internas
 * das paradas (com o ticket que o DTO nao carrega). Mensagens copiadas do
 * servidor, porque a tela as mostra como vem.
 */
export function buildCollectSummary(stops, run) {
  const ordered = [...stops].sort(compareRunStops);
  const blockers = [];
  const electronic = [];
  const unknown = [];
  let cashSalesCents = 0;
  let prepaidCents = 0;
  let alreadySettledCents = 0;
  for (const stop of ordered) {
    const resolvedStop =
      stop.status === "DELIVERED" || stop.status === "CANCELLED";
    if (!resolvedStop) {
      blockers.push({
        code: "STOP_PENDING",
        deliveryId: stop.deliveryId,
        message: "Parada ainda em rota: aguarde a entrega ou o cancelamento.",
      });
    } else if (stop.status === "DELIVERED" && stop.requiresCode) {
      blockers.push({
        code: "CODE_PENDING",
        deliveryId: stop.deliveryId,
        message:
          "Parada entregue com o código da porta ainda não conferido: confira ou libere antes de recolher.",
      });
    }
    const item = planStop(stop);
    switch (item.kind) {
      case "SETTLED":
        alreadySettledCents += stop.amountReceivedCents ?? 0;
        break;
      case "PREPAID":
        prepaidCents += stop.bill ? stop.bill.paidCents : stop.totalCents;
        break;
      case "CASH":
      case "ELECTRONIC":
        for (const part of item.parts) {
          if (part.method === "CASH") cashSalesCents += part.amountCents;
          else
            electronic.push({
              deliveryId: stop.deliveryId,
              method: part.method,
              cents: part.amountCents,
              declared: item.declared,
            });
        }
        break;
      case "UNKNOWN":
        unknown.push({
          deliveryId: stop.deliveryId,
          remainingCents: item.remaining,
        });
        blockers.push({
          code: "PAYMENT_UNKNOWN",
          deliveryId: stop.deliveryId,
          message:
            item.unknownReason === "NO_ACCOUNT"
              ? "Parada com valor a receber e sem conta vinculada: não há onde registrar o recebimento."
              : item.unknownReason === "CARD_BRAND_UNKNOWN"
                ? "Cartão na porta sem dizer se foi crédito ou débito: informe a forma no recolhimento."
                : item.unknownReason === "ONLINE_NOT_CONFIRMED"
                  ? "Pagamento online não confirmado e saldo em aberto: informe como o cliente pagou."
                  : "Forma de pagamento desconhecida: informe como o cliente pagou.",
        });
        break;
      default:
        break;
    }
  }
  const alreadyCollected =
    run.collectedAt !== null && run.settlementPendingReason === null;
  if (alreadyCollected) {
    blockers.push({
      code: "ALREADY_COLLECTED",
      message: "Esta corrida já foi recolhida.",
    });
  }
  const changeFundCents = run.changeFundCents ?? 0;
  const canonical = {
    v: 1,
    changeFundCents: run.changeFundCents,
    collectedAt: run.collectedAt,
    settlementPendingReason: run.settlementPendingReason,
    stops: [...stops]
      .sort((a, b) => a.deliveryId.localeCompare(b.deliveryId))
      .map((stop) => [
        stop.deliveryId,
        stop.status,
        stop.settledAt,
        stop.paymentStatus,
        stop.paymentMethod,
        stop.totalCents,
        stop.bill ? [stop.bill.totalCents, stop.bill.paidCents] : null,
        stop.courierDeclaredPaymentMethod,
        stop.courierDeclaredTenderedCents,
        stop.ticket
          ? [stop.ticket.paymentIntent, stop.ticket.cashTenderedCents]
          : null,
        stop.requiresCode,
        stop.partnerPrepaid,
        stop.amountReceivedCents,
        stop.changeCents,
      ]),
  };
  return {
    eligible: !blockers.some(
      (blocker) =>
        blocker.code === "STOP_PENDING" ||
        blocker.code === "CODE_PENDING" ||
        blocker.code === "ALREADY_COLLECTED",
    ),
    blockers,
    expectedCashCents:
      unknown.length > 0 ? null : cashSalesCents + changeFundCents,
    cashSalesCents,
    changeFundCents,
    electronic,
    prepaidCents,
    alreadySettledCents,
    unknown,
    summaryVersion: opaqueHash(JSON.stringify(canonical)),
  };
}

/** `delivery-run-collect.ts#deriveRunPhase`. */
export function deriveRunPhase(run, stops) {
  if (run.closedAt) return "CLOSED";
  if (stops.some((stop) => stop.status === "DISPATCHED")) return "ON_ROUTE";
  if (run.returnedAt || run.courierReportedReturnAt || run.collectedAt)
    return "AT_STORE";
  return "RETURNING";
}

// ---- o gerador ----------------------------------------------------------

/**
 * O instantaneo de `GET /delivery/map-snapshot?includeReturned=true` para um
 * perfil e uma semente. `options.now` (ISO) e o relogio do servidor;
 * `options.includeReturned === false` aplica o mesmo recorte do servidor (as
 * retornadas saem de `deliveries`, e os totais do dia continuam contando-as).
 */
export function generateDeliverySnapshot(profile, seed = 1, options = {}) {
  const spec = PROFILES[profile];
  if (!spec) {
    throw new Error(
      `perfil desconhecido: ${String(profile)} (use ${PROFILE_NAMES.join(", ")})`,
    );
  }
  const nowIso = options.now ?? FIXTURE_NOW;
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs))
    throw new Error(`now invalido: ${String(options.now)}`);
  const rng = mulberry32(Number(seed) >>> 0);
  const origin = { ...FIXTURE_ORIGIN };
  const dayStartMs = saoPauloDayStartMs(nowMs);

  // -- entregadores --------------------------------------------------------
  const couriers = [];
  for (let i = 0; i < spec.couriers; i += 1) {
    const n = i + 1;
    const vehicle = weighted(rng, [
      ["MOTO", 70],
      ["BIKE", 20],
      ["CAR", 10],
    ]);
    couriers.push({
      id: `courier-${pad(n, 3)}`,
      name: `Entregador ${pad(n, 3)}`,
      phone: rng() < 0.5 ? null : `+55 00 0000-${pad(n % 10_000, 4)}`,
      vehicle,
      plate: vehicle === "BIKE" ? null : `FIX${pad(n, 4)}`,
      document: null,
      notes: null,
      photoUrl: null,
      isActive: true,
      payConfigured: rng() < 0.85,
      // preenchidos depois, a partir das linhas
      status: "AVAILABLE",
      activeCount: 0,
      link: null,
      runs: [],
    });
  }

  // -- alocacao das paradas ativas ----------------------------------------
  const total = spec.stops;
  const pendingCount = total === 0 ? 0 : Math.max(1, Math.round(total * 0.15));
  const assignedCount =
    total >= 10 && couriers.length > 0
      ? Math.max(1, Math.round(total * 0.08))
      : 0;
  const onRoadCount =
    couriers.length > 0 ? total - pendingCount - assignedCount : 0;
  const pendingTotal = total - assignedCount - onRoadCount;

  const runSizes = [];
  let remaining = onRoadCount;
  while (remaining > 0) {
    const size = Math.min(
      remaining,
      weighted(rng, [
        [1, 20],
        [2, 35],
        [3, 30],
        [4, 15],
      ]),
    );
    runSizes.push(size);
    remaining -= size;
  }

  let sequence = 0;
  const deliveries = [];
  const internalStops = new Map();
  const runs = [];

  const nextSequence = () => {
    sequence += 1;
    return sequence;
  };
  const identity = (seq) => ({
    id: `dlv-${pad(seq, 6)}`,
    code: `FX-${pad(seq, 6)}`,
    customerName: `Cliente ${pad(seq, 4)}`,
    phone: rng() < 0.7 ? `+55 00 0000-${pad(seq % 10_000, 4)}` : null,
    addressLine: `Rua Sintetica ${1 + (seq % 200)}, ${10 + (seq % 900)}`,
    neighborhood: `Bairro Sintetico ${pad(1 + (seq % 24), 2)}`,
  });
  const items = () => {
    const count = between(rng, 1, 4);
    const list = [];
    for (let k = 1; k <= count; k += 1) {
      list.push({ name: `Item sintetico ${k}`, qty: between(rng, 1, 3) });
    }
    return list;
  };
  const drawTotal = () =>
    rng() < 0.05 ? between(rng, 20_000, 48_000) : between(rng, 2_500, 18_000);
  const zoneOf = (meters) => {
    const km = meters / 1000;
    const index = FIXTURE_ZONES.findIndex((zone) => km <= zone.maxKm);
    return index;
  };
  const feeFor = (meters) => {
    const index = zoneOf(meters);
    return (
      index >= 0
        ? FIXTURE_ZONES[index]
        : FIXTURE_ZONES[FIXTURE_ZONES.length - 1]
    ).feeCents;
  };
  const congestion = () =>
    weighted(rng, [
      ["LOW", 50],
      ["MODERATE", 35],
      ["HEAVY", 15],
    ]);

  /** Os campos do DTO que toda linha carrega, no formato de `readOverview`. */
  function baseRow(seq, point, totalCents, payment) {
    const straight = Math.round(haversineMeters(origin, point));
    return {
      ...identity(seq),
      version: between(rng, 1, 6),
      lat: point.lat,
      lng: point.lng,
      items: items(),
      totalCents,
      distanceMeters: straight,
      deliveryFeeCents: feeFor(straight),
      paymentStatus: payment.kind === "PREPAID" ? "PREPAID" : "PENDING",
      paymentMethod: payment.paymentMethod,
      amountReceivedCents: payment.kind === "PREPAID" ? totalCents : null,
      changeCents: 0,
      bill: {
        totalCents: payment.bill.totalCents,
        paidCents: payment.bill.paidCents,
        remainingCents: Math.max(
          0,
          payment.bill.totalCents - payment.bill.paidCents,
        ),
      },
      channelDriverStatus: null,
      requiresCode: false,
      codeReason: null,
      codeAttemptsLeft: null,
      runId: null,
      courierDeclaredPaymentMethod: null,
      courierDeclaredTenderedCents: null,
      courierDeclaredAt: null,
    };
  }

  // Pendentes: sem entregador, sem despacho; um terco espera ha mais de 15
  // min (o limiar `PENDING_LONG_WAIT_MINUTES` da doca) para a fila ter o
  // estado "esperando ha muito".
  for (let i = 0; i < pendingTotal; i += 1) {
    const seq = nextSequence();
    const point = pointInRing(rng, origin, 0.4, FIXTURE_MAX_KM - 0.1);
    const totalCents = drawTotal();
    const payment = drawPayment(rng, totalCents);
    const waitedMin = rng() < 0.33 ? between(rng, 16, 45) : between(rng, 1, 14);
    const placedMs = nowMs - waitedMin * 60_000;
    const row = baseRow(seq, point, totalCents, payment);
    deliveries.push({
      ...row,
      status: "PENDING",
      courierId: null,
      courierName: null,
      routeSeq: null,
      etaMinutes: Math.max(
        1,
        Math.round(row.distanceMeters / METERS_PER_MINUTE),
      ),
      placedAt: iso(placedMs),
      promisedAt: iso(placedMs + 50 * 60_000),
      minutesOut: null,
      routeGeometry: null,
      routeDurationSec: null,
      routeSource: null,
      routeChoiceIndex: null,
      routeLabel: null,
      routeCongestion: null,
      returnDistanceMeters: null,
      totalTravelMeters: null,
      returnRouteDurationSec: null,
      returnGeometry: null,
      arrivedAt: null,
      settledAt: null,
      returnedAt: null,
      courierReportedDeliveredAt: null,
      courierReportedReturnAt: null,
      returnDueAt: null,
      returnLate: false,
      dispatchedAt: null,
      deliveredAt: null,
      deadlineAt: iso(placedMs + 50 * 60_000),
    });
  }

  // Atribuidas: ja tem entregador (a proxima saida dele), ainda na bancada.
  for (let i = 0; i < assignedCount; i += 1) {
    const seq = nextSequence();
    const courier = couriers[int(rng, couriers.length)];
    const point = pointInRing(rng, origin, 0.4, FIXTURE_MAX_KM - 0.1);
    const totalCents = drawTotal();
    const payment = drawPayment(rng, totalCents);
    const placedMs = nowMs - between(rng, 5, 30) * 60_000;
    const row = baseRow(seq, point, totalCents, payment);
    deliveries.push({
      ...row,
      status: "ASSIGNED",
      courierId: courier.id,
      courierName: courier.name,
      routeSeq: null,
      etaMinutes: Math.max(
        1,
        Math.round(row.distanceMeters / METERS_PER_MINUTE),
      ),
      placedAt: iso(placedMs),
      promisedAt: iso(placedMs + 50 * 60_000),
      minutesOut: null,
      routeGeometry: null,
      routeDurationSec: null,
      routeSource: null,
      routeChoiceIndex: null,
      routeLabel: null,
      routeCongestion: null,
      returnDistanceMeters: null,
      totalTravelMeters: null,
      returnRouteDurationSec: null,
      returnGeometry: null,
      arrivedAt: null,
      settledAt: null,
      returnedAt: null,
      courierReportedDeliveredAt: null,
      courierReportedReturnAt: null,
      returnDueAt: null,
      returnLate: false,
      dispatchedAt: null,
      deliveredAt: null,
      deadlineAt: iso(placedMs + 50 * 60_000),
    });
  }

  // -- corridas na rua ------------------------------------------------------
  // UMA PESSOA NAO ESTA EM DOIS LUGARES. A primeira corrida de cada
  // entregador e a "primaria" e pode estar em qualquer fase (na rua,
  // voltando, na loja). Quando ha mais corridas do que entregadores (pico,
  // estresse), a segunda corrida da mesma pessoa e sempre uma ida ANTERIOR,
  // mais antiga, que ja esta NA LOJA esperando recolhimento (AT_STORE) — e o
  // unico estado em que duas corridas abertas do mesmo motoboy sao coerentes,
  // e e exatamente o que enche a vista "Recolher".
  //
  // As tres primeiras corridas do instantaneo cobrem as tres fases, em ordem,
  // para todo perfil com corrida ter ao menos uma de cada; o resto e sorteado.
  const PHASE_CYCLE = ["ON_ROUTE", "RETURNING", "AT_STORE"];
  for (let r = 0; r < runSizes.length; r += 1) {
    const size = runSizes[r];
    const courier = couriers[r % couriers.length];
    const primary = r < couriers.length;
    const phase = primary
      ? (PHASE_CYCLE[r] ??
        weighted(rng, [
          ["ON_ROUTE", 60],
          ["RETURNING", 20],
          ["AT_STORE", 20],
        ]))
      : "AT_STORE";
    const legacy = r % 5 === 4;
    const runId = legacy ? null : `run-${pad(r + 1, 5)}`;
    const speed = SPEED_MPS[courier.vehicle];

    // Paradas da corrida perto umas das outras, todas dentro do raio.
    const center = pointInRing(rng, origin, 0.8, 6.5);
    const points = [];
    for (let i = 0; i < size; i += 1) {
      let point = pointInRing(rng, center, 0, 1.2);
      if (haversineMeters(origin, point) > (FIXTURE_MAX_KM - 0.1) * 1000) {
        point = pointInRing(rng, origin, 0.4, FIXTURE_MAX_KM - 0.5);
      }
      points.push(point);
    }
    const legs = [];
    const legMeters = [];
    const legSec = [];
    const dwellSec = [];
    let previous = origin;
    for (let i = 0; i < size; i += 1) {
      const leg = gridPolyline(rng, previous, points[i]);
      legs.push(leg);
      const meters = Math.round(polylineMeters(leg));
      legMeters.push(meters);
      legSec.push(Math.max(60, Math.round(meters / speed)));
      dwellSec.push(between(rng, 120, 240));
      previous = points[i];
    }
    const returnLeg = gridPolyline(rng, points[size - 1], origin);
    const returnMeters = Math.round(polylineMeters(returnLeg));
    const returnSec = Math.max(60, Math.round(returnMeters / speed));

    // Deslocamentos desde a saida: chegada em i e partida de i.
    const arrivalOffset = [];
    const departOffset = [];
    let cursor = 0;
    for (let i = 0; i < size; i += 1) {
      cursor += legSec[i];
      arrivalOffset.push(cursor);
      cursor += dwellSec[i];
      departOffset.push(cursor);
    }
    const lastDepart = departOffset[size - 1];

    let leadIndex = size; // size = todas entregues
    let elapsedSec;
    let leadArrived = false;
    let reportedReturnOffset = null;
    if (phase === "ON_ROUTE") {
      leadIndex = int(rng, size);
      const before = leadIndex > 0 ? departOffset[leadIndex - 1] : 0;
      if (rng() < 0.25) {
        leadArrived = true;
        elapsedSec = arrivalOffset[leadIndex] + between(rng, 10, 90);
      } else {
        elapsedSec = before + (0.1 + rng() * 0.8) * legSec[leadIndex];
      }
      // Uma em cada seis motos esta PRESA (transito, porta que nao abre): o
      // relogio passou do ETA prometido e a moto ainda nao chegou. E o que
      // acende `intel.late` e a linha "atrasada" da doca — sem isto nenhum
      // perfil exercitaria esse estado.
      if (rng() < 0.16) elapsedSec += between(rng, 8, 20) * 60;
    } else if (phase === "RETURNING") {
      const late = rng() < 0.15;
      const fraction = late ? 1.5 + rng() : 0.1 + rng() * 0.8;
      elapsedSec = lastDepart + fraction * returnSec;
    } else {
      reportedReturnOffset = lastDepart + Math.round(returnSec * 1.05);
      elapsedSec = reportedReturnOffset + between(rng, 60, 600);
      if (!primary) elapsedSec += between(rng, 1_800, 5_400);
    }
    elapsedSec = Math.round(elapsedSec);
    const dispatchedMs = nowMs - elapsedSec * 1000;
    const dispatchedAt = iso(dispatchedMs);
    const dispatchedIsoMs = Date.parse(dispatchedAt);

    const stopRows = [];
    const internal = [];
    let lastDeliveredMs = null;
    for (let i = 0; i < size; i += 1) {
      const seq = nextSequence();
      const totalCents = drawTotal();
      const payment = drawPayment(rng, totalCents);
      const row = baseRow(seq, points[i], totalCents, payment);
      const delivered = i < leadIndex;
      const last = i === size - 1;
      const highValue = totalCents >= 20_000;
      const cumulative = arrivalOffset[i];
      const etaMinutes = Math.max(1, Math.round(cumulative / 60));
      const placedMs = dispatchedIsoMs - between(rng, 5, 25) * 60_000;
      const promisedMs = placedMs + 50 * 60_000;
      const status = delivered ? "DELIVERED" : "DISPATCHED";
      const naRua = true;
      let arrivedAt = null;
      let deliveredAt = null;
      let courierReportedDeliveredAt = null;
      let settledAt = null;
      let paymentStatus = row.paymentStatus;
      let paymentMethod = row.paymentMethod;
      let amountReceivedCents = row.amountReceivedCents;
      let changeCents = 0;
      let courierDeclaredPaymentMethod = null;
      let courierDeclaredTenderedCents = null;
      let courierDeclaredAt = null;
      let requiresCode = false;
      const remainingCents = row.bill.remainingCents;

      if (delivered) {
        const arrivedMs = dispatchedIsoMs + arrivalOffset[i] * 1000;
        const deliveredMs = arrivedMs + Math.round(dwellSec[i] * 0.6) * 1000;
        arrivedAt = iso(arrivedMs);
        deliveredAt = iso(deliveredMs);
        courierReportedDeliveredAt = deliveredAt;
        lastDeliveredMs = Date.parse(deliveredAt);
        const settle = rng() < 0.5;
        const settledMs = deliveredMs + between(rng, 60, 600) * 1000;
        if (settle && settledMs <= nowMs) {
          settledAt = iso(settledMs);
          if (payment.kind !== "PREPAID") {
            paymentStatus = "PAID_AT_DOOR";
            paymentMethod =
              payment.kind === "CASH"
                ? "CASH"
                : payment.kind === "CARD"
                  ? weighted(rng, [
                      ["CREDIT_MACHINE", 55],
                      ["DEBIT_MACHINE", 45],
                    ])
                  : payment.kind === "VOUCHER"
                    ? "VOUCHER"
                    : "PIX_EXTERNAL";
            amountReceivedCents = remainingCents;
            if (payment.kind === "CASH") {
              const tendered = payment.cashTendered ?? remainingCents;
              changeCents = Math.max(0, tendered - remainingCents);
            }
          }
        } else if (payment.kind !== "PREPAID") {
          // Entregue, dinheiro na rua: o motoboy declarou (ou nao) a forma.
          if (payment.kind === "CASH" && rng() < 0.8) {
            courierDeclaredPaymentMethod = "CASH";
            courierDeclaredTenderedCents =
              payment.cashTendered ?? Math.ceil(remainingCents / 5000) * 5000;
            courierDeclaredAt = deliveredAt;
          } else if (payment.kind === "CARD" && rng() < 0.6) {
            courierDeclaredPaymentMethod = weighted(rng, [
              ["CREDIT_MACHINE", 55],
              ["DEBIT_MACHINE", 45],
            ]);
            courierDeclaredTenderedCents = null;
            courierDeclaredAt = deliveredAt;
          }
        }
        // Codigo da porta em valor alto: metade das entregues ja conferiu.
        requiresCode = highValue && !settledAt && rng() < 0.5;
      } else {
        requiresCode = highValue;
        if (i === leadIndex && leadArrived) {
          arrivedAt = iso(dispatchedIsoMs + arrivalOffset[i] * 1000);
        }
      }

      // Retorno previsto: o portal grava na ULTIMA parada no "Entreguei".
      const returnDueMs =
        last && delivered && lastDeliveredMs !== null
          ? lastDeliveredMs + returnSec * 1000
          : null;
      const reportedReturnAt =
        delivered && reportedReturnOffset !== null
          ? iso(dispatchedIsoMs + reportedReturnOffset * 1000)
          : null;
      const returnLate =
        returnDueMs !== null && nowMs > returnDueMs + RETURN_GRACE_MS;

      const dto = {
        ...row,
        status,
        courierId: courier.id,
        courierName: courier.name,
        routeSeq: i + 1,
        distanceMeters: legMeters[i],
        deliveryFeeCents: feeFor(row.distanceMeters),
        etaMinutes,
        placedAt: iso(placedMs),
        promisedAt: iso(promisedMs),
        minutesOut: Math.round((nowMs - dispatchedIsoMs) / 60_000),
        routeGeometry: naRua ? legs[i] : null,
        returnGeometry: naRua && last ? returnLeg : null,
        routeDurationSec: status === "DISPATCHED" ? legSec[i] : null,
        routeSource: status === "DISPATCHED" ? "fixture-grid" : null,
        routeChoiceIndex: 0,
        routeLabel: "Rota principal",
        routeCongestion: congestion(),
        returnDistanceMeters: last ? returnMeters : null,
        totalTravelMeters: last ? legMeters[i] + returnMeters : null,
        returnRouteDurationSec: last ? returnSec : null,
        arrivedAt,
        settledAt,
        returnedAt: null,
        courierReportedDeliveredAt,
        courierReportedReturnAt: reportedReturnAt,
        returnDueAt: returnDueMs !== null ? iso(returnDueMs) : null,
        returnLate,
        paymentStatus,
        paymentMethod,
        amountReceivedCents,
        changeCents,
        dispatchedAt,
        deliveredAt,
        deadlineAt: iso(promisedMs),
        requiresCode,
        codeReason: requiresCode ? "VALOR_ALTO" : null,
        codeAttemptsLeft: requiresCode ? MAX_CODE_ATTEMPTS - int(rng, 3) : null,
        runId,
        courierDeclaredPaymentMethod,
        courierDeclaredTenderedCents,
        courierDeclaredAt,
      };
      deliveries.push(dto);
      stopRows.push(dto);
      internal.push({
        deliveryId: dto.id,
        routeSeq: dto.routeSeq,
        status: dto.status,
        settledAt: dto.settledAt,
        returnedAt: null,
        courierReportedReturnAt: dto.courierReportedReturnAt,
        returnDueAt: dto.returnDueAt,
        paymentStatus: dto.paymentStatus,
        paymentMethod: dto.paymentMethod,
        totalCents: dto.totalCents,
        amountReceivedCents: dto.amountReceivedCents,
        changeCents: dto.changeCents,
        courierDeclaredPaymentMethod,
        courierDeclaredTenderedCents,
        bill: {
          totalCents: payment.bill.totalCents,
          paidCents: payment.bill.paidCents,
        },
        ticket:
          payment.intent !== null
            ? {
                paymentIntent: payment.intent,
                cashTenderedCents: payment.cashTendered,
              }
            : null,
        requiresCode,
        partnerPrepaid: false,
      });
      internalStops.set(dto.id, internal[internal.length - 1]);
    }

    const head = {
      id: runId,
      version: legacy ? 0 : between(rng, 1, 9),
      courierId: courier.id,
      dispatchedAt,
      changeFundCents: legacy
        ? null
        : weighted(rng, [
            [0, 40],
            [2000, 20],
            [3000, 20],
            [5000, 20],
          ]),
      returnDueAt: null,
      courierReportedReturnAt:
        reportedReturnOffset !== null && !legacy
          ? iso(dispatchedIsoMs + reportedReturnOffset * 1000)
          : null,
      returnedAt: null,
      collectedAt: null,
      collectionReceiptId: null,
      settlementPendingReason: null,
      closedAt: null,
    };
    const ordered = [...internal].sort(compareRunStops);
    const delivered = ordered.filter((stop) => stop.status === "DELIVERED");
    const latest = (values) => {
      let best = null;
      for (const value of values) {
        if (value && (best === null || Date.parse(value) > Date.parse(best)))
          best = value;
      }
      return best;
    };
    const allDeliveredHave = (pick) =>
      delivered.length > 0 && delivered.every((stop) => pick(stop) !== null)
        ? latest(delivered.map(pick))
        : null;
    // Como o servidor (26/09/2026): os carimbos publicados sao os que decidem a
    // fase, tambem no grupo legado (cabeca sintetica + relato das paradas).
    const courierReportedReturnAt =
      head.courierReportedReturnAt ??
      allDeliveredHave((stop) => stop.courierReportedReturnAt);
    const returnedAt =
      head.returnedAt ?? allDeliveredHave((stop) => stop.returnedAt);
    const runDto = {
      id: runId ?? `legacy:${courier.id}@${dispatchedAt}`,
      legacy,
      version: head.version,
      courierId: courier.id,
      dispatchedAt,
      stopIds: ordered.map((stop) => stop.deliveryId),
      changeFundCents: head.changeFundCents,
      returnDueAt:
        head.returnDueAt ?? latest(ordered.map((stop) => stop.returnDueAt)),
      courierReportedReturnAt,
      returnedAt,
      collectedAt: null,
      collectionReceiptId: null,
      settlementPendingReason: null,
      closedAt: null,
      phase: deriveRunPhase(
        { ...head, courierReportedReturnAt, returnedAt },
        ordered,
      ),
      collect: buildCollectSummary(ordered, head),
      // A referencia operacional, pelas colunas que o banco teria: a perna
      // de cada parada (com a duracao medida, que o DTO zera fora de
      // DISPATCHED) e a volta so na ultima.
      progress: computeRunProgress({
        run: {
          dispatchedAt: new Date(dispatchedAt),
          planRevision: 1,
          planAppliedAt: null,
          planStartState: null,
          returnedAt: returnedAt ? new Date(returnedAt) : null,
          courierReportedReturnAt: courierReportedReturnAt
            ? new Date(courierReportedReturnAt)
            : null,
          closedAt: null,
        },
        stops: stopRows.map((dto, i) => ({
          ...progressStopOf(dto),
          routeSource: PROGRESS_ROUTE_SOURCE,
          routeDurationSec: legSec[i],
          hasRouteGeometry: true,
          hasReturnGeometry: i === size - 1,
          returnRouteSource: i === size - 1 ? PROGRESS_ROUTE_SOURCE : null,
          returnRouteDurationSec: i === size - 1 ? returnSec : null,
        })),
        startPoint: null,
        planStopIds: null,
      }),
    };
    runs.push(runDto);

    courier.runs.push({
      phase,
      primary,
      leadIndex: Math.min(leadIndex, size - 1),
      leg:
        phase === "ON_ROUTE" ? legs[Math.min(leadIndex, size - 1)] : returnLeg,
      fraction:
        phase === "ON_ROUTE"
          ? Math.min(
              1,
              Math.max(
                0,
                (elapsedSec -
                  (leadIndex > 0 ? departOffset[leadIndex - 1] : 0)) /
                  legSec[Math.min(leadIndex, size - 1)],
              ),
            )
          : Math.min(1, Math.max(0, (elapsedSec - lastDepart) / returnSec)),
    });
  }

  // -- historico: retornadas do dia ----------------------------------------
  const history = [];
  for (let i = 0; i < spec.history; i += 1) {
    const seq = nextSequence();
    const courier =
      couriers.length > 0 ? couriers[int(rng, couriers.length)] : null;
    const point = pointInRing(rng, origin, 0.4, FIXTURE_MAX_KM - 0.1);
    const totalCents = drawTotal();
    const payment = drawPayment(rng, totalCents);
    const row = baseRow(seq, point, totalCents, payment);
    const dispatchedMs = nowMs - between(rng, 120, 600) * 60_000;
    const travelSec = between(rng, 8, 35) * 60;
    const arrivedMs = dispatchedMs + travelSec * 1000;
    const deliveredMs = arrivedMs + between(rng, 60, 240) * 1000;
    const settledMs = Math.min(
      nowMs - 60_000,
      deliveredMs + between(rng, 5, 40) * 60_000,
    );
    const returnedMs = Math.min(
      nowMs,
      settledMs + between(rng, 1, 10) * 60_000,
    );
    const placedMs = dispatchedMs - between(rng, 5, 25) * 60_000;
    const returnDueMs = deliveredMs + between(rng, 8, 20) * 60_000;
    const paidAtDoor = payment.kind !== "PREPAID";
    history.push({
      ...row,
      status: "DELIVERED",
      courierId: courier?.id ?? null,
      courierName: courier?.name ?? null,
      routeSeq: between(rng, 1, 3),
      etaMinutes: Math.max(1, Math.round(travelSec / 60)),
      placedAt: iso(placedMs),
      promisedAt: iso(placedMs + 50 * 60_000),
      minutesOut: Math.round((nowMs - dispatchedMs) / 60_000),
      routeGeometry: null,
      returnGeometry: null,
      routeDurationSec: null,
      routeSource: null,
      routeChoiceIndex: 0,
      routeLabel: "Rota principal",
      routeCongestion: congestion(),
      returnDistanceMeters: Math.round(
        row.distanceMeters * (0.9 + rng() * 0.3),
      ),
      totalTravelMeters: null,
      returnRouteDurationSec: between(rng, 6, 20) * 60,
      arrivedAt: iso(arrivedMs),
      settledAt: iso(settledMs),
      returnedAt: iso(returnedMs),
      courierReportedDeliveredAt: iso(deliveredMs),
      courierReportedReturnAt: rng() < 0.6 ? iso(returnedMs - 60_000) : null,
      returnDueAt: iso(returnDueMs),
      returnLate: false,
      paymentStatus: paidAtDoor ? "PAID_AT_DOOR" : "PREPAID",
      paymentMethod: paidAtDoor
        ? weighted(rng, [
            ["CASH", 45],
            ["CREDIT_MACHINE", 20],
            ["DEBIT_MACHINE", 15],
            ["PIX_EXTERNAL", 15],
            ["VOUCHER", 5],
          ])
        : "PIX_EXTERNAL",
      amountReceivedCents: totalCents,
      changeCents: 0,
      dispatchedAt: iso(dispatchedMs),
      deliveredAt: iso(deliveredMs),
      deadlineAt: iso(placedMs + 50 * 60_000),
      bill: { totalCents, paidCents: totalCents, remainingCents: 0 },
      runId: courier ? `run-hist-${pad(i + 1, 6)}` : null,
    });
    // `totalTravelMeters` de uma retornada e a soma medida das duas pernas.
    const last = history[history.length - 1];
    last.totalTravelMeters = last.distanceMeters + last.returnDistanceMeters;
  }

  // -- entregadores: status, contagem e link -------------------------------
  const activeByCourier = new Map();
  for (const d of [...deliveries, ...history]) {
    if (
      d.courierId &&
      (d.status === "ASSIGNED" ||
        d.status === "DISPATCHED" ||
        (d.status === "DELIVERED" && !d.returnedAt))
    ) {
      activeByCourier.set(
        d.courierId,
        (activeByCourier.get(d.courierId) ?? 0) + 1,
      );
    }
  }
  const courierDtos = couriers.map((courier) => {
    const primaryRun = courier.runs.find((run) => run.primary) ?? null;
    const onRoad =
      primaryRun !== null &&
      (primaryRun.phase === "ON_ROUTE" || primaryRun.phase === "RETURNING");
    let status = onRoad ? "ON_ROUTE" : "AVAILABLE";
    if (!onRoad && courier.runs.length === 0 && rng() < 0.1) status = "OFFLINE";
    let link = { ...NO_COURIER_LINK };
    if (primaryRun !== null) {
      const roll = rng();
      if (roll < 0.45) {
        // Posicao FRESCA: o servidor a considera viva (ate 3 min) e a manda.
        const ageMs = between(rng, 5, 150) * 1000;
        const leg = primaryRun.leg;
        const index = Math.min(
          leg.length - 1,
          Math.max(0, Math.round(primaryRun.fraction * (leg.length - 1))),
        );
        const [lng, lat] = leg[index];
        const at = iso(nowMs - ageMs);
        link = {
          linkActive: true,
          lastSeenAt: at,
          lastPositionAt: at,
          position: onRoad
            ? {
                lat: round6(lat + (rng() - 0.5) * 0.0003),
                lng: round6(lng + (rng() - 0.5) * 0.0003),
              }
            : { lat: origin.lat, lng: origin.lng },
        };
        if (ageMs > POSITION_FRESH_MS) link.position = null;
      } else if (roll < 0.85) {
        // Posicao VELHA: o carimbo viaja, o ponto nao.
        const at = iso(nowMs - between(rng, 5, 40) * 60_000);
        link = {
          linkActive: true,
          lastSeenAt: at,
          lastPositionAt: at,
          position: null,
        };
      }
    }
    return {
      id: courier.id,
      name: courier.name,
      phone: courier.phone,
      vehicle: courier.vehicle,
      plate: courier.plate,
      document: courier.document,
      notes: courier.notes,
      photoUrl: courier.photoUrl,
      isActive: courier.isActive,
      status,
      activeCount: activeByCourier.get(courier.id) ?? 0,
      payConfigured: courier.payConfigured,
      ...link,
    };
  });

  // -- ordem do servidor: placedAt, id ------------------------------------
  const byPlaced = (a, b) =>
    Date.parse(a.placedAt) - Date.parse(b.placedAt) || a.id.localeCompare(b.id);
  const currentRows = [...deliveries].sort(byPlaced);
  const allRows = [...deliveries, ...history].sort(byPlaced);
  runs.sort(
    (left, right) =>
      left.dispatchedAt.localeCompare(right.dispatchedAt) ||
      left.id.localeCompare(right.id),
  );

  // -- stats, exatamente como `readOverview` --------------------------------
  const metrics = [
    ...currentRows.filter(
      (d) =>
        d.status !== "DELIVERED" ||
        (d.deliveredAt != null && Date.parse(d.deliveredAt) >= dayStartMs),
    ),
    ...history.map((d) => ({
      lat: d.lat,
      lng: d.lng,
      totalCents: d.totalCents,
      deliveryFeeCents: d.deliveryFeeCents,
      placedAt: d.placedAt,
      status: "DELIVERED",
    })),
  ];
  const stats = {
    pending: currentRows.filter((d) => d.status === "PENDING").length,
    assigned: currentRows.filter((d) => d.status === "ASSIGNED").length,
    dispatched: currentRows.filter(
      (d) =>
        d.status === "DISPATCHED" || (d.status === "DELIVERED" && !d.settledAt),
    ).length,
    deliveredToday: metrics.filter((d) => d.status === "DELIVERED").length,
    awaitingSettlement: currentRows.filter(
      (d) =>
        (d.status === "DISPATCHED" || d.status === "DELIVERED") && !d.settledAt,
    ).length,
    awaitingReturn: currentRows.filter(
      (d) => d.status === "DELIVERED" && d.settledAt && !d.returnedAt,
    ).length,
    awaitingReturnLate: currentRows.filter((d) => d.returnLate).length,
    pendingValueCents: currentRows
      .filter((d) => d.status === "PENDING")
      .reduce((sum, d) => sum + d.totalCents, 0),
    avgTicketCents: metrics.length
      ? Math.round(
          metrics.reduce((sum, d) => sum + d.totalCents, 0) / metrics.length,
        )
      : 0,
    feesTodayCents: metrics
      .filter((d) => Date.parse(d.placedAt) >= dayStartMs)
      .reduce((sum, d) => sum + (d.deliveryFeeCents ?? 0), 0),
  };

  // -- intel ---------------------------------------------------------------
  const intel = buildIntel(origin, currentRows, courierDtos, metrics);

  const snapshot = {
    serverNow: nowIso,
    liveTraffic: false,
    mapboxToken: null,
    deliveryConfig: {
      maxKm: FIXTURE_MAX_KM,
      zones: FIXTURE_ZONES.map((zone) => ({ ...zone })),
    },
    origin: { ...origin },
    couriers: courierDtos,
    deliveries: allRows,
    runs,
    stats,
    intel,
  };
  return options.includeReturned === false
    ? filterSnapshotForRequest(snapshot, false)
    : snapshot;
}

/**
 * O recorte por `includeReturned`, como o dublê do gate de navegador e o
 * servidor fazem: sem o parametro, retornada sai de `deliveries` (e ja veio
 * sem geometria); `stats`, `runs` e o resto nao mudam.
 */
export function filterSnapshotForRequest(snapshot, includeReturned) {
  if (includeReturned) return snapshot;
  return {
    ...snapshot,
    deliveries: snapshot.deliveries.filter(
      (delivery) => !(delivery.status === "DELIVERED" && delivery.returnedAt),
    ),
  };
}

/** Vizinho mais proximo a partir da origem: ordem, metros e minutos (420 m/min). */
function nearestNeighbourRoute(origin, stops) {
  const remaining = [...stops];
  const order = [];
  let cursor = origin;
  let meters = 0;
  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i += 1) {
      const distance = haversineMeters(cursor, remaining[i]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = i;
      }
    }
    const [next] = remaining.splice(bestIndex, 1);
    order.push(next.id);
    meters += bestDistance;
    cursor = next;
  }
  const totalMeters = Math.round(meters);
  return {
    order,
    totalMeters,
    totalMinutes: Math.round(totalMeters / METERS_PER_MINUTE),
  };
}

/**
 * `intel` no formato que `readOverview` devolve: `batches` (pendentes a ate
 * 1,5 km, agrupamento guloso de `clusterByProximity`), `routes` (por
 * entregador com ASSIGNED/DISPATCHED), `late` (`lateDeliveries`, 5 min de
 * tolerancia, 45 min sem ETA) e a cobertura por faixa com a nota da Sinapse.
 */
function buildIntel(origin, rows, couriers, metrics) {
  const available = couriers.filter(
    (courier) => courier.status === "AVAILABLE",
  );
  const pending = rows.filter((row) => row.status === "PENDING");
  const clusters = [];
  const used = new Set();
  for (let i = 0; i < pending.length; i += 1) {
    if (used.has(i)) continue;
    const group = [pending[i]];
    used.add(i);
    for (let j = i + 1; j < pending.length; j += 1) {
      if (used.has(j)) continue;
      if (haversineMeters(pending[i], pending[j]) <= 1500) {
        group.push(pending[j]);
        used.add(j);
      }
    }
    clusters.push(group);
  }
  const batches = clusters
    .filter((group) => group.length >= 2)
    .map((group, index) => {
      const route = nearestNeighbourRoute(origin, group);
      const neighborhoods = [
        ...new Set(group.map((stop) => stop.neighborhood).filter(Boolean)),
      ].slice(0, 3);
      const suggested = available[index % Math.max(1, available.length)];
      return {
        stopIds: route.order,
        count: group.length,
        label: neighborhoods.join(" · ") || "entregas próximas",
        totalMeters: route.totalMeters,
        totalMinutes: route.totalMinutes,
        suggestedCourierId: suggested?.id ?? null,
        suggestedCourierName: suggested?.name ?? null,
      };
    });
  const byCourier = new Map();
  for (const row of rows) {
    if (
      row.courierId &&
      (row.status === "ASSIGNED" || row.status === "DISPATCHED")
    ) {
      const stops = byCourier.get(row.courierId) ?? [];
      stops.push(row);
      byCourier.set(row.courierId, stops);
    }
  }
  const routes = couriers.flatMap((courier) => {
    const stops = byCourier.get(courier.id);
    if (!stops?.length) return [];
    const route = nearestNeighbourRoute(origin, stops);
    return [
      {
        courierId: courier.id,
        courierName: courier.name,
        order: route.order,
        totalMeters: route.totalMeters,
        totalMinutes: route.totalMinutes,
      },
    ];
  });
  const late = rows
    .filter((row) => row.status === "DISPATCHED" && row.minutesOut != null)
    .flatMap((row) => {
      const promise = row.etaMinutes ?? 45;
      return row.minutesOut > promise + 5
        ? [
            {
              id: row.id,
              overdueMin: Math.round(row.minutesOut - promise),
              code: row.code,
            },
          ]
        : [];
    })
    .sort((a, b) => b.overdueMin - a.overdueMin);
  const zoneStats = FIXTURE_ZONES.map((zone) => ({ ...zone, count: 0 }));
  for (const d of metrics) {
    const km = haversineMeters(origin, { lat: d.lat, lng: d.lng }) / 1000;
    const index = FIXTURE_ZONES.findIndex((zone) => km <= zone.maxKm);
    if (index >= 0) zoneStats[index].count += 1;
  }
  let zoneNote = null;
  const measured = zoneStats.reduce((sum, zone) => sum + zone.count, 0);
  if (measured >= 5 && zoneStats.length >= 2) {
    const outer = zoneStats[zoneStats.length - 1];
    const inner = zoneStats[0];
    if (outer.count / measured >= 0.4) {
      zoneNote = `${outer.count} de ${measured} entregas caem na faixa mais distante (até ${outer.maxKm} km) — vale revisar a taxa dessa faixa ou reforçar entregadores.`;
    } else if (inner.count / measured >= 0.6) {
      zoneNote = `${inner.count} de ${measured} entregas ficam até ${inner.maxKm} km da loja — rotas curtas, dá para prometer prazos mais agressivos.`;
    }
  }
  return { batches, routes, late, zoneStats, zoneNote };
}

/**
 * O RESUMO SEM CLIENTE: contagens por status, corridas por fase, vertices e
 * bytes. E o que os benchmarks imprimem — nunca nome, telefone ou endereco.
 */
export function snapshotSummary(snapshot) {
  const byStatus = {};
  let vertices = 0;
  let onRoad = 0;
  let returned = 0;
  let unsettledDelivered = 0;
  for (const d of snapshot.deliveries) {
    byStatus[d.status] = (byStatus[d.status] ?? 0) + 1;
    vertices +=
      (d.routeGeometry?.length ?? 0) + (d.returnGeometry?.length ?? 0);
    if (
      d.status === "DISPATCHED" ||
      (d.status === "DELIVERED" && !d.returnedAt)
    )
      onRoad += 1;
    if (d.status === "DELIVERED" && d.returnedAt) returned += 1;
    if (d.status === "DELIVERED" && !d.settledAt) unsettledDelivered += 1;
  }
  const byPhase = {};
  for (const run of snapshot.runs)
    byPhase[run.phase] = (byPhase[run.phase] ?? 0) + 1;
  const json = JSON.stringify(snapshot);
  return {
    deliveries: snapshot.deliveries.length,
    couriers: snapshot.couriers.length,
    runs: snapshot.runs.length,
    legacyRuns: snapshot.runs.filter((run) => run.legacy).length,
    byStatus,
    byPhase,
    onRoad,
    returned,
    unsettledDelivered,
    freshPositions: snapshot.couriers.filter(
      (courier) => courier.position !== null,
    ).length,
    vertices,
    bytes:
      typeof Buffer === "undefined"
        ? json.length
        : Buffer.byteLength(json, "utf8"),
  };
}
