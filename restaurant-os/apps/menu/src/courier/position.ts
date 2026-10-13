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

export type GeoFix = Readonly<{
  lat: number;
  lng: number;
  accuracyMeters?: number;
  recordedAt?: string;
}>;

/**
 * O que aconteceu com uma posicao entregue ao servidor.
 *
 *   sent ........ gravada: a tela pode dizer "ultima posicao ha N s";
 *   discarded ... o servidor recusou a coordenada (`COURIER_POSITION_UNUSABLE`).
 *                 Nao e erro de rede nem culpa do motoboy, e nao ha nada que
 *                 ele possa fazer — o ritmo continua e a tela fica calada, em
 *                 vez de acusar uma falha que nao existe.
 */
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
  onStatus: (status: PositionStatus, at?: number) => void;
  now: () => number;
  setInterval: (handler: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
  intervalMs?: number;
  precise?: () => boolean;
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
  let inFlight: { phase: "reading" | "sending" } | null = null;
  let generation = 0;

  const stop = () => {
    if (!active) return;
    active = false;
    generation++;
    // Mobile browsers can discard a pending GPS callback when suspending a
    // page. A renewed consent must not wait forever for that old reading.
    // An HTTP request already sent retains its lock until its own deadline.
    if (inFlight?.phase === "reading") inFlight = null;
    if (timer !== null) deps.clearInterval(timer);
    timer = null;
    deps.onStatus("off");
  };

  const tick = () => {
    if (!active || !deps.geolocation || inFlight) return;
    /*
     * O GUARDA COMECA NA PERGUNTA, nao na resposta.
     *
     * `getCurrentPosition` pode levar ate os 20 s do timeout, e ate
     * 19/09/2026 `inFlight` so era marcado dentro do callback de sucesso: duas
     * batidas de 30 s conseguiam ter duas leituras em voo ao mesmo tempo, dois
     * POSTs em disputa, e o mapa do restaurante podendo receber a mais velha
     * por ultimo. Solto UMA vez, seja qual for o desfecho — leitura boa,
     * leitura tardia depois de `stop()`, ou erro do aparelho.
     */
    const request = { phase: "reading" as "reading" | "sending" };
    inFlight = request;
    const requestGeneration = generation;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (inFlight === request) inFlight = null;
    };
    try {
      deps.geolocation.getCurrentPosition(
        (position) => {
          if (!active || requestGeneration !== generation) {
            release();
            return;
          }
          const recorded =
            typeof position.timestamp === "number"
              ? new Date(position.timestamp)
              : null;
          request.phase = "sending";
          // A host adapter can fail synchronously as well as reject a promise.
          const send = async () => {
            return deps.send({
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              ...(typeof position.coords.accuracy === "number" &&
              Number.isFinite(position.coords.accuracy) &&
              position.coords.accuracy >= 0
                ? { accuracyMeters: position.coords.accuracy }
                : {}),
              ...(recorded && Number.isFinite(recorded.getTime())
                ? { recordedAt: recorded.toISOString() }
                : {}),
            });
          };
          void send()
            .then((outcome) => {
              // Descartada nao vira "enviada": dizer "ultima posicao ha 3 s"
              // sobre uma coordenada que o servidor jogou fora seria a tela
              // afirmando o que o mapa do restaurante nao mostra.
              if (
                active &&
                requestGeneration === generation &&
                outcome !== "discarded"
              ) {
                deps.onStatus("sent", deps.now());
              }
            })
            .catch(() => {
              if (active && requestGeneration === generation)
                deps.onStatus("failed");
            })
            .finally(release);
        },
        (error) => {
          release();
          if (!active || requestGeneration !== generation) return;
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
        {
          enableHighAccuracy: deps.precise?.() ?? false,
          maximumAge: deps.precise?.() ? 0 : 15_000,
          timeout: 20_000,
        },
      );
    } catch {
      release();
      if (active && requestGeneration === generation) deps.onStatus("failed");
    }
  };

  const start = () => {
    if (active) return;
    if (!deps.geolocation) {
      deps.onStatus("unsupported");
      return;
    }
    active = true;
    generation++;
    deps.onStatus("locating");
    tick();
    // Some embedded browsers invoke permission errors synchronously.
    if (active) timer = deps.setInterval(tick, intervalMs);
  };

  return { start, stop, running: () => active };
}
