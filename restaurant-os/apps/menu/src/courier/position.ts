/**
 * COMPARTILHAR A POSICAO — opt-in, a cada 30 s, e nunca um byte sem pedido.
 *
 * Este modulo nao sabe de DOM nem de consentimento: ele so anda quando alguem
 * chama `start()`, e quem chama e `app.ts`, depois de conferir que o
 * interruptor esta ligado E a pagina esta visivel. Parar e sempre imediato
 * (`stop()`), e uma leitura que chegue depois de parar e descartada.
 *
 * `getCurrentPosition` a cada 30 s, e nao `watchPosition`: o contrato e
 * "uma posicao a cada 30 s, nao mais", e o watch entrega dezenas por minuto
 * que teriam de ser filtradas de qualquer jeito. O primeiro envio e imediato,
 * para o mapa nao esperar meio minuto por um ponto que ja existe.
 *
 * Tudo injetavel (geolocalizacao, relogio, temporizadores, envio) para a
 * regra "nao envia sem consentimento" ser provada em `node --test`.
 */

import type { PositionStatus } from "./state.ts";

export type GeoFix = Readonly<{ lat: number; lng: number }>;

export type GeolocationLike = Readonly<{
  getCurrentPosition(
    onFix: (position: { coords: { latitude: number; longitude: number } }) => void,
    onError: (error: { code: number }) => void,
    options?: PositionOptions,
  ): void;
}>;

export type PositionSharerDeps = Readonly<{
  geolocation: GeolocationLike | null;
  send: (fix: GeoFix) => Promise<void>;
  onStatus: (status: PositionStatus, at?: number) => void;
  now: () => number;
  setInterval: (handler: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
  intervalMs?: number;
}>;

export type PositionSharer = Readonly<{
  start(): void;
  stop(): void;
  running(): boolean;
}>;

export const POSITION_INTERVAL_MS = 30_000;

/** `GeolocationPositionError.PERMISSION_DENIED`, sem depender do global. */
const PERMISSION_DENIED = 1;

export function createPositionSharer(deps: PositionSharerDeps): PositionSharer {
  const intervalMs = deps.intervalMs ?? POSITION_INTERVAL_MS;
  let active = false;
  let timer: unknown = null;
  let inFlight = false;

  const stop = () => {
    if (!active) return;
    active = false;
    if (timer !== null) deps.clearInterval(timer);
    timer = null;
    deps.onStatus("off");
  };

  const tick = () => {
    if (!active || !deps.geolocation || inFlight) return;
    deps.geolocation.getCurrentPosition(
      (position) => {
        if (!active) return;
        inFlight = true;
        deps
          .send({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          })
          .then(() => {
            if (active) deps.onStatus("sent", deps.now());
          })
          .catch(() => {
            if (active) deps.onStatus("failed");
          })
          .finally(() => {
            inFlight = false;
          });
      },
      (error) => {
        if (!active) return;
        if (error.code === PERMISSION_DENIED) {
          // Sem permissao nao ha o que tentar de novo: para, e a tela diz
          // onde liberar.
          active = false;
          if (timer !== null) deps.clearInterval(timer);
          timer = null;
          deps.onStatus("denied");
          return;
        }
        deps.onStatus("failed");
      },
      { enableHighAccuracy: false, maximumAge: 15_000, timeout: 20_000 },
    );
  };

  const start = () => {
    if (active) return;
    if (!deps.geolocation) {
      deps.onStatus("unsupported");
      return;
    }
    active = true;
    deps.onStatus("locating");
    tick();
    timer = deps.setInterval(tick, intervalMs);
  };

  return { start, stop, running: () => active };
}
