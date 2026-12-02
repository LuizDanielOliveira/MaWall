/**
 * CACHE DO APP DO DONO: o `QueryClient` e a copia no aparelho.
 *
 * - `gcTime` 24 h; o `staleTime` de cada leitura mora em `queries.ts`.
 * - Persistencia propria (sem dependencia nova) com `dehydrate`/`hydrate` em
 *   `localStorage`: so as chaves `["dono", ...]` com sucesso, gravacao 1 s
 *   depois da ultima mudanca, tudo em try/catch (aparelho sem espaco, aba
 *   privada, armazenamento bloqueado: o app segue sem copia).
 * - Chave por usuario + filial + versao do formato: `dono/cache/v1/<u>/<f>`.
 *   Na abertura o usuario ainda nao e conhecido; o ponteiro
 *   `dono/cache/ultimo` diz qual copia pintar ANTES da rede (hidratacao
 *   sincrona na criacao do cliente: o primeiro quadro ja tem o numero).
 *   Quando o bootstrap chega com outro usuario ou outra filial, a copia velha
 *   e apagada e o cache esvaziado (`bindIdentity`).
 * - `clearPersisted` ao sair. O `clearDonoStorage` da sessao tambem apaga
 *   (prefixo `dono/`).
 * - As `ETag` das leituras vao junto na copia: a primeira leitura depois de
 *   reabrir ja pode receber 304.
 */
import { QueryClient, dehydrate, hydrate, type DehydratedState } from "@tanstack/react-query";
import { isOfflineError } from "./http";

export const CACHE_FORMAT = 1;
const PREFIX = `dono/cache/v${CACHE_FORMAT}/`;
const POINTER = "dono/cache/ultimo";
const WRITE_DELAY_MS = 1_000;
/** Copia mais velha que isto nao e pintada (o dono nao reconheceria). */
const MAX_COPY_AGE_MS = 7 * 86_400_000;
export const GC_TIME_MS = 24 * 3_600_000;

type Snapshot = {
  format: number;
  savedAt: number;
  userId: string;
  branchId: string;
  state: DehydratedState;
  etags: Record<string, string>;
};

/** ETag por caminho de leitura (vai e volta com a copia). */
export const etags = new Map<string, string>();

let identity: { userId: string; branchId: string } | null = null;
let writeTimer: number | null = null;
let unsubscribe: (() => void) | null = null;

const keyFor = (userId: string, branchId: string) =>
  `${PREFIX}${encodeURIComponent(userId)}/${encodeURIComponent(branchId)}`;

function readItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Sem espaco ou bloqueado: o app segue sem copia. */
  }
}

function removeItem(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* Nada a fazer. */
  }
}

function readSnapshot(key: string): Snapshot | null {
  const raw = readItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Snapshot> | null;
    if (
      !parsed ||
      parsed.format !== CACHE_FORMAT ||
      typeof parsed.userId !== "string" ||
      typeof parsed.branchId !== "string" ||
      !parsed.state ||
      typeof parsed.savedAt !== "number" ||
      Date.now() - parsed.savedAt > MAX_COPY_AGE_MS
    ) {
      return null;
    }
    return parsed as Snapshot;
  } catch {
    return null;
  }
}

const isDonoKey = (queryKey: readonly unknown[]) => queryKey[0] === "dono";

/** Retentativa so para falta de conexao/servidor, poucas vezes. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (isOfflineError(error)) return true;
  return error instanceof Error && "kind" in error && (error as { kind?: string }).kind === "server";
}

/** O cliente do app, ja com a copia do aparelho (se houver) hidratada. */
export function createDonoQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: GC_TIME_MS,
        retry: shouldRetry,
        retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 8_000),
        // A volta ao app e a volta da rede sao do coordenador (`lifecycle`).
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      },
      mutations: { retry: false },
    },
  });
  const pointer = readItem(POINTER);
  const snapshot = pointer ? readSnapshot(pointer) : null;
  if (snapshot) {
    try {
      hydrate(client, snapshot.state);
      etags.clear();
      for (const [path, tag] of Object.entries(snapshot.etags ?? {})) {
        if (typeof tag === "string") etags.set(path, tag);
      }
      identity = { userId: snapshot.userId, branchId: snapshot.branchId };
    } catch {
      removeItem(pointer!);
    }
  }
  return client;
}

/** Quem esta usando o app (do bootstrap). Troca de pessoa ou filial = cache novo. */
export function bindIdentity(client: QueryClient, userId: string, branchId: string): void {
  if (identity && identity.userId === userId && identity.branchId === branchId) {
    writeItem(POINTER, keyFor(userId, branchId));
    return;
  }
  if (identity) {
    // Outra pessoa (ou outra filial) no mesmo aparelho: nada da anterior fica.
    removeItem(keyFor(identity.userId, identity.branchId));
    const keep = client.getQueryData(["dono", "bootstrap"]);
    client.removeQueries({ predicate: (query) => isDonoKey(query.queryKey) });
    if (keep) client.setQueryData(["dono", "bootstrap"], keep);
    etags.clear();
  }
  identity = { userId, branchId };
  writeItem(POINTER, keyFor(userId, branchId));
  scheduleWrite(client);
}

function writeNow(client: QueryClient): void {
  writeTimer = null;
  if (!identity) return;
  try {
    const state = dehydrate(client, {
      shouldDehydrateQuery: (query) => isDonoKey(query.queryKey) && query.state.status === "success",
      shouldDehydrateMutation: () => false,
    });
    const snapshot: Snapshot = {
      format: CACHE_FORMAT,
      savedAt: Date.now(),
      userId: identity.userId,
      branchId: identity.branchId,
      state,
      etags: Object.fromEntries(etags),
    };
    writeItem(keyFor(identity.userId, identity.branchId), JSON.stringify(snapshot));
  } catch {
    /* Copia nao gravada: a proxima mudanca tenta de novo. */
  }
}

function scheduleWrite(client: QueryClient): void {
  if (writeTimer !== null) window.clearTimeout(writeTimer);
  writeTimer = window.setTimeout(() => writeNow(client), WRITE_DELAY_MS);
}

/** Liga a gravacao atrasada. Devolve quem desliga. */
export function startPersistence(client: QueryClient): () => void {
  unsubscribe?.();
  const stop = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    if (!isDonoKey(event.query.queryKey)) return;
    scheduleWrite(client);
  });
  // Pagina indo para o segundo plano: grava ja (o iPhone pode matar o app).
  const flush = () => {
    if (document.visibilityState === "hidden" && writeTimer !== null) {
      window.clearTimeout(writeTimer);
      writeNow(client);
    }
  };
  document.addEventListener("visibilitychange", flush);
  unsubscribe = () => {
    stop();
    document.removeEventListener("visibilitychange", flush);
  };
  return () => {
    unsubscribe?.();
    unsubscribe = null;
  };
}

/** Grava agora uma mudanca feita a mao no cache (escrita otimista confirmada). */
export function persistSoon(client: QueryClient): void {
  scheduleWrite(client);
}

/**
 * Sessao acabou (sem ser por "Sair"): a copia fica, mas o ponteiro sai. Assim
 * quem entrar depois neste aparelho nao ve, nem por um quadro, os numeros da
 * pessoa anterior; e nada mais e gravado ate o proximo bootstrap.
 */
export function forgetPointer(): void {
  if (writeTimer !== null) {
    window.clearTimeout(writeTimer);
    writeTimer = null;
  }
  removeItem(POINTER);
  identity = null;
}

/** Sair: apaga a copia desta pessoa, o ponteiro e o cache em memoria. */
export function clearPersisted(client?: QueryClient): void {
  if (writeTimer !== null) {
    window.clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (identity) removeItem(keyFor(identity.userId, identity.branchId));
  removeItem(POINTER);
  identity = null;
  etags.clear();
  client?.removeQueries({ predicate: (query) => isDonoKey(query.queryKey) });
}
