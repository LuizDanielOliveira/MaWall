import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReadyConfirmResult, ReadyConfirmVia } from "../../lib/api";
import { operatorErrorMessage, serverErrorCode } from "../../lib/operator-error";
import { tudoReadyApi } from "./tudo-client";
import {
  NOTIFY_WAIT_MS,
  READY_ARM_MS,
  READY_FB_MS,
  READY_HOLD_MS,
  READY_RESTORE_GRACE_MS,
  READY_TOP_MS,
  READY_UNDO_WINDOW_MS,
  isOwnDeliveryFlow,
  liveTicketIdsOf,
  parseReadyPending,
  planReadyRestore,
  readyIntentOf,
  readyPendingKey,
  readyPendingScope,
  readyUndoProgress,
  serializeReadyPending,
  type ReadyPendingEntry,
  type TudoBoardHints,
  type TudoCard,
  type TudoPrepHold,
  type TudoReadyMode,
} from "./tudo-model";
import { ensureTudoReadyLocale } from "./tudo-ready-locale";
import { clock as formatClock } from "./tudo-view";
import type { TudoActions } from "./use-tudo-actions";

/*
 * O GESTO DO PRONTO PELO TEMPO NA TELA DE TUDO (15/11/2026).
 *
 * Este e o UNICO lugar do painel que chama `tudoReadyApi.confirm`, e so
 * depois de um toque de pessoa: o relogio nunca grava pronto. Cada toque
 * passa pela espera de 5 s copiada do KDS (`kds-pending.ts`, regras em
 * `tudo-model.ts`), com as mesmas garantias:
 *
 *  - a hora do envio e absoluta e fica guardada (conta, filial e pessoa):
 *    depois de um F5 conta o que faltava; quem volta em ate 2 min ainda
 *    envia; passou disso, descarta e o cartao avisa;
 *  - sair da Tela de Tudo no meio da espera ENVIA (o toque foi feito);
 *  - sem internet no fim da espera, guarda e envia quando a rede voltar,
 *    com a MESMA chave de idempotencia, por ate 2 min;
 *  - o pedido que saiu do relogio por outro caminho durante a espera
 *    (cancelado, a cozinha marcou, outro aparelho confirmou) nao e enviado;
 *  - o Desfazer so aceita toque 300 ms depois de aparecer, e nunca no pixel
 *    do Confirmar (quem desenha cuida do lugar; aqui so a guarda do tempo).
 *
 * O +5 e o desfazer do +5 vao ao servidor na hora (nao avisam ninguem). O
 * resultado de cada gesto fica NO CARTAO, pelo `say` de `use-tudo-actions`
 * (regra da casa: tela de operacao sem toast).
 *
 * O estado mora num motor fora do React (`createReadyEngine`): os gestos sao
 * estaveis entre renders, e os relogios (timers, agora, armazenamento, rede)
 * entram por `env`, para o teste andar o tempo sem esperar 5 s de verdade.
 */

/** Recusa, lote com falha e o HELD ficam escritos por isto. */
const REFUSE_HOLD_MS = 8_000;
/** Sem rede (ou servidor fora do ar): tenta de novo a cada tanto, ate a carencia. */
const READY_RETRY_MS = 10_000;
/**
 * O cartao sumiu do quadro no fim da espera: espera mais um pouco antes de
 * descartar. As consultas por status chegam uma a uma, e o pedido que mudou
 * de status some por instantes entre duas delas.
 */
const ABSENT_RECHECK_MS = 1_500;
/** "Confirmar os N": 36 ms entre vizinhos, ate o oitavo. */
const BATCH_STAGGER_MS = 36;
const BATCH_STAGGER_CAP = 7;
/** "Pronto, mas o iFood nao respondeu. Toque em Avisar o iFood." fica em ambar por isto. */
const IFOOD_SILENT_HOLD_MS = 30_000;
/** Depois disto o gancho para de vigiar o aviso ao iFood de um confirmado daqui. */
const NOTICE_WATCH_MS = 5 * NOTIFY_WAIT_MS;

type ReadyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** O mundo de fora do gancho. So o teste troca. */
export type TudoReadyEnv = {
  /** Hora do APARELHO (a espera e do aparelho). */
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  storage: () => ReadyStorage | null;
  online: () => boolean;
  /** Assina a volta da rede; devolve o cancelamento. */
  onOnline: (listener: () => void) => () => void;
  /** A chave de idempotencia de um gesto novo. */
  newKey: () => string;
};

const BROWSER_ENV: TudoReadyEnv = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  storage: () => {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null;
    }
  },
  online: () => typeof navigator === "undefined" || navigator.onLine !== false,
  onOnline: (listener) => {
    window.addEventListener("online", listener);
    return () => window.removeEventListener("online", listener);
  },
  newKey: () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
};

export type TudoReadyInput = {
  token: string | null;
  /** Conta, filial e pessoa: o escopo da espera guardada. `null` sem sessao ou filial. */
  scope: { tenantId: string; branchId: string; userId: string } | null;
  /**
   * Os cartoes do quadro (`board.byKey`), so quando a lista e AUTORITATIVA
   * (as consultas de pedidos ja responderam). `null` antes disso: restaurar
   * contra um quadro vazio descartaria a espera guardada no F5.
   */
  cards: ReadonlyMap<string, TudoCard> | null;
  /** O modo da filial: "A cozinha marcou" so aparece no modo "clock". */
  mode?: TudoReadyMode;
  /** Diferenca servidor - aparelho (`useServerOffset`). */
  offsetMs?: number;
  say: TudoActions["say"];
  clearFeedback: TudoActions["clearFeedback"];
  refresh: TudoActions["refresh"];
  /** Nome do motoboy ja escolhido: "Pronto. Zeca ja pode sair." */
  courierName?: (courierId: string) => string | null;
  /** So para o teste: a espera (5 s de fabrica). */
  windowMs?: number;
  /** So para o teste: relogio, timers, armazenamento e rede. */
  env?: Partial<TudoReadyEnv>;
};

/** Uma espera aberta, como o cartao a desenha. */
export type TudoReadyWait = {
  orderId: string;
  /** Fim da espera (hora do aparelho): o pavio e o "Desfazer (4s)". */
  commitAt: number;
  /** O Desfazer so aceita toque a partir daqui (hora do aparelho). */
  armAt: number;
  /** Ja foi ao servidor: o Desfazer some. */
  sending: boolean;
  /** Sem internet: "Sem internet. Envia quando a rede voltar." */
  queued: boolean;
  /** Do "Confirmar os N" (ou do Selecionar). */
  batch: boolean;
  via: ReadyConfirmVia;
};

/** O Desfazer do +5: 2,4 s depois do lugar segurado (desvio aprovado). */
export type TudoReadySnoozeOffer = { token: string; until: number; armAt: number };

/** "done": o "Pronto" no botao por 1,4 s; "kitchen": o selo "A cozinha marcou". */
export type TudoReadyFlash = "done" | "kitchen";

/** O cabecalho do grupo durante e depois do "Confirmar os N". */
export type TudoReadyBatch = {
  keys: readonly string[];
  /** "pending": "Confirmando N..." com [Desfazer todos]; "done": o resultado. */
  state: "pending" | "done";
  ok: number;
  fail: number;
  undone: number;
  /** "3 confirmados" ou "2 confirmados, 1 nao foi"; `null` ate o texto chegar. */
  text: string | null;
  tone: "ok" | "warn";
  /** O "Desfazer todos" so aceita toque a partir daqui. */
  armAt: number;
};

export type TudoReadyView = {
  /** Muda a cada mudanca de estado (para memorizar o que deriva daqui). */
  revision: number;
  /** Por chave de cartao. */
  waits: ReadonlyMap<string, TudoReadyWait>;
  /** +5 ou desfazer do +5 em voo: o cartao nao aceita outro gesto. */
  snoozing: ReadonlySet<string>;
  /**
   * O Desfazer do +5 aberto, por chave de cartao. Nao se chama `unsnooze`:
   * esse e o GESTO (`TudoReadyGestures.unsnooze`), e o retorno do gancho junta
   * os dois objetos; com o mesmo nome o gesto apagava o mapa.
   */
  unsnoozeOffers: ReadonlyMap<string, TudoReadySnoozeOffer>;
  flash: ReadonlyMap<string, TudoReadyFlash>;
  batch: TudoReadyBatch | null;
  /** Para `buildBoard({ hints })`: segura, sobe e pousa os cartoes. */
  hints: TudoBoardHints;
};

export type TudoReadyGestures = {
  /** Abre a espera de um pedido. `false` quando o cartao nao aceita o toque agora. */
  confirm: (card: TudoCard, via?: ReadyConfirmVia) => boolean;
  /** "Confirmar os N" e o Selecionar: um pedido por pedido, em fila. */
  confirmMany: (cards: readonly TudoCard[], via?: ReadyConfirmVia) => number;
  undo: (key: string) => boolean;
  undoAll: () => number;
  snooze: (card: TudoCard, via?: ReadyConfirmVia) => Promise<boolean>;
  unsnooze: (card: TudoCard) => Promise<boolean>;
  /** O cartao que mudou de lugar nao aceita toque ate `waitMs` depois (o FLIP chama). */
  armPosition: (keys: Iterable<string>, waitMs: number) => void;
  positionArmed: (key: string) => boolean;
  /** Alguem agiu no recem-confirmado: ele volta a ordem de Prontos. */
  releaseTop: (key: string) => void;
  /** Quanto falta da espera, para o pavio e o "Desfazer (4s)". */
  progress: (key: string) => { secondsLeft: number; fraction: number } | null;
};

export type TudoReady = TudoReadyView & TudoReadyGestures;

type Translate = (key: string, values?: Record<string, unknown>) => string;

type Live = { input: TudoReadyInput; translate: Translate; env: TudoReadyEnv };

type Wait = {
  key: string;
  entry: ReadyPendingEntry;
  /** O cartao no toque, trocado pelo do quadro a cada chegada. */
  card: TudoCard | null;
  tapAt: number;
  /** O toque na hora do servidor ("Pronto N min antes do tempo"). */
  serverTapAt: number;
  armAt: number;
  sending: boolean;
  queued: boolean;
  batch: boolean;
  absentChecked: boolean;
};

type BatchState = {
  keys: string[];
  ok: number;
  fail: number;
  undone: number;
  state: "pending" | "done";
  armAt: number;
  text: string | null;
  tone: "ok" | "warn";
};

/** Por que a espera acaba sem envio. */
type Verdict = "alive" | "ready" | "cancelled" | "off";

function verdictOf(card: TudoCard): Verdict {
  if (card.cancelledByPartner) return "cancelled";
  if (card.stage === "prep") return card.clock !== null ? "alive" : "off";
  return card.stage === "ready" || card.stage === "courier" ? "ready" : "off";
}

/** Rede caida ou tempo esgotado: o servidor pode nem ter recebido. Reenvia. */
function isOffline(error: unknown): boolean {
  const kind = (error as { kind?: unknown } | null)?.kind;
  return kind === "network" || kind === "timeout";
}

function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/** A praca da recusa por permissao (`station: 'KITCHEN' | 'BAR'`). */
function stationOf(error: unknown): string | null {
  const payload = (error as { payload?: unknown } | null)?.payload;
  const station =
    payload && typeof payload === "object" ? (payload as { station?: unknown }).station : null;
  return typeof station === "string" ? station : null;
}

function createReadyEngine(live: { current: Live }, rerender: () => void) {
  const waits = new Map<string, Wait>();
  const timers = new Map<string, number>();
  const snoozing = new Set<string>();
  const offers = new Map<string, TudoReadySnoozeOffer>();
  const flash = new Map<string, TudoReadyFlash>();
  const holds = new Map<string, TudoPrepHold>();
  const fails = new Set<string>();
  const firsts = new Set<string>();
  const readyTop: string[] = [];
  const armed = new Map<string, number>();
  /** Confirmados daqui com o entregador do iFood chamado: vigia a resposta do iFood. */
  const notices = new Set<string>();
  let batch: BatchState | null = null;
  let mounted = false;
  let scope: string | null = null;
  let restoredScope: string | null = null;
  let previous: ReadonlyMap<string, TudoCard> | null = null;
  let chain: Promise<void> = Promise.resolve();

  const env = () => live.current.env;
  const input = () => live.current.input;
  const t: Translate = (key, values) => live.current.translate(key, values);
  const windowMs = () => input().windowMs ?? READY_UNDO_WINDOW_MS;
  const offset = () => {
    const value = input().offsetMs ?? 0;
    return Number.isFinite(value) ? value : 0;
  };
  const bump = () => {
    if (mounted) rerender();
  };
  const hhmm = (at: string | number) => formatClock(at);

  /* ------------------------------ timers ------------------------------ */

  function stop(name: string) {
    const id = timers.get(name);
    if (id === undefined) return;
    env().clearTimeout(id);
    timers.delete(name);
  }

  /** Um timer por nome: agendar de novo troca o anterior. Desmontado, nada agenda. */
  function later(name: string, ms: number, run: () => void) {
    stop(name);
    if (!mounted) return;
    const id = env().setTimeout(() => {
      timers.delete(name);
      run();
    }, Math.max(0, ms));
    timers.set(name, id);
  }

  /* --------------------------- frases e textos ------------------------- */

  function say(key: string, tone: "ok" | "warn" | "error", text: string, ms?: number) {
    if (mounted) input().say(key, tone, text, ms);
  }

  /** A parte preguicosa `tudoReady` chegou? Sem ela, nunca chave crua. */
  async function lazyReady(): Promise<boolean> {
    try {
      await ensureTudoReadyLocale();
      return true;
    } catch {
      return false;
    }
  }

  async function lazyText(key: string, values?: Record<string, unknown>): Promise<string | null> {
    if (!(await lazyReady())) return null;
    const text = t(key, values);
    return text && text !== key ? text : null;
  }

  /** A frase da recusa, pelo codigo do servidor (espec. 3.6 e plano 1.4). */
  async function refusalText(error: unknown): Promise<string> {
    const generic = t("tudo.sheet.failedGeneric");
    const code = serverErrorCode(error);
    let key: string | null = null;
    if (code === "ORDER_READY_STATION_FORBIDDEN" || (!code && statusOf(error) === 403)) {
      // O 403 sem codigo e o do guarda (nenhuma chave de pronto de praca).
      key =
        stationOf(error) === "BAR"
          ? "tudoReady.refuse.ORDER_READY_STATION_FORBIDDEN.bar"
          : "tudoReady.refuse.ORDER_READY_STATION_FORBIDDEN.kitchen";
    } else if (code?.startsWith("ORDER_")) {
      key = `tudoReady.refuse.${code}`;
    }
    if (key) return (await lazyText(key)) ?? generic;
    return operatorErrorMessage(error, t, generic);
  }

  /* ----------------------------- marcas -------------------------------- */

  function flashFor(key: string, kind: TudoReadyFlash, ms: number) {
    flash.set(key, kind);
    later(`flash:${key}`, ms, () => {
      flash.delete(key);
      bump();
    });
  }

  function failOnTop(key: string) {
    fails.add(key);
    later(`fail:${key}`, REFUSE_HOLD_MS, () => {
      fails.delete(key);
      bump();
    });
  }

  function toTop(key: string) {
    const at = readyTop.indexOf(key);
    if (at >= 0) readyTop.splice(at, 1);
    readyTop.push(key);
    later(`top:${key}`, READY_TOP_MS, () => releaseTop(key));
  }

  function releaseTop(key: string) {
    const at = readyTop.indexOf(key);
    stop(`top:${key}`);
    if (at < 0) return;
    readyTop.splice(at, 1);
    bump();
  }

  async function refuse(key: string, error: unknown) {
    const text = await refusalText(error);
    say(key, "error", text, REFUSE_HOLD_MS);
    failOnTop(key);
    bump();
    // O servidor recusou porque o pedido mudou: o quadro relido mostra como.
    if (mounted) void input().refresh({ orders: true });
  }

  /* ------------------------------ lote --------------------------------- */

  async function batchText(current: BatchState): Promise<string | null> {
    if (!(await lazyReady())) return null;
    const confirmed = t("tudoReady.batch.confirmed", { count: current.ok });
    if (current.fail === 0) return confirmed;
    return t("tudoReady.batch.mixed", {
      confirmed,
      failed: t("tudoReady.batch.failed", { count: current.fail }),
    });
  }

  function batchDrop(key: string, kind: "ok" | "fail" | "undone") {
    const current = batch;
    if (!current || current.state !== "pending" || !current.keys.includes(key)) return;
    current[kind] += 1;
    if (current.ok + current.fail + current.undone < current.keys.length) return;
    if (current.ok + current.fail === 0) {
      batch = null;
      bump();
      return;
    }
    current.state = "done";
    current.tone = current.fail > 0 ? "warn" : "ok";
    later("batch", current.fail > 0 ? REFUSE_HOLD_MS : READY_FB_MS, () => {
      if (batch !== current) return;
      batch = null;
      bump();
    });
    void batchText(current).then((text) => {
      if (batch !== current) return;
      current.text = text;
      bump();
    });
    bump();
  }

  /* --------------------------- armazenamento --------------------------- */

  /** So grava depois de restaurar: gravar antes apagaria o que sobreviveu ao F5. */
  function persist() {
    if (!scope || restoredScope !== scope) return;
    const storage = env().storage();
    if (!storage) return;
    const name = readyPendingKey(scope);
    const entries = [...waits.values()].map((wait) => wait.entry);
    try {
      if (entries.length === 0) storage.removeItem(name);
      else storage.setItem(name, serializeReadyPending(scope, entries));
    } catch {
      /* melhor esforco: sem armazenamento a espera vive so na memoria */
    }
  }

  function forget(wait: Wait) {
    if (waits.get(wait.key) === wait) waits.delete(wait.key);
    stop(`wait:${wait.key}`);
    stop(`grace:${wait.key}`);
    persist();
  }

  /* ------------------------------ espera ------------------------------- */

  /** O cartao aceita um gesto agora? (A permissao de cada praca e da tela.) */
  function touchable(card: TudoCard, now: number, checkPosition: boolean): boolean {
    if (!input().token || !env().online()) return false;
    if (card.stage !== "prep" || !card.confirmable || !card.orderId) return false;
    if (liveTicketIdsOf(card).length === 0) return false;
    const key = card.key;
    if (waits.has(key) || snoozing.has(key) || flash.has(key) || holds.has(key)) return false;
    return !(checkPosition && (armed.get(key) ?? 0) > now);
  }

  function arm(wait: Wait) {
    waits.set(wait.key, wait);
    later(`wait:${wait.key}`, wait.entry.commitAt - env().now(), () => commit(wait.key));
  }

  function open(card: TudoCard, via: ReadyConfirmVia, tapAt: number, inBatch: boolean) {
    const serverTapAt = tapAt + offset();
    const entry: ReadyPendingEntry = {
      orderId: card.orderId as string,
      ticketIds: liveTicketIdsOf(card),
      intent: readyIntentOf(card.clock, serverTapAt),
      via,
      commitAt: tapAt + windowMs(),
      idempotencyKey: env().newKey(),
    };
    if (mounted) input().clearFeedback(card.key);
    fails.delete(card.key);
    stop(`fail:${card.key}`);
    arm({
      key: card.key,
      entry,
      card,
      tapAt,
      serverTapAt,
      armAt: tapAt + READY_ARM_MS,
      sending: false,
      queued: false,
      batch: inBatch,
      absentChecked: false,
    });
  }

  /** O fim da espera: confere o quadro, a rede e envia. */
  function commit(key: string) {
    const wait = waits.get(key);
    if (!wait || wait.sending) return;
    if (env().now() - wait.entry.commitAt > READY_RESTORE_GRACE_MS) {
      expire(key);
      return;
    }
    const cards = input().cards;
    const card = cards ? (cards.get(key) ?? null) : wait.card;
    if (cards && !card) {
      if (!wait.absentChecked) {
        wait.absentChecked = true;
        later(`wait:${key}`, ABSENT_RECHECK_MS, () => commit(key));
        return;
      }
      // Sumiu do quadro de vez: cancelado (a lista so traz pedido vivo).
      void end(wait, "cancelled");
      return;
    }
    if (card) {
      wait.card = card;
      const verdict = verdictOf(card);
      if (verdict !== "alive") {
        void end(wait, verdict);
        return;
      }
    }
    wait.absentChecked = false;
    if (!env().online()) {
      park(wait);
      return;
    }
    launch(wait);
  }

  /** Um pedido por vez ao servidor, na ordem do fim da espera (o lote e uma fila). */
  function launch(wait: Wait) {
    wait.sending = true;
    wait.queued = false;
    stop(`wait:${wait.key}`);
    bump();
    chain = chain.then(() => send(wait)).catch(() => undefined);
  }

  /** Sem rede: guarda, tenta de novo e descarta depois da carencia. */
  function park(wait: Wait) {
    wait.sending = false;
    wait.queued = true;
    if (!mounted) {
      persist();
      return;
    }
    const left = wait.entry.commitAt + READY_RESTORE_GRACE_MS - env().now();
    if (left <= 0) {
      expire(wait.key);
      return;
    }
    later(`grace:${wait.key}`, left, () => expire(wait.key));
    later(`wait:${wait.key}`, Math.min(READY_RETRY_MS, left), () => commit(wait.key));
    bump();
  }

  /** Passou da carencia sem enviar: descarta e o cartao avisa. */
  function expire(key: string) {
    const wait = waits.get(key);
    if (!wait || wait.sending) return;
    forget(wait);
    say(
      key,
      "error",
      t("tudo.ready.feedback.discarded", { time: hhmm(wait.serverTapAt) }),
      REFUSE_HOLD_MS,
    );
    failOnTop(key);
    batchDrop(key, "fail");
    bump();
  }

  /** A espera acaba sem envio: o pedido saiu do relogio por outro caminho. */
  async function end(wait: Wait, verdict: Exclude<Verdict, "alive">) {
    if (wait.sending || waits.get(wait.key) !== wait) return;
    forget(wait);
    const key = wait.key;
    if (verdict === "ready") {
      batchDrop(key, "ok");
      if (wait.card?.readyHow === "KITCHEN") flashFor(key, "kitchen", READY_HOLD_MS);
      else {
        const text = await lazyText("tudoReady.outcome.ALREADY_READY");
        if (text) say(key, "ok", text, READY_FB_MS);
      }
    } else if (verdict === "off") {
      // Cancelamento pedido ou cliente pedindo: o cartao ja diz isso na linha dele.
      batchDrop(key, "fail");
    } else {
      batchDrop(key, "fail");
      failOnTop(key);
      const text = await lazyText("tudoReady.refuse.ORDER_READY_CANCELLED");
      say(key, "error", text ?? t("tudo.sheet.failedGeneric"), REFUSE_HOLD_MS);
    }
    bump();
  }

  async function send(wait: Wait) {
    const token = input().token;
    if (!token) {
      park(wait);
      return;
    }
    let result: ReadyConfirmResult;
    try {
      result = await tudoReadyApi.confirm(
        token,
        wait.entry.orderId,
        { ticketIds: wait.entry.ticketIds, intent: wait.entry.intent, via: wait.entry.via },
        wait.entry.idempotencyKey,
      );
    } catch (error) {
      if (waits.get(wait.key) !== wait) return;
      if (isOffline(error)) {
        park(wait);
        return;
      }
      forget(wait);
      batchDrop(wait.key, "fail");
      await refuse(wait.key, error);
      return;
    }
    forget(wait);
    await settled(wait, result);
  }

  /** O retorno de cada fluxo no cartao (espec. secao 5). */
  function returnOf(wait: Wait, result: ReadyConfirmResult) {
    const key = wait.key;
    const okMs = READY_HOLD_MS + READY_FB_MS;
    const card = wait.card;
    if (result.channelNotice === "HELD") {
      return { key, tone: "warn" as const, text: t("tudo.ready.ret.held"), ms: REFUSE_HOLD_MS };
    }
    if (!card || card.flow === "table") {
      return { key, tone: "ok" as const, text: t("tudo.ready.btn.done"), ms: okMs };
    }
    if (card.clock && result.tickets.some((ticket) => ticket.readyHow === "EARLY")) {
      const minutes = Math.max(1, Math.ceil((card.clock.dueAt - wait.serverTapAt) / 60_000));
      return { key, tone: "ok" as const, text: t("tudo.ready.feedback.early", { minutes }), ms: okMs };
    }
    if (card.flow === "ifoodCourier" && result.channelNotice === "MANUAL") {
      return {
        key,
        tone: "warn" as const,
        text: t("tudo.ready.ret.ifoodCourierManual"),
        ms: REFUSE_HOLD_MS,
      };
    }
    if (card.courierId && isOwnDeliveryFlow(card.flow)) {
      const name = input().courierName?.(card.courierId) ?? null;
      if (name) {
        // Ja tem motoboy: o pedido vai ao bloco dele, e a frase vai junto.
        return {
          key: `courier:${card.courierId}`,
          tone: "ok" as const,
          text: t("tudo.ready.ret.assigned", { name }),
          ms: okMs,
        };
      }
    }
    return { key, tone: "ok" as const, text: t(`tudo.ready.ret.${card.flow}`), ms: okMs };
  }

  async function settled(wait: Wait, result: ReadyConfirmResult) {
    const key = wait.key;
    batchDrop(key, "ok");
    if (result.outcome === "ALREADY_READY") {
      const text = await lazyText("tudoReady.outcome.ALREADY_READY");
      if (text) say(key, "ok", text, READY_FB_MS);
    } else {
      flashFor(key, "done", READY_HOLD_MS);
      toTop(key);
      const back = returnOf(wait, result);
      say(back.key, back.tone, back.text, back.ms);
      if (result.channelNotice === "IFOOD_COURIER_QUEUED") {
        notices.add(key);
        later(`noticeEnd:${key}`, NOTICE_WATCH_MS, () => forgetNotice(key));
      }
    }
    bump();
    if (mounted) void input().refresh({ orders: true, delivery: true });
  }

  /*
   * O ENTREGADOR DO IFOOD QUE NAO VEIO (espec. secao 5). O confirmar daqui
   * enfileirou o aviso; se o iFood recusar (`notifyFailed`) ou nao confirmar
   * ate o fim do "Avisando o iFood..." (`notifyUntil`), o cartao diz em ambar,
   * uma vez so, que e preciso tocar em "Avisar o iFood".
   */
  function forgetNotice(key: string) {
    notices.delete(key);
    stop(`notice:${key}`);
    stop(`noticeEnd:${key}`);
  }

  function noticeSilent(key: string) {
    forgetNotice(key);
    say(key, "warn", t("tudo.ready.ret.ifoodCourierFailed"), IFOOD_SILENT_HOLD_MS);
  }

  function watchNotices(cards: ReadonlyMap<string, TudoCard>) {
    for (const key of [...notices]) {
      const card = cards.get(key);
      if (!card || card.stage === "prep") continue;
      if (card.notifyFailed) noticeSilent(key);
      else if (card.next !== "notifyIfood") forgetNotice(key);
      else if (card.notifyUntil !== null) {
        later(`notice:${key}`, card.notifyUntil - (env().now() + offset()), () => {
          const now = input().cards?.get(key);
          if (now && now.stage !== "prep" && now.next === "notifyIfood") noticeSilent(key);
          else forgetNotice(key);
        });
      }
    }
  }

  /* ------------------------------ gestos ------------------------------- */

  function confirm(card: TudoCard, via: ReadyConfirmVia = "card"): boolean {
    const now = env().now();
    if (!touchable(card, now, via === "card")) return false;
    open(card, via, now, false);
    persist();
    bump();
    return true;
  }

  function confirmMany(cards: readonly TudoCard[], via: ReadyConfirmVia = "batch"): number {
    if (batch?.state === "pending") return 0;
    const now = env().now();
    const list = cards.filter((card) => touchable(card, now, false));
    if (list.length === 0) return 0;
    list.forEach((card, index) => {
      open(card, via, now + Math.min(index, BATCH_STAGGER_CAP) * BATCH_STAGGER_MS, true);
    });
    stop("batch");
    batch = {
      keys: list.map((card) => card.key),
      ok: 0,
      fail: 0,
      undone: 0,
      state: "pending",
      armAt: now + READY_ARM_MS,
      text: null,
      tone: "ok",
    };
    persist();
    bump();
    return list.length;
  }

  function dropByUndo(wait: Wait) {
    forget(wait);
    say(wait.key, "ok", t("tudo.ready.feedback.undone"), READY_FB_MS);
    batchDrop(wait.key, "undone");
  }

  function undo(key: string): boolean {
    const wait = waits.get(key);
    if (!wait || wait.sending || env().now() < wait.armAt) return false;
    dropByUndo(wait);
    bump();
    return true;
  }

  function undoAll(): number {
    const current = batch;
    if (!current || current.state !== "pending" || env().now() < current.armAt) return 0;
    let count = 0;
    for (const key of current.keys) {
      const wait = waits.get(key);
      if (!wait || wait.sending) continue;
      dropByUndo(wait);
      count += 1;
    }
    bump();
    return count;
  }

  async function snooze(card: TudoCard, via: ReadyConfirmVia = "card"): Promise<boolean> {
    const now = env().now();
    if (!touchable(card, now, via === "card")) return false;
    const token = input().token as string;
    const key = card.key;
    // Da folha o cartao nao esta debaixo do dedo: nao segura o lugar.
    const hold = via === "sheet" ? 0 : READY_HOLD_MS;
    const ms = hold + READY_FB_MS;
    snoozing.add(key);
    offers.delete(key);
    stop(`offer:${key}`);
    if (hold > 0 && card.clock) {
      holds.set(key, { due: card.due, clock: card.clock });
      later(`hold:${key}`, hold, () => {
        holds.delete(key);
        bump();
      });
    }
    input().clearFeedback(key);
    bump();
    try {
      const result = await tudoReadyApi.snooze(
        token,
        card.orderId as string,
        liveTicketIdsOf(card),
        env().newKey(),
      );
      const time = hhmm(result.dueAt);
      const left = Math.max(0, now + ms - env().now());
      if (result.outcome === "SNOOZED" && result.snoozeToken) {
        say(key, "ok", t("tudo.ready.feedback.snoozed", { time }), left);
        offers.set(key, { token: result.snoozeToken, until: now + ms, armAt: now + READY_ARM_MS });
        later(`offer:${key}`, left, () => {
          offers.delete(key);
          bump();
        });
      } else {
        const text = await lazyText("tudoReady.outcome.ALREADY_SNOOZED", { time });
        say(key, "ok", text ?? t("tudo.ready.feedback.snoozed", { time }), left);
      }
      // Solto o lugar, o adiado e o primeiro do fogo enquanto o retorno dura.
      firsts.add(key);
      later(`first:${key}`, left, () => {
        firsts.delete(key);
        bump();
      });
      if (mounted) void input().refresh({ orders: true });
      return true;
    } catch (error) {
      holds.delete(key);
      stop(`hold:${key}`);
      await refuse(key, error);
      return false;
    } finally {
      snoozing.delete(key);
      bump();
    }
  }

  async function unsnooze(card: TudoCard): Promise<boolean> {
    const key = card.key;
    const offer = offers.get(key);
    const now = env().now();
    const token = input().token;
    if (!offer || !token || !card.orderId || now < offer.armAt || now >= offer.until) return false;
    if ((armed.get(key) ?? 0) > now || snoozing.has(key)) return false;
    offers.delete(key);
    stop(`offer:${key}`);
    snoozing.add(key);
    bump();
    try {
      await tudoReadyApi.undoSnooze(token, card.orderId, offer.token);
      holds.delete(key);
      stop(`hold:${key}`);
      firsts.delete(key);
      stop(`first:${key}`);
      say(key, "ok", t("tudo.ready.feedback.unsnoozed"), READY_FB_MS);
      if (mounted) void input().refresh({ orders: true });
      return true;
    } catch (error) {
      await refuse(key, error);
      return false;
    } finally {
      snoozing.delete(key);
      bump();
    }
  }

  function armPosition(keys: Iterable<string>, waitMs: number) {
    const now = env().now();
    for (const key of keys) {
      const until = now + Math.max(0, waitMs);
      if ((armed.get(key) ?? 0) >= until) continue;
      armed.set(key, until);
      later(`arm:${key}`, until - now + 20, () => {
        if ((armed.get(key) ?? 0) <= env().now()) armed.delete(key);
        bump();
      });
    }
  }

  function positionArmed(key: string): boolean {
    return (armed.get(key) ?? 0) <= env().now();
  }

  function progress(key: string) {
    const wait = waits.get(key);
    return wait ? readyUndoProgress(wait.entry, env().now(), windowMs()) : null;
  }

  /* ----------------------- quadro, F5 e ciclo de vida ------------------- */

  /**
   * A ESPERA SOBREVIVE AO F5. Uma vez por escopo, no primeiro quadro
   * autoritativo: `planReadyRestore` decide entre voltar a contar, enviar
   * agora, descartar com aviso ou esquecer (o pedido mudou).
   */
  function restore(scopeKey: string | null, cards: ReadonlyMap<string, TudoCard> | null) {
    scope = scopeKey;
    if (!scopeKey || !cards || restoredScope === scopeKey) return;
    restoredScope = scopeKey;
    let raw: string | null = null;
    try {
      raw = env().storage()?.getItem(readyPendingKey(scopeKey)) ?? null;
    } catch {
      raw = null;
    }
    const waiting = new Set([...waits.values()].map((wait) => wait.entry.orderId));
    const entries = parseReadyPending(raw, scopeKey).filter((entry) => !waiting.has(entry.orderId));
    const list = [...cards.values()];
    const byOrder = new Map<string, TudoCard>();
    for (const card of list) if (card.orderId) byOrder.set(card.orderId, card);
    const plan = planReadyRestore(entries, list, env().now());
    for (const entry of [...plan.rearm, ...plan.commitNow]) {
      const card = byOrder.get(entry.orderId);
      if (!card) continue;
      const tapAt = entry.commitAt - windowMs();
      arm({
        key: card.key,
        entry,
        card,
        tapAt,
        serverTapAt: tapAt + offset(),
        armAt: tapAt + READY_ARM_MS,
        sending: false,
        queued: false,
        batch: false,
        absentChecked: false,
      });
    }
    for (const entry of plan.expired) {
      const key = byOrder.get(entry.orderId)?.key ?? `order:${entry.orderId}`;
      const time = hhmm(entry.commitAt - windowMs() + offset());
      say(key, "error", t("tudo.ready.feedback.discarded", { time }), REFUSE_HOLD_MS);
      failOnTop(key);
    }
    persist();
    bump();
  }

  /**
   * Cada quadro novo: a espera de quem saiu do relogio por outro caminho
   * acaba na hora (sem envio), e, no modo "clock", o que a cozinha marcou
   * diz isso no cartao.
   */
  function observe(cards: ReadonlyMap<string, TudoCard> | null) {
    if (!cards) return;
    const before = previous;
    previous = cards;
    const handled = new Set<string>();
    for (const wait of [...waits.values()]) {
      if (wait.sending) continue;
      const card = cards.get(wait.key);
      if (!card) continue;
      wait.card = card;
      const verdict = verdictOf(card);
      if (verdict === "alive") continue;
      handled.add(wait.key);
      void end(wait, verdict);
    }
    watchNotices(cards);
    if (!before || input().mode !== "clock") return;
    for (const [key, card] of cards) {
      if (handled.has(key) || card.stage === "prep" || card.readyHow !== "KITCHEN") continue;
      const was = before.get(key);
      if (!was || was.stage !== "prep") continue;
      if (was.inGroup) {
        flashFor(key, "kitchen", READY_HOLD_MS);
        bump();
      } else if (was.clock && card.readyAt !== null) {
        const minutes = Math.floor((was.clock.dueAt - card.readyAt) / 60_000);
        if (minutes >= 1) say(key, "ok", t("tudo.ready.feedback.kitchenEarly", { minutes }), READY_FB_MS);
      }
    }
  }

  /** A rede voltou: o que estava guardado vai agora (ou e descartado, se passou). */
  function flushQueued() {
    for (const wait of [...waits.values()]) {
      if (wait.queued && !wait.sending) commit(wait.key);
    }
  }

  function mount() {
    mounted = true;
  }

  /**
   * SAIR DA TELA NO MEIO DA ESPERA ENVIA (a regra do KDS): o toque foi
   * feito. Sem rede (ou sem sessao), a espera fica guardada e a proxima
   * visita restaura.
   */
  function unmount() {
    mounted = false;
    for (const id of timers.values()) env().clearTimeout(id);
    timers.clear();
    for (const wait of waits.values()) {
      if (wait.sending || !input().token || !env().online()) continue;
      wait.sending = true;
      wait.queued = false;
      chain = chain.then(() => send(wait)).catch(() => undefined);
    }
  }

  function snapshot(revision: number): TudoReadyView {
    const view = new Map<string, TudoReadyWait>();
    for (const wait of waits.values()) {
      view.set(wait.key, {
        orderId: wait.entry.orderId,
        commitAt: wait.entry.commitAt,
        armAt: wait.armAt,
        sending: wait.sending,
        queued: wait.queued,
        batch: wait.batch,
        via: wait.entry.via,
      });
    }
    return {
      revision,
      waits: view,
      snoozing: new Set(snoozing),
      unsnoozeOffers: new Map(offers),
      flash: new Map(flash),
      batch: batch ? { ...batch, keys: [...batch.keys] } : null,
      hints: {
        holdPrep: new Map(holds),
        failTop: new Set(fails),
        snoozedFirst: new Set(firsts),
        readyTop: [...readyTop],
      },
    };
  }

  const gestures: TudoReadyGestures = {
    confirm,
    confirmMany,
    undo,
    undoAll,
    snooze,
    unsnooze,
    armPosition,
    positionArmed,
    releaseTop,
    progress,
  };

  return { gestures, restore, observe, flushQueued, mount, unmount, snapshot };
}

type ReadyEngine = ReturnType<typeof createReadyEngine>;

/**
 * O gancho da tela. Os gestos sao estaveis (o mesmo objeto em todo render);
 * o resto muda com `revision`. A tela passa `hints` ao `buildBoard`, le
 * `waits`/`flash`/`unsnoozeOffers`/`batch` para desenhar cada cartao e o
 * cabecalho do grupo (o Desfazer do +5 e `unsnoozeOffers.get(key)`; o toque
 * nele chama o gesto `unsnooze(card)`), e chama `armPosition` quando um
 * cartao muda de lugar.
 */
export function useTudoReady(input: TudoReadyInput): TudoReady {
  const { t } = useTranslation();
  const [revision, setRevision] = useState(0);
  const live = useRef<Live | null>(null);
  live.current = {
    input,
    translate: (key, values) => String(t(key, values ?? {})),
    env: input.env ? { ...BROWSER_ENV, ...input.env } : BROWSER_ENV,
  };
  const engineRef = useRef<ReadyEngine | null>(null);
  engineRef.current ??= createReadyEngine(live as { current: Live }, () =>
    setRevision((current) => current + 1),
  );
  const engine = engineRef.current;
  const scope = input.scope;
  const scopeKey =
    scope && scope.tenantId && scope.branchId && scope.userId
      ? readyPendingScope(scope.tenantId, scope.branchId, scope.userId)
      : null;

  useEffect(() => {
    engine.mount();
    return () => engine.unmount();
  }, [engine]);

  useEffect(() => {
    engine.restore(scopeKey, input.cards);
    engine.observe(input.cards);
  }, [engine, scopeKey, input.cards]);

  useEffect(() => {
    const env = live.current?.env ?? BROWSER_ENV;
    return env.onOnline(() => engine.flushQueued());
  }, [engine]);

  return useMemo(
    () => ({ ...engine.snapshot(revision), ...engine.gestures }),
    [engine, revision],
  );
}
