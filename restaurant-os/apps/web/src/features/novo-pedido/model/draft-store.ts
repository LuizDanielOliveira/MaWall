/*
 * OS RASCUNHOS GUARDADOS ("Em espera"): a escrita.
 *
 * Um rascunho nunca se perde: fechar (X, Esc, veu) poe em espera; recarregar a
 * pagina com o modal aberto tambem (o rascunho aberto e gravado como "vivo"
 * desta aba, e uma aba nova o le como em espera). Apagar e so explicito, com
 * "Desfazer".
 *
 * Onde mora: `localStorage`, numa chave por tenant + filial + usuario. Cada
 * rascunho vence em 12 h (e sai do disco na leitura), e ficam no maximo 10.
 * O rascunho guarda nome, telefone e endereco do cliente (LGPD): a porta
 * apaga TODOS os rascunhos deste aparelho quando alguem sai da conta, e ao
 * abrir descarta o que nao e do dono atual. Sem armazenamento (aba privada,
 * cota cheia) o rascunho fica na memoria da aba, e quem guarda fica sabendo
 * (`holdDraft` devolve `false`): por em espera nunca falha calado.
 *
 * Duas abas: o rascunho aberto e "vivo" de uma aba so. O modal renova o
 * batimento a cada ~10 s; vivo de outra aba com batimento recente aparece
 * como "Aberto em outra aba" (sem Retomar, sem apagar) e `saveLive` nunca
 * toma um rascunho vivo de outra aba. Criar deixa uma lapide (chave,
 * pedido, codigo; 12 h) para a outra aba que tenha o mesmo rascunho aberto
 * congelar e dizer "Criado na outra aba".
 *
 * O lado leve (contar, avisar, apagar no logout) e o estado da aba moram em
 * `held-signal.ts`, que viaja com a porta; este modulo chega com o modal.
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Draft, Owner } from "./draft";
import { mesaStarted } from "./mesa";
import {
  browserStorage,
  discard,
  emitHeld,
  HELD_TTL_MS,
  heldKey,
  liveElsewhere,
  memory,
  memoryOnly,
  pendingDiscard,
  readAll,
  readRaw,
  TAB,
  type StorageLike,
  type Stored,
} from "./held-signal";

export {
  emitHeld,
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

/**
 * Grava (ou apaga) a chave. Devolve se ficou no armazenamento do aparelho.
 * Cota cheia: tira a versao velha da chave (o que ela ocupava e quase todo o
 * espaco que a nova precisa) e tenta mais uma vez; se ainda falhar, a memoria
 * desta aba passa a mandar na chave ate uma escrita dar certo.
 */
function writeRaw(key: string, value: string | null, storage: StorageLike | null): boolean {
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  if (!storage) return false;
  try {
    if (value === null) storage.removeItem(key);
    else {
      try {
        storage.setItem(key, value);
      } catch {
        storage.removeItem(key);
        storage.setItem(key, value);
      }
    }
    memoryOnly.delete(key);
    return true;
  } catch {
    memoryOnly.add(key);
    return false;
  }
}

/**
 * Rascunho de mesa com passo feito no servidor (mesa aberta, conta reaberta,
 * itens no rascunho da sessao): apagar daqui deixaria o servidor pela metade
 * sem ninguem saber. Ele nunca sai pelo teto da espera.
 */
const tableStarted = (draft: Stored) => draft.channel === "mesa" && mesaStarted(draft.table);

/**
 * O COMPROVANTE DO GERENTE SO VIVE NA MEMORIA DA ABA (revisao do #526): nunca
 * vai para o aparelho, nem no rascunho (`adjust.*.approval`) nem no corpo
 * congelado (`approvalToken`, `deliveryFeeApprovalToken`). Retomado sem ele,
 * o "Falta" pede o gerente; o corpo congelado sem token cai na recusa de
 * aprovacao do servidor, com a mesma chave (o token esta fora da identidade).
 */
export function withoutApprovals<T extends Draft>(draft: T): T {
  let next = draft;
  const adjust = draft.adjust;
  if (adjust && (adjust.discount?.approval || adjust.fee?.approval || adjust.service?.approval)) {
    next = {
      ...next,
      adjust: {
        ...adjust,
        discount: adjust.discount ? { ...adjust.discount, approval: null } : adjust.discount,
        fee: adjust.fee ? { ...adjust.fee, approval: null } : adjust.fee,
        service: adjust.service ? { ...adjust.service, approval: null } : adjust.service,
      },
    };
  }
  const sent = draft.submit?.sent;
  const body = sent?.body as Record<string, unknown> | undefined;
  if (sent && body && ("approvalToken" in body || "deliveryFeeApprovalToken" in body)) {
    const clean = { ...body };
    delete clean.approvalToken;
    delete clean.deliveryFeeApprovalToken;
    next = { ...next, submit: { ...next.submit, sent: { ...sent, body: clean } as typeof sent } };
  }
  return next;
}

/**
 * Grava a lista. Passou de 10 em espera: o mais antigo sai (`cut`), e quem
 * guardou transforma isso num descarte explicito, com "Desfazer". O desfazer
 * passa por cima do teto (sem cascata). A mesa comecada fica fora da conta.
 */
function writeAll(
  owner: Owner,
  drafts: Stored[],
  storage: StorageLike | null,
  cap = true,
): { ok: boolean; cut: Stored[] } {
  const kept = [...drafts].sort((a, b) => b.savedAt - a.savedAt);
  const live = kept.filter((draft) => draft.live);
  const waiting = kept.filter((draft) => !draft.live);
  const pinned = waiting.filter(tableStarted);
  const others = waiting.filter((draft) => !tableStarted(draft));
  const held = cap ? [...pinned, ...others.slice(0, MAX_HELD)] : waiting;
  const all = [...live, ...held];
  const ok = writeRaw(heldKey(owner), all.length ? JSON.stringify({ v: 1, drafts: all.map(withoutApprovals) }) : null, storage);
  return { ok, cut: cap ? others.slice(MAX_HELD) : [] };
}

function remember(owner: Owner, draft: Draft, reason?: "full") {
  discard.last = { owner: heldKey(owner), draft, until: Date.now() + UNDO_MS, ...(reason ? { reason } : {}) };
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

const storageOf = (options: Options) =>
  options.storage === undefined ? browserStorage() : options.storage;

/** Um rascunho da lista "Em espera"; `elsewhere` = aberto em outra aba. */
export type HeldDraft = Draft & { elsewhere?: boolean };

/**
 * Como um rascunho guardado volta para a tela. Saiu no meio do recebimento
 * (pedido ja criado): o pagamento fica a conferir, nunca "nao passou" (A2);
 * antes de criar, o envio incerto (a tentativa seguinte repete a mesma chave).
 */
function backFrom(stored: Stored): HeldDraft {
  const { live: _live, ...draft } = stored;
  return draft.submit?.state === "sending"
    ? { ...draft, submit: { ...draft.submit, state: draft.created ? ("payunknown" as const) : ("unknown" as const) } }
    : draft;
}

/**
 * O que a pessoa ve em "Em espera": os rascunhos dela, mais novos primeiro,
 * sem o que esta aberto nesta aba. Um envio que nao teve resposta volta
 * congelado ("unknown"): a tentativa seguinte reenvia a mesma chave. O vivo
 * de outra aba (batimento recente) vem marcado `elsewhere`.
 */
export function readHeld(owner: Owner | null, options: Options = {}): HeldDraft[] {
  if (!owner) return [];
  const now = options.now ?? Date.now();
  return readAll(owner, storageOf(options), now)
    .filter((draft) => draft.live !== TAB)
    .map((stored) => {
      const back = backFrom(stored);
      if (liveElsewhere(stored, now)) back.elsewhere = true;
      return back;
    })
    .sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Retomar SEM efeito, para o inicializador do modal (B1): o rascunho em
 * espera, ou o vivo desta aba com a mesma chave (a renderizacao que o React
 * descartou ja passou por aqui; chamar de novo da o mesmo rascunho). Nunca o
 * vivo de outra aba. Tomar (gravar "vivo desta aba") e avisar a espera ficam
 * para depois da montagem: renderizar nao escreve nem acorda ninguem.
 */
export function peekDraft(owner: Owner, key: string, options: Options = {}): Draft | null {
  const now = options.now ?? Date.now();
  const found = readAll(owner, storageOf(options), now).find((item) => item.key === key);
  if (!found || liveElsewhere(found, now)) return null;
  return backFrom(found);
}

/** "saved" no aparelho, "memory" so nesta aba, "taken" = vivo de outra aba. */
export type SaveResult = "saved" | "memory" | "taken";

function upsert(
  draft: Draft,
  live: string | undefined,
  storage: StorageLike | null,
  now: number,
  cap = true,
): SaveResult {
  const all = readAll(draft.owner, storage, now);
  const mine = all.find((item) => item.key === draft.key);
  // Nunca toma o rascunho que outra aba abriu (ela retomou depois desta).
  if (live && mine && liveElsewhere(mine, now)) return "taken";
  const others = all.filter((item) => item.key !== draft.key);
  const stored: Stored = { ...draft, savedAt: now };
  if (live) stored.live = live;
  else delete stored.live;
  const { ok, cut } = writeAll(draft.owner, [stored, ...others], storage, cap);
  // Espera cheia: o mais antigo foi apagado, e isso e um descarte com Desfazer.
  if (cut.length) {
    const { live: _live, ...oldest } = cut[0];
    remember(draft.owner, oldest, "full");
  }
  return ok ? "saved" : "memory";
}

/** O rascunho aberto, gravado a cada mudanca e no batimento. */
export function saveLive(draft: Draft, options: Options = {}): SaveResult {
  return upsert(draft, TAB, storageOf(options), options.now ?? Date.now());
}

/**
 * Fechar sem perder: o rascunho vai para "Em espera". Devolve `false` quando
 * nao coube no aparelho (fica so na memoria desta aba): quem fecha avisa.
 */
export function holdDraft(draft: Draft, options: Options & { uncapped?: boolean } = {}): boolean {
  const result = upsert(draft, undefined, storageOf(options), options.now ?? Date.now(), !options.uncapped);
  emitHeld();
  return result === "saved";
}

/**
 * O rascunho como esta gravado no aparelho agora (outra aba pode te-lo levado
 * mais longe): o lancamento da mesa junta o progresso dele antes de sair.
 */
export function storedDraft(owner: Owner, key: string, options: Options = {}): Draft | null {
  const found = readAll(owner, storageOf(options), options.now ?? Date.now()).find((item) => item.key === key);
  if (!found) return null;
  const { live: _live, ...draft } = found;
  return draft;
}

/**
 * Onde esta o rascunho que esta aba tem aberto: "here" (vivo daqui ou em
 * espera), "taken" (outra aba o abriu) ou "gone" (saiu do aparelho).
 */
export function whereIs(owner: Owner, key: string, options: Options = {}): "here" | "taken" | "gone" {
  const found = readAll(owner, storageOf(options), options.now ?? Date.now()).find((item) => item.key === key);
  if (!found) return "gone";
  return found.live && found.live !== TAB ? "taken" : "here";
}

/* --------------------------- lapide de criado ---------------------------- */

type Done = { key: string; orderId: string; code: string; at: number };
const doneKey = (owner: Owner) => `${heldKey(owner)}:done`;

function readDone(owner: Owner, storage: StorageLike | null, now: number): Done[] {
  try {
    const parsed = JSON.parse(readRaw(doneKey(owner), storage) ?? "[]") as Done[];
    return Array.isArray(parsed) ? parsed.filter((item) => item && now - item.at < HELD_TTL_MS) : [];
  } catch {
    return [];
  }
}

/** O pedido deste rascunho foi criado: a outra aba que o tenha aberto congela. */
export function markCreated(owner: Owner, key: string, orderId: string, code: string, options: Options = {}) {
  const storage = storageOf(options);
  const now = options.now ?? Date.now();
  const done = [{ key, orderId, code, at: now }, ...readDone(owner, storage, now).filter((item) => item.key !== key)].slice(0, 20);
  writeRaw(doneKey(owner), JSON.stringify(done), storage);
}

/** O codigo do pedido criado (noutra aba) por este rascunho, se houver. */
export function createdCode(owner: Owner, key: string, options: Options = {}): string | null {
  return readDone(owner, storageOf(options), options.now ?? Date.now()).find((item) => item.key === key)?.code ?? null;
}

/** Some da lista (criado com sucesso, ou retomado: passa a ser o vivo). */
export function dropDraft(owner: Owner, key: string, options: Options = {}) {
  const storage = storageOf(options);
  writeAll(
    owner,
    readAll(owner, storage, options.now ?? Date.now()).filter((item) => item.key !== key),
    storage,
    false,
  );
  emitHeld();
}

/** Retomar: tira da espera e devolve o rascunho para abrir (nunca o de outra aba). */
export function takeDraft(owner: Owner, key: string): Draft | null {
  const found = readHeld(owner).find((draft) => draft.key === key && !draft.elsewhere) ?? null;
  if (found) {
    const { elsewhere: _elsewhere, ...draft } = found;
    saveLive(draft);
    emitHeld();
    return draft;
  }
  emitHeld();
  return null;
}

/** Descartar e explicito e tem "Desfazer" por alguns segundos. */
export function discardDraft(owner: Owner, draft: Draft) {
  dropDraft(owner, draft.key);
  remember(owner, draft);
}

export function undoDiscard(owner: Owner): Draft | null {
  const last = discard.last;
  if (!last || !pendingDiscard(owner)) return null;
  discard.last = null;
  // O desfazer passa por cima do teto: nunca empurra outro para fora. Volta
  // o rascunho como era (sem a marca `full` que so a faixa usa).
  holdDraft(last.draft, { uncapped: true });
  return last.draft;
}
