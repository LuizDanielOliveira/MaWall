/**
 * O CANAL DE MUDANCAS NO PORTAL (Entregas V3 3.6) — o laco, sem DOM.
 *
 * Um long-poll por vez: "mudou algo depois da revisao X?", com o X da vista
 * que a tela MOSTRA — o que mudou entre a leitura e o pedido ja tem revisao
 * maior e volta na hora (V3-SYN04). Mudou: le a vista (e confere os comandos
 * incertos); nao mudou em 25 s: pergunta de novo.
 *
 *   - rede caiu: recuo com jitter cheio de 1 s ate 30 s ("Reconectando…");
 *   - tres falhas seguidas: le a vista de 15 em 15 s, crescendo x1.5 ate 60 s
 *     com +-20 %, e tenta o canal de novo a cada 60 s;
 *   - 404: a credencial morreu (ou a rota nao existe nesta API) — quem decide
 *     e a leitura da vista, que vira "Vencido" no 404 dela (V3-SYN07);
 *   - `stop` (aba escondida, `pagehide`, link vencido, desmontagem) aborta o
 *     pedido e os relogios; `start` com o laco rodando nao abre outro
 *     (V3-SYN12). Cada volta confere a geracao: resposta de um laco parado
 *     nunca mexe em nada (V3-SYN08).
 *
 * Relogios, sorteio e rede sao injetados: os testes controlam o tempo.
 */

import { CourierRunError } from "./api.ts";

export type SyncConnection = "live" | "reconnecting" | "polling";

export type SyncDeps = Readonly<{
  /** `GET :token/changes?after=` — resolve com a revisao do servidor. */
  changes(
    after: number,
    signal: AbortSignal,
  ): Promise<Readonly<{ revision: number }>>;
  /** A leitura da vista (e a conferencia dos incertos). */
  read(): Promise<void>;
  /** A revisao da vista NA TELA — o cursor. */
  revision(): number | null;
  status(connection: SyncConnection): void;
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  random(): number;
  now(): number;
}>;

export type SyncLoop = Readonly<{
  start(): void;
  stop(): void;
  running(): boolean;
}>;

/** Falhas seguidas do canal antes de cair para a leitura periodica. */
export const CHANNEL_FAILURES = 3;
export const POLL_FIRST_MS = 15_000;
export const POLL_MAX_MS = 60_000;
/** Na leitura periodica, o canal e tentado de novo a cada minuto. */
export const CHANNEL_RETRY_MS = 60_000;

/**
 * O recuo da N-esima falha: jitter cheio entre 1 s e o teto, que dobra a cada
 * falha ate 30 s. `floorMs` e o `Retry-After` do servidor, quando ele mandou.
 */
export function backoffMs(
  failures: number,
  random: () => number,
  floorMs = 0,
): number {
  const cap = Math.min(30_000, 1_000 * 2 ** Math.max(0, failures - 1));
  return Math.max(floorMs, Math.round(1_000 + random() * (cap - 1_000)));
}

/** A N-esima espera da leitura periodica: 15 s x1.5^N ate 60 s, +-20 %. */
export function pollMs(step: number, random: () => number): number {
  const base = Math.min(POLL_MAX_MS, POLL_FIRST_MS * 1.5 ** step);
  return Math.round(base * (0.8 + 0.4 * random()));
}

export function createSync(deps: SyncDeps): SyncLoop {
  let generation = 0;
  let running = false;
  let inFlight: AbortController | null = null;
  let timer: unknown = null;
  let cancel: (() => void) | null = null;
  /** A rota nao existe nesta API: o laco nao volta ate recarregar a pagina. */
  let disabled = false;

  /** Espera `ms`; `false` quando o laco foi parado no meio. */
  const sleep = (ms: number, gen: number) =>
    new Promise<boolean>((resolve) => {
      cancel = () => resolve(false);
      timer = deps.setTimeout(() => {
        timer = cancel = null;
        resolve(gen === generation);
      }, ms);
    });

  async function loop(gen: number): Promise<void> {
    const alive = () => gen === generation;
    let failures = 0;
    let step = 0;
    let lastTry = -Infinity;
    while (alive()) {
      if (
        failures >= CHANNEL_FAILURES &&
        deps.now() - lastTry < CHANNEL_RETRY_MS
      ) {
        if (!(await sleep(pollMs(step++, deps.random), gen))) return;
        await deps.read();
        continue;
      }
      const after = deps.revision();
      if (after === null) return;
      lastTry = deps.now();
      const controller = new AbortController();
      inFlight = controller;
      try {
        const change = await deps.changes(after, controller.signal);
        if (!alive()) return;
        failures = step = 0;
        deps.status("live");
        if (change.revision > after) {
          await deps.read();
          // A leitura nao andou (falhou, ou veio velha): o canal ja disse que
          // mudou e diria de novo na hora — espera antes de perguntar.
          if (
            alive() &&
            (deps.revision() ?? -1) <= after &&
            !(await sleep(backoffMs(1, deps.random), gen))
          )
            return;
        }
      } catch (error) {
        if (!alive()) return;
        const failure = error instanceof CourierRunError ? error : null;
        if (failure?.kind === "gone") {
          // Quem diz "Vencido" e a leitura: revogado, ela tambem responde 404
          // e a pagina vira a tela de link vencido; se a vista abre, a rota e
          // que nao existe aqui, e o canal desliga.
          await deps.read();
          if (alive()) {
            disabled = true;
            stop();
          }
          return;
        }
        failures++;
        deps.status(failures >= CHANNEL_FAILURES ? "polling" : "reconnecting");
        if (
          failures < CHANNEL_FAILURES &&
          !(await sleep(
            backoffMs(
              failures,
              deps.random,
              (failure?.retryAfterSeconds ?? 0) * 1_000,
            ),
            gen,
          ))
        )
          return;
      } finally {
        if (inFlight === controller) inFlight = null;
      }
    }
  }

  function stop(): void {
    generation++;
    running = false;
    inFlight?.abort();
    inFlight = null;
    if (timer !== null) deps.clearTimeout(timer);
    timer = null;
    cancel?.();
    cancel = null;
  }

  return {
    start() {
      if (running || disabled) return;
      running = true;
      const gen = ++generation;
      void loop(gen).finally(() => {
        if (gen === generation) running = false;
      });
    },
    stop,
    running: () => running,
  };
}
