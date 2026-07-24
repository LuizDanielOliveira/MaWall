import { useSyncExternalStore } from "react";

/**
 * Relógio compartilhado do KDS: UM setInterval para o quadro inteiro.
 * Apenas os componentes que exibem tempo assinam o tick de 1s — cards e
 * colunas não re-renderizam a cada segundo.
 */

const listeners = new Set<() => void>();
let nowMs = Date.now();
let timer: number | null = null;

function tick() {
  nowMs = Date.now();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (timer === null) {
    nowMs = Date.now();
    timer = window.setInterval(tick, 1_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

function getSnapshot() {
  return nowMs;
}

/** Tick de 1s — usar somente em componentes que mostram tempo. */
export function useKdsNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

let minuteCache = "";
let minuteStamp = 0;

function getMinuteSnapshot() {
  if (nowMs - minuteStamp >= 1_000) {
    minuteStamp = nowMs;
    const date = new Date(nowMs);
    minuteCache = `${String(date.getHours()).padStart(2, "0")}:${String(
      date.getMinutes(),
    ).padStart(2, "0")}`;
  }
  return minuteCache;
}

/** "20:47" — relógio de parede do modo cozinha. */
export function useKdsWallClock(): string {
  return useSyncExternalStore(subscribe, getMinuteSnapshot, getMinuteSnapshot);
}
