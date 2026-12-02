/**
 * ESCRITAS DAS LOJAS: pausar e reabrir.
 *
 * Regras (especificacao + diagnostico D1, D2, D5, D6):
 *  - Otimista: no toque a copia local muda (lista de lojas e a faixa de
 *    Agora); o servidor confirma por tras. Nada trava a tela.
 *  - Sucesso aplica o `stores` que o servidor devolve (sem reler listas).
 *  - Resultado por canal: o que falhou volta ao que o servidor diz e fica com
 *    a frase na propria linha ("iFood nao pausou") e "Tentar de novo".
 *  - Erro de transporte (sem resposta): so os pares do pedido voltam ao que
 *    eram antes do toque; "Tentar de novo" repete a MESMA intencao com a
 *    MESMA chave (o servidor nao executa duas vezes).
 *  - Prazo de 8 s estourado: "Ainda enviando" e nova tentativa automatica com
 *    a mesma chave (ate 3 no total). Nunca fecha a folha sem resposta.
 *  - Toque duplo: a mesma intencao (ou os mesmos pares, do mesmo tipo) em
 *    voo devolve a escrita que ja esta indo.
 *  - "Desfazer" (pausa) e "Pausar de novo" (reabrir) por 10 s.
 *
 * O estado das escritas mora fora do React (`useSyncExternalStore`): a folha
 * pode fechar e abrir de novo sem perder o retorno, e a faixa de Agora le o
 * mesmo estado.
 */
import { useMemo, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  DONO_UNDO_MS,
  applyPause,
  applyReopen,
  homeStoresFrom,
  intentRequests,
  makeIntent,
  readWriteResult,
  repauseIntent,
  retryIntent,
  rollbackPairs,
  undoPauseIntent,
  type DonoIntent,
  type DonoOutcome,
} from "../../lib/dono-stores-model";
import { persistSoon } from "./cache";
import { serverNow } from "./clock";
import { DonoHttpError, newIntentKey, postJson } from "./http";
import { donoKeys } from "./queries";
import type { OwnerBootstrap, OwnerHome, OwnerStores, OwnerStoreWriteResult, PauseTiming, StorePair } from "./types";

export type WritePhase = "sending" | "slow" | "done" | "partial" | "failed";

export type WriteState = {
  /** A chave da intencao (a mesma do `Idempotency-Key`). */
  id: string;
  kind: "pause" | "reopen";
  intent: DonoIntent;
  phase: WritePhase;
  outcome: DonoOutcome | null;
  error: DonoHttpError | null;
  /** A lista de lojas antes do toque (para desfazer e "pausar de novo"). */
  snapshot: OwnerStores | null;
  startedAt: number;
  finishedAt: number | null;
  /** Ate quando "Desfazer" / "Pausar de novo" aparece (relogio do aparelho). */
  undoUntil: number | null;
};

export type PairWrite = {
  id: string;
  kind: "pause" | "reopen";
  phase: "sending" | "slow" | "ok" | "failed";
  /** Frase do servidor para o par que falhou, quando houver. */
  message: string | null;
  error: DonoHttpError | null;
};

const MAX_ATTEMPTS = 3;
const KEEP = 12;

/* ------------------------------------------------------- estado externo */

let states: WriteState[] = [];
const listeners = new Set<() => void>();
const running = new Map<string, Promise<WriteState>>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getStates = () => states;

function put(next: WriteState): void {
  const rest = states.filter((item) => item.id !== next.id);
  states = [next, ...rest].slice(0, KEEP);
  emit();
}

function patch(id: string, change: Partial<WriteState>): WriteState | null {
  const current = states.find((item) => item.id === id);
  if (!current) return null;
  const next = { ...current, ...change };
  states = states.map((item) => (item.id === id ? next : item));
  emit();
  return next;
}

const pairId = (pair: StorePair) => `${pair.storeId}\u0000${pair.channel}`;
const samePairs = (a: readonly StorePair[], b: readonly StorePair[]) => {
  if (a.length !== b.length) return false;
  const set = new Set(a.map(pairId));
  return b.every((pair) => set.has(pairId(pair)));
};

/** O estado mais recente que toca um par (para a linha do canal). */
export function pairWriteOf(list: readonly WriteState[], pair: StorePair): PairWrite | null {
  const id = pairId(pair);
  for (const state of list) {
    if (!state.intent.pairs.some((item) => pairId(item) === id)) continue;
    if (state.phase === "sending" || state.phase === "slow") {
      return { id: state.id, kind: state.kind, phase: state.phase, message: null, error: null };
    }
    if (state.phase === "failed" && !state.outcome) {
      return { id: state.id, kind: state.kind, phase: "failed", message: null, error: state.error };
    }
    const failed = state.outcome?.failed.find((item) => pairId(item) === id);
    if (failed) return { id: state.id, kind: state.kind, phase: "failed", message: failed.message, error: null };
    return { id: state.id, kind: state.kind, phase: "ok", message: null, error: null };
  }
  return null;
}

/* ------------------------------------------------------------- escrita */

function userName(client: QueryClient): string | null {
  return client.getQueryData<OwnerBootstrap>(donoKeys.bootstrap)?.user?.name ?? null;
}

function setStores(client: QueryClient, stores: OwnerStores): void {
  client.setQueryData(donoKeys.stores, stores);
  // A faixa de Agora acompanha a lista (Agora sempre mostra todas as lojas).
  client.setQueryData<OwnerHome>(donoKeys.home(null), (home) =>
    home ? { ...home, stores: homeStoresFrom(stores, serverNow()) } : home,
  );
}

function optimistic(client: QueryClient, intent: DonoIntent): OwnerStores | null {
  const before = client.getQueryData<OwnerStores>(donoKeys.stores) ?? null;
  if (!before) {
    // Reabrir pela faixa de Agora sem a lista no cache: a faixa muda ja.
    if (intent.kind === "reopen") {
      const ids = new Set(intent.pairs.map(pairId));
      client.setQueryData<OwnerHome>(donoKeys.home(null), (home) =>
        home
          ? {
              ...home,
              stores: {
                ...home.stores,
                issues: home.stores.issues.filter((issue) => !ids.has(pairId(issue))),
              },
            }
          : home,
      );
    }
    return null;
  }
  const now = serverNow();
  let untilIso: string | null = null;
  if (intent.kind === "pause" && intent.timing) {
    if ("untilClose" in intent.timing) untilIso = before.closesAt;
    else untilIso = new Date(now + intent.timing.minutes * 60_000).toISOString();
  }
  const next =
    intent.kind === "pause"
      ? applyPause(before, intent.pairs, { untilIso, nowIso: new Date(now).toISOString(), byName: userName(client) })
      : applyReopen(before, intent.pairs);
  setStores(client, next);
  return before;
}

function pathOf(kind: "pause" | "reopen"): string {
  return kind === "pause" ? "/owner/stores/pause" : "/owner/stores/reopen";
}

/** Falha de transporte depois de parte dos corpos ja ter dado certo. */
class PartialSendError extends Error {
  constructor(
    readonly reason: unknown,
    readonly done: OwnerStoreWriteResult[],
    readonly failedPairs: StorePair[],
  ) {
    super("DONO_PARTIAL_SEND");
  }
}

async function sendAll(intent: DonoIntent, onSlow: () => void): Promise<OwnerStoreWriteResult> {
  const requests = intentRequests(intent);
  const responses: OwnerStoreWriteResult[] = [];
  let index = 0;
  // Em sequencia: no caso comum e uma chamada so; com varias, o `stores`
  // da ultima resposta ja inclui as anteriores.
  for (const request of requests) {
    let attemptNo = 0;
    for (;;) {
      attemptNo += 1;
      try {
        responses.push(await postJson<OwnerStoreWriteResult>(pathOf(intent.kind), request.body, { idempotencyKey: request.key }));
        index += 1;
        break;
      } catch (error) {
        const kind = error instanceof DonoHttpError ? error.kind : null;
        const again = (kind === "timeout" && attemptNo < MAX_ATTEMPTS) || (kind === "server" && attemptNo < 2);
        if (!again) {
          if (responses.length === 0) throw error;
          // Os corpos seguintes nem sairam: todos os pares deles contam como falha.
          const failedPairs = requests
            .slice(index)
            .flatMap((item) => item.body.storeIds.flatMap((storeId) => item.body.channels.map((channel) => ({ storeId, channel }))));
          throw new PartialSendError(error, responses, failedPairs);
        }
        if (kind === "timeout") onSlow();
      }
    }
  }
  return {
    results: responses.flatMap((response) => response.results ?? []),
    stores: responses[responses.length - 1].stores,
  };
}

function scheduleUndoEnd(id: string, at: number): void {
  window.setTimeout(() => {
    const current = states.find((item) => item.id === id);
    if (current && current.undoUntil !== null && current.undoUntil <= Date.now()) patch(id, { undoUntil: null });
  }, Math.max(0, at - Date.now()) + 50);
}

/** Uma escrita disparada: a chave (ja na hora do toque) e o fim (nunca rejeita). */
export type WriteHandle = { id: string; done: Promise<WriteState> };

/** Dispara uma intencao. */
export function runWrite(client: QueryClient, intent: DonoIntent): WriteHandle {
  const busy = states.find(
    (item) =>
      (item.phase === "sending" || item.phase === "slow") &&
      (item.id === intent.key || (item.kind === intent.kind && samePairs(item.intent.pairs, intent.pairs))),
  );
  if (busy) return { id: busy.id, done: running.get(busy.id) ?? Promise.resolve(busy) };
  if (intent.pairs.length === 0) {
    return {
      id: intent.key,
      done: Promise.resolve({
        id: intent.key, kind: intent.kind, intent, phase: "done", outcome: { status: "done", ok: [], failed: [] },
        error: null, snapshot: null, startedAt: Date.now(), finishedAt: Date.now(), undoUntil: null,
      }),
    };
  }

  const previous = states.find((item) => item.id === intent.key);
  const snapshot = previous?.snapshot ?? client.getQueryData<OwnerStores>(donoKeys.stores) ?? null;
  const homeBefore = client.getQueryData<OwnerHome>(donoKeys.home(null)) ?? null;
  void client.cancelQueries({ queryKey: donoKeys.stores });
  optimistic(client, intent);
  put({
    id: intent.key, kind: intent.kind, intent, phase: "sending", outcome: null, error: null,
    snapshot, startedAt: Date.now(), finishedAt: null, undoUntil: null,
  });

  const promise = sendAll(intent, () => patch(intent.key, { phase: "slow" }))
    .then((result) => {
      setStores(client, result.stores);
      persistSoon(client);
      const outcome = readWriteResult(result.results, intent.pairs);
      const undoUntil = outcome.ok.length > 0 ? Date.now() + DONO_UNDO_MS : null;
      if (undoUntil) scheduleUndoEnd(intent.key, undoUntil);
      return patch(intent.key, {
        phase: outcome.status === "done" ? "done" : outcome.status === "partial" ? "partial" : "failed",
        outcome, error: null, finishedAt: Date.now(), undoUntil,
      })!;
    })
    .catch((caught: unknown) => {
      let error = caught;
      let pairsBack: StorePair[] = intent.pairs;
      if (caught instanceof PartialSendError) {
        // O que ja deu certo fica (o servidor confirmou); so o resto volta.
        error = caught.reason;
        pairsBack = caught.failedPairs;
        setStores(client, caught.done[caught.done.length - 1].stores);
      }
      const current = client.getQueryData<OwnerStores>(donoKeys.stores);
      if (current && snapshot) setStores(client, rollbackPairs(current, snapshot, pairsBack));
      else if (homeBefore) {
        // Sem a lista no cache: a faixa volta ao que era antes do toque.
        client.setQueryData<OwnerHome>(donoKeys.home(null), (home) => (home ? { ...home, stores: homeBefore.stores } : home));
      }
      const typed = error instanceof DonoHttpError ? error : new DonoHttpError("network", null);
      return patch(intent.key, { phase: "failed", outcome: null, error: typed, finishedAt: Date.now(), undoUntil: null })!;
    })
    .finally(() => {
      running.delete(intent.key);
    });
  running.set(intent.key, promise);
  return { id: intent.key, done: promise };
}

/* --------------------------------------------------------------- hooks */

/** Todas as escritas recentes (lista estavel ate mudar). */
export function useStoreWrites(): readonly WriteState[] {
  return useSyncExternalStore(subscribe, getStates, getStates);
}

export function usePauseStores() {
  const client = useQueryClient();
  return useMemo(
    () => ({
      pause: (pairs: StorePair[], timing: PauseTiming) =>
        runWrite(client, makeIntent("pause", pairs, timing, newIntentKey())),
    }),
    [client],
  );
}

export function useReopenStores() {
  const client = useQueryClient();
  return useMemo(
    () => ({
      reopen: (pairs: StorePair[]) => runWrite(client, makeIntent("reopen", pairs, null, newIntentKey())),
    }),
    [client],
  );
}

/** "Tentar de novo", "Desfazer" e "Pausar de novo" de uma escrita conhecida. */
export function useWriteActions() {
  const client = useQueryClient();
  return useMemo(
    () => ({
      retry(id: string): WriteHandle | null {
        const state = states.find((item) => item.id === id);
        if (!state || (state.phase !== "failed" && state.phase !== "partial")) return null;
        const next = retryIntent(state.intent, { error: state.error, outcome: state.outcome }, newIntentKey());
        return runWrite(client, next);
      },
      undo(id: string): WriteHandle | null {
        const state = states.find((item) => item.id === id);
        if (!state || !state.outcome || state.outcome.ok.length === 0) return null;
        if (state.undoUntil === null || state.undoUntil < Date.now()) return null;
        patch(id, { undoUntil: null });
        if (state.kind === "pause") return runWrite(client, undoPauseIntent(state.outcome, newIntentKey()));
        const closesAt = client.getQueryData<OwnerStores>(donoKeys.stores)?.closesAt ?? null;
        return runWrite(
          client,
          repauseIntent(state.snapshot, state.outcome.ok, { nowMs: serverNow(), closesAt, newKey: newIntentKey() }),
        );
      },
    }),
    [client],
  );
}

/** Para teste: zera o estado das escritas. */
export function resetWritesForTest(): void {
  states = [];
  running.clear();
  emit();
}
