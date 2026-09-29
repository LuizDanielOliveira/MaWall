/**
 * DIAGNOSTICO DOS MOTORES DE MAPA (26/09/2026) — contadores, nunca quadros.
 *
 * POR QUE EXISTE. "O mapa recria tudo a cada refetch" e uma frase que ja foi
 * dita duas vezes sobre esta tela, e nas duas o conserto foi por leitura de
 * codigo, sem prova. Este modulo e a prova: os dois motores contam aqui
 * quantos `Map` nasceram e morreram, quantos lacos estao vivos, quantos
 * listeners de documento/janela estao registrados, quantas vezes uma fonte
 * GeoJSON foi reescrita (`setData`) e quantas dessas reescritas rebuscaram
 * geometria, quantos marcadores estao ricos (HTML) e leves (camada do mapa),
 * quantos reconciles rodaram, e qual e o modo de qualidade em vigor. Um
 * refetch, uma troca de dinheiro, de selecao, de tema, de GPS ou do relogio
 * NAO pode mexer em `mapCreated` — e agora da para olhar o numero.
 *
 * LIGADO SO POR PEDIDO: `document.documentElement.dataset.mapDiag === "on"`
 * ou `localStorage["mawall.mapDiag"] === "on"`. Desligado (a producao), toda
 * chamada e um `if` numa booleana e nada e exposto em `window`. Ligado, os
 * contadores vivem em `window.__mawallMapDiag` como objeto VIVO (nao copia),
 * com um buffer de eventos limitado — o ultimo evento derruba o primeiro.
 *
 * NUNCA POR QUADRO. Os motores chamam isto em ciclo de vida e reconcile
 * (dezenas de vezes por turno, no maximo). O laco de animacao nao chama nada
 * daqui; contar quadros seria pagar por quadro para provar que nao se paga
 * por quadro.
 */

export const MAP_DIAG_STORAGE_KEY = "mawall.mapDiag";
export const MAP_DIAG_GLOBAL_KEY = "__mawallMapDiag";
export const MAP_DIAG_EVENT_LIMIT = 64;

export interface MapDiagCounters {
  mapCreated: number;
  mapDestroyed: number;
  loopsAlive: number;
  listeners: number;
  setDataCalls: number;
  sourceGeometryRebuilds: number;
  markersRich: number;
  markersLight: number;
  reconciles: number;
  /**
   * Quantas vezes o MOTOR chamou `resize()` (Mapbox) ou `invalidateSize()`
   * (Leaflet) — M12, 27/09/2026. Abrir/fechar o inspetor nao pode somar um
   * por quadro: o inspetor e sobreposto ao mapa, e os dois motores so
   * redimensionam quando a medida do host de fato mudou.
   */
  resizes: number;
  /**
   * Paradas NA RUA que nenhuma corrida do servidor cobre (Entregas V3 5.4,
   * D10): o mapa as desenha sozinhas, sem moto, e conta aqui. Fora de zero e
   * sinal de servidor sem `runs[]` ou de corrida fora do instantaneo.
   */
  uncoveredStops: number;
  lastQuality: "full" | "lite" | null;
  /** Ultimos eventos, mais antigo primeiro; `MAP_DIAG_EVENT_LIMIT` no maximo. */
  events: string[];
}

export type MapDiagCounterKey = Exclude<
  keyof MapDiagCounters,
  "lastQuality" | "events"
>;

export interface MapDiagnostics {
  readonly enabled: boolean;
  /** Soma `delta` (padrao 1) a um contador. */
  count(key: MapDiagCounterKey, delta?: number): void;
  /** Escreve um medidor (gauge) — marcadores ricos/leves, lacos vivos. */
  gauge(key: MapDiagCounterKey, value: number): void;
  setQuality(mode: "full" | "lite"): void;
  /** Anota um evento curto no buffer limitado. */
  note(event: string): void;
  /** Copia dos contadores (para testes e para o console). */
  snapshot(): MapDiagCounters;
}

function freshCounters(): MapDiagCounters {
  return {
    mapCreated: 0,
    mapDestroyed: 0,
    loopsAlive: 0,
    listeners: 0,
    setDataCalls: 0,
    sourceGeometryRebuilds: 0,
    markersRich: 0,
    markersLight: 0,
    reconciles: 0,
    resizes: 0,
    uncoveredStops: 0,
    lastQuality: null,
    events: [],
  };
}

/**
 * O interruptor. Le o documento e o storage que receber (os dois do
 * navegador, por padrao); qualquer falha de acesso ao storage (modo privado,
 * bloqueio) le como desligado — diagnostico nunca derruba o mapa.
 */
export function isMapDiagEnabled(
  doc: { documentElement?: { dataset?: DOMStringMap } } | null | undefined =
    typeof document === "undefined" ? null : document,
  storage: Pick<Storage, "getItem"> | null | undefined = (() => {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null;
    }
  })(),
): boolean {
  if (doc?.documentElement?.dataset?.mapDiag === "on") return true;
  try {
    return storage?.getItem(MAP_DIAG_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export interface CreateMapDiagnosticsOptions {
  enabled: boolean;
  /** Onde expor o objeto vivo (a `window`); `null` = nao expor. */
  target?: Record<string, unknown> | null;
  eventLimit?: number;
}

const NOOP: MapDiagnostics = Object.freeze({
  enabled: false,
  count() {},
  gauge() {},
  setQuality() {},
  note() {},
  snapshot: freshCounters,
});

export function createMapDiagnostics(
  options: CreateMapDiagnosticsOptions,
): MapDiagnostics {
  if (!options.enabled) return NOOP;
  const limit = options.eventLimit ?? MAP_DIAG_EVENT_LIMIT;
  const counters = freshCounters();
  if (options.target) options.target[MAP_DIAG_GLOBAL_KEY] = counters;
  return {
    enabled: true,
    count(key, delta = 1) {
      counters[key] += delta;
    },
    gauge(key, value) {
      counters[key] = value;
    },
    setQuality(mode) {
      counters.lastQuality = mode;
    },
    note(event) {
      counters.events.push(event);
      if (counters.events.length > limit) {
        counters.events.splice(0, counters.events.length - limit);
      }
    },
    snapshot() {
      return { ...counters, events: [...counters.events] };
    },
  };
}

let shared: MapDiagnostics | null = null;

/**
 * A instancia compartilhada pelos DOIS motores desta pagina: o interruptor e
 * lido uma vez, no primeiro uso; trocar o motor (Mapbox -> Leaflet) nao zera
 * os contadores, porque e exatamente a troca que se quer contar.
 */
export function mapDiagnostics(): MapDiagnostics {
  if (shared) return shared;
  const enabled = isMapDiagEnabled();
  shared = createMapDiagnostics({
    enabled,
    target:
      enabled && typeof window !== "undefined"
        ? (window as unknown as Record<string, unknown>)
        : null,
  });
  return shared;
}

/** So para testes: esquece a instancia compartilhada. */
export function resetMapDiagnosticsForTests(): void {
  shared = null;
}
