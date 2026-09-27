import type { DeliveryDto } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Nucleo compartilhado dos DOIS motores de mapa (Leaflet e Mapbox GL):
 * paleta viva do design system, markup dos marcadores HTML e a geometria da
 * simulacao honesta do trajeto (posicao = tempo decorrido / ETA). Nenhum motor
 * reimplementa nada disso — RoutesDeliveries.tsx e MapboxDeliveryMap.tsx
 * importam daqui para garantir paridade visual e matematica.
 */

// ---- paleta viva do design system ------------------------------------------
// O canvas dos mapas nao resolve var(--...): materializamos os tokens --ros-*
// via getComputedStyle, com fallback nos hex historicos do mapa. O cache e
// invalidado por data-theme — como as assinaturas das camadas incluem a cor,
// os markers renascem na cor certa no proximo reconcile apos trocar o tema.
function tone(token: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const host =
    document.querySelector('[data-ui-version="2"]') ?? document.documentElement;
  return getComputedStyle(host).getPropertyValue(token).trim() || fallback;
}

export type DeliveryPalette = {
  status: Record<DeliveryDto["status"], string>;
  couriers: string[];
  zones: string[];
  routeSelected: string;
  routeAlternative: string;
  /** O ENSAIO. Ver o comentario na atribuicao, em `deliveryPalette`. */
  routeSimulated: string;
};

let paletteCache: { theme: string; value: DeliveryPalette } | null = null;

/*
 * UM TOKEN, UM FALLBACK — e ate 19/09/2026 isso nao era verdade aqui.
 *
 * Estes hex nao pintam nada quando ha documento: `tone()` le o valor
 * computado da variavel e so cai neles quando nao HA `document` (renderizacao
 * fora do navegador). Sao rede de seguranca, nao paleta.
 *
 * O problema era outro: `--ros-info` aparecia com DOIS fallbacks diferentes no
 * mesmo arquivo (`#2458b8` no estado e na cor do entregador, `#2563eb` na rota
 * selecionada). Mesmo token, duas cores de reserva — quem lesse o codigo nao
 * saberia qual e a verdadeira, e a rede de seguranca mudava de cor conforme o
 * consumidor. Agora cada token tem UMA reserva, declarada uma vez, e repetir a
 * chamada nao repete o literal.
 */
const RESERVA = {
  info: "#2458b8",
  warning: "#8a5a00",
  tablePayment: "#6941a5",
} as const;

export function deliveryPalette(): DeliveryPalette {
  const theme =
    typeof document === "undefined"
      ? "light"
      : (document.documentElement.getAttribute("data-theme") ?? "light");
  if (paletteCache?.theme === theme) return paletteCache.value;
  const value: DeliveryPalette = {
    status: {
      PENDING: tone("--ros-warning", RESERVA.warning),
      ASSIGNED: tone("--ros-info", RESERVA.info),
      DISPATCHED: tone("--ros-table-payment", RESERVA.tablePayment),
      DELIVERED: tone("--ros-success", "#137a47"),
      CANCELLED: tone("--ros-text-muted", "#59636f"),
    },
    couriers: [
      tone("--ros-info", RESERVA.info),
      tone("--ros-danger", "#b91c5c"),
      tone("--ros-table-progress", "#0e7490"),
      tone("--ros-warning", RESERVA.warning),
      tone("--ros-table-payment", RESERVA.tablePayment),
    ],
    zones: [
      tone("--ros-table-available", "#22c55e"),
      tone("--ros-table-occupied", "#eab308"),
      tone("--ros-attention", "#f97316"),
      tone("--ros-danger", "#ef4444"),
    ],
    routeSelected: tone("--ros-info", RESERVA.info),
    routeAlternative: tone("--ros-text-muted", "#64748b"),
    /*
     * O ENSAIO TEM COR PROPRIA, e ela nasceu de um defeito fotografado.
     *
     * Ate 19/09/2026 a rota ensaiada e o pino do destino eram desenhados com
     * `routeAlternative`, que e `--ros-text-muted` — a MESMA familia da cor dos
     * ROTULOS do mapa. Um tracejado de 4px nessa cor sobre o mapa escuro nao
     * some: ele se CAMUFLA entre os nomes de rua. O dono simulou uma rota, viu
     * os numeros certos no painel ("7,8 km, medido pelas ruas") e escreveu:
     * "nao apareceu a rua, nem nada! apenas seu zoom no lugar dela, mas nao da
     * nem para achar ela". A geometria chegou e foi desenhada; ninguem
     * conseguia ver.
     *
     * `--ros-gold` e o acento editorial da casa, declarado como distinto do
     * warning, e e o UNICO tom forte que esta paleta ainda nao usava: os
     * estados gastam warning/info/table-payment/success, os entregadores
     * gastam info/danger/table-progress/warning/table-payment, e as zonas
     * gastam table-available/table-occupied/attention/danger. Gold nao disputa
     * com nenhum deles, e no tema escuro (#e6b457) ele acende contra o mapa.
     */
    routeSimulated: tone("--ros-gold", "#c8890c"),
  };
  paletteCache = { theme, value };
  return value;
}

// Rotulos de status via chaves i18n — nada acentuado avaliado no import.
export const STATUS_META: Record<
  DeliveryDto["status"],
  { labelKey: string; color: string }
> = {
  PENDING: {
    labelKey: "delivery.status.pending",
    get color() {
      return deliveryPalette().status.PENDING;
    },
  },
  ASSIGNED: {
    labelKey: "delivery.status.assigned",
    get color() {
      return deliveryPalette().status.ASSIGNED;
    },
  },
  DISPATCHED: {
    labelKey: "delivery.status.dispatched",
    get color() {
      return deliveryPalette().status.DISPATCHED;
    },
  },
  DELIVERED: {
    labelKey: "delivery.status.delivered",
    get color() {
      return deliveryPalette().status.DELIVERED;
    },
  },
  CANCELLED: {
    labelKey: "delivery.status.cancelled",
    get color() {
      return deliveryPalette().status.CANCELLED;
    },
  },
};

// ---- formatadores e markup dos marcadores ----------------------------------
/** Compatibilidade de nome para os mapas; a autoridade e o Money Core. */
export const brl = formatCurrency;
/**
 * Quilometros com UMA casa, na virgula do locale da tela ("2,4 km" em pt-BR,
 * "2.4 km" em en-US). Um formatador por locale, reaproveitado — construir um
 * `Intl.NumberFormat` e caro (money-core faz o mesmo cache).
 */
const kmFormatters = new Map<string, Intl.NumberFormat>();
export const km = (m: number, locale = "pt-BR") => {
  let formatter = kmFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    kmFormatters.set(locale, formatter);
  }
  return formatter.format(m / 1000);
};

/**
 * A MOLDURA que os vidros cobrem sobre o mapa (px CSS): dock a esquerda,
 * contadores no topo, trilho a direita, legenda e pilulas no rodape. Os
 * motores passam-na como `padding` das chamadas de `fitBounds` que ja
 * existiam, para o enquadramento nao pousar pino, rota nem balao debaixo
 * do vidro. Numa janela curta, o respiro cede antes da doca; o painel pode
 * deixar menos de 160px livres sem autorizar pinos a pousarem atras dele.
 */
export interface MapFrame {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export function framePadding(
  frame: MapFrame,
  size: { width: number; height: number },
  inner: number,
): MapFrame {
  const nonnegative = (value: number) =>
    Number.isFinite(value) ? Math.max(0, value) : 0;
  const clearance = nonnegative(inner);
  const fitAxis = (first: number, second: number, extent: number) => {
    const length = nonnegative(extent);
    // Um pino ainda cabe numa faixa estreita. O antigo minimo de 160px
    // descartava a doca mobile inteira ao abrir, centralizando atras dela.
    const budget = Math.max(0, length - Math.min(64, length));
    const before = nonnegative(first);
    const after = nonnegative(second);
    // Se o chrome realmente ocupa tudo, a obstrucao dominante e a ultima
    // a ceder: esquerda no desktop, parte inferior no celular.
    const start =
      before >= after
        ? Math.min(before, budget)
        : Math.min(before, Math.max(0, budget - after));
    const end = Math.min(after, Math.max(0, budget - start));
    const margin = Math.min(clearance, (budget - start - end) / 2);
    return [start + margin, end + margin] as const;
  };
  const [left, right] = fitAxis(frame.left, frame.right, size.width);
  const [top, bottom] = fitAxis(frame.top, frame.bottom, size.height);
  return { top, right, bottom, left };
}
export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>'"]/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[
        char
      ] ?? char,
  );

export function vehicleMarkerHtml(
  vehicle: string,
  color: string,
  courierName: string,
  returning: boolean,
  stateLabel: string,
): string {
  const initials = escapeHtml(
    courierName
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? "")
      .join("")
      .toUpperCase() || "MT",
  );
  const art =
    vehicle === "CAR"
      ? '<rect x="19" y="10" width="26" height="44" rx="10"/><rect class="rd-veh-glass" x="23" y="17" width="18" height="11" rx="4"/><circle cx="18" cy="22" r="4"/><circle cx="46" cy="22" r="4"/><circle cx="18" cy="45" r="4"/><circle cx="46" cy="45" r="4"/>'
      : vehicle === "BIKE"
        ? '<circle class="rd-veh-wheel" cx="32" cy="13" r="8"/><circle class="rd-veh-wheel" cx="32" cy="51" r="8"/><path d="M32 19 23 33l9 9 9-9-9-14Zm-9 14h18M32 27v15"/>'
        : '<rect class="rd-veh-wheel" x="27" y="5" width="10" height="16" rx="5"/><rect class="rd-veh-wheel" x="27" y="43" width="10" height="16" rx="5"/><path d="M32 18 21 34l11 13 11-13-11-16Z"/><rect class="rd-veh-seat" x="27" y="27" width="10" height="16" rx="5"/>';
  return `<div class="rd-veh${returning ? " is-returning" : ""}" style="--rd:${color}"><span class="rd-veh-tag"><b>${initials}</b><em>${escapeHtml(stateLabel)}</em></span><i class="rd-veh-signal"></i><svg class="rd-vehicle-art" viewBox="0 0 64 64" aria-hidden="true">${art}<path class="rd-veh-arrow" d="M32 1 25 10h14Z"/></svg></div>`;
}

/**
 * O ENTREGADOR ONDE ELE ESTA — nao onde a simulacao o imagina.
 *
 * O servidor so manda `position` quando ela e FRESCA (ele mede contra o
 * proprio relogio); com ela, o veiculo simulado daquela pessoa sai da tela e
 * este marcador entra. Duas motos suas no mapa, uma no tempo prometido e outra
 * no ponto real, seriam duas historias sobre a mesma pessoa.
 *
 * Sem seta: uma posicao isolada nao informa rumo. No Mapbox, duas amostras
 * recentes e proximas permitem orientar a silhueta durante a transicao GPS;
 * sem essa evidencia ela continua neutra. O anel "ao vivo" distingue este
 * marcador do veiculo estimado, sem transformar a estimativa em dado real.
 */
export function courierLiveMarkerHtml(
  vehicle: string,
  color: string,
  courierName: string,
  liveLabel: string,
): string {
  return vehicleMarkerHtml(vehicle, color, courierName, false, liveLabel)
    .replace('class="rd-veh"', 'class="rd-veh is-live"')
    .replace('<path class="rd-veh-arrow" d="M32 1 25 10h14Z"/>', "");
}

/**
 * O PINO DO DESTINO ENSAIADO — vazado, para nao passar por entrega.
 *
 * NENHUM TEXTO ENTRA AQUI, e isso e deliberado. O rotulo de um destino
 * ensaiado e o endereco que o operador digitou e o geocodificador devolveu:
 * texto de fora, montado como HTML. O painel ja mostra o endereco inteiro em
 * texto; o mapa so precisa da marca. Sem interpolacao nao ha o que escapar.
 *
 * A cor entra por PARAMETRO: o teto de literais hexadecimais deste diretorio
 * esta inteiramente gasto pelos fallbacks do topo deste arquivo, e um hex novo
 * aqui reprovaria a catraca de adocao de token.
 */
export function simTargetMarkerHtml(color: string): string {
  return `<div class="rd-pin rd-pin-sim" style="--rd:${color}" aria-hidden="true"></div>`;
}

export function originMarkerHtml(): string {
  return '<div class="rd-pin rd-pin-origin" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 10.5 12 4l8 6.5v8.25A1.25 1.25 0 0 1 18.75 20H5.25A1.25 1.25 0 0 1 4 18.75Z"/><path d="M9.5 20v-5.5h5V20"/></svg></div>';
}

/**
 * `waitingLong` e o MESMO sinal que `data-waiting="long"` na linha da lista
 * (idade de `placedAt` acima de `PENDING_LONG_WAIT_MINUTES`): o pino e a
 * linha respiram pelo mesmo motivo, no mesmo tom. Opcional para o Leaflet
 * continuar montando o pino de sempre.
 */
export function deliveryPinHtml(
  color: string,
  label: string,
  waitingLong = false,
): string {
  const waiting = waitingLong ? ' data-waiting="long"' : "";
  return `<div class="rd-pin rd-pin-drop" style="--rd:${color}"${waiting}>${label}</div>`;
}

// ---- geometria (frontend) ----
const toRad = (d: number) => (d * Math.PI) / 180;
export function haversine(a: [number, number], b: [number, number]): number {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function cumulative(pts: [number, number][]): {
  cum: number[];
  total: number;
} {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + haversine(pts[i - 1], pts[i]));
  return { cum, total: cum[cum.length - 1] || 0 };
}
export function bearing(a: [number, number], b: [number, number]): number {
  const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
  const x =
    Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
    Math.sin(toRad(a[0])) *
      Math.cos(toRad(b[0])) *
      Math.cos(toRad(b[1] - a[1]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
/**
 * Rumo CONTINUO para a rotacao do veiculo. `bearing()` devolve 0-360; escrito
 * assim no `--bearing`, a virada de 359 para 1 grau faria a transicao de
 * `transform` da folha girar 358 graus ao contrario. Devolve o angulo mais
 * proximo do anterior (pode passar de 360 ou ficar negativo — `rotate()` nao
 * se importa). Sem anterior (NaN, primeira escrita) devolve o rumo cru.
 */
export function unwrapBearing(previous: number, next: number): number {
  if (!Number.isFinite(previous)) return next;
  const delta = ((((next - previous) % 360) + 540) % 360) - 180;
  return previous + delta;
}

export function pointAt(
  pts: [number, number][],
  cum: number[],
  target: number,
): { pos: [number, number]; brg: number; idx: number } {
  if (target <= 0)
    return {
      pos: pts[0],
      brg: pts.length > 1 ? bearing(pts[0], pts[1]) : 0,
      idx: 0,
    };
  const total = cum[cum.length - 1];
  if (target >= total) {
    const n = pts.length;
    return {
      pos: pts[n - 1],
      brg: n > 1 ? bearing(pts[n - 2], pts[n - 1]) : 0,
      idx: n - 1,
    };
  }
  let low = 1;
  let high = cum.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (cum[mid] < target) low = mid + 1;
    else high = mid;
  }
  const i = low;
  const t = (target - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  const pos: [number, number] = [
    pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
    pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
  ];
  return { pos, brg: bearing(pts[i - 1], pts[i]), idx: i - 1 };
}

/**
 * O teto de pontos da linha ENCADEADA da corrida. Cada perna ja entra cortada
 * em 350 (`capRoutePoints`); a corrida junta pernas, e sem teto proprio uma
 * rota de cinco paradas viraria uma linha de milhares de vertices para o
 * desenhista re-tesselar a cada escrita. Dois cheios de perna e o bastante
 * para o traco continuar identico ao olho.
 */
export const RUN_LINE_MAX_POINTS = 700;

/*
 * DETALHE PROGRESSIVO (26/09/2026): Douglas-Peucker no lugar de "um vertice a
 * cada N".
 *
 * O QUE ESTAVA ERRADO. `capRoutePoints` cortava a rota pegando um vertice a
 * cada N, cego para a forma: numa avenida reta ele guardava dezenas de pontos
 * colineares e num retorno apertado jogava fora exatamente a curva — a linha
 * atravessava o quarteirao onde a moto contornou. E o corte era o mesmo em
 * qualquer zoom: a 350 pontos por perna, uma tela com dez corridas mandava
 * milhares de vertices para o desenhista tesselar, a maioria abaixo de um
 * pixel.
 *
 * O QUE ISTO FAZ. Cada vertice ganha uma IMPORTANCIA em metros
 * (`routeVertexImportance`): a distancia perpendicular com que o
 * Douglas-Peucker o removeria. Extremos e ANCORAS (as emendas entre pernas
 * da corrida — as paradas) valem infinito: a linha desenhada passa SEMPRE
 * pela loja e por cada casa, em qualquer nivel. Com a importancia em mao:
 *
 *  - `simplifyRoutePath` guarda quem passa da tolerancia do nivel de zoom
 *    (`routeToleranceMeters`: meio pixel no zoom mais fino do nivel) e, se
 *    ainda sobrar demais, os mais importantes ate o teto;
 *  - `capRoutePoints` e o corte por teto sozinho (tolerancia zero): a mesma
 *    quantidade de antes, mas guardando as curvas em vez de amostrar as
 *    posicoes. Continua sendo o que o preview do planner e o ensaio usam.
 *
 * O QUE ISTO NAO TOCA: distancia cobrada, remuneracao, ETA. A simplificacao e
 * do DESENHO; `cumulative`/`pointAt` da moto recebem a perna em detalhe cheio
 * (so o teto), e dinheiro nunca passou por aqui.
 */

/** Projecao local (metros) para o Douglas-Peucker: equiretangular no centro. */
function localMeters(points: readonly [number, number][]): Float64Array {
  const xy = new Float64Array(points.length * 2);
  const lat0 = points[0]?.[0] ?? 0;
  const lng0 = points[0]?.[1] ?? 0;
  const kx = 111_320 * Math.cos(toRad(lat0));
  const ky = 110_574;
  for (let i = 0; i < points.length; i += 1) {
    xy[i * 2] = (points[i][1] - lng0) * kx;
    xy[i * 2 + 1] = (points[i][0] - lat0) * ky;
  }
  return xy;
}

/**
 * A importancia Douglas-Peucker de cada vertice, em metros. Extremos e
 * `anchors` = Infinity. Iterativa (pilha), nunca recursiva: uma perna de OSRM
 * pode ter milhares de pontos. A importancia de um filho nunca passa a do
 * pai que o expos — assim "guardar quem passa de X" e exatamente o resultado
 * do Douglas-Peucker com tolerancia X, e os niveis ficam aninhados.
 */
export function routeVertexImportance(
  points: readonly [number, number][],
  anchors: Iterable<number> = [],
): Float64Array {
  const n = points.length;
  const importance = new Float64Array(n);
  if (n === 0) return importance;
  importance[0] = Number.POSITIVE_INFINITY;
  importance[n - 1] = Number.POSITIVE_INFINITY;
  const bounds = new Set<number>([0, n - 1]);
  for (const anchor of anchors) {
    if (Number.isInteger(anchor) && anchor > 0 && anchor < n - 1) {
      importance[anchor] = Number.POSITIVE_INFINITY;
      bounds.add(anchor);
    }
  }
  if (n < 3) return importance;
  const xy = localMeters(points);
  const sorted = [...bounds].sort((a, b) => a - b);
  const stack: Array<[number, number, number]> = [];
  for (let i = 0; i + 1 < sorted.length; i += 1) {
    if (sorted[i + 1] - sorted[i] >= 2)
      stack.push([sorted[i], sorted[i + 1], Number.POSITIVE_INFINITY]);
  }
  while (stack.length > 0) {
    const [from, to, ceiling] = stack.pop() as [number, number, number];
    const ax = xy[from * 2];
    const ay = xy[from * 2 + 1];
    const bx = xy[to * 2];
    const by = xy[to * 2 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    let farthest = -1;
    let farthestDistance = -1;
    for (let k = from + 1; k < to; k += 1) {
      const px = xy[k * 2] - ax;
      const py = xy[k * 2 + 1] - ay;
      let distance: number;
      if (length2 === 0) {
        distance = Math.hypot(px, py);
      } else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
        distance = Math.hypot(px - t * dx, py - t * dy);
      }
      if (distance > farthestDistance) {
        farthestDistance = distance;
        farthest = k;
      }
    }
    if (farthest < 0) continue;
    const value = Math.min(farthestDistance, ceiling);
    importance[farthest] = value;
    if (farthest - from >= 2) stack.push([from, farthest, value]);
    if (to - farthest >= 2) stack.push([farthest, to, value]);
  }
  return importance;
}

/** Os indices que sobrevivem: acima da tolerancia, e no maximo `maxPoints`. */
function surviving(
  importance: Float64Array,
  toleranceMeters: number,
  maxPoints: number,
): number[] {
  const kept: number[] = [];
  for (let i = 0; i < importance.length; i += 1) {
    if (importance[i] >= toleranceMeters) kept.push(i);
  }
  if (kept.length <= maxPoints) return kept;
  /*
   * OS EXTREMOS FICAM ANTES DE QUALQUER CORTE (26/09/2026).
   *
   * Ate aqui o corte ordenava por importancia e fatiava: os infinitos
   * (extremos e ancoras) vinham primeiro, ordenados por indice, e o `slice`
   * cortava a partir do teto. Quando so ancoras + extremos ja passavam do
   * teto, quem saia era o de MAIOR indice entre os infinitos — o ULTIMO
   * VERTICE da linha. A rota desenhada terminava numa parada do meio, nao na
   * casa (ou na loja, na volta). Agora o primeiro e o ultimo vertice sao
   * reservados fora da fila e o resto disputa as vagas que sobram.
   */
  const last = importance.length - 1;
  const ends = last > 0 ? [0, last] : [0];
  const seats = Math.max(0, Math.max(2, maxPoints) - ends.length);
  const ranked = kept
    .filter((index) => index !== 0 && index !== last)
    .sort((a, b) => importance[b] - importance[a] || a - b)
    .slice(0, seats);
  return [...ends, ...ranked].sort((a, b) => a - b);
}

export interface SimplifyRouteOptions {
  /** Vertices abaixo disto (metros) saem. 0 = so o teto. */
  toleranceMeters: number;
  maxPoints: number;
  /** Indices que ficam SEMPRE (as emendas entre pernas: as paradas). */
  anchors?: Iterable<number>;
}

export function simplifyRoutePath(
  points: [number, number][],
  options: SimplifyRouteOptions,
): [number, number][] {
  const max = Math.max(2, options.maxPoints);
  const tolerance = Math.max(0, options.toleranceMeters);
  if (points.length <= 2) return points;
  if (tolerance === 0 && points.length <= max) return points;
  const importance = routeVertexImportance(points, options.anchors ?? []);
  const kept = surviving(importance, tolerance, max);
  if (kept.length === points.length) return points;
  return kept.map((index) => points[index]);
}

/**
 * Corte por TETO (tolerancia zero). Linhas dentro do teto voltam intactas —
 * e por isso a checagem vem antes de qualquer conta: e o caminho quente do
 * preview e do ensaio, quase sempre curtos.
 */
export function capRoutePoints(
  points: [number, number][],
  max = 350,
): [number, number][] {
  if (points.length <= max) return points;
  const importance = routeVertexImportance(points);
  return surviving(importance, 0, Math.max(2, max)).map(
    (index) => points[index],
  );
}

/**
 * NIVEIS DE DETALHE POR ZOOM. O nivel e o zoom inteiro (piso), preso entre
 * 9 e 18: e a chave do cache, e e por isso que e discreto — um `setData` por
 * troca de nivel, nunca por quadro de zoom. `ROUTE_DETAIL_FULL` e o nivel da
 * rota SELECIONADA e da perna que a moto anda: sem tolerancia, so o teto.
 */
export const ROUTE_DETAIL_FULL = -1;
export const ROUTE_DETAIL_MIN_LEVEL = 9;
export const ROUTE_DETAIL_MAX_LEVEL = 18;

export function routeDetailLevel(zoom: number): number {
  if (!Number.isFinite(zoom)) return ROUTE_DETAIL_MIN_LEVEL;
  return Math.min(
    ROUTE_DETAIL_MAX_LEVEL,
    Math.max(ROUTE_DETAIL_MIN_LEVEL, Math.floor(zoom)),
  );
}

/**
 * Meio pixel no zoom mais FINO do nivel (`level + 1`), na latitude dada.
 * 156543,03 m/px no zoom 0 no equador (Web Mercator). No nivel 13 em Sao
 * Paulo da ~4,4 m; no 11, ~17,5 m; no 18, ~14 cm — abaixo disso e o teto que
 * manda. `ROUTE_DETAIL_FULL` devolve 0.
 */
export function routeToleranceMeters(level: number, lat: number): number {
  if (level === ROUTE_DETAIL_FULL) return 0;
  const metersPerPixel =
    (156_543.03 * Math.cos(toRad(Math.max(-85, Math.min(85, lat))))) /
    2 ** (level + 1);
  return metersPerPixel / 2;
}

/**
 * Cache limitado por chave de texto (assinatura da geometria + nivel). Quando
 * enche, o mais antigo sai — a tela toca dois ou tres niveis por corrida.
 * Cada motor prende o seu e o esvazia junto com o mapa.
 */
export interface RouteGeometryCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): T;
  clear(): void;
  readonly size: number;
}

export function createRouteGeometryCache<T>(limit = 64): RouteGeometryCache<T> {
  const entries = new Map<string, T>();
  return {
    get(key) {
      const value = entries.get(key);
      if (value !== undefined) {
        // Reinsere para virar o mais recente (Map preserva ordem de insercao).
        entries.delete(key);
        entries.set(key, value);
      }
      return value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > limit) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      return value;
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}

// A API/React Query publica geometrias imutaveis. Reutilizar a mesma referencia
// evita passar por todos os pontos a cada mudanca de filtro/selecao/tema.
const geometrySignatures = new WeakMap<
  NonNullable<DeliveryDto["routeGeometry"]>,
  string
>();

/*
 * A ASSINATURA DA GEOMETRIA E UM HASH EXATO, NAO UMA STRING DOS VERTICES
 * (26/09/2026).
 *
 * O QUE ESTAVA CARO. Ate aqui a assinatura era `lng,lat;lng,lat;...`: cada
 * vertice virava texto. O `WeakMap` acima poupa isso enquanto a referencia
 * do array e a mesma (troca de filtro, selecao, tema), mas um instantaneo
 * NOVO — um refetch em que a geometria de fato mudou, ou a primeira carga —
 * traz arrays novos, e o benchmark (`scripts/bench-delivery-geo-sim.mjs`)
 * mediu essa serializacao em ~60% do `planRuns` frio: 23,6 de 41,0 ms no
 * pico (250 paradas) e 95,2 de 144 ms no estresse (1000).
 *
 * O QUE ISTO FAZ. Le os 64 bits IEEE-754 de CADA coordenada de CADA vertice
 * (via `Float64Array` -> `Uint32Array`, sem alocar nem formatar) e os dobra
 * em duas trilhas de 32 bits independentes — uma no estilo xxHash32
 * (soma, rotacao, multiplicacao) e outra no estilo FNV-1a (xor,
 * multiplicacao) — cada uma com a avalanche final do xxHash32. O total de
 * vertices entra como semente das duas. O resultado sao 64 bits em hex mais
 * a contagem de vertices em texto: `"<16 hex>:<n>"`.
 *
 * O QUE CONTINUA VALENDO. NAO ha amostragem: qualquer bit de qualquer
 * coordenada, um vertice a mais ou a menos, ou dois vertices trocados de
 * lugar mudam o hash — a moto nunca fica andando num traco velho porque a
 * mudanca caiu fora da amostra. Conteudo igual em arrays diferentes da a
 * MESMA assinatura, e `+ 0` normaliza o zero negativo (`-0` e `0` ja eram
 * iguais na string de antes). A unica coisa nova e a colisao: duas
 * geometrias DIFERENTES com o mesmo hash de 64 bits. Para as poucas milhares
 * de pernas que uma tela ve ao longo do dia isso e da ordem de n^2 / 2^65
 * (~10^-13) e e tratado como desprezivel; vazio continua sendo `""`, para
 * que "sem geometria" nunca colida com geometria nenhuma.
 */
const coordinateBits = new Float64Array(1);
const coordinateWords = new Uint32Array(coordinateBits.buffer);
const XX_PRIME_1 = 0x9e3779b1;
const XX_PRIME_2 = 0x85ebca77;
const XX_PRIME_3 = 0xc2b2ae3d;
const FNV_PRIME = 0x01000193;
const FNV_OFFSET = 0x811c9dc5;

/** Uma rodada do xxHash32 sobre uma palavra de 32 bits. */
function mixXx(acc: number, word: number): number {
  const sum = (acc + Math.imul(word, XX_PRIME_2)) | 0;
  return Math.imul((sum << 13) | (sum >>> 19), XX_PRIME_1);
}
/** Avalanche final do xxHash32: espalha cada bit de entrada pela palavra. */
function avalanche(hash: number): number {
  let h = hash;
  h ^= h >>> 15;
  h = Math.imul(h, XX_PRIME_2);
  h ^= h >>> 13;
  h = Math.imul(h, XX_PRIME_3);
  h ^= h >>> 16;
  return h >>> 0;
}
const hex32 = (word: number) => word.toString(16).padStart(8, "0");

function hashGeometry(geometry: readonly [number, number][]): string {
  const n = geometry.length;
  let xx = mixXx(XX_PRIME_1 + n, n);
  let fnv = Math.imul(FNV_OFFSET ^ n, FNV_PRIME);
  for (let i = 0; i < n; i += 1) {
    const point = geometry[i];
    // `+ 0` leva -0 a +0 sem tocar em nenhum outro valor.
    coordinateBits[0] = point[0] + 0;
    const lo0 = coordinateWords[0];
    const hi0 = coordinateWords[1];
    coordinateBits[0] = point[1] + 0;
    const lo1 = coordinateWords[0];
    const hi1 = coordinateWords[1];
    xx = mixXx(mixXx(mixXx(mixXx(xx, lo0), hi0), lo1), hi1);
    fnv = Math.imul(fnv ^ lo0, FNV_PRIME);
    fnv = Math.imul(fnv ^ hi0, FNV_PRIME);
    fnv = Math.imul(fnv ^ lo1, FNV_PRIME);
    fnv = Math.imul(fnv ^ hi1, FNV_PRIME);
  }
  return `${hex32(avalanche(xx))}${hex32(avalanche(fnv))}:${n}`;
}

function geometrySignature(
  geometry: [number, number][] | null | undefined,
): string {
  if (!geometry || geometry.length === 0) return "";
  const cached = geometrySignatures.get(geometry);
  if (cached !== undefined) return cached;
  const signature = hashGeometry(geometry);
  geometrySignatures.set(geometry, signature);
  return signature;
}
/**
 * AS DUAS LINHAS DA ENTREGA NUMA ASSINATURA SO.
 *
 * Desde que `routeGeometry` virou a PERNA, a volta passou a morar em
 * `returnGeometry`, que e uma coluna a parte. Assinar so a ida deixava o
 * reconcile cego para a volta: a ultima parada recebia a linha de casa e
 * continuava casando com a assinatura anterior, entao o React reusava o
 * movimento da ida — moto andando pelo caminho errado, sem nada na tela
 * dizendo que algo mudou. As duas entram, separadas por `~` para que
 * "ida vazia + volta X" nunca colida com "ida X + volta vazia".
 */
export function routeGeometrySignature(delivery: DeliveryDto): string {
  return `${geometrySignature(delivery.routeGeometry)}~${geometrySignature(
    delivery.returnGeometry,
  )}`;
}

/**
 * A CORRIDA: UMA MOTO, UMA LINHA.
 *
 * O QUE ESTAVA ERRADO, no print que o dono mandou: duas entregas do MESMO
 * entregador desenhavam duas rotas azuis saindo da loja e duas motos partindo
 * juntas. O mapa lia cada entrega como se fosse uma viagem inteira porque o
 * servidor mandava `routeGeometry` como "loja -> casa" para cada uma, e
 * `movementStart` fazia todas partirem de `dispatchedAt`. Duas motos na tela
 * para uma pessoa so e uma mentira sobre quem esta na rua.
 *
 * AGORA cada parada carrega a PERNA (parada anterior -> esta parada; a
 * primeira sai da loja) e este modulo as junta de volta na corrida que elas
 * sempre foram:
 *
 *   - as pernas viram UM caminho continuo (`run.path`): loja -> p1 -> p2, e
 *     -> loja quando a volta esta no ar;
 *   - a parada k>1 so comeca a andar quando a parada ANTERIOR foi CONCLUIDA
 *     de fato (`stop.startsAt`: o `deliveredAt`/`courierReportedDeliveredAt`
 *     que o servidor aceitou). Ate 26/09/2026 ela partia em `saida da loja +
 *     soma das pernas anteriores` — o PLANO —, e o relato do dono foi
 *     exatamente esse: o motoboy tocava "Entreguei" em A e a moto nao seguia
 *     para B; ficava parada em A ate o horario planejado (ou adiantada, se A
 *     atrasou). A soma planejada continua em `stop.offsetSec` so como
 *     fallback para a linha antiga sem carimbo de conclusao;
 *   - e SO UMA parada por corrida carrega a moto (`stop.lead`) — a primeira
 *     que ainda nao foi entregue. Escalonar a partida sem isto conserta o
 *     traco e deixa a moto da parada 2 esperando parada em p1 enquanto a da
 *     parada 1 anda: duas motos de novo, so que em lugares diferentes.
 *
 * O QUE A CORRIDA E: as entregas do mesmo entregador que estao NA RUA agora.
 * Sem entregador, a entrega e uma corrida de uma parada so — nao ha com quem
 * encadear, e inventar um companheiro seria pior que nao encadear.
 */
export interface RunStop {
  deliveryId: string;
  /** 1 = a parada que sai da loja. */
  index: number;
  /**
   * E ESTA a parada que carrega a moto? So ela. E a primeira ainda nao
   * baixada — status e dado do servidor, nao palpite do relogio. Baixadas
   * todas, a moto fica com a ultima, que e quem volta.
   */
  lead: boolean;
  /** Ultima parada da corrida: so ela pode ter volta. */
  last: boolean;
  /** Quando a MOTO saiu da loja (o `dispatchedAt` mais antigo da corrida). */
  departedAt: string | null;
  /**
   * QUANDO ESTA PERNA COMECA, PELO FATO: a saida da loja na primeira parada;
   * nas seguintes, o instante aceito pelo servidor em que a parada ANTERIOR
   * foi concluida (o mais cedo entre `deliveredAt` e
   * `courierReportedDeliveredAt`). `null` = a anterior ainda nao concluiu
   * (esta parada nao e a da vez) ou a linha e antiga e nao tem carimbo.
   *
   * E este carimbo, e nao o plano, que ancora o relogio da moto: chegada
   * antecipada, espera na porta e atraso real reancoram o restante da
   * corrida sem reescrever a promessa original ao cliente.
   */
  startsAt: string | null;
  /**
   * Segundos PLANEJADOS da saida da loja ate esta perna comecar (soma das
   * pernas anteriores). `null` = nao sei. E fallback: so decide o relogio da
   * moto quando `startsAt` nao existe.
   */
  offsetSec: number | null;
  /** Duracao da PERNA, nunca cumulativa. `null` = nao sei. */
  legDurationSec: number | null;
  /** A perna em [lng, lat] — a mesma convencao que o servidor manda. */
  leg: [number, number][];
  /**
   * A perna e um risco reto que ESTA TELA desenhou por falta de geometria,
   * e nao a rua que alguem mediu. Ela sai da parada ANTERIOR da corrida
   * (ou da loja, na primeira) — partir sempre da loja desenhava um raio
   * atravessando o bairro para uma moto que estava na esquina.
   */
  legStraight: boolean;
  /**
   * A volta em [lng, lat]. `null` = nao ha volta desenhavel. So a ultima
   * parada a carrega, e SO quando a corrida INTEIRA concluiu (status de todas
   * as paradas): uma volta pendurada na ultima parada por `routeSeq`
   * enquanto outra parada ainda esta na rua e uma moto voltando de mentira.
   * Desenhavel nao e andavel: a moto da volta ainda exige `runCompletedAt`.
   */
  returnLeg: [number, number][] | null;
  /**
   * QUANDO A CORRIDA TERMINOU, PELO FATO (26/09/2026): o MAIOR
   * `completionStamp` entre as paradas, e so quando TODAS concluiram
   * (DELIVERED/CANCELLED). `null` = alguem ainda esta na rua, ou alguma
   * parada concluida nao tem carimbo legivel — e ai a volta nao tem relogio.
   *
   * O motoboy nao obedece ao `routeSeq`: ele pode baixar p2 as 12:20 e ainda
   * ir a p1, que baixa as 12:35. A volta comeca as 12:35, e nao no carimbo
   * de quem por acaso e a ultima da lista.
   */
  runCompletedAt: string | null;
  /** A parada anterior da mesma corrida; `null` quando a anterior e a loja. */
  previous: { lat: number; lng: number } | null;
}
export interface DeliveryRun {
  /** `courierId`, ou `solo:<id>` quando nao ha entregador. */
  id: string;
  courierId: string | null;
  departedAt: string | null;
  /** O mesmo `runCompletedAt` de cada `RunStop`: a corrida inteira concluida. */
  runCompletedAt: string | null;
  stops: RunStop[];
  /** loja -> p1 -> p2 (-> loja quando a volta esta no ar), em [lng, lat]. */
  path: [number, number][];
  /**
   * AS EMENDAS: o indice em `path` onde cada perna termina (a casa de cada
   * parada, e a loja no fim da volta). Sao as ancoras da simplificacao
   * (`simplifyRoutePath`): em qualquer nivel de detalhe a linha desenhada
   * passa por cada parada — podar o desenho nunca tira a parada A de onde a
   * perna B nasce.
   */
  junctions: number[];
  /** Muda quando muda qualquer coisa que desenha ou move esta corrida. */
  signature: string;
}
export interface RunPlan {
  runs: DeliveryRun[];
  byDelivery: ReadonlyMap<string, { run: DeliveryRun; stop: RunStop }>;
}

/** O mesmo portao nos dois motores: esta entrega esta NA RUA agora? */
function onTheRoad(delivery: DeliveryDto): boolean {
  return (
    delivery.status === "DISPATCHED" ||
    (delivery.status === "DELIVERED" && !delivery.returnedAt)
  );
}

/** ISO para milissegundos; `NaN` para ausente e para o que nao da para ler. */
function stampMs(iso: string | null | undefined): number {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/**
 * A CHAVE DA CORRIDA: UM DESPACHO, NAO UM ENTREGADOR.
 *
 * O servidor embarca de uma vez todas as paradas prontas daquele entregador e
 * carimba o MESMO `dispatchedAt` em todas — e conta o `etaMinutes` cumulativo
 * a partir dali. Se a mesma pessoa receber um pedido novo meia hora depois,
 * aquilo e outra ida, que o servidor tambem encadeia da LOJA. Agrupar so por
 * entregador juntaria as duas numa linha so e faria a parada nova partir do
 * relogio da ida anterior.
 *
 * Sem entregador nao ha com quem encadear, e inventar um companheiro seria
 * pior que nao encadear: a entrega vira uma corrida de uma parada so.
 */
export function runKeyOf(delivery: DeliveryDto): string {
  return delivery.courierId
    ? `${delivery.courierId}@${delivery.dispatchedAt ?? ""}`
    : `solo:${delivery.id}`;
}

/** A ordem em que a moto passa: `routeSeq` manda; sem ela, quem saiu antes. */
export function compareRunStops(a: DeliveryDto, b: DeliveryDto): number {
  const seqA = a.routeSeq ?? Number.MAX_SAFE_INTEGER;
  const seqB = b.routeSeq ?? Number.MAX_SAFE_INTEGER;
  if (seqA !== seqB) return seqA - seqB;
  const outA = stampMs(a.dispatchedAt);
  const outB = stampMs(b.dispatchedAt);
  const msA = Number.isFinite(outA) ? outA : Number.MAX_SAFE_INTEGER;
  const msB = Number.isFinite(outB) ? outB : Number.MAX_SAFE_INTEGER;
  if (msA !== msB) return msA - msB;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * AS PARADAS DE CADA CORRIDA, JA NA ORDEM DA RUA — e o unico lugar da base
 * que decide o que e uma corrida.
 *
 * Esta funcao NASCEU DE DENTRO de `planRuns`: era ali, inline, que o agrupar
 * e o ordenar viviam. Quando a doca precisou da mesma resposta (o mapa ja
 * desenhava UMA moto por corrida; a lista lateral ainda desenhava uma linha
 * por entrega), a saida barata seria reescrever o agrupamento la. Duas
 * definicoes de corrida na mesma base e o mesmo defeito por outro caminho —
 * o print do dono com duas motos onde havia uma nasceu exatamente disso — e
 * por isso `planRuns` passou a CHAMAR daqui em vez de repetir.
 *
 * O portao e `onTheRoad`: corrida e o que esta na rua AGORA. Quem ja voltou
 * (`returnedAt`) nao entra, e por isso a faixa "Entregues hoje" — que mostra
 * o dia inteiro, retornadas inclusive — continua sendo uma lista de linhas
 * soltas, sem corrida nenhuma para montar.
 */
export function groupRuns(
  deliveries: readonly DeliveryDto[],
): Map<string, DeliveryDto[]> {
  const buckets = new Map<string, DeliveryDto[]>();
  for (const delivery of deliveries) {
    if (!onTheRoad(delivery)) continue;
    const key = runKeyOf(delivery);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(delivery);
    else buckets.set(key, [delivery]);
  }
  for (const bucket of buckets.values()) bucket.sort(compareRunStops);
  return buckets;
}

/**
 * QUAL PARADA A MOTO ESTA FAZENDO AGORA: a primeira ainda nao baixada —
 * status e dado do servidor, nao palpite do relogio. Baixadas todas, ela esta
 * com a ultima, que e quem volta.
 *
 * Existe como funcao propria porque a doca precisava da MESMA resposta que o
 * mapa: sem ela a lista inventaria uma segunda regra para "a parada da vez",
 * e ai o cartao marcado e a moto desenhada apontariam para casas diferentes.
 */
export function leadIndexOf(bucket: readonly DeliveryDto[]): number {
  const lead = bucket.findIndex((delivery) => delivery.status !== "DELIVERED");
  return lead < 0 ? bucket.length - 1 : lead;
}

/** O posto de UMA parada dentro da corrida dela. */
export interface RunStopIndex {
  /** A chave de `runKeyOf` — duas paradas com a mesma chave sao uma ida so. */
  runKey: string;
  /** 1 = a parada que sai da loja. */
  index: number;
  /** O tamanho da corrida INTEIRA, nunca o pedaco que coube numa faixa. */
  total: number;
  /** E esta a parada que carrega a moto? So uma por corrida (`leadIndexOf`). */
  lead: boolean;
}

/**
 * O POSTO DE CADA PARADA, por id de entrega.
 *
 * E o que a doca consome: ela nao tem origem nem geometria para montar
 * `planRuns` (chamar com `origin: null` produziria pernas vazias e um
 * `run.path` que ninguem ia desenhar), e nao precisa — o que a lista pergunta
 * e "de quem e esta parada, qual o numero dela e quantas sao". Mesma chave,
 * mesma ordem, mesma parada da vez que o mapa usa.
 */
export function indexRunStops(
  deliveries: readonly DeliveryDto[],
): Map<string, RunStopIndex> {
  const posts = new Map<string, RunStopIndex>();
  for (const [runKey, bucket] of groupRuns(deliveries)) {
    const lead = leadIndexOf(bucket);
    bucket.forEach((delivery, i) => {
      posts.set(delivery.id, {
        runKey,
        index: i + 1,
        total: bucket.length,
        lead: i === lead,
      });
    });
  }
  return posts;
}

/**
 * A DURACAO DA PERNA, e nunca o tempo acumulado.
 *
 * `routeDurationSec` e a medicao da propria perna e manda. Sem ela sobra o
 * `etaMinutes`, que e CUMULATIVO desde a loja: a perna e a DIFERENCA para a
 * parada anterior — usar o cumulativo cru daria a segunda parada um percurso
 * do tamanho da corrida inteira. Nao sabendo nenhum dos dois, devolve `null`:
 * "nao sei quanto dura" e resposta, quinze minutos de chute nao e.
 */
function legDurationSec(
  delivery: DeliveryDto,
  previousEtaMinutes: number | null,
  first: boolean,
): number | null {
  const measured = delivery.routeDurationSec;
  if (measured != null && Number.isFinite(measured) && measured > 0)
    return measured;
  const eta = delivery.etaMinutes;
  if (eta == null || !Number.isFinite(eta)) return null;
  if (first) return eta > 0 ? eta * 60 : null;
  if (previousEtaMinutes == null) return null;
  const delta = eta - previousEtaMinutes;
  return delta > 0 ? delta * 60 : null;
}

/**
 * Junta a perna ao caminho sem repetir o ponto de emenda.
 *
 * O VERTICE ENTRA POR REFERENCIA, nao copiado (26/09/2026). Copiar cada par
 * (`[point[0], point[1]]`) era uma alocacao por vertice — 270 mil no perfil
 * de estresse do benchmark, metade do `planRuns` que sobrava depois de a
 * assinatura virar hash. Os valores sao os mesmos; o que muda e so o
 * apelido: `run.path[i]` passa a SER o par que veio em `routeGeometry`, como
 * `stop.leg` ja era. Ninguem escreve nesses pares — os dois motores mapeiam
 * `run.path` para arrays novos em [lat, lng] antes de desenhar, e a API/React
 * Query publica a geometria como imutavel.
 */
function appendLeg(
  path: [number, number][],
  leg: readonly [number, number][],
): void {
  for (const point of leg) {
    const tail = path[path.length - 1];
    if (tail && tail[0] === point[0] && tail[1] === point[1]) continue;
    path.push(point);
  }
}

const usableGeometry = (
  geometry: [number, number][] | null | undefined,
): [number, number][] | null =>
  Array.isArray(geometry) && geometry.length >= 2 ? geometry : null;

/**
 * A entrega SOZINHA, sem plano de corrida: uma corrida de uma parada so, que
 * sai da loja no proprio `dispatchedAt`. E o que sobra para quem chama
 * `movementStart` fora dos motores de mapa — e e exatamente o caso em que
 * nao ha nada para encadear.
 */
function soloStop(delivery: DeliveryDto): RunStop {
  // Sozinha, a parada e a corrida: ela conclui quando ela conclui.
  return {
    deliveryId: delivery.id,
    index: 1,
    lead: true,
    last: true,
    departedAt: delivery.dispatchedAt,
    startsAt: delivery.dispatchedAt,
    offsetSec: 0,
    legDurationSec: legDurationSec(delivery, null, true),
    leg: usableGeometry(delivery.routeGeometry) ?? [],
    legStraight: false,
    returnLeg: concluded(delivery)
      ? usableGeometry(delivery.returnGeometry)
      : null,
    runCompletedAt: completionStamp(delivery),
    previous: null,
  };
}

/** A parada saiu da rua: entregue ou cancelada. Status do servidor, nao relogio. */
function concluded(delivery: DeliveryDto): boolean {
  return delivery.status === "DELIVERED" || delivery.status === "CANCELLED";
}

/**
 * O fim da corrida pelo FATO: o maior carimbo de conclusao entre as paradas,
 * so quando todas concluiram e todas tem carimbo legivel. Devolve a string
 * original do carimbo vencedor (nao renormaliza), para a assinatura e o
 * relogio da moto lerem exatamente o que o servidor mandou.
 */
function runCompletionStamp(bucket: readonly DeliveryDto[]): string | null {
  if (bucket.length === 0 || !bucket.every(concluded)) return null;
  let winner: string | null = null;
  let winnerMs = Number.NEGATIVE_INFINITY;
  for (const delivery of bucket) {
    const stamp = completionStamp(delivery);
    const ms = stampMs(stamp);
    if (!Number.isFinite(ms)) return null;
    if (ms > winnerMs) {
      winnerMs = ms;
      winner = stamp;
    }
  }
  return winner;
}

/**
 * Monta as corridas do instantaneo. `origin` e o ponto da loja: sem ele a
 * primeira perna sem geometria nao tem de onde sair, e ai ela fica vazia em
 * vez de nascer num lugar inventado.
 */
export function planRuns(
  deliveries: readonly DeliveryDto[],
  origin: { lat: number; lng: number } | null,
): RunPlan {
  // A chave, o filtro e a ordem vivem em `groupRuns` — a doca le a MESMA
  // definicao de corrida daqui, e nao uma copia dela.
  const buckets = groupRuns(deliveries);
  const runs: DeliveryRun[] = [];
  const byDelivery = new Map<string, { run: DeliveryRun; stop: RunStop }>();
  for (const [runId, bucket] of buckets) {
    let departedMs = Number.NaN;
    for (const delivery of bucket) {
      const ms = stampMs(delivery.dispatchedAt);
      if (
        Number.isFinite(ms) &&
        (!Number.isFinite(departedMs) || ms < departedMs)
      )
        departedMs = ms;
    }
    const departedAt = Number.isFinite(departedMs)
      ? new Date(departedMs).toISOString()
      : null;
    // A moto esta na primeira parada ainda nao baixada; baixadas todas, ela
    // esta com a ultima — que e quem tem a volta.
    const leadIndex = leadIndexOf(bucket);
    /*
     * A CORRIDA INTEIRA CONCLUIU? (26/09/2026) So entao a volta existe — no
     * traco e na moto. Ate aqui bastava a ULTIMA parada por `routeSeq` estar
     * entregue: o motoboy baixava p2 primeiro e ainda ia a p1, e o mapa ja
     * dizia "voltando" com a moto rumo a p1; quando p1 baixava, a volta
     * passava a contar do carimbo de p2, quinze minutos antes.
     */
    const allConcluded = bucket.every(concluded);
    const runCompletedAt = runCompletionStamp(bucket);

    const stops: RunStop[] = [];
    const path: [number, number][] = [];
    const junctions: number[] = [];
    let previous: { lat: number; lng: number } | null = null;
    let previousEtaMinutes: number | null = null;
    let offsetSec: number | null = 0;
    /*
     * O FATO QUE ABRE CADA PERNA. A primeira abre com a saida da loja; a
     * seguinte, com a conclusao aceita da anterior. Uma parada do meio ainda
     * na rua deixa `null` para as de depois: elas nao sao a da vez, e um
     * relogio inventado para elas seria a moto de ontem em outra roupa.
     */
    let startsAt: string | null = departedAt;
    for (let i = 0; i < bucket.length; i += 1) {
      const delivery = bucket[i];
      const last = i === bucket.length - 1;
      /*
       * O RISCO RETO DO SERVIDOR SAI SEMPRE DA LOJA — e na parada 2 isso e
       * um raio atravessando o bairro.
       *
       * Sem geometria de rua, o servidor manda dois pontos, loja -> casa, e
       * declara `routeSource: "straight"`. E ele esta sendo honesto: nao ha
       * rua medida ali. Mas o desenho e da CORRIDA, e a moto que chega na
       * segunda casa nao veio da loja, veio da primeira. Dois pontos com esse
       * selo, portanto, nao sao uma perna — sao um "nao sei", e quem redesenha
       * o "nao sei" daqui em diante e a corrida, partindo da parada ANTERIOR.
       * A rua medida (`mapbox`, `osrm`) passa intacta: ela e a perna.
       */
      const stored = usableGeometry(delivery.routeGeometry);
      const measured =
        stored && stored.length === 2 && delivery.routeSource === "straight"
          ? null
          : stored;
      const from = previous ?? origin;
      // O RISCO RETO SAI DA PARADA ANTERIOR. Partir da loja aqui desenhava,
      // para a segunda parada, um raio da loja ate a casa do cliente — por
      // cima do bairro inteiro e por um caminho que a moto nunca fez.
      const leg: [number, number][] =
        measured ??
        (from
          ? [
              [from.lng, from.lat],
              [delivery.lng, delivery.lat],
            ]
          : []);
      const legSec = legDurationSec(delivery, previousEtaMinutes, i === 0);
      // A volta so pertence a ultima parada, e so quando NINGUEM mais esta
      // na rua — `allConcluded`, nao "esta parada esta entregue".
      const returnLeg =
        last && allConcluded ? usableGeometry(delivery.returnGeometry) : null;
      const stop: RunStop = {
        deliveryId: delivery.id,
        index: i + 1,
        lead: i === leadIndex,
        last,
        departedAt,
        startsAt,
        offsetSec,
        legDurationSec: legSec,
        leg,
        legStraight: measured === null && leg.length === 2,
        returnLeg,
        runCompletedAt,
        previous,
      };
      stops.push(stop);
      appendLeg(path, leg);
      // A emenda desta perna: onde a proxima nasce. Fica de ancora do desenho.
      if (leg.length > 0 && path.length > 0) junctions.push(path.length - 1);
      // A VOLTA SO ENTRA NO TRACO QUANDO ELA ESTA NO AR: a corrida INTEIRA
      // concluida e ainda nao confirmada de volta (`returnLeg` ja e nulo fora
      // disso). Antes, desenhar o caminho de casa diria que a moto ja esta
      // voltando enquanto ela ainda entrega em alguma parada.
      if (returnLeg) {
        appendLeg(path, returnLeg);
        junctions.push(path.length - 1);
      }
      previous = { lat: delivery.lat, lng: delivery.lng };
      previousEtaMinutes = delivery.etaMinutes ?? previousEtaMinutes;
      offsetSec =
        offsetSec === null || legSec === null ? null : offsetSec + legSec;
      // A proxima perna abre no fato desta — ou nao abre, se esta ainda esta
      // na rua.
      startsAt = completionStamp(delivery);
    }
    const signature = [
      runId,
      departedAt ?? "",
      // O fim da corrida ancora a volta: mudou o carimbo, mudou a moto.
      runCompletedAt ?? "",
      ...stops.map((stop, i) =>
        [
          stop.deliveryId,
          stop.index,
          stop.lead ? "lead" : "",
          stop.last ? "last" : "",
          // O fato que abre a perna entra na assinatura: um snapshot em que
          // SO o carimbo de conclusao da anterior chegou tem de reconstruir a
          // moto, senao ela fica com o relogio do plano ate outra coisa mudar.
          stop.startsAt ?? "",
          stop.offsetSec ?? "",
          stop.legDurationSec ?? "",
          stop.legStraight ? "reta" : "",
          // A CASA ENTRA NA ASSINATURA (26/09/2026). A perna em risco reto e
          // desenhada a partir de `lat`/`lng` da parada, e nao de geometria
          // alguma: um endereco corrigido movia a casa sem mudar um unico
          // vertice assinado, e o traco (e a moto) ficavam na casa antiga.
          bucket[i].lat,
          bucket[i].lng,
          bucket[i].status,
          routeGeometrySignature(bucket[i]),
        ].join(","),
      ),
    ].join("|");
    const run: DeliveryRun = {
      id: runId,
      courierId: bucket[0].courierId,
      departedAt,
      runCompletedAt,
      stops,
      path,
      junctions,
      signature,
    };
    runs.push(run);
    for (const stop of stops) byDelivery.set(stop.deliveryId, { run, stop });
  }
  return { runs, byDelivery };
}

/**
 * O RELATO DO MOTOBOY PARA A MOTO.
 *
 * `haltAt` e a hora em que o percurso ACABOU DE VERDADE, dita pelo servidor a
 * partir do que a pessoa tocou no portal — nao pelo ETA. Enquanto so existia o
 * relogio prometido, o motoboy tocava "Cheguei" as 12:20 e "Entreguei" as
 * 12:26 e a moto continuava rastejando rumo ao pino ate as 12:31, ao lado de
 * um cartao que ja dizia "entregue": duas historias sobre a mesma moto na
 * mesma tela.
 *
 * Na IDA a moto para no MAIS CEDO entre `arrivedAt` ("Cheguei") e
 * `courierReportedDeliveredAt` ("Entreguei") — foi ali que ela parou de andar.
 * O motivo (`haltReason`) e o fato MAIS FORTE que se sabe: quem disse
 * "Entreguei" espera confirmacao do restaurante, quem so chegou, chegou.
 * Na VOLTA e `courierReportedReturnAt`.
 *
 * A animacao da VOLTA nasce da CONCLUSAO DA CORRIDA (`RunStop.runCompletedAt`:
 * o maior `completionStamp` entre as paradas, quando todas concluiram — o
 * `deliveredAt` que o toque do motoboy grava, ou a baixa preserva) — nunca
 * de `settledAt`. Desde 19/09/2026 "Entreguei" e a entrega; o dinheiro
 * continua na rua, mas a moto ja esta voltando, e e isso que o mapa desenha.
 */
export type MovementHalt = "arrived" | "reportedDelivered" | "reportedReturn";

/** A etiqueta do cracha da moto PARADA, por motivo. Os dois motores leem daqui. */
export const MOVEMENT_HALT_TAG_KEY: Record<MovementHalt, string> = {
  arrived: "delivery.map.tagArrived",
  reportedDelivered: "delivery.map.tagReportedDelivered",
  reportedReturn: "delivery.map.tagReportedReturn",
};

export interface Movement {
  returning: boolean;
  startedAt: string;
  durationSec: number;
  /**
   * Segundos da SAIDA DA LOJA ate esta perna comecar — 0 na primeira parada e
   * na volta. E por ele que a parada 2 nao parte junto com a 1.
   */
  offsetSec: number;
  /** ISO do carimbo que PAROU a moto; `null` = ela ainda esta a caminho. */
  haltAt: string | null;
  haltReason: MovementHalt | null;
}

/** O mais cedo dos dois carimbos (ignora o ausente e o impossivel de ler). */
function earliestStamp(a: string | null, b: string | null): string | null {
  const aMs = a ? Date.parse(a) : Number.NaN;
  const bMs = b ? Date.parse(b) : Number.NaN;
  if (!Number.isFinite(aMs)) return Number.isFinite(bMs) ? b : null;
  if (!Number.isFinite(bMs)) return a;
  return aMs <= bMs ? a : b;
}

/**
 * O INSTANTE EM QUE A PARADA FOI CONCLUIDA, aceito pelo servidor — ou `null`
 * enquanto ela ainda esta na rua.
 *
 * So uma parada `DELIVERED` conclui. O carimbo e o mais cedo entre
 * `deliveredAt` (a marca canonica; o toque do motoboy a grava com o relogio
 * da porta e a baixa a preserva) e `courierReportedDeliveredAt` (o relato,
 * que no empate com a baixa pode vir depois). Nunca `settledAt`: dinheiro na
 * gaveta nao e a moto saindo da porta, e amarrar a proxima perna a ele foi o
 * que deixava a moto parada em A ate o operador clicar.
 */
export function completionStamp(delivery: DeliveryDto): string | null {
  if (delivery.status !== "DELIVERED") return null;
  return earliestStamp(
    delivery.deliveredAt ?? null,
    delivery.courierReportedDeliveredAt ?? null,
  );
}

/**
 * A MOTO DESTA PARADA — quando existe.
 *
 * `stop` e a parada dentro da corrida (`planRuns`). Sem ele a entrega e
 * tratada como corrida de uma parada so, que e o que ela de fato e para quem
 * chama de fora do mapa.
 *
 * NAO HA MOTO quando:
 *  - a parada nao e a da vez (`lead`): a corrida tem UMA moto, nao uma por
 *    entrega — foi isso que pos duas motos no print do dono;
 *  - falta a linha por onde andar;
 *  - falta a duracao da perna, ou nao se sabe quando ela comeca (a soma das
 *    pernas anteriores ficou incompleta). A rota continua desenhada; o que
 *    nao existe e a moto. Uma moto num relogio inventado anda para o lugar
 *    errado com ar de certeza.
 *
 * E a VOLTA so existe com `returnGeometry`. Inverter a geometria da entrega,
 * que era o que este modulo fazia, agora manda a moto para a casa do cliente
 * ANTERIOR: com pernas, a linha da ultima entrega e "p1 -> p2", e o inverso
 * dela e "p2 -> p1", nao o caminho de casa.
 */
export function movementStart(
  delivery: DeliveryDto,
  stop?: RunStop | null,
): Movement | null {
  const leg = stop ?? soloStop(delivery);
  if (!leg.lead) return null;
  const returning =
    delivery.status === "DELIVERED" &&
    !delivery.returnedAt &&
    leg.returnLeg !== null;
  if (delivery.status !== "DISPATCHED" && !returning) return null;
  const path = returning ? leg.returnLeg : leg.leg;
  if (!path || path.length < 2) return null;
  const durationSec = returning
    ? delivery.returnRouteDurationSec
    : leg.legDurationSec;
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0)
    return null;
  let startedAt: string | null;
  let offsetSec = 0;
  if (returning) {
    /*
     * A volta nasce da CONCLUSAO DA CORRIDA — o maior carimbo de porta entre
     * as paradas (`runCompletedAt`), nunca a baixa: `settledAt` e dinheiro,
     * e a moto ja saiu de la. Sem carimbo legivel nao ha relogio para a
     * volta, e a resposta e "sem moto" (26/09/2026). Ate aqui o fallback era
     * `delivery.deliveredAt` cru, que podia ser uma string ilegivel: virava
     * `NaN` em `dispatchedMs`, `pointAt(..., NaN)` e `setLatLng([NaN, NaN])`
     * lancava dentro do tick do Leaflet e matava o laco inteiro.
     */
    startedAt = leg.runCompletedAt;
    if (!startedAt || !Number.isFinite(stampMs(startedAt))) return null;
  } else {
    const departedMs = stampMs(leg.departedAt);
    if (!Number.isFinite(departedMs)) return null;
    const factMs = stampMs(leg.startsAt);
    if (Number.isFinite(factMs)) {
      /*
       * O FATO MANDA. A perna comeca quando a anterior foi concluida (a
       * primeira, quando a moto saiu da loja). `offsetSec` passa a ser a
       * distancia REAL entre a saida e este fato — e por ela que
       * `simulationArrived` continua medindo a promessa (`etaMinutes`,
       * cumulativo) contra o mesmo relogio de sempre: `startedAt -
       * offsetSec` e a saida da loja.
       *
       * UM FATO ANTERIOR A SAIDA (relogio torto, ou uma parada "entregue"
       * antes do despacho) PRENDE OS DOIS (26/09/2026): `startedAt` vira a
       * propria saida e `offsetSec` fica 0. Prender so o offset, como era,
       * deixava `startedAt - offsetSec` ANTES da saida: `simulationArrived`
       * lia a promessa como vencida cedo e a moto da perna seguinte andava
       * adiantada exatamente esses minutos.
       */
      if (factMs < departedMs) {
        startedAt = leg.departedAt;
        offsetSec = 0;
      } else {
        startedAt = leg.startsAt;
        offsetSec = (factMs - departedMs) / 1000;
      }
    } else {
      // Linha antiga sem carimbo de conclusao na anterior: sobra o plano.
      if (leg.offsetSec === null) return null;
      offsetSec = leg.offsetSec;
      startedAt = new Date(departedMs + offsetSec * 1000).toISOString();
    }
  }
  if (!startedAt) return null;
  const reportedDelivered = delivery.courierReportedDeliveredAt ?? null;
  const arrived = delivery.arrivedAt ?? null;
  const haltAt = returning
    ? (delivery.courierReportedReturnAt ?? null)
    : earliestStamp(arrived, reportedDelivered);
  const haltReason: MovementHalt | null = returning
    ? haltAt
      ? "reportedReturn"
      : null
    : reportedDelivered
      ? "reportedDelivered"
      : arrived
        ? "arrived"
        : null;
  return { returning, startedAt, durationSec, offsetSec, haltAt, haltReason };
}

/** A linha que a MOTO percorre neste movimento: a perna na ida, a volta na volta. */
export function movementPath(
  movement: Movement,
  stop: RunStop,
): [number, number][] {
  return movement.returning ? (stop.returnLeg ?? []) : stop.leg;
}

/**
 * A etiqueta do cracha: o relato quando ele existe, senao o rumo de sempre
 * ("entrega" indo, "retorno" voltando). Chave i18n — nunca texto cru.
 */
export function vehicleTagKey(movement: Movement): string {
  if (movement.haltReason) return MOVEMENT_HALT_TAG_KEY[movement.haltReason];
  return movement.returning
    ? "delivery.map.tagReturn"
    : "delivery.map.tagDelivery";
}

/**
 * O tempo prometido DESTA parada, contado da saida da loja. `etaMinutes` e
 * cumulativo desde que a entrega passou a carregar uma perna: ele ja soma as
 * pernas anteriores, e por isso a linha da lista responde sozinha, sem
 * precisar montar a corrida inteira.
 *
 * EXPORTADO PORQUE O CRONOMETRO DA DOCA PRECISAVA DELE. A linha contava
 * `routeDurationSec` — que e a PERNA — desde `dispatchedAt`, que e a saida da
 * LOJA: na parada 2 de uma corrida, o cronometro vencia enquanto a moto ainda
 * estava na casa 1, e escrevia "no horario previsto" com dez minutos de
 * antecedencia. `simulationArrived` ja media contra este tempo aqui, entao o
 * mesmo cartao mostrava duas leituras que se contradiziam.
 */
export function promisedFromStoreSec(delivery: DeliveryDto): number | null {
  const eta = delivery.etaMinutes;
  return eta != null && Number.isFinite(eta) && eta > 0 ? eta * 60 : null;
}

// Chegada derivada do MESMO relogio simulado do marcador (server-synced +
// simSpeed). O motor Mapbox usa isto no lugar do arrivedRef alimentado pelo
// loop rAF do Leaflet — mesma matematica, mesma historia.
//
// NAO le `haltAt`: isto aqui e a leitura do tempo PROMETIDO (o ETA venceu),
// que tinge o cronometro da linha ativa. O carimbo do motoboy e outra
// pergunta — "ela ja parou?" — e quem a responde e `movementStart().haltAt`,
// nos dois motores de mapa.
export function simulationArrived(
  delivery: DeliveryDto,
  nowMs: number,
  simSpeed: number,
  stop?: RunStop | null,
): boolean {
  const movement = movementStart(delivery, stop);
  if (!movement) return false;
  // O relogio conta da SAIDA DA LOJA, nao do inicio desta perna: o que o
  // cliente ouviu foi o tempo inteiro, e e contra ele que "o ETA venceu".
  const startMs = Date.parse(movement.startedAt) - movement.offsetSec * 1000;
  const promisedSec = movement.returning
    ? movement.durationSec
    : (promisedFromStoreSec(delivery) ??
      movement.offsetSec + movement.durationSec);
  if (promisedSec <= 0) return true;
  const elapsedSec = ((nowMs - startMs) / 1000) * simSpeed;
  return elapsedSec / promisedSec >= 1;
}
