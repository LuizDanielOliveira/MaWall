import type { DeliveryDto, DeliveryRunDto } from "../../lib/api";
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
// guardado nos dois temas — como as assinaturas das camadas incluem a cor,
// os markers renascem na cor certa no proximo reconcile apos trocar o tema.

export type DeliveryPalette = {
  status: Record<DeliveryDto["status"], string>;
  couriers: string[];
  zones: string[];
  routeSelected: string;
  routeAlternative: string;
  /** O ENSAIO. Ver o comentario na atribuicao, em `deliveryPalette`. */
  routeSimulated: string;
};

type PaletteCache = {
  revision: string;
  sheets: CSSStyleSheet[];
  themes: Map<string, DeliveryPalette>;
};
const paletteCaches = new WeakMap<Element, PaletteCache>();

// Mudancas reais de tokens/folhas/host invalidam a paleta. A classe temporaria
// dos snapshots e color-scheme nao sao tokens: limpa-las nao perde os dois
// temas ja resolvidos nem forca estilo dentro do render da Central.
function paletteInlineStyle(element: HTMLElement): string {
  return Array.from(element.style)
    .filter((property) => property !== "color-scheme")
    .map((property) => `${property}:${element.style.getPropertyValue(property)}:${element.style.getPropertyPriority(property)}`)
    .join(";");
}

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
  const root = typeof document === "undefined" ? null : document.documentElement;
  const host = root
    ? document.querySelector<HTMLElement>('[data-ui-version="2"]') ?? root
    : null;
  const theme =
    root?.getAttribute("data-theme") ?? "light";
  const sheets = root ? Array.from(document.styleSheets) : [];
  const revision = root && host ? JSON.stringify([
    paletteInlineStyle(root), paletteInlineStyle(host), host === root ? "" : host.className,
    Array.from(root.classList).filter((name) => !/^ros-theme-(transition|freeze|fading)$/.test(name)).join(" "),
    root.getAttribute("data-ros-power") ?? "",
    ...sheets.map((sheet) => `${sheet.disabled}:${sheet.media?.mediaText ?? ""}`),
  ]) : "";
  let cache = host ? paletteCaches.get(host) : undefined;
  if (cache && (cache.revision !== revision || cache.sheets.length !== sheets.length ||
      cache.sheets.some((sheet, index) => sheet !== sheets[index]))) cache = undefined;
  if (cache?.themes.has(theme)) return cache.themes.get(theme)!;
  // Uma unica declaracao computada, somente na primeira visita a cada tema.
  // O caminho sem documento nunca contamina o cache de uma pagina real.
  const style = host ? getComputedStyle(host) : null;
  const tone = (token: string, fallback: string) =>
    style?.getPropertyValue(token).trim() || fallback;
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
  if (host) {
    if (!cache) {
      cache = { revision, sheets, themes: new Map() };
      paletteCaches.set(host, cache);
    }
    // O produto tem claro/escuro; atributos externos nao criam cache ilimitado.
    if (cache.themes.size >= 2) cache.themes.clear();
    cache.themes.set(theme, value);
  }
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

/**
 * Os indices que sobrevivem: acima da tolerancia, e no maximo `maxPoints` —
 * salvo os obrigatorios (extremos e paradas), que ficam sempre.
 */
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
   * casa (ou na loja, na volta). Desde entao o primeiro e o ultimo vertice
   * sao reservados fora da fila.
   *
   * AS PARADAS TAMBEM FICAM (Entregas V3, incremento 7 — V3-PER06).
   *
   * Reservar so os extremos ainda deixava as ANCORAS disputando as vagas:
   * com mais paradas que o teto, as de maior indice saiam do traco em
   * silencio (5 de 12 com teto 8, `teto-menor-que-as-paradas.behavior`). A
   * linha passava reto por cima de casas da corrida. Agora todo vertice de
   * importancia infinita — extremo ou parada — e obrigatorio, e o teto vale
   * para o RESTO: quando as obrigatorias sozinhas passam dele, a linha sai
   * com elas e so elas. O excedente e limitado pelo numero de paradas da
   * corrida, e e a limitacao explicita que o roteiro pede no lugar do
   * descarte. Distancia, ETA e dinheiro nao passam por aqui.
   */
  const required = kept.filter((index) => importance[index] === Infinity);
  const seats = Math.max(0, Math.max(2, maxPoints) - required.length);
  const ranked = kept
    .filter((index) => importance[index] !== Infinity)
    .sort((a, b) => importance[b] - importance[a] || a - b)
    .slice(0, seats);
  return [...required, ...ranked].sort((a, b) => a - b);
}

export interface SimplifyRouteOptions {
  /** Vertices abaixo disto (metros) saem. 0 = so o teto. */
  toleranceMeters: number;
  maxPoints: number;
  /** Indices que ficam SEMPRE (as emendas entre pernas: as paradas). */
  anchors?: Iterable<number>;
}

/*
 * A IMPORTANCIA E DA LINHA, NAO DO NIVEL (29/09/2026, V2-P11). O nivel so
 * decide o corte (`surviving`); o Douglas-Peucker da linha inteira e o mesmo
 * em todo nivel. Com mil paradas, refaze-lo a cada troca de nivel eram ~900
 * mil distancias por zoom (long task de 110-150 ms no benchmark da doca).
 * Fica preso a MESMA linha (referencia) e as MESMAS ancoras: os motores criam
 * a linha uma vez por corrida e nao a alteram depois.
 */
const importanceOf = new WeakMap<
  object,
  { anchors: Iterable<number>; importance: Float64Array }
>();
const NO_ANCHORS: number[] = [];

export function simplifyRoutePath(
  points: [number, number][],
  options: SimplifyRouteOptions,
): [number, number][] {
  const max = Math.max(2, options.maxPoints);
  const tolerance = Math.max(0, options.toleranceMeters);
  if (points.length <= 2) return points;
  if (tolerance === 0 && points.length <= max) return points;
  const anchors = options.anchors ?? NO_ANCHORS;
  let memo = importanceOf.get(points);
  if (memo?.anchors !== anchors) {
    memo = { anchors, importance: routeVertexImportance(points, anchors) };
    importanceOf.set(points, memo);
  }
  const kept = surviving(memo.importance, tolerance, max);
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
/** A assinatura exata de uma linha (hash, cacheado por identidade do array). */
export const lineSignature = geometrySignature;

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
 * A CORRIDA: UMA MOTO, UMA LINHA — E A IDENTIDADE E DO SERVIDOR (Entregas V3
 * 5.4).
 *
 * ATE AQUI o mapa agrupava as paradas por `courierId@dispatchedAt` e decidia
 * sozinho qual parada carregava a moto e quando a perna comecava. Duas saidas
 * do mesmo entregador no mesmo segundo viravam uma corrida so; uma parada
 * cancelada no meio deixava a perna B->C desenhada e animada a partir de B; a
 * volta saia sempre da ULTIMA parada por `routeSeq`, mesmo quando a moto
 * terminou em outra casa.
 *
 * AGORA a corrida e a do servidor (`runs[]`: `id`, `stopIds` na ordem da rua,
 * `progress`), e a unica regra de "onde a corrida esta e para onde vai" e a do
 * servidor (`run-progress.ts`):
 *
 *   - a parada da vez e `progress.next` (a volta: a casa de onde ela sai);
 *   - a moto so anda quando a perna ativa tem geometria de rua aceita
 *     (`geometryQuality: ROUTED`) e o relogio e confiavel (`ON_PLAN`), a
 *     partir de `activeLeg.startsAt` — o FATO; sem isso, nao ha moto (a rota
 *     continua desenhada; o que nao existe e o movimento);
 *   - uma perna so e desenhada quando sai da parada que vem antes dela na
 *     corrida de AGORA (`legFromKind`/`legFromDeliveryId`, ou a ordem do
 *     plano na linha antiga): B->C some quando B sai; a perna de uma parada
 *     concluida so aparece se a anterior foi concluida antes dela;
 *   - o trecho em linha reta (`routeSource: straight`, ou dois pontos) sai
 *     da linha de rua e e desenhado pontilhado, sem moto (D5);
 *   - parada na rua que nenhuma corrida cobre fica sozinha (`solo:<id>`),
 *     sem moto, e e contada (`uncovered`) — nunca reagrupada aqui.
 *
 * COORDENADAS: toda perna, caminho e volta aqui e `[lng, lat]` (`LngLat`), a
 * ordem do servidor. Os motores convertem para `[lat, lng]` so na hora de
 * desenhar.
 */

/** `[lng, lat]` — a ordem do GeoJSON, do servidor e das colunas de rota. */
export type LngLat = [lng: number, lat: number];

/** O movimento que o servidor autorizou para a perna ativa desta corrida. */
export interface RunMotion {
  kind: "TO_STOP" | "RETURN";
  /** O fato que abre a perna (ISO). */
  startsAt: string;
  durationSec: number;
  /** A linha que a moto percorre, `[lng, lat]`. */
  path: LngLat[];
}

export interface RunStop {
  deliveryId: string;
  /** 1 = a primeira parada da corrida na ordem da rua. */
  index: number;
  /** E esta a parada da vez (a proxima, ou a casa de onde a volta sai)? */
  lead: boolean;
  /** Ultima parada da corrida. */
  last: boolean;
  /** A saida da loja (a da corrida). */
  departedAt: string | null;
  /**
   * Quando a perna ATIVA comecou, pelo fato (so na parada da vez com
   * movimento). `null` = nao ha relogio confiavel para ela.
   */
  startsAt: string | null;
  /** Segundos da saida da loja ate `startsAt`; `null` = sem relogio. */
  offsetSec: number | null;
  /** Duracao da perna ativa; `null` = nao ha movimento. */
  legDurationSec: number | null;
  /** A perna desenhada que chega aqui, `[lng, lat]` (vazia quando nao vale). */
  leg: LngLat[];
  /** A perna e um trecho em linha reta (pontilhado, sem moto). */
  legStraight: boolean;
  /**
   * A casa de onde a perna desenhada sai (a ancora `STOP`); `null` quando ela
   * sai da loja, de um ponto observado ou nao ha perna.
   */
  previous: { lat: number; lng: number } | null;
  /** A volta desenhada, quando ela sai DESTA casa e esta no ar. */
  returnLeg: LngLat[] | null;
  /** O fim fisico da corrida: a maior conclusao, com todas concluidas. */
  runCompletedAt: string | null;
  /** O movimento autorizado, so na parada da vez. */
  motion: RunMotion | null;
}

export interface DeliveryRun {
  /** O id da corrida no servidor, ou `solo:<id>`. */
  id: string;
  courierId: string | null;
  departedAt: string | null;
  runCompletedAt: string | null;
  planRevision: number;
  stops: RunStop[];
  /** A linha de rua continua (a que contem a perna ativa), `[lng, lat]`. */
  path: LngLat[];
  /** As emendas de `path`: onde cada perna termina (ancoras do desenho). */
  junctions: number[];
  /** Trechos em linha reta, pontilhados e sem moto. */
  straight: LngLat[][];
  /**
   * O QUE A LINHA DESENHA: corrida, revisao do plano, as pernas desenhadas
   * (de onde, para onde, geometria exata, qualidade) e as emendas. Status e
   * carimbos NAO entram: um fato que nao muda o desenho nao reconstroi a
   * geometria simplificada.
   */
  pathSignature: string;
  /**
   * O QUE A MOTO FAZ: corrida, revisao, a perna ativa (tipo, destino,
   * origem, inicio, duracao, a geometria que ela percorre, qualidade, estado
   * da posicao) e os carimbos que a param. Dinheiro, relogio e frescura do
   * GPS nao entram.
   */
  motionSignature: string;
}

export interface RunPlan {
  runs: DeliveryRun[];
  byDelivery: ReadonlyMap<string, { run: DeliveryRun; stop: RunStop }>;
  /** Paradas na rua que nenhuma corrida do servidor cobre (diagnostico). */
  uncovered: number;
}

/** A parada esta NA RUA agora? */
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

const usableGeometry = (
  geometry: [number, number][] | null | undefined,
): LngLat[] | null =>
  Array.isArray(geometry) && geometry.length >= 2
    ? (geometry as LngLat[])
    : null;

/**
 * Linha reta: a fonte diz; sem fonte (linha antiga), dois pontos. A rua MEDIDA
 * (`mapbox`, `osrm`) passa intacta mesmo com dois pontos: ela e a perna.
 */
const isStraight = (source: string | null | undefined, geometry: LngLat[]) =>
  source === "straight" || (source == null && geometry.length === 2);

/**
 * A POSICAO DE CADA PARADA NA CORRIDA, pelos `runs[]` do servidor: `index`,
 * `total` e se e a da vez. E o que a doca e os selos "2/3" leem — a MESMA
 * corrida e a MESMA parada da vez que o mapa desenha.
 */
export interface RunStopIndex {
  runKey: string;
  index: number;
  total: number;
  lead: boolean;
}

/**
 * A PARADA DA VEZ de uma corrida do servidor: a proxima (`progress.next`), a
 * casa de onde a volta sai, ou — sem `progress` (servidor antigo, legado) —
 * a primeira ainda nao concluida.
 */
export function leadStopId(
  run: Pick<DeliveryRunDto, "stopIds" | "progress">,
  statusOf: (id: string) => string | undefined,
): string | null {
  const next = run.progress?.next;
  if (next?.kind === "STOP") return next.deliveryId;
  if (next?.kind === "RETURN") {
    const geometry = run.progress?.activeLeg?.geometry;
    return (
      geometry?.deliveryId ??
      run.progress?.returnEstimate?.fromDeliveryId ??
      run.progress?.reference.deliveryId ??
      null
    );
  }
  const live = run.stopIds.filter((id) => statusOf(id) !== "CANCELLED");
  return live.find((id) => statusOf(id) !== "DELIVERED") ?? live.at(-1) ?? null;
}

export function indexRunStops(
  runs: readonly DeliveryRunDto[],
  deliveries: readonly DeliveryDto[],
): Map<string, RunStopIndex> {
  const status = new Map(deliveries.map((d) => [d.id, d.status]));
  const posts = new Map<string, RunStopIndex>();
  for (const run of runs) {
    // So a corrida NA RUA tem posto: a que voltou (a recolher) ou fechou e
    // lista solta, como sempre foi.
    if (run.phase !== "ON_ROUTE" && run.phase !== "RETURNING") continue;
    const live = run.stopIds.filter((id) => status.get(id) !== "CANCELLED");
    const lead = leadStopId(run, (id) => status.get(id));
    live.forEach((id, i) => {
      posts.set(id, {
        runKey: run.id,
        index: i + 1,
        total: live.length,
        lead: id === lead,
      });
    });
  }
  return posts;
}

/** A parada saiu da rua: entregue ou cancelada. Status do servidor, nao relogio. */
function concluded(delivery: DeliveryDto): boolean {
  return delivery.status === "DELIVERED" || delivery.status === "CANCELLED";
}

/** O fim da corrida pelo FATO: a maior conclusao, com todas concluidas. */
function runCompletionStamp(bucket: readonly DeliveryDto[]): string | null {
  if (bucket.length === 0 || !bucket.every(concluded)) return null;
  let winner: string | null = null;
  let winnerMs = Number.NEGATIVE_INFINITY;
  for (const delivery of bucket) {
    if (delivery.status !== "DELIVERED") continue;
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

type Anchor = string; // "STORE" | "POINT" | "STOP:<id>"

/**
 * Monta as corridas do instantaneo a partir das corridas do SERVIDOR.
 * `origin` (a loja) so ancora o trecho sem rua que sai dela.
 */
export function planRuns(
  deliveries: readonly DeliveryDto[],
  origin: { lat: number; lng: number } | null,
  serverRuns: readonly DeliveryRunDto[] = [],
): RunPlan {
  const byId = new Map(deliveries.map((d) => [d.id, d]));
  const covered = new Set<string>();
  const runs: DeliveryRun[] = [];
  const byDelivery = new Map<string, { run: DeliveryRun; stop: RunStop }>();
  const push = (run: DeliveryRun) => {
    runs.push(run);
    for (const stop of run.stops)
      byDelivery.set(stop.deliveryId, { run, stop });
  };
  for (const server of serverRuns) {
    for (const id of server.stopIds) covered.add(id);
    if (server.phase !== "ON_ROUTE" && server.phase !== "RETURNING") continue;
    const run = buildRun(server, byId, origin);
    if (run) push(run);
  }
  let uncovered = 0;
  for (const delivery of deliveries) {
    if (covered.has(delivery.id) || !onTheRoad(delivery)) continue;
    uncovered += 1;
    push(soloRun(delivery));
  }
  return { runs, byDelivery, uncovered };
}

/** A parada que nenhuma corrida cobre: desenhada sozinha, sem moto. */
function soloRun(delivery: DeliveryDto): DeliveryRun {
  const geometry = usableGeometry(delivery.routeGeometry);
  const straight = geometry
    ? isStraight(delivery.routeSource, geometry)
    : false;
  const leg = geometry ?? [];
  const stop: RunStop = {
    deliveryId: delivery.id,
    index: 1,
    lead: true,
    last: true,
    departedAt: delivery.dispatchedAt,
    startsAt: null,
    offsetSec: null,
    legDurationSec: null,
    leg,
    legStraight: straight,
    previous: null,
    returnLeg: null,
    runCompletedAt: completionStamp(delivery),
    motion: null,
  };
  const id = `solo:${delivery.id}`;
  const path = geometry && !straight ? geometry : [];
  const legKey = geometry ? geometrySignature(geometry) : "";
  return {
    id,
    courierId: delivery.courierId,
    departedAt: delivery.dispatchedAt,
    runCompletedAt: stop.runCompletedAt,
    planRevision: 0,
    stops: [stop],
    path,
    junctions: path.length > 0 ? [path.length - 1] : [],
    straight: geometry && straight ? [geometry] : [],
    pathSignature: `${id}|${straight ? "reta" : "rua"}:${legKey}`,
    motionSignature: `${id}|parada`,
  };
}

function buildRun(
  server: DeliveryRunDto,
  byId: ReadonlyMap<string, DeliveryDto>,
  origin: { lat: number; lng: number } | null,
): DeliveryRun | null {
  const progress = server.progress ?? null;
  const planRevision = progress?.planRevision ?? server.plan?.revision ?? 1;
  const present = server.stopIds
    .map((id) => byId.get(id))
    .filter((d): d is DeliveryDto => d !== undefined);
  const live = present.filter((d) => d.status !== "CANCELLED");
  if (live.length === 0) return null;
  const order = server.stopIds;
  const statusOf = (id: string) => byId.get(id)?.status;
  const leadId = leadStopId(server, statusOf);
  const active = progress?.activeLeg ?? null;
  const runCompletedAt = runCompletionStamp(live);

  // De onde a perna gravada de cada parada sai: explicita (5.2) ou inferida
  // pela ordem do plano, com as canceladas no lugar (a regra do servidor).
  const plannedFrom = (d: DeliveryDto): Anchor => {
    if (d.legFromKind === "STORE") return "STORE";
    if (d.legFromKind === "POINT") return "POINT";
    if (d.legFromKind === "STOP" && d.legFromDeliveryId)
      return `STOP:${d.legFromDeliveryId}`;
    const i = order.indexOf(d.id);
    return i > 0 ? `STOP:${order[i - 1]}` : "STORE";
  };
  const doneMs = (d: DeliveryDto | undefined) =>
    d ? stampMs(completionStamp(d)) : Number.NaN;
  // O ponto de uma ancora: a loja, ou a casa da parada. O ponto de partida
  // do replanejamento (POINT) nao tem casa: vale o primeiro ponto gravado.
  const anchorPoint = (anchor: Anchor): LngLat | null => {
    if (anchor === "STORE") return origin ? [origin.lng, origin.lat] : null;
    const stop = anchor.startsWith("STOP:")
      ? byId.get(anchor.slice("STOP:".length))
      : undefined;
    return stop ? [stop.lng, stop.lat] : null;
  };
  const activeFrom: Anchor | null = active
    ? active.from.kind === "STOP" && active.from.deliveryId
      ? `STOP:${active.from.deliveryId}`
      : active.from.kind === "POINT"
        ? "POINT"
        : "STORE"
    : null;

  type Leg = {
    stopId: string;
    from: Anchor;
    to: string;
    points: LngLat[];
    straight: boolean;
    active: boolean;
  };
  const legs: Leg[] = [];
  const stops: RunStop[] = [];
  live.forEach((d, i) => {
    const expected: Anchor = i === 0 ? "STORE" : `STOP:${live[i - 1].id}`;
    const geometry = usableGeometry(d.routeGeometry);
    const target: LngLat = [d.lng, d.lat];
    const isActiveTarget =
      active?.kind === "TO_STOP" && active.toDeliveryId === d.id;
    /*
     * A PERNA QUE CHEGA AQUI, e de onde ela sai.
     *
     * A perna ATIVA e do servidor (ancora, endereco corrigido, ponto do
     * replanejamento): rua so quando ele aponta a coluna como `ROUTED`; fora
     * disso, o trecho sem rua sai da ancora que ele diz. As outras valem so
     * quando o plano gravado bate com a corrida de agora, e a de uma parada
     * CONCLUIDA so se a anterior foi concluida antes dela (B entregue antes
     * de A: A->B nao existiu).
     */
    let from: Anchor | null;
    let street: LngLat[] | null = null;
    if (isActiveTarget) {
      from = activeFrom;
      if (active?.geometry?.deliveryId === d.id && geometry) {
        if (active.geometryQuality === "ROUTED") street = geometry;
      }
    } else {
      from = plannedFrom(d) === expected ? expected : null;
      if (from && d.status === "DELIVERED" && i > 0) {
        const before = doneMs(live[i - 1]);
        const mine = doneMs(d);
        if (!(Number.isFinite(before) && Number.isFinite(mine) && before <= mine))
          from = null;
      }
      if (from && geometry && !isStraight(d.routeSource, geometry))
        street = geometry;
    }
    /*
     * O TRECHO SEM RUA (linha reta gravada, ou nenhuma) e desenhado da
     * ANCORA ate a casa — nunca da loja so porque o servidor antigo mandou
     * dois pontos a partir dela: na parada 2 isso era um raio atravessando o
     * bairro por um caminho que a moto nunca fez. Pontilhado e sem moto (D5).
     */
    const start = street
      ? null
      : from === "POINT"
        ? (geometry?.[0] ?? null)
        : from
          ? anchorPoint(from)
          : null;
    const points: LngLat[] = street ?? (start ? [start, target] : []);
    const straight = street === null && points.length > 0;
    if (points.length > 0 && from) {
      legs.push({
        stopId: d.id,
        from,
        to: d.id,
        points,
        straight,
        active: isActiveTarget,
      });
    }
    const anchorStop =
      points.length > 0 && from?.startsWith("STOP:")
        ? byId.get(from.slice("STOP:".length))
        : undefined;
    stops.push({
      deliveryId: d.id,
      index: i + 1,
      lead: d.id === leadId,
      last: i === live.length - 1,
      departedAt: server.dispatchedAt,
      startsAt: null,
      offsetSec: null,
      legDurationSec: null,
      leg: points,
      legStraight: straight,
      previous: anchorStop
        ? { lat: anchorStop.lat, lng: anchorStop.lng }
        : null,
      returnLeg: null,
      runCompletedAt,
      motion: null,
    });
  });

  // A VOLTA: so a que o servidor aponta — a da casa onde a execucao terminou.
  if (
    progress?.next?.kind === "RETURN" &&
    active?.geometry?.column === "return"
  ) {
    const end = byId.get(active.geometry.deliveryId);
    const points = end ? usableGeometry(end.returnGeometry) : null;
    if (end && points) {
      const straight = active.geometryQuality !== "ROUTED";
      legs.push({
        stopId: end.id,
        from: `STOP:${end.id}`,
        to: "STORE",
        points,
        straight,
        active: true,
      });
      const stop = stops.find((s) => s.deliveryId === end.id);
      if (stop) stop.returnLeg = points;
    }
  }

  // A linha de rua CONTINUA que contem a perna ativa (ou a primeira): uma
  // lacuna nunca vira um risco ligando duas casas que ninguem percorreu.
  const groups: Leg[][] = [];
  for (const leg of legs.filter((l) => !l.straight)) {
    const group = groups.at(-1);
    const tail = group?.at(-1)?.points.at(-1);
    const head = leg.points[0];
    if (group && tail && tail[0] === head[0] && tail[1] === head[1])
      group.push(leg);
    else groups.push([leg]);
  }
  const chosen =
    groups.find((group) => group.some((leg) => leg.active)) ?? groups[0] ?? [];
  const path: LngLat[] = [];
  const junctions: number[] = [];
  for (const leg of chosen) {
    appendLeg(path, leg.points);
    junctions.push(path.length - 1);
  }
  const straightLegs = legs.filter((l) => l.straight);

  // O MOVIMENTO: so com geometria de rua aceita e relogio confiavel.
  const lead = stops.find((s) => s.lead) ?? null;
  const motionPath =
    active?.geometry?.column === "route"
      ? usableGeometry(byId.get(active.geometry.deliveryId)?.routeGeometry)
      : active?.geometry?.column === "return"
        ? usableGeometry(byId.get(active.geometry.deliveryId)?.returnGeometry)
        : null;
  if (
    lead &&
    active &&
    motionPath &&
    active.geometryQuality === "ROUTED" &&
    active.positionState === "ON_PLAN" &&
    active.startsAt &&
    Number.isFinite(stampMs(active.startsAt)) &&
    active.durationSec != null &&
    active.durationSec > 0
  ) {
    // UM FATO ANTERIOR A SAIDA (relogio torto) PRENDE OS DOIS na saida
    // (B1, 26/09/2026): `startsAt - offsetSec` e sempre a saida da loja, e e
    // contra ela que `simulationArrived` mede a promessa.
    const departed = stampMs(server.dispatchedAt);
    const fact = stampMs(active.startsAt);
    const early = Number.isFinite(departed) && fact < departed;
    const startsAt = early ? server.dispatchedAt : active.startsAt;
    lead.motion = {
      kind: active.kind,
      startsAt,
      durationSec: active.durationSec,
      path: motionPath,
    };
    lead.startsAt = startsAt;
    lead.legDurationSec = active.durationSec;
    // A volta tem relogio proprio, contado da conclusao (offset 0): a
    // promessa da ida nao se aplica a ela.
    lead.offsetSec =
      active.kind === "RETURN" || !Number.isFinite(departed) || early
        ? 0
        : (fact - departed) / 1000;
  }

  const legKey = (leg: Leg) =>
    `${leg.from}>${leg.to}:${geometrySignature(leg.points)}:${leg.straight ? "reta" : "rua"}`;
  const pathSignature = [
    server.id,
    planRevision,
    chosen.map(legKey).join(","),
    straightLegs.map(legKey).join(","),
    junctions.join("."),
  ].join("|");
  const leadDelivery = lead ? byId.get(lead.deliveryId) : undefined;
  const motionSignature = [
    server.id,
    planRevision,
    active?.kind ?? "",
    active?.toDeliveryId ?? "",
    active ? `${active.from.kind}:${active.from.deliveryId ?? ""}` : "",
    active?.startsAt ?? "",
    active?.durationSec ?? "",
    lead?.motion ? geometrySignature(lead.motion.path) : "",
    active?.geometryQuality ?? "",
    active?.positionState ?? "",
    lead?.deliveryId ?? "",
    leadDelivery?.arrivedAt ?? "",
    leadDelivery?.courierReportedDeliveredAt ?? "",
    leadDelivery?.courierReportedReturnAt ?? "",
    leadDelivery?.attemptNo ?? "",
  ].join(":");
  return {
    id: server.id,
    courierId: server.courierId,
    departedAt: server.dispatchedAt,
    runCompletedAt,
    planRevision,
    stops,
    path,
    junctions,
    straight: straightLegs.map((l) => l.points),
    pathSignature,
    motionSignature,
  };
}

/**
 * Junta a perna ao caminho sem repetir o ponto de emenda. O vertice entra por
 * referencia (26/09/2026): ninguem escreve nesses pares — os motores mapeiam
 * para `[lat, lng]` em arrays novos antes de desenhar.
 */
function appendLeg(path: LngLat[], leg: readonly LngLat[]): void {
  for (const point of leg) {
    const tail = path[path.length - 1];
    if (tail && tail[0] === point[0] && tail[1] === point[1]) continue;
    path.push(point);
  }
}

/**
 * A DURACAO DA PERNA, e nunca o tempo acumulado — so para o relogio da
 * PROMESSA da linha solta (`simulationArrived` sem corrida). `routeDurationSec`
 * manda; sem ela, `etaMinutes` (cumulativo desde a loja) na primeira parada.
 */
function legDurationSec(delivery: DeliveryDto): number | null {
  const measured = delivery.routeDurationSec;
  if (measured != null && Number.isFinite(measured) && measured > 0)
    return measured;
  const eta = delivery.etaMinutes;
  return eta != null && Number.isFinite(eta) && eta > 0 ? eta * 60 : null;
}

/**
 * A entrega SOZINHA, fora do mapa: o relogio da promessa de uma linha da
 * lista (`simulationArrived` sem parada de corrida). Sai da loja no proprio
 * `dispatchedAt`; nunca desenha nem anda no mapa.
 */
function soloStop(delivery: DeliveryDto): RunStop {
  const leg = usableGeometry(delivery.routeGeometry) ?? [];
  return {
    deliveryId: delivery.id,
    index: 1,
    lead: true,
    last: true,
    departedAt: delivery.dispatchedAt,
    startsAt: delivery.dispatchedAt,
    offsetSec: 0,
    legDurationSec: legDurationSec(delivery),
    leg,
    legStraight: false,
    previous: null,
    returnLeg:
      delivery.status === "DELIVERED"
        ? usableGeometry(delivery.returnGeometry)
        : null,
    runCompletedAt: completionStamp(delivery),
    motion: null,
  };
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
  if (stop) {
    /*
     * NA CORRIDA, O SERVIDOR AUTORIZA (Entregas V3 5.4). So a parada da vez
     * tem movimento, e so quando a perna ativa tem rua aceita e relogio
     * confiavel (`RunMotion`). A volta anda na casa de onde ela sai, depois
     * da ultima entrega; a ida, enquanto a parada esta na rua.
     */
    const motion = stop.lead ? stop.motion : null;
    if (!motion) return null;
    const returning = motion.kind === "RETURN";
    if (returning) {
      if (delivery.status !== "DELIVERED" || delivery.returnedAt) return null;
      // A ida so anda com a tentativa viva (a referencia do servidor ja nao
      // aponta para a encerrada; a tela nao inventa o contrario, 4.8).
    } else if (delivery.status !== "DISPATCHED" || delivery.attemptEndedAt)
      return null;
    return withHalt(delivery, returning, {
      startedAt: motion.startsAt,
      durationSec: motion.durationSec,
      offsetSec: stop.offsetSec ?? 0,
    });
  }
  // Fora do mapa: o relogio da PROMESSA de uma linha solta — a ida desde a
  // saida da loja, ou a volta desde a propria conclusao. Nao desenha nada.
  const solo = soloStop(delivery);
  const returning =
    delivery.status === "DELIVERED" &&
    !delivery.returnedAt &&
    solo.returnLeg !== null;
  if ((delivery.status !== "DISPATCHED" || delivery.attemptEndedAt) && !returning)
    return null;
  const path = returning ? solo.returnLeg : solo.leg;
  const durationSec = returning
    ? delivery.returnRouteDurationSec
    : solo.legDurationSec;
  const startedAt = returning ? solo.runCompletedAt : solo.startsAt;
  if (!path || path.length < 2) return null;
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0)
    return null;
  // Sem carimbo legivel nao ha relogio: "sem moto", nunca NaN (B2).
  if (!startedAt || !Number.isFinite(stampMs(startedAt))) return null;
  return withHalt(delivery, returning, { startedAt, durationSec, offsetSec: 0 });
}

/** Os carimbos do motoboy que PARAM a moto (ver o docblock acima). */
function withHalt(
  delivery: DeliveryDto,
  returning: boolean,
  clock: { startedAt: string; durationSec: number; offsetSec: number },
): Movement {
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
  return { returning, ...clock, haltAt, haltReason };
}

/** A linha que a MOTO percorre neste movimento: a perna na ida, a volta na volta. */
export function movementPath(movement: Movement, stop: RunStop): LngLat[] {
  if (stop.motion) return stop.motion.path;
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
