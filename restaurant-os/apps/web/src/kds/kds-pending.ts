import type { KdsKind } from "./kds-model";

/**
 * JANELA DE DESFAZER DO KDS — a parte pura (sem React, sem DOM).
 *
 * "Pronto" e "Entregue" nao vao ao servidor na hora: o card fica 5 s num
 * estado pendente em que um toque desfaz. Ate 02/09/2026 esse estado (1) nao
 * tinha regra CSS — o card ficava identico e o botao de desfazer ocupava o
 * mesmo pixel do botao de avanco, entao o gesto natural de tocar de novo
 * REVERTIA a conclusao; e (2) morava so na memoria do componente — um F5, uma
 * aba fechada ou uma queda de energia do monitor dentro da janela descartava a
 * conclusao em silencio: o prato saiu, o sistema achava que ainda estava em
 * preparo, e ninguem era avisado.
 *
 * Este modulo e a fonte unica dos numeros e das regras; o board persiste o
 * pendente por aqui e o card desenha a barra por aqui.
 */

export type KdsPendingCommand = "ready" | "deliver";

export type KdsPendingAction = {
  action: KdsPendingCommand;
  /** Epoch ms em que a acao sera confirmada no servidor (fim da janela). */
  commitAt: number;
};

export const UNDO_WINDOW_MS = 5_000;

/**
 * Pendente restaurado depois de recarregar: se a janela venceu ha MENOS que
 * isto, a conclusao confirmada na tela e enviada agora. Passou disso, a bancada
 * mudou demais para um toque antigo descrever o que esta nela — a acao e
 * descartada e o operador e avisado para refazer no cartao. E o mesmo raciocinio
 * da idade maxima da fila offline, em escala de minutos.
 */
export const PENDING_RESTORE_GRACE_MS = 2 * 60_000;

export type PersistedPendingAction = {
  ticketId: string;
  action: KdsPendingCommand;
  commitAt: number;
};

type PersistedEnvelope = {
  version: 1;
  scope: string;
  entries: PersistedPendingAction[];
};

/** Por fila E por filial: o bar nao restaura o pendente da cozinha. */
export function pendingStorageKey(kind: KdsKind, scopeId: string): string {
  return `kds-pending-${kind}-v1:${scopeId}`;
}

export function serializePendingActions(
  scopeId: string,
  pending: ReadonlyMap<string, KdsPendingAction>,
): string {
  const envelope: PersistedEnvelope = {
    version: 1,
    scope: scopeId,
    entries: Array.from(pending, ([ticketId, entry]) => ({
      ticketId,
      action: entry.action,
      commitAt: entry.commitAt,
    })),
  };
  return JSON.stringify(envelope);
}

function isCommand(value: unknown): value is KdsPendingCommand {
  return value === "ready" || value === "deliver";
}

/**
 * Le o que foi guardado, com desconfianca: o localStorage e editavel, entao
 * cada entrada precisa ter a forma exata, e um envelope de OUTRA filial ou de
 * outra versao e descartado inteiro.
 */
export function parsePendingActions(
  raw: string | null,
  scopeId: string,
): PersistedPendingAction[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const envelope = parsed as Partial<PersistedEnvelope>;
  if (envelope.version !== 1 || envelope.scope !== scopeId) return [];
  if (!Array.isArray(envelope.entries)) return [];
  const seen = new Set<string>();
  const entries: PersistedPendingAction[] = [];
  for (const candidate of envelope.entries) {
    if (!candidate || typeof candidate !== "object") continue;
    const entry = candidate as Partial<PersistedPendingAction>;
    if (typeof entry.ticketId !== "string" || entry.ticketId.length === 0) {
      continue;
    }
    if (!isCommand(entry.action)) continue;
    if (
      typeof entry.commitAt !== "number" ||
      !Number.isFinite(entry.commitAt)
    ) {
      continue;
    }
    if (seen.has(entry.ticketId)) continue;
    seen.add(entry.ticketId);
    entries.push({
      ticketId: entry.ticketId,
      action: entry.action,
      commitAt: entry.commitAt,
    });
  }
  return entries;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadPendingActions(
  kind: KdsKind,
  scopeId: string,
  storage: StorageLike | null = defaultStorage(),
): PersistedPendingAction[] {
  if (!storage) return [];
  try {
    return parsePendingActions(
      storage.getItem(pendingStorageKey(kind, scopeId)),
      scopeId,
    );
  } catch {
    return [];
  }
}

export function savePendingActions(
  kind: KdsKind,
  scopeId: string,
  pending: ReadonlyMap<string, KdsPendingAction>,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const key = pendingStorageKey(kind, scopeId);
    if (pending.size === 0) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, serializePendingActions(scopeId, pending));
  } catch {
    /* melhor esforco: sem storage o pendente vive so na memoria, como antes */
  }
}

/** O status em que o ticket PRECISA estar para a acao pendente fazer sentido. */
const EXPECTED_STATUS: Record<KdsPendingCommand, string> = {
  ready: "IN_PREPARATION",
  deliver: "READY",
};

export type PendingRestorePlan = {
  /** Janela ainda aberta: volta a contar o tempo que falta. */
  rearm: PersistedPendingAction[];
  /** Janela venceu durante o recarregamento, dentro da carencia: envia agora. */
  commitNow: PersistedPendingAction[];
  /** Passou da carencia: descartado, e o operador e avisado. */
  expired: PersistedPendingAction[];
  /** Ticket sumiu ou ja avancou por outro caminho: nada a fazer. */
  dropped: PersistedPendingAction[];
};

/**
 * Decide o destino de cada pendente guardado contra a fila AUTORITATIVA que
 * acabou de chegar. Um ticket que nao esta mais no status esperado nao e
 * reenviado: ou outro monitor ja o avancou, ou o proprio servidor ja recebeu o
 * commit — reenviar seria uma recusa de dominio ("apenas tickets X podem...").
 */
export function planPendingRestore(
  entries: readonly PersistedPendingAction[],
  tickets: ReadonlyArray<{ id: string; status: string }>,
  now: number,
  graceMs: number = PENDING_RESTORE_GRACE_MS,
): PendingRestorePlan {
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket.status]));
  const plan: PendingRestorePlan = {
    rearm: [],
    commitNow: [],
    expired: [],
    dropped: [],
  };
  for (const entry of entries) {
    const status = byId.get(entry.ticketId);
    if (status === undefined || status !== EXPECTED_STATUS[entry.action]) {
      plan.dropped.push(entry);
      continue;
    }
    if (entry.commitAt > now) {
      plan.rearm.push(entry);
      continue;
    }
    if (now - entry.commitAt <= graceMs) {
      plan.commitNow.push(entry);
      continue;
    }
    plan.expired.push(entry);
  }
  return plan;
}

/**
 * Quanto da janela ainda resta, para a barra e o contador do card.
 * `fraction` e 1 no inicio e 0 no fim; nunca sai de [0, 1].
 */
export function undoProgress(
  pending: KdsPendingAction,
  now: number,
  windowMs: number = UNDO_WINDOW_MS,
): { secondsLeft: number; fraction: number } {
  const remaining = Math.max(0, pending.commitAt - now);
  return {
    secondsLeft: Math.ceil(remaining / 1000),
    fraction: Math.min(1, remaining / windowMs),
  };
}

export type ArrivalBaseline = ReadonlySet<string> | null;

/**
 * QUAIS TICKETS SAO NOVOS — e por que a primeira fila precisa ser autoritativa.
 *
 * O board ancora um baseline de ids conhecidos e trata como "chegou agora" o
 * que aparece depois dele: som, realce e auto-impressao. Ate 02/09/2026 o
 * baseline era ancorado na PRIMEIRA renderizacao, quando a consulta ainda
 * estava carregando e a fila era `[]` — entao a primeira resposta real
 * parecia N tickets novos: o monitor reimprimia a fila inteira a cada
 * carregamento, com todas as previas abertas ao mesmo tempo (e a folha de
 * impressao so isola UM documento por vez). Sem baseline, nada e novo; o
 * baseline so nasce de uma fila que o servidor confirmou.
 *
 * A SEGUNDA METADE DA MESMA REGRA (02/09/2026). Proteger so o PRIMEIRO
 * baseline nao bastava: depois dele, uma fila nao autoritativa SUBSTITUIA o
 * baseline: e ela costuma vir vazia (troca da chave de consulta, `enabled`
 * falso enquanto a filial nao esta resolvida, erro de rede). O baseline virava
 * conjunto vazio e a proxima fila autoritativa reproduzia o defeito inteiro —
 * som, realce e auto-impressao da fila toda — agora no MEIO do turno, que e o
 * pior momento possivel.
 *
 * A correcao e nao deixar o baseline ENCOLHER sem autoridade: fila
 * autoritativa substitui (e assim esquece quem saiu da fila), fila sem
 * autoridade so ACRESCENTA. Ela continua enxergando chegada real — um ticket
 * visto num refetch stale e novo uma vez so, e nao volta a ser novo no poll
 * seguinte, o que dobraria a impressao.
 */
export function resolveArrivals(
  baseline: ArrivalBaseline,
  ids: readonly string[],
  authoritative: boolean,
): { baseline: ArrivalBaseline; fresh: string[] } {
  if (baseline === null) {
    return authoritative
      ? { baseline: new Set(ids), fresh: [] }
      : { baseline: null, fresh: [] };
  }
  const fresh = ids.filter((id) => !baseline.has(id));
  return {
    baseline: authoritative ? new Set(ids) : new Set([...baseline, ...ids]),
    fresh,
  };
}
