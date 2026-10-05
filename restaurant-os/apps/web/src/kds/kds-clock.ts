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

/*
 * ABA/JANELA OCULTA NAO TICA (04/10/2026). O tique re-renderizava os relogios
 * de todas as comandas uma vez por segundo tambem com o KDS escondido — e no
 * Mac a janela escondida agora e "oculta" de verdade (o app de mesa liga a
 * reducao de segundo plano do Chromium para o Mac nao esquentar a toa). Mesma
 * regra de `lib/live-clock.js`: oculto para; ao voltar, tica NA HORA, entao
 * ninguem ve um minuto velho.
 */
function syncVisibility() {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  if (listeners.size === 0 || document.hidden) return;
  tick();
  timer = window.setInterval(tick, 1_000);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    nowMs = Date.now();
    document.addEventListener("visibilitychange", syncVisibility);
    if (!document.hidden) timer = window.setInterval(tick, 1_000);
  }
  // Activity can reconnect this effect after rendering a retained snapshot.
  // Every new subscriber must observe the current store, including those
  // reconnecting after the first subscriber refreshed nowMs above.
  listener();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      document.removeEventListener("visibilitychange", syncVisibility);
      if (timer !== null) window.clearInterval(timer);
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
