import { MAP_LOOP_STEP_MS } from "./map-animation";

/**
 * ORCAMENTO VISUAL ADAPTATIVO DO MAPA (26/09/2026).
 *
 * O QUE ESTAVA ERRADO. O mapa de Rotas & Entregas foi desenhado para um
 * notebook razoavel: tracejado escorrendo a 8 passos por segundo, halo de
 * "parado" respirando, vidro com blur sobre WebGL, predios 3D e um marcador
 * HTML por pino. Num tablet fraco no balcao tudo isso junto trava o arraste, e
 * o operador nao tem como dizer "desliga o enfeite" — a unica saida era
 * fechar a aba. Um mapa que trava no meio do despacho e pior que um mapa
 * simples.
 *
 * O QUE ESTE MODULO DECIDE, e so isto:
 *
 *  1. O MEDIDOR (`createMapQualityMeter`). Janelas de 2 s. Em cada janela ele
 *     recolhe o intervalo entre passos do laco de rotas (o unico agendador da
 *     superficie) e a soma das tarefas longas (`PerformanceObserver`
 *     'longtask', quando o navegador tem). A janela e RUIM quando o p95 do
 *     intervalo passa do DOBRO do passo previsto, ou quando as tarefas longas
 *     somam mais que `MAP_QUALITY_LONG_TASK_LIMIT_MS`. Histerese: 3 janelas
 *     ruins SEGUIDAS baixam para 'lite'; 10 boas SEGUIDAS voltam a 'full' —
 *     e em 'lite' "boa" e mais exigente (o p95 dentro do passo tentado, com
 *     folga de jitter: `MAP_QUALITY_RECOVERY_P95_FACTOR`), para quem nao
 *     aguenta 'full' nao ficar oscilando. Uma janela sem medida nenhuma
 *     (laco parado) nao conta para nenhum lado — ausencia de medida nao e
 *     medida; e a pausa anunciada (`markGap`: camera, aba oculta) nao vira
 *     passo lento.
 *  2. A PREFERENCIA VENCE. 'full' ou 'lite' explicitos (o operador escolheu,
 *     por aparelho) ignoram o medidor; 'auto' e o unico modo em que ele
 *     manda. O medidor continua medindo debaixo de uma preferencia fixa, para
 *     que voltar a 'auto' encontre um veredito fresco.
 *  3. O TETO DE MARCADORES RICOS (`MAX_RICH_MARKERS`, `pickRichMarkers`):
 *     no maximo 12 pinos como elemento HTML (`mapboxgl.Marker` / `L.marker`
 *     com divIcon). O selecionado e o focado sempre; depois os mais proximos
 *     do centro da tela. O resto vira circulo desenhado pelo proprio mapa
 *     (camada circle/symbol no Mapbox, `circleMarker` em canvas no Leaflet),
 *     com a MESMA cor de estado e uma lista textual completa para quem le
 *     por teclado ou leitor de tela. Nenhum marcador fica escondido com
 *     `display: none` e listener vivo.
 *
 * O QUE O MODO LEVE NUNCA MUDA: dados, controles, valores, atualizacoes,
 * posicao real, presenca, comprovante. Ele desliga DECORACAO (tracejado
 * fluindo, pulso de parado, blur do vidro, rotulos secundarios, 3D) e reduz a
 * frequencia da interpolacao. A moto continua onde o relogio diz que ela esta.
 *
 * Nada aqui agenda quadro nem timer: o medidor e alimentado pelo laco que ja
 * existe, e o observador de tarefas longas e do navegador.
 */

export type MapQualityMode = "auto" | "full" | "lite";
export type EffectiveMapQuality = "full" | "lite";

/** Pinos como elemento HTML, no maximo, por superficie de mapa. */
export const MAX_RICH_MARKERS = 12;
/** A janela de medicao. */
export const MAP_QUALITY_WINDOW_MS = 2_000;
/** Janelas ruins SEGUIDAS para cair em 'lite'. */
export const MAP_QUALITY_BAD_WINDOWS_TO_LITE = 3;
/** Janelas boas SEGUIDAS para voltar a 'full'. */
export const MAP_QUALITY_GOOD_WINDOWS_TO_FULL = 10;
/**
 * O p95 do intervalo entre passos e ruim acima deste MULTIPLO do passo
 * previsto. Dois: um passo pulado inteiro. Relativo ao passo previsto, e nao
 * absoluto, porque o modo leve alonga o passo de proposito e nao pode ser
 * lido como "ainda pior".
 */
export const MAP_QUALITY_STEP_P95_FACTOR = 2;
/**
 * A RECUPERACAO E MAIS EXIGENTE QUE A QUEDA (26/09/2026).
 *
 * O QUE OSCILAVA. Em 'lite' o laco anda de proposito a 250 ms, e a janela
 * era julgada contra o DOBRO do passo tentado: 500 ms. Um aparelho que so
 * consegue um passo a cada ~300 ms caia para 'lite' (300 > 250), passava dez
 * janelas "boas" (300 < 500), voltava a 'full', caia de novo — um ciclo de
 * ~26 s trocando tracejado, blur e cadencia na frente do operador.
 *
 * O QUE VALE AGORA. Enquanto o veredito e 'lite', uma janela so conta como
 * boa se o p95 do intervalo fica DENTRO do passo tentado com esta folga de
 * jitter (10%): 275 ms para o passo de 250. Quem nao cumpre o passo leve com
 * folga nao cumpriria o cheio, e fica onde esta. A folga existe porque timer
 * nenhum dispara no instante exato: `setTimeout(250)` chega em 251-266 ms
 * num aparelho saudavel, e esse aparelho tem de poder voltar.
 */
export const MAP_QUALITY_RECOVERY_P95_FACTOR = 1.1;
/** Tarefas longas somadas numa janela acima disto = janela ruim. */
export const MAP_QUALITY_LONG_TASK_LIMIT_MS = 200;
/**
 * O atributo na raiz `.rd-page` com o modo EFETIVO. A folha desliga por ele
 * o que e decoracao pura (radar da origem, pulso de parado, rotulo
 * secundario do balao, tracejado do Leaflet). O blur do vidro NAO passa por
 * aqui: passa pela razao `quality` de `data-map-busy` (lib/map-busy.ts),
 * para reaproveitar o inventario de vidros que a folha ja mantem.
 */
export const MAP_QUALITY_ATTRIBUTE = "data-map-quality";

export interface MapQualityMeter {
  /**
   * Um passo do laco de rotas aconteceu em `nowMs` (relogio monotono, ms);
   * `expectedStepMs` e o passo que o laco tentou cumprir neste momento.
   */
  recordStep(nowMs: number, expectedStepMs?: number): void;
  /** Uma tarefa longa de `durationMs` terminou em `nowMs`. */
  recordLongTask(durationMs: number, nowMs: number): void;
  /**
   * O LACO VAI DORMIR (ou acabou de acordar) DE PROPOSITO: camera em
   * transicao, aba oculta, laco recriado. O intervalo ate o proximo passo e
   * a pausa, nao um passo atrasado, e nao entra na janela. Ver o comentario
   * em `recordStep`.
   */
  markGap(): void;
  /** A preferencia explicita ('full'/'lite') vence; 'auto' devolve ao medidor. */
  setPreference(mode: MapQualityMode): void;
  /**
   * O APARELHO JA SE DECLAROU FRACO (`html[data-ros-power="lite"]`,
   * lib/power-mode.js: Mac com processador Intel). Ver `deviceLite` nas
   * opcoes.
   */
  setDeviceLite(lite: boolean): void;
  /** O modo em vigor agora. */
  effective(): EffectiveMapQuality;
  /** O veredito do medidor sozinho, ignorando a preferencia. */
  automatic(): EffectiveMapQuality;
  dispose(): void;
}

export interface MapQualityMeterOptions {
  preference?: MapQualityMode;
  /**
   * O APARELHO E UM PISO, NAO UM PALPITE (04/10/2026). No Mac com processador
   * Intel o painel liga o modo leve global (`data-ros-power="lite"`): a GPU
   * integrada com tela Retina e o gargalo, e o medidor deste modulo nao a ve
   * — ele mede o laco de rotas (JS), que no modo leve anda folgado e por isso
   * "recuperava" para 'full' dez janelas depois, devolvendo o tracejado, os
   * rotulos e a cadencia cheia a quem nao aguenta. Com `deviceLite`, 'auto'
   * fica em 'lite' enquanto o aparelho se disser fraco. A escolha EXPLICITA
   * do operador ('full') continua vencendo: e a mesma regra da preferencia.
   */
  deviceLite?: boolean;
  /**
   * Chamado UMA vez por transicao do modo efetivo (e uma vez no nascimento,
   * com o modo inicial). `reason` e uma chave curta e estavel: 'initial',
   * 'preference', 'step-p95', 'long-tasks', 'recovered', 'device'.
   */
  onChange: (mode: EffectiveMapQuality, reason: string) => void;
  windowMs?: number;
  badWindowsToLite?: number;
  goodWindowsToFull?: number;
}

function percentile95(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[Math.max(0, index)];
}

export function createMapQualityMeter(
  options: MapQualityMeterOptions,
): MapQualityMeter {
  const windowMs = options.windowMs ?? MAP_QUALITY_WINDOW_MS;
  const badToLite = options.badWindowsToLite ?? MAP_QUALITY_BAD_WINDOWS_TO_LITE;
  const goodToFull =
    options.goodWindowsToFull ?? MAP_QUALITY_GOOD_WINDOWS_TO_FULL;
  let preference: MapQualityMode = options.preference ?? "auto";
  let deviceLite = options.deviceLite === true;
  let automatic: EffectiveMapQuality = "full";
  let disposed = false;
  // A janela aberta: intervalos entre passos, o maior passo previsto visto
  // nela, e a soma das tarefas longas.
  let windowStart = Number.NaN;
  let intervals: number[] = [];
  let expectedMax = MAP_LOOP_STEP_MS;
  let longTaskMs = 0;
  let lastStepAt = Number.NaN;
  let badStreak = 0;
  let goodStreak = 0;
  let announced: EffectiveMapQuality | null = null;

  const effectiveOf = (): EffectiveMapQuality =>
    preference === "auto" ? (deviceLite ? "lite" : automatic) : preference;

  const announce = (reason: string) => {
    if (disposed) return;
    const next = effectiveOf();
    if (announced === next) return;
    announced = next;
    options.onChange(next, reason);
  };

  /** Fecha a janela aberta com o veredito dela; a proxima abre em `nowMs`. */
  const closeWindow = (nowMs: number) => {
    const measured = intervals.length >= 2 || longTaskMs > 0;
    if (measured) {
      const sorted = [...intervals].sort((a, b) => a - b);
      const p95 = percentile95(sorted);
      // Cair exige o dobro do passo; VOLTAR exige cumprir o passo (com a
      // folga do jitter). Sem essa assimetria o aparelho que nao aguenta
      // 'full' oscilava entre os dois modos a cada ~26 s.
      const badFactor =
        automatic === "lite"
          ? MAP_QUALITY_RECOVERY_P95_FACTOR
          : MAP_QUALITY_STEP_P95_FACTOR;
      const stepsBad =
        intervals.length >= 2 && p95 > expectedMax * badFactor;
      const tasksBad = longTaskMs > MAP_QUALITY_LONG_TASK_LIMIT_MS;
      if (stepsBad || tasksBad) {
        badStreak += 1;
        goodStreak = 0;
        if (automatic === "full" && badStreak >= badToLite) {
          automatic = "lite";
          announce(stepsBad ? "step-p95" : "long-tasks");
        }
      } else {
        goodStreak += 1;
        badStreak = 0;
        if (automatic === "lite" && goodStreak >= goodToFull) {
          automatic = "full";
          announce("recovered");
        }
      }
    }
    windowStart = nowMs;
    intervals = [];
    expectedMax = MAP_LOOP_STEP_MS;
    longTaskMs = 0;
  };

  /*
   * A medida entra na janela ABERTA e so depois a janela e fechada, se
   * `nowMs` ja passou do fim dela: o intervalo entre passos pertence a
   * janela em que ele ACONTECEU (a que estava aberta quando o passo
   * atrasou), nao a seguinte. Fechar antes de registrar empurrava o passo
   * lento que cruza a fronteira para a janela nova — e um soluco a cada 2 s
   * caia sempre "na proxima", sem condenar nenhuma. Uma pausa longa (aba
   * oculta, laco dormindo) fecha a janela velha com o que ela tinha; o que
   * nao foi medido nao conta.
   */
  const open = (nowMs: number) => {
    if (!Number.isFinite(windowStart)) windowStart = nowMs;
  };
  const rotate = (nowMs: number) => {
    if (nowMs - windowStart >= windowMs) closeWindow(nowMs);
  };

  announce("initial");

  return {
    recordStep(nowMs, expectedStepMs = MAP_LOOP_STEP_MS) {
      if (disposed || !Number.isFinite(nowMs)) return;
      open(nowMs);
      if (Number.isFinite(expectedStepMs) && expectedStepMs > expectedMax)
        expectedMax = expectedStepMs;
      if (Number.isFinite(lastStepAt)) {
        const gap = nowMs - lastStepAt;
        /*
         * Um intervalo maior que a janela e o laco que DORMIU (aba oculta),
         * nao um passo atrasado: descartado. UMA PAUSA MAIS CURTA QUE A
         * JANELA NAO SE DISTINGUE SOZINHA de um passo lento (26/09/2026):
         * os motores suspendem o laco em `movestart` e acordam em
         * `moveend`, e o primeiro passo depois do arraste media a duracao
         * do arraste — tres arrastes de 0,5-1,9 s em ~6 s derrubavam para
         * 'lite' um aparelho que nao engasgou. Por isso quem sabe que vai
         * pausar avisa (`markGap`), e o proximo passo nao produz intervalo.
         */
        if (gap >= 0 && gap < windowMs) intervals.push(gap);
      }
      lastStepAt = nowMs;
      rotate(nowMs);
    },
    recordLongTask(durationMs, nowMs) {
      if (disposed || !Number.isFinite(durationMs) || durationMs <= 0) return;
      if (!Number.isFinite(nowMs)) return;
      open(nowMs);
      longTaskMs += durationMs;
      rotate(nowMs);
    },
    markGap() {
      if (disposed) return;
      lastStepAt = Number.NaN;
    },
    setPreference(mode) {
      if (disposed || preference === mode) return;
      preference = mode;
      announce("preference");
    },
    setDeviceLite(lite) {
      if (disposed || deviceLite === lite) return;
      deviceLite = lite;
      announce("device");
    },
    effective: effectiveOf,
    automatic: () => automatic,
    dispose() {
      disposed = true;
    },
  };
}

/**
 * Liga o observador de tarefas longas do navegador ao medidor. Devolve a
 * funcao que o desliga. Sem `PerformanceObserver` (ou sem 'longtask' na lista
 * suportada — Firefox e Safari ainda nao tem) nao observa nada e nao finge:
 * o medidor fica so com o intervalo entre passos.
 */
export function observeLongTasks(
  record: (durationMs: number, nowMs: number) => void,
  runtime: {
    PerformanceObserver?: typeof PerformanceObserver;
    now: () => number;
  } = {
    PerformanceObserver:
      typeof PerformanceObserver === "undefined"
        ? undefined
        : PerformanceObserver,
    now: () => performance.now(),
  },
): () => void {
  const Observer = runtime.PerformanceObserver;
  if (!Observer) return () => {};
  const supported = (
    Observer as { supportedEntryTypes?: readonly string[] }
  ).supportedEntryTypes;
  if (supported && !supported.includes("longtask")) return () => {};
  let observer: PerformanceObserver | null = null;
  try {
    observer = new Observer((list) => {
      for (const entry of list.getEntries()) {
        record(entry.duration, entry.startTime + entry.duration);
      }
    });
    observer.observe({ type: "longtask", buffered: false });
  } catch {
    // O navegador declarou suporte e recusou: segue sem tarefas longas.
    observer = null;
  }
  return () => {
    observer?.disconnect();
    observer = null;
  };
}

export interface RichMarkerCandidate {
  id: string;
  lng: number;
  lat: number;
}

export interface PickRichMarkersOptions {
  selectedId: string | null;
  /** O id do pino que carrega o foco do teclado, se algum. */
  focusedId: string | null;
  /** O centro da tela em graus; `null` = sem camera ainda (ordem de entrada). */
  center: { lng: number; lat: number } | null;
  max?: number;
}

/**
 * Quem fica RICO: o selecionado, o focado, e depois os mais proximos do
 * centro da tela, ate `max`. Distancia em graus corrigida pela latitude —
 * ordenar, nao medir; por isso nao precisa de haversine. Determinista: com
 * empate vale a ordem de entrada.
 */
export function pickRichMarkers(
  candidates: readonly RichMarkerCandidate[],
  options: PickRichMarkersOptions,
): Set<string> {
  const max = Math.max(0, options.max ?? MAX_RICH_MARKERS);
  const rich = new Set<string>();
  if (max === 0) return rich;
  const ids = new Set(candidates.map((candidate) => candidate.id));
  for (const pinned of [options.selectedId, options.focusedId]) {
    if (pinned !== null && ids.has(pinned) && rich.size < max) rich.add(pinned);
  }
  if (rich.size >= max) return rich;
  const center = options.center;
  const rest = candidates.filter((candidate) => !rich.has(candidate.id));
  if (center) {
    const scale = Math.cos((center.lat * Math.PI) / 180) || 1e-6;
    const ranked = rest
      .map((candidate, order) => {
        const dx =
          (candidate.lng - center.lng + 540) % 360 - 180;
        const dy = candidate.lat - center.lat;
        return { id: candidate.id, order, d: (dx * scale) ** 2 + dy ** 2 };
      })
      .sort((a, b) => a.d - b.d || a.order - b.order);
    for (const entry of ranked) {
      if (rich.size >= max) break;
      rich.add(entry.id);
    }
    return rich;
  }
  for (const candidate of rest) {
    if (rich.size >= max) break;
    rich.add(candidate.id);
  }
  return rich;
}

/**
 * Escreve o modo EFETIVO na raiz (`.rd-page`, ou o proprio host fora dela —
 * ver `mapBusyTarget`). So escreve na transicao.
 */
export function applyMapQualityAttribute(
  target: Element | null,
  mode: EffectiveMapQuality,
): void {
  if (!target) return;
  if (target.getAttribute(MAP_QUALITY_ATTRIBUTE) === mode) return;
  target.setAttribute(MAP_QUALITY_ATTRIBUTE, mode);
}

export function clearMapQualityAttribute(target: Element | null): void {
  target?.removeAttribute(MAP_QUALITY_ATTRIBUTE);
}
