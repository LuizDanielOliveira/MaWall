/*
 * OS RASCUNHOS GUARDADOS ("Em espera"): a escrita.
 *
 * Um rascunho nunca se perde: fechar (X, Esc, veu) poe em espera; recarregar a
 * pagina com o modal aberto tambem (o rascunho aberto e gravado como "vivo"
 * desta aba, e uma aba nova o le como em espera). Apagar e so explicito, com
 * "Desfazer".
 *
 * Onde mora: `localStorage`, numa chave por tenant + filial + usuario. Cada
 * rascunho vence em 12 h, e ficam no maximo 10. O rascunho guarda nome,
 * telefone e endereco do cliente (LGPD): a porta apaga TODOS os rascunhos
 * deste aparelho quando alguem sai da conta, e ao abrir descarta o que nao e
 * do dono atual. Sem armazenamento (aba privada, cota cheia) tudo continua na
 * memoria da aba, sem erro.
 *
 * O lado leve (contar, avisar, apagar no logout) e o estado da aba moram em
 * `held-signal.ts`, que viaja com a porta; este modulo chega com o modal.
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Draft, Owner } from "./draft";
import {
  browserStorage,
  discard,
  emitHeld,
  heldKey,
  memory,
  pendingDiscard,
  readAll,
  TAB,
  type StorageLike,
  type Stored,
} from "./held-signal";

export {
  HELD_PREFIX,
  HELD_TTL_MS,
  heldCount,
  heldKey,
  heldVersion,
  pendingDiscard,
  purgeAllHeld,
  purgeForeignHeld,
  subscribeHeld,
} from "./held-signal";

export const MAX_HELD = 10;
const UNDO_MS = 6_000;

type Options = { storage?: StorageLike | null; now?: number };

function writeRaw(key: string, value: string | null, storage: StorageLike | null) {
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  if (!storage) return;
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    /* sem armazenamento: fica so na memoria desta aba */
  }
}

function writeAll(owner: Owner, drafts: Stored[], storage: StorageLike | null) {
  const kept = [...drafts].sort((a, b) => b.savedAt - a.savedAt);
  const live = kept.filter((draft) => draft.live);
  const held = kept.filter((draft) => !draft.live).slice(0, MAX_HELD);
  const all = [...live, ...held];
  writeRaw(heldKey(owner), all.length ? JSON.stringify({ v: 1, drafts: all }) : null, storage);
}

const storageOf = (options: Options) =>
  options.storage === undefined ? browserStorage() : options.storage;

/**
 * O que a pessoa ve em "Em espera": os rascunhos dela, mais novos primeiro,
 * sem o que esta aberto nesta aba. Um envio que nao teve resposta volta
 * congelado ("unknown"): a tentativa seguinte reenvia a mesma chave.
 */
export function readHeld(owner: Owner | null, options: Options = {}): Draft[] {
  if (!owner) return [];
  return readAll(owner, storageOf(options), options.now ?? Date.now())
    .filter((draft) => draft.live !== TAB)
    .map(({ live: _live, ...draft }) =>
      draft.submit?.state === "sending"
        ? { ...draft, submit: { ...draft.submit, state: "unknown" as const } }
        : draft,
    )
    .sort((a, b) => b.savedAt - a.savedAt);
}

function upsert(draft: Draft, live: string | undefined, storage: StorageLike | null, now: number) {
  const others = readAll(draft.owner, storage, now).filter((item) => item.key !== draft.key);
  const stored: Stored = { ...draft, savedAt: now };
  if (live) stored.live = live;
  else delete stored.live;
  writeAll(draft.owner, [stored, ...others], storage);
}

/** O rascunho aberto, gravado a cada mudanca: recarregar o manda para a espera. */
export function saveLive(draft: Draft, options: Options = {}) {
  upsert(draft, TAB, storageOf(options), options.now ?? Date.now());
}

/** Fechar sem perder: o rascunho vai para "Em espera". */
export function holdDraft(draft: Draft, options: Options = {}) {
  upsert(draft, undefined, storageOf(options), options.now ?? Date.now());
  emitHeld();
}

/** Some da lista (criado com sucesso, ou retomado: passa a ser o vivo). */
export function dropDraft(owner: Owner, key: string, options: Options = {}) {
  const storage = storageOf(options);
  writeAll(
    owner,
    readAll(owner, storage, options.now ?? Date.now()).filter((item) => item.key !== key),
    storage,
  );
  emitHeld();
}

/** Retomar: tira da espera e devolve o rascunho para abrir. */
export function takeDraft(owner: Owner, key: string): Draft | null {
  const found = readHeld(owner).find((draft) => draft.key === key) ?? null;
  if (found) saveLive(found);
  emitHeld();
  return found;
}

/** Descartar e explicito e tem "Desfazer" por alguns segundos. */
export function discardDraft(owner: Owner, draft: Draft) {
  dropDraft(owner, draft.key);
  discard.last = { owner: heldKey(owner), draft, until: Date.now() + UNDO_MS };
  emitHeld();
  const timer = setTimeout(() => {
    if (discard.last && discard.last.draft === draft) {
      discard.last = null;
      emitHeld();
    }
  }, UNDO_MS);
  // No Node (testes) o temporizador do desfazer nao segura o processo vivo;
  // no navegador `setTimeout` devolve um numero e a chamada opcional some.
  (timer as unknown as { unref?: () => void }).unref?.();
}

export function undoDiscard(owner: Owner): Draft | null {
  const draft = pendingDiscard(owner);
  if (!draft) return null;
  discard.last = null;
  holdDraft(draft);
  return draft;
}
