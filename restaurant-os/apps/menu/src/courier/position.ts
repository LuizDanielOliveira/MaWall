/**
 * Explicit position sharing: one fresh GPS reading/request at a time.
 * app.ts owns consent, visibility and connectivity. getCurrentPosition keeps
 * the sampling budget bounded; high accuracy does not enable route history.
 */
import type { PositionStatus } from "./state.ts";

export type GeoFix = Readonly<{
  lat: number;
  lng: number;
  accuracyMeters?: number;
  recordedAt?: string;
}>;

/** A discarded fix must never refresh the displayed observation time. */
export type PositionOutcome = "sent" | "discarded";

export type GeolocationLike = Readonly<{
  getCurrentPosition(
    onFix: (position: {
      coords: { latitude: number; longitude: number; accuracy?: number };
      timestamp?: number;
    }) => void,
    onError: (error: { code: number }) => void,
    options?: PositionOptions,
  ): void;
}>;

export type PositionSharerDeps = Readonly<{
  geolocation: GeolocationLike | null;
  send: (fix: GeoFix) => Promise<PositionOutcome>;
  onStatus: (status: PositionStatus, at?: number, observedAt?: number) => void;
  now: () => number;
  wallNow?: () => number;
  setInterval: (handler: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
  intervalMs?: number | (() => number);
}>;

type PausedStatus = "off" | "paused" | "offline";
export type PositionSharer = Readonly<{
  /** Repeated calls update cadence without duplicating reads or timers. */
  start(): void;
  stop(status?: PausedStatus): void;
  running(): boolean;
}>;

export const POSITION_INTERVAL_MS = 30_000;
export const POSITION_ROUTE_INTERVAL_MS = 10_000;
const PERMISSION_DENIED = 1;

export function createPositionSharer(deps: PositionSharerDeps): PositionSharer {
  let active = false;
  let timer: unknown = null;
  let scheduledMs = 0;
  let inFlight: { phase: "reading" | "sending" } | null = null;
  let generation = 0;
  let resumePending = false;
  let wasPaused = false;
  let idleStatus: PausedStatus | null = "off";

  const clearTimer = () => {
    if (timer !== null) deps.clearInterval(timer);
    timer = null;
  };
  const stop = (status: PausedStatus = "off") => {
    if (!active && idleStatus === status) return;
    active = false;
    generation++;
    resumePending = false;
    wasPaused = status !== "off";
    idleStatus = status;
    // A suspended mobile browser may never return the old GPS callback.
    // An HTTP request already sent retains its lock until its own deadline.
    if (inFlight?.phase === "reading") inFlight = null;
    clearTimer();
    deps.onStatus(status);
  };

  const tick = () => {
    if (!active || !deps.geolocation || inFlight) return;
    const request = { phase: "reading" as "reading" | "sending" };
    inFlight = request;
    const requestGeneration = generation;
    let released = false;
    let answered = false;
    const release = () => {
      if (released) return;
      released = true;
      if (inFlight !== request) return;
      inFlight = null;
      // Returning from another app while an old POST settles should obtain
      // a new reading immediately, not wait an additional polling interval.
      if (active && resumePending) {
        resumePending = false;
        tick();
      }
    };
    try {
      deps.geolocation.getCurrentPosition(
        (position) => {
          if (answered) return;
          answered = true;
          if (!active || requestGeneration !== generation) {
            release();
            return;
          }
          const recorded =
            typeof position.timestamp === "number"
              ? new Date(position.timestamp)
              : null;
          const hasTimestamp =
            recorded !== null && Number.isFinite(recorded.getTime());
          // Bridge the actual device timestamp to the monotonic UI clock.
          // Network latency is included in its age, never reset by the ACK.
          const observedAt = hasTimestamp
            ? deps.now() -
              Math.max(0, (deps.wallNow?.() ?? Date.now()) - recorded.getTime())
            : undefined;
          request.phase = "sending";
          const send = async () =>
            deps.send({
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              ...(typeof position.coords.accuracy === "number" &&
              Number.isFinite(position.coords.accuracy) &&
              position.coords.accuracy >= 0
                ? { accuracyMeters: position.coords.accuracy }
                : {}),
              ...(hasTimestamp ? { recordedAt: recorded.toISOString() } : {}),
            });
          void send()
            .then((outcome) => {
              if (!active || requestGeneration !== generation) return;
              if (outcome === "discarded") deps.onStatus("discarded");
              else deps.onStatus("sent", deps.now(), observedAt);
            })
            .catch(() => {
              if (active && requestGeneration === generation)
                deps.onStatus("failed");
            })
            .finally(release);
        },
        (error) => {
          if (answered) return;
          answered = true;
          release();
          if (!active || requestGeneration !== generation) return;
          if (error.code === PERMISSION_DENIED) {
            active = false;
            idleStatus = "off";
            clearTimer();
            deps.onStatus("denied");
          } else deps.onStatus("failed");
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
      );
    } catch {
      if (answered) return;
      answered = true;
      release();
      if (active && requestGeneration === generation) deps.onStatus("failed");
    }
  };

  const schedule = () => {
    const intervalMs =
      typeof deps.intervalMs === "function"
        ? deps.intervalMs()
        : (deps.intervalMs ?? POSITION_INTERVAL_MS);
    if (timer !== null && intervalMs === scheduledMs) return;
    clearTimer();
    scheduledMs = intervalMs;
    timer = deps.setInterval(tick, intervalMs);
  };
  const start = () => {
    if (active) {
      schedule();
      return;
    }
    if (!deps.geolocation) {
      deps.onStatus("unsupported");
      return;
    }
    active = true;
    idleStatus = null;
    generation++;
    deps.onStatus(wasPaused ? "resuming" : "locating");
    wasPaused = false;
    resumePending = inFlight !== null;
    tick();
    // Embedded browsers can report permission errors synchronously.
    if (active) schedule();
  };

  return { start, stop, running: () => active };
}
