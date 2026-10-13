/** Optional, bounded field measurement. Nothing is scheduled until a developer
 * explicitly starts a probe with map diagnostics enabled. No locations, tile
 * URLs, names, tokens, pixel captures or network uploads are collected. */
type Engine = "mapbox" | "leaflet";
type Scenario = "sparse" | "dense" | "tile-failure" | "context-loss";
type Events = {
  on(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
};
type Series = { values: number[]; dropped: number };
const LIMIT = 10_000;
const series = (): Series => ({ values: [], dropped: 0 });
function add(target: Series, value: number) {
  if (!Number.isFinite(value) || value < 0) return;
  if (target.values.length < LIMIT) target.values.push(value);
  else target.dropped++;
}
export function summarizeMapSamples(target: Series) {
  const sorted = target.values.slice().sort((a, b) => a - b);
  const percentile = (p: number) =>
    sorted.length
      ? sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]
      : null;
  return {
    samples: sorted.length,
    dropped: target.dropped,
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: sorted.at(-1) ?? null,
  };
}
function heapBytes(): number | null {
  const memory = (
    performance as Performance & { memory?: { usedJSHeapSize?: number } }
  ).memory;
  return typeof memory?.usedJSHeapSize === "number" &&
    Number.isFinite(memory.usedJSHeapSize)
    ? memory.usedJSHeapSize
    : null;
}
type Options = {
  durationMs: number;
  seed: number;
  scenario: Scenario;
  concurrentSuites: boolean;
};
type Report = ReturnType<typeof reportShape>;
function reportShape(
  engine: Engine,
  options: Options,
  reason: string,
  durationMs: number,
  input: Series,
  frames: Series,
  longTasks: Series,
  quality: string[],
  startHeap: number | null,
  endHeap: number | null,
  longTasksSupported: boolean,
  resourceDurations: Series,
  blocked: number,
  contextLosses: number,
) {
  const frame = summarizeMapSamples(frames);
  return {
    schema: 1,
    engine,
    ...options,
    durationMs,
    reason,
    observedAt: new Date().toISOString(),
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    inputToFrameProxyMs: summarizeMapSamples(input),
    movingRafIntervalMs: frame,
    movingRafFpsP50: frame.p50 && frame.p50 > 0 ? 1000 / frame.p50 : null,
    longTasks: {
      supported: longTasksSupported,
      ...summarizeMapSamples(longTasks),
      totalMs: longTasksSupported
        ? longTasks.values.reduce((sum, n) => sum + n, 0)
        : null,
    },
    mapProviderResourceDurationMs: summarizeMapSamples(resourceDurations),
    hiddenInterruptions: blocked,
    contextLosses,
    qualityTransitions: quality,
    jsHeap: {
      startBytes: startHeap,
      endBytes: endHeap,
      deltaBytes:
        startHeap !== null && endHeap !== null ? endHeap - startHeap : null,
    },
    limits: [
      "rAF and input-to-frame are main-thread proxies, not presented GPU frames or INP.",
      "Long tasks and JS heap describe the document, not only the map; unsupported measurements are null.",
      "Resource durations cover document requests to known map providers; no tile URLs or coordinates are exported; zero timing values do not prove a cache hit.",
      "No GPU memory, battery, native compositor, authentication or physical device certification.",
      "No hardware budget is inferred from this receipt; compare identical scenario, seed and build on the same device.",
    ],
  };
}
export type MapFieldController = {
  start(options: Options): void;
  stop(): Report | null;
  snapshot(): Report | null;
};
declare global {
  interface Window {
    __mawallMapField?: {
      probes: Partial<Record<Engine, MapFieldController>>;
      last: Report | null;
    };
  }
}

export function installMapFieldProbe({
  enabled,
  host,
  events,
  engine,
  quality,
}: {
  enabled: boolean;
  host: HTMLElement;
  events: Events;
  engine: Engine;
  quality: () => "full" | "lite" | null;
}): () => void {
  if (!enabled) return () => {};
  const registry = (window.__mawallMapField ??= { probes: {}, last: null });
  let finish: ((reason: string) => Report) | null = null;
  let last: Report | null = null;
  let disposed = false;
  const controller: MapFieldController = {
    start(options) {
      if (disposed || finish)
        throw new Error("Map probe unavailable or already running");
      if (
        !options ||
        !Number.isInteger(options.durationMs) ||
        options.durationMs < 1_000 ||
        options.durationMs > 60_000 ||
        !Number.isSafeInteger(options.seed) ||
        options.seed < 0 ||
        typeof options.concurrentSuites !== "boolean" ||
        !["sparse", "dense", "tile-failure", "context-loss"].includes(
          options.scenario,
        ) ||
        Object.keys(options).some(
          (key) =>
            !["durationMs", "seed", "scenario", "concurrentSuites"].includes(
              key,
            ),
        )
      )
        throw new Error("Invalid map probe options");
      if (document.hidden) throw new Error("Map probe requires a visible page");
      // Copy only schema fields: subsequent caller mutation cannot alter the receipt.
      const config: Options = {
        durationMs: options.durationMs,
        seed: options.seed,
        scenario: options.scenario,
        concurrentSuites: options.concurrentSuites,
      };
      const started = performance.now();
      const input = series(),
        frames = series(),
        longTasks = series(),
        resources = series();
      const heap = heapBytes();
      const transitions: string[] = [];
      const readQuality = () => {
        const q = quality();
        if (q && transitions.at(-1) !== q && transitions.length < 64)
          transitions.push(q);
      };
      readQuality();
      let moving = false,
        previousFrame: number | null = null,
        frameId = 0,
        hidden = 0,
        contextLosses = 0;
      let stopped = false;
      const pendingFrames = new Set<number>();
      const request = (cb: FrameRequestCallback) => {
        const id = requestAnimationFrame((time) => {
          pendingFrames.delete(id);
          if (!stopped) cb(time);
        });
        pendingFrames.add(id);
        return id;
      };
      const frame = (time: number) => {
        frameId = 0;
        if (!moving || document.hidden) {
          previousFrame = null;
          return;
        }
        if (previousFrame !== null) add(frames, time - previousFrame);
        previousFrame = time;
        readQuality();
        frameId = request(frame);
      };
      const onMove = () => {
        moving = true;
        if (!frameId) frameId = request(frame);
      };
      const onEnd = () => {
        moving = false;
        previousFrame = null;
        readQuality();
      };
      // Bounded to one input sample in flight; no event target or key is retained.
      let inputPending = false;
      const onInput = () => {
        if (inputPending || document.hidden) return;
        inputPending = true;
        const begin = performance.now();
        request(() =>
          request(() => {
            inputPending = false;
            add(input, performance.now() - begin);
          }),
        );
      };
      const onContextLoss = () => {
        contextLosses++;
      };
      const observers: PerformanceObserver[] = [];
      const observe = (
        type: string,
        record: (entries: PerformanceEntry[]) => void,
      ) => {
        try {
          if (
            typeof PerformanceObserver === "undefined" ||
            !PerformanceObserver.supportedEntryTypes.includes(type)
          )
            return false;
          const observer = new PerformanceObserver((list) => {
            if (!stopped) record(list.getEntries());
          });
          observer.observe({ type, buffered: false });
          observers.push(observer);
          return true;
        } catch {
          return false;
        }
      };
      const longTasksSupported = observe("longtask", (entries) => {
        for (const e of entries) add(longTasks, e.duration);
      });
      observe("resource", (entries) => {
        for (const e of entries) {
          try {
            const url = new URL(e.name);
            if (
              /(^|\.)(mapbox\.com|maptiler\.com|tile\.openstreetmap\.org)$/.test(
                url.hostname,
              )
            )
              add(resources, e.duration);
          } catch {
            /* invalid resource metadata is ignored */
          }
        }
      });
      const onHidden = () => {
        if (document.hidden) {
          hidden++;
          finish?.("page-hidden");
        }
      };
      const onPageHide = () => {
        hidden++;
        finish?.("page-hidden");
      };
      const timer = window.setTimeout(
        () => finish?.("deadline"),
        config.durationMs,
      );
      events.on("movestart", onMove);
      events.on("moveend", onEnd);
      events.on("webglcontextlost", onContextLoss);
      host.addEventListener("click", onInput, true);
      host.addEventListener("keydown", onInput, true);
      document.addEventListener("visibilitychange", onHidden);
      window.addEventListener("pagehide", onPageHide);
      finish = (reason) => {
        stopped = true;
        window.clearTimeout(timer);
        for (const id of pendingFrames) cancelAnimationFrame(id);
        pendingFrames.clear();
        for (const observer of observers) observer.disconnect();
        events.off("movestart", onMove);
        events.off("moveend", onEnd);
        events.off("webglcontextlost", onContextLoss);
        host.removeEventListener("click", onInput, true);
        host.removeEventListener("keydown", onInput, true);
        document.removeEventListener("visibilitychange", onHidden);
        window.removeEventListener("pagehide", onPageHide);
        readQuality();
        last = reportShape(
          engine,
          config,
          reason,
          performance.now() - started,
          input,
          frames,
          longTasks,
          transitions,
          heap,
          heapBytes(),
          longTasksSupported,
          resources,
          hidden,
          contextLosses,
        );
        registry.last = last;
        finish = null;
        return structuredClone(last);
      };
    },
    stop: () => finish?.("operator") ?? (last ? structuredClone(last) : null),
    snapshot: () => (last ? structuredClone(last) : null),
  };
  // One mounted delivery map per engine; stop an earlier mounted probe before
  // replacing its control, without touching that map's application listeners.
  registry.probes[engine]?.stop();
  registry.probes[engine] = controller;
  return () => {
    disposed = true;
    finish?.("unmounted");
    if (registry.probes[engine] === controller) delete registry.probes[engine];
  };
}
