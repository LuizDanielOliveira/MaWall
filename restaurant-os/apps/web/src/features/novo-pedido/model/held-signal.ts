/*
 * O LADO LEVE DOS RASCUNHOS EM ESPERA: o que a porta precisa (contar,
 * avisar quando muda, apagar no logout) e o estado que a porta e o modal
 * dividem nesta aba. Viaja com a porta (fecho de Pedidos e da Tela de Tudo);
 * a escrita mora em `draft-store.ts`, que chega com o modal.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Draft, Owner } from "./draft";

export const HELD_PREFIX = "mawall:novo-pedido:v1:";
export const HELD_TTL_MS = 12 * 60 * 60 * 1000;
/**
 * O rascunho aberto renova `savedAt` a cada ~10 s (batimento). Vivo de outra
 * aba com batimento mais novo que isto esta "Aberto em outra aba": nao se
 * retoma nem se apaga daqui.
 */
export const LIVE_MS = 30_000;

export type Stored = Draft & { live?: string };
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem"> & {
  key?: (index: number) => string | null;
  readonly length?: number;
};

/** Identidade desta aba: o rascunho vivo dela nao aparece na lista dela. */
export const TAB = Math.random().toString(36).slice(2, 10);
/** Sem armazenamento (aba privada, cota cheia), os rascunhos ficam aqui. */
export const memory = new Map<string, string>();
/** Chaves cuja ultima escrita falhou no armazenamento: a memoria manda nelas. */
export const memoryOnly = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** O ultimo descarte, para o "Desfazer" (alguns segundos). */
export const discard: { last: { owner: string; draft: Draft; until: number; reason?: "full" } | null } = { last: null };

export function heldKey(owner: Owner) {
  return `${HELD_PREFIX}${owner.tenantId}:${owner.branchId}:${owner.userId}`;
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readRaw(key: string, storage: StorageLike | null): string | null {
  if (memoryOnly.has(key)) return memory.get(key) ?? null;
  if (storage) {
    try {
      return storage.getItem(key);
    } catch {
      /* cai na memoria */
    }
  }
  return memory.get(key) ?? null;
}

export function emitHeld() {
  version += 1;
  for (const listener of [...listeners]) listener();
}

function sameOwner(left: Owner | undefined, right: Owner) {
  return Boolean(
    left &&
      left.tenantId === right.tenantId &&
      left.branchId === right.branchId &&
      left.userId === right.userId,
  );
}

/** Vivo de outra aba com batimento recente: aberto la, nao aqui. */
export function liveElsewhere(draft: Stored, now: number) {
  return Boolean(draft.live && draft.live !== TAB && now - draft.savedAt < LIVE_MS);
}

/**
 * Os rascunhos guardados desta pessoa que ainda valem (12 h). O que venceu
 * sai tambem do disco na leitura (nome, telefone e endereco nao ficam).
 */
export function readAll(owner: Owner, storage: StorageLike | null, now: number): Stored[] {
  const key = heldKey(owner);
  const raw = readRaw(key, storage);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { v?: number; drafts?: unknown[] };
    if (parsed?.v !== 1 || !Array.isArray(parsed.drafts)) return [];
    const kept = parsed.drafts.filter((value): value is Stored => {
      const draft = value as Partial<Stored> | null;
      return Boolean(
        draft &&
          draft.v === 1 &&
          typeof draft.key === "string" &&
          Array.isArray(draft.lines) &&
          typeof draft.savedAt === "number" &&
          now - draft.savedAt < HELD_TTL_MS &&
          sameOwner(draft.owner, owner),
      );
    });
    if (kept.length < parsed.drafts.length && storage && !memoryOnly.has(key)) {
      try {
        if (kept.length) storage.setItem(key, JSON.stringify({ v: 1, drafts: kept }));
        else storage.removeItem(key);
      } catch {
        /* a proxima escrita do modal compacta */
      }
    }
    return kept;
  } catch {
    return [];
  }
}

/** Quantos em espera (sem o que esta aberto nesta aba). */
export function heldCount(owner: Owner | null) {
  if (!owner) return 0;
  return readAll(owner, browserStorage(), Date.now()).filter((draft) => draft.live !== TAB).length;
}

export function pendingDiscard(owner: Owner | null): (Draft & { full?: boolean }) | null {
  const last = discard.last;
  if (!owner || !last) return null;
  if (last.owner !== heldKey(owner) || Date.now() > last.until) return null;
  return last.reason === "full" ? { ...last.draft, full: true } : last.draft;
}

function removeKeys(storage: StorageLike | null, doomed: (key: string) => boolean) {
  if (!storage?.key || typeof storage.length !== "number") return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && doomed(key)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    /* armazenamento bloqueado: a memoria ja foi limpa */
  }
}

/** Sair da conta apaga os rascunhos de TODOS deste aparelho (LGPD). */
export function purgeAllHeld(storage: StorageLike | null = browserStorage()) {
  for (const key of [...memory.keys()]) {
    if (key.startsWith(HELD_PREFIX)) memory.delete(key);
  }
  memoryOnly.clear();
  discard.last = null;
  removeKeys(storage, (key) => key.startsWith(HELD_PREFIX));
  emitHeld();
}

/** Ao abrir: rascunho de outra pessoa (aparelho compartilhado) nao fica. */
export function purgeForeignHeld(owner: Owner, storage: StorageLike | null = browserStorage()) {
  const mine = heldKey(owner);
  // Os enderecos usados ha pouco moram em `${mine}:recent`: sao do mesmo dono.
  removeKeys(storage, (key) => key.startsWith(HELD_PREFIX) && key !== mine && !key.startsWith(`${mine}:`));
}

let listening = false;
/** Para `useSyncExternalStore`: muda quando a lista muda (nesta aba ou noutra). */
export function subscribeHeld(listener: () => void) {
  if (!listening && typeof window !== "undefined") {
    listening = true;
    window.addEventListener("storage", (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(HELD_PREFIX)) emitHeld();
    });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function heldVersion() {
  return version;
}
