import { useSyncExternalStore } from "react";

/**
 * Relógio compartilhado do KDS: UM setInterval para o quadro inteiro.
 * Apenas os componentes que exibem tempo assinam o tick de 1s — cards e
 * colunas não re-renderizam a cada segundo.
 */

const listeners = new Set<() => void>();
/*
 * A HORA DO SERVIDOR (pronto pelo tempo, cacada de 16/11/2026, H3a-1). O
 * "deve estar pronto" e o prazo de cada comanda sao instantes do servidor; o
 * relogio contava pelo `Date.now` do aparelho. Com o aparelho 10 min
 * adiantado, a faixa "Ja deu o tempo" e o anel em atencao acendiam 8 min antes
 * da Tela de Tudo, que ja contava pela hora do servidor. Agora o tique soma a
 * diferenca servidor - aparelho medida na resposta de GET /kitchen/ready-clock
 * (`setKdsServerTime`, chamada pelo board); sem medida, 0 e o de sempre. So o
 * desfazer de 5 s le o aparelho: o `commitAt` dele nasce do `Date.now`.
 */
let offsetMs = 0;
let nowMs = Date.now();
let timer: number | null = null;
const offsetListeners = new Set<() => void>();

function tick() {
  nowMs = Date.now() + offsetMs;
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
    nowMs = Date.now() + offsetMs;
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

/**
 * Tick de 1s, na hora do SERVIDOR — usar somente em componentes que mostram
 * tempo. O desfazer de 5 s compara com o `Date.now` do aparelho.
 */
export function useKdsNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Abaixo disto a medida nova e so latencia: fica a diferenca que ja estava. */
const OFFSET_JITTER_MS = 2_000;

/**
 * Mede a diferenca servidor - aparelho pela resposta do relogio do pronto:
 * `serverNow` da resposta e `receivedAt` (o `dataUpdatedAt` da consulta, hora
 * do APARELHO na chegada). Resposta sem hora, ilegivel ou sem chegada: nada
 * muda. A diferenca nova redesenha os relogios na hora, sem esperar o tique.
 */
export function setKdsServerTime(
  serverNow: string | null | undefined,
  receivedAt: number | null | undefined,
): void {
  if (!serverNow || typeof receivedAt !== "number") return;
  const server = Date.parse(serverNow);
  if (!Number.isFinite(server) || !Number.isFinite(receivedAt) || receivedAt <= 0) {
    return;
  }
  const measured = Math.round(server - receivedAt);
  if (Math.abs(measured - offsetMs) < OFFSET_JITTER_MS) return;
  offsetMs = measured;
  tick();
  offsetListeners.forEach((listener) => listener());
}

/** A diferenca servidor - aparelho em vigor (0 sem medida). */
export function kdsServerOffsetMs(): number {
  return offsetMs;
}

function subscribeOffset(listener: () => void) {
  offsetListeners.add(listener);
  return () => {
    offsetListeners.delete(listener);
  };
}

/** A diferenca, para o relogio grosso do board: muda so quando a medida muda. */
export function useKdsServerOffset(): number {
  return useSyncExternalStore(subscribeOffset, kdsServerOffsetMs, kdsServerOffsetMs);
}

let minuteCache = "";
let minuteStamp = 0;

function getMinuteSnapshot() {
  // `abs`: a diferenca do servidor pode levar o relogio para tras.
  if (Math.abs(nowMs - minuteStamp) >= 1_000) {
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
