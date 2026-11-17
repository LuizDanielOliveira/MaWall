import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlarmClock, BellRing, Check, ChevronLeft, ChevronRight, Undo2, WifiOff } from "lucide-react";
import type { ReadyConfirmVia } from "../../lib/api";
import {
  confirmWhyOf,
  hiddenSplit,
  minutesSince,
  minutesUntil,
  readyUndoProgress,
  visibleBatch,
  type ReadyAccess,
  type TudoCard,
  type TudoClock,
  type TudoDue,
  type TudoReadyMode,
} from "./tudo-model";
import {
  readyWaitText,
  useReadyTexts,
  useSeenBefore,
  type CardReady,
  type ConfirmState,
  type ReadyHandlers,
  type ReadySheetSeq,
} from "./tudo-ready-view";
import type { TudoReadyWait } from "./use-tudo-ready";

// Os tipos do contrato com a tela (E2) tambem saem daqui.
export type {
  CardReady,
  ConfirmState,
  ReadyHandlers,
  ReadyLine,
  ReadySheetSeq,
  ReadyView,
} from "./tudo-ready-view";

/*
 * O PRONTO PELO TEMPO NA TELA DE TUDO: AS PECAS DE DESENHO (15/11/2026).
 *
 * O cartao de Preparando no relogio (canto, linha do proximo passo, linha do
 * tempo, Confirmar, +5 e Desfazer), o cabecalho do grupo "Deve estar pronto",
 * o divisor "no fogo", o "+ N" ambar, a barra do polegar do celular e a secao
 * "Falta confirmar o pronto" do Despachar. Nada aqui decide nem grava: o
 * modelo (`tudo-model.ts`) diz em que ponto do tempo cada pedido esta e o
 * gancho (`use-tudo-ready.ts`) cuida da espera de 5 s. Daqui so saem toques.
 *
 * Tres regras de desenho (espec. 3.1 e 7):
 *  - o Desfazer nunca fica no pixel do Confirmar: nasce na vaga do +5, a
 *    direita, e o Confirmar vira "Confirmando..." sem toque;
 *  - nada nasce com opacidade 0 e so anima o que foi visto ao vivo (o
 *    primeiro desenho do cartao mostra o estado final);
 *  - texto que muda por parceiro vem da chave do parceiro (`TudoPartner`),
 *    nunca de "iFood" trocado por "99Food".
 */

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** O pavio dura a espera do KDS (`READY_UNDO_WINDOW_MS`); o CSS anima isto. */
const FUSE_MS = 5_000;
/** O "Desfazer (4s)" conta sozinho: o gancho nao tica de proposito. */
const UNDO_TICK_MS = 250;
/** A guarda do polegar (`--ros-duration-arm`, `READY_ARM_MS`). */
const THUMB_ARM_MS = 300;

/** "pronto em <b>4</b> min": o numero em negrito, sem o `Trans` (e sem HTML cru). */
function boldParts(text: string): ReactNode {
  const parts = text.split(/<b>(.*?)<\/b>/);
  if (parts.length === 1) return text;
  return parts.map((part, index) => (index % 2 === 1 ? <b key={index}>{part}</b> : part));
}

/** Guarda, no nascimento do elemento, se ele nasceu ao vivo. */
function useBornLive(live: boolean): boolean {
  const [born] = useState(live);
  return born;
}

/** Texto que rola dentro do proprio lugar: so o que mudou ao vivo entra de baixo. */
export function Roll({ k, className, children }: { k: string; className?: string; children: ReactNode }) {
  const [first] = useState(k);
  return (
    <span key={k} className={className ? `tudo-roll ${className}` : "tudo-roll"} data-roll={first === k ? undefined : ""}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* O canto: "pronto em N min", o selo e "A cozinha marcou"             */
/* ------------------------------------------------------------------ */

export function ReadySeal({ card, now, kitchenMarked }: { card: TudoCard; now: number; kitchenMarked: boolean }) {
  const { t } = useTranslation();
  const clock = card.clock;
  if (kitchenMarked) {
    return (
      <Roll k="kitchen" className="tudo-seal-roll">
        <span className="tudo-seal" data-tone="ok">
          <span className="tudo-seal-ico" aria-hidden="true">
            <Check size={14} strokeWidth={2.4} />
          </span>
          <span className="tudo-seal-text">{t("tudo.ready.seal.kitchenMarked")}</span>
        </span>
      </Roll>
    );
  }
  if (!clock) return null;
  if (card.due === "overdue") {
    const minutes = minutesSince(clock.deadlineAt, now);
    return (
      <Roll k="overdue" className="tudo-seal-roll">
        <span className="tudo-seal" data-bold="">
          <span className="tudo-seal-ico" aria-hidden="true">
            <i className="tudo-halo" />
            <AlarmClock size={14} strokeWidth={2.4} />
          </span>
          {minutes < 1 ? (
            <span className="tudo-seal-text">{t("tudo.ready.seal.overdueNow")}</span>
          ) : (
            <span className="tudo-seal-text">
              <span className="tudo-lbl-long">{t("tudo.ready.seal.overdue", { minutes })}</span>
              <span className="tudo-lbl-short">{t("tudo.ready.seal.overdueShort", { minutes })}</span>
            </span>
          )}
        </span>
      </Roll>
    );
  }
  if (card.due === "due") {
    return (
      <Roll k="due" className="tudo-seal-roll">
        <span className="tudo-seal">
          <span className="tudo-seal-ico" aria-hidden="true">
            <i className="tudo-halo" />
            <BellRing size={14} strokeWidth={2.4} />
          </span>
          <span className="tudo-seal-text">{t("tudo.ready.seal.due")}</span>
        </span>
      </Roll>
    );
  }
  const minutes = Math.max(1, minutesUntil(clock.dueAt, now));
  if (card.due === "recheck") {
    return (
      <Roll k="recheck" className="tudo-seal-roll">
        <span className="tudo-when" data-tone="warn">
          {t("tudo.ready.seal.recheck", { minutes })}
        </span>
      </Roll>
    );
  }
  return (
    <Roll k="fire" className="tudo-seal-roll">
      <span className="tudo-when">
        {card.due === "near" ? boldParts(t("tudo.ready.seal.near", { minutes })) : t("tudo.ready.seal.fire", { minutes })}
      </span>
    </Roll>
  );
}

/* ------------------------------------------------------------------ */
/* A linha do tempo: 3 px na borda de baixo, com o entalhe no "deve"    */
/* ------------------------------------------------------------------ */

function Notch({ left, near, live }: { left: string; near: boolean; live: boolean }) {
  const pulse = useBornLive(live && near);
  return (
    <span
      className="tudo-tl-notch"
      data-pulse={pulse ? "" : undefined}
      style={{ left: `calc(${left} - 1px)` }}
    />
  );
}

export function ReadyTimeline({ clock, now, due, live }: { clock: TudoClock; now: number; due: TudoDue; live: boolean }) {
  const start = clock.startAt;
  const end = Math.max(clock.deadlineAt, clock.dueAt);
  const span = Math.max(1, end - start);
  const notch = Math.min(1, Math.max(0, (clock.dueAt - start) / span));
  const position = Math.min(1, Math.max(0, (now - start) / span));
  const before = notch > 0 ? Math.min(position, notch) / notch : 1;
  const after = notch < 1 ? Math.max(0, position - notch) / (1 - notch) : 0;
  const left = `${(notch * 100).toFixed(2)}%`;
  const width = `${((1 - notch) * 100).toFixed(2)}%`;
  const near = due === "near";
  return (
    <div className="tudo-tl" aria-hidden="true" data-lit={due === "fire" ? undefined : ""}>
      <span className="tudo-tl-track">
        <i className="tudo-tl-rest" style={{ left, width }} />
        <i className="tudo-tl-a" style={{ width: left, transform: `scaleX(${before.toFixed(3)})` }} />
        <i className="tudo-tl-b" style={{ left, width, transform: `scaleX(${after.toFixed(3)})` }} />
      </span>
      <Notch key={near ? "near" : "far"} left={left} near={near} live={live} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* O foco que o gesto tira do lugar (teclado e leitor de tela)          */
/* ------------------------------------------------------------------ */

/*
 * O +5, o Desfazer, o Desfazer do +5 e o "Confirmar os N" trocam de botao
 * debaixo do foco: o botao tocado some (ou fica desabilitado) e o navegador
 * joga o foco no body -- o anel some e o leitor de tela perde o lugar. Aqui
 * se guarda o ultimo destes botoes que teve o foco e, quando ele some com o
 * foco no body, o foco volta a um controle do mesmo lugar: o Desfazer do +5
 * depois do +5 (no meio o cartao segura o lugar sem botao), o Confirmar
 * depois de desfazer, o "Desfazer todos" depois do lote. O cartao gravado que
 * pousa em Prontos leva o foco ao nome dele la, nunca ao Despachar ("esta
 * pronto" e "pode sair" nunca viram um gesto so). So age com o foco perdido:
 * nunca tira o foco de onde a pessoa (ou outra peca da tela) o pos.
 */
const READY_CONTROL =
  "button.tudo-confirm, .tudo-snooze, .tudo-unsnooze, .tudo-ready-undo, .tudo-grp button, .tudo-thumb button";
const FOCUS_HOME = "[data-tudo-card], .tudo-thumb, .tudo-grp";
/** Quanto o foco perdido espera o controle novo (o +5 segura o lugar enquanto grava). */
const FOCUS_LOST_MS = 10_000;
/** Para onde vai o foco, pelo botao que sumiu, em ordem (o resto: os botoes do lugar, o nome). */
const FOCUS_NEXT: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["tudo-snooze", [".tudo-unsnooze", ".tudo-snooze", "button.tudo-confirm"]],
  ["tudo-unsnooze", ["button.tudo-confirm", ".tudo-snooze"]],
  ["tudo-ready-undo", ["button.tudo-confirm", ".tudo-snooze"]],
  ["tudo-grp-undo", []],
  ["tudo-confirm", [".tudo-ready-undo"]],
];

type LostFocus = {
  el: HTMLElement;
  /** O cartao, a barra do polegar ou o cabecalho do grupo. */
  home: Element;
  key: string | null;
  /** A coluna (ou a folha): o topo dela e o ultimo lugar previsivel. */
  around: Element | null;
  /** Onde procurar o cartao que mudou de coluna (a folha aberta prende o foco). */
  scope: ParentNode;
  lostAt: number;
};

let lostFocus: LostFocus | null = null;
let watchingFocus = false;

function focusGone(el: HTMLElement): boolean {
  return !el.isConnected || (el as HTMLButtonElement).disabled === true || el.closest("[inert]") !== null;
}

function watchFocus(): void {
  if (watchingFocus || typeof document === "undefined") return;
  watchingFocus = true;
  document.addEventListener(
    "focusin",
    (event) => {
      const el = event.target as HTMLElement | null;
      const home = el && typeof el.matches === "function" && el.matches(READY_CONTROL) ? el.closest(FOCUS_HOME) : null;
      const dialog = home?.closest("[role='dialog']") ?? null;
      lostFocus =
        el && home
          ? {
              el,
              home,
              key: home.getAttribute("data-tudo-flip"),
              around: home.closest(".tudo-list") ?? dialog,
              scope: dialog ?? document,
              lostAt: 0,
            }
          : null;
    },
    true,
  );
  document.addEventListener(
    "focusout",
    (event) => {
      const kept = lostFocus;
      if (!kept || event.target !== kept.el || event.relatedTarget) return;
      // Saiu para o nada com o botao de pe: foi a pessoa (clicou no fundo).
      queueMicrotask(() => {
        if (lostFocus === kept && !focusGone(kept.el)) lostFocus = null;
      });
    },
    true,
  );
}

/** Os lugares para o foco, em ordem; `null` enquanto o cartao segura o lugar sem botao. */
function focusCandidates(lost: LostFocus): HTMLElement[] | null {
  const pick = (root: ParentNode | null, selector: string) =>
    root ? Array.from(root.querySelectorAll<HTMLElement>(selector)) : [];
  const found: HTMLElement[] = [];
  const home = lost.home;
  if (home.isConnected) {
    if (home.querySelector("[data-ghost]")) return null;
    const next = FOCUS_NEXT.find(([name]) => lost.el.classList.contains(name))?.[1] ?? [".tudo-grp-undo"];
    for (const selector of next) found.push(...pick(home, selector));
    if (home.matches("[data-tudo-card]")) {
      found.push(...pick(home, ".tudo-card-actions button"), ...pick(home, ".tudo-card-name"));
    } else {
      found.push(...pick(home, "button"));
    }
  } else if (lost.key) {
    // Gravado: o cartao pousou em outra coluna. O nome dele la.
    for (const card of pick(lost.scope, "[data-tudo-card]")) {
      if (card.getAttribute("data-tudo-flip") === lost.key) found.push(...pick(card, ".tudo-card-name"));
    }
  }
  found.push(...pick(lost.around?.isConnected ? lost.around : null, "[data-tudo-card] .tudo-card-name"));
  return found;
}

function restoreFocus(): void {
  const lost = lostFocus;
  if (!lost || !focusGone(lost.el)) return;
  const active = document.activeElement;
  if (active && active !== document.body && active !== lost.el) {
    lostFocus = null;
    return;
  }
  const now = Date.now();
  if (lost.lostAt === 0) lost.lostAt = now;
  else if (now - lost.lostAt > FOCUS_LOST_MS) {
    lostFocus = null;
    return;
  }
  const found = focusCandidates(lost);
  if (!found) return;
  for (const el of found) {
    if ((el as HTMLButtonElement).disabled === true || el.closest("[inert], [hidden], [aria-hidden='true']")) continue;
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
}

/** Toda peca do pronto com botao devolve o foco perdido depois de desenhar e ao sair da tela. */
function useFocusReturn(): void {
  useEffect(() => {
    watchFocus();
    restoreFocus();
  });
  useEffect(
    () => () => {
      window.setTimeout(restoreFocus, 0);
    },
    [],
  );
}

/* ------------------------------------------------------------------ */
/* Os botoes: Confirmar, Desfazer, +5 e o Desfazer do +5                */
/* ------------------------------------------------------------------ */

/** O pavio: encolhe em 5 s, linear. O atraso negativo conta o que ja passou (F5). */
function Fuse({ fraction }: { fraction: number }) {
  const [delay] = useState(() => -Math.round((1 - Math.min(1, Math.max(0, fraction))) * FUSE_MS));
  return <i className="tudo-fuse" aria-hidden="true" style={{ animationDelay: `${delay}ms` }} />;
}

export function ReadyConfirm({
  name,
  state,
  variant,
  all = false,
  grow = true,
  fraction = null,
  onPress,
}: {
  name: string;
  state: ConfirmState;
  variant: "primary" | "tonal";
  /** "Marcar tudo pronto" (o pedido no fogo, na folha). */
  all?: boolean;
  grow?: boolean;
  /** O que resta da espera (o pavio); `null` sem pavio (sem rede, ja enviando). */
  fraction?: number | null;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const long = all ? t("tudoReady.sheet.markAll") : t("tudo.ready.btn.confirm");
  const short = all ? long : t("tudo.ready.btn.confirmShort");
  let label: ReactNode;
  if (state === "done") {
    label = (
      <>
        <Check className="tudo-confirm-check" size={17} aria-hidden="true" />
        {t("tudo.ready.btn.done")}
      </>
    );
  } else if (state === "wait") {
    label = t("tudo.ready.btn.confirming");
  } else if (state === "off") {
    label = (
      <>
        <WifiOff size={16} aria-hidden="true" />
        {t("tudo.ready.btn.offline")}
      </>
    );
  } else {
    label = (
      <>
        <Check size={17} aria-hidden="true" />
        <span className="tudo-lbl-long">{long}</span>
        <span className="tudo-lbl-short">{short}</span>
      </>
    );
  }
  return (
    <button
      type="button"
      className="tudo-btn tudo-confirm"
      data-variant={state === "done" ? "done" : state === "wait" ? "wait" : variant}
      data-grow={grow ? "" : undefined}
      disabled={state === "off"}
      aria-disabled={state === "wait" || state === "done" ? true : undefined}
      aria-label={
        state === "idle"
          ? all
            ? t("tudoReady.sheet.markAllAria", { name })
            : t("tudo.ready.btn.confirmAria", { name })
          : undefined
      }
      onClick={(event) => {
        event.stopPropagation();
        if (state === "idle") onPress();
      }}
    >
      <Roll k={state}>{label}</Roll>
      {state === "wait" && fraction !== null ? <Fuse fraction={fraction} /> : null}
    </button>
  );
}

/**
 * "Desfazer (4s)": nasce na vaga do +5, so aceita toque 300 ms depois de
 * aparecer (o gancho guarda) e conta sozinho, com o proprio intervalo.
 */
export function ReadyUndo({
  name,
  wait,
  progress,
  ghost = false,
  live,
  onUndo,
}: {
  name: string;
  wait: TudoReadyWait;
  progress: () => { secondsLeft: number; fraction: number } | null;
  /** No lote o destaque e o "Desfazer todos" do cabecalho: o do cartao fica fantasma. */
  ghost?: boolean;
  live: boolean;
  onUndo: () => void;
}) {
  const { t } = useTranslation();
  const [, setTick] = useState(0);
  const counting = !wait.sending && !wait.queued;
  useEffect(() => {
    if (!counting) return undefined;
    const id = window.setInterval(() => setTick((tick) => tick + 1), UNDO_TICK_MS);
    return () => window.clearInterval(id);
  }, [counting]);
  const enter = useBornLive(live);
  const left = progress() ?? readyUndoProgress(wait, Date.now());
  const armed = Date.now() >= wait.armAt;
  return (
    <button
      type="button"
      className="tudo-btn tudo-ready-undo"
      data-variant={ghost ? "ghost" : "tonal"}
      data-in={enter ? "" : undefined}
      disabled={wait.sending}
      aria-disabled={armed ? undefined : true}
      aria-label={t("tudo.ready.btn.undoAria", { name })}
      onClick={(event) => {
        event.stopPropagation();
        onUndo();
      }}
    >
      <span className="tudo-undo-ico" aria-hidden="true">
        <Undo2 size={16} />
      </span>
      {counting
        ? t("tudo.ready.btn.undo", { seconds: Math.max(1, left.secondsLeft) })
        : t("tudo.ready.btn.undoPlain")}
    </button>
  );
}

export function ReadySnooze({ disabled, onSnooze }: { disabled: boolean; onSnooze: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="tudo-btn tudo-snooze"
      data-variant="ghost"
      disabled={disabled}
      aria-label={t("tudo.ready.btn.snoozeAria")}
      onClick={(event) => {
        event.stopPropagation();
        onSnooze();
      }}
    >
      {/* "+5 min" inteiro tambem no cartao estreito: a vaga ja tem a largura
          do "Desfazer (5s)" (prototipo aprovado, estado 32). */}
      {t("tudo.ready.btn.snooze")}
    </button>
  );
}

/** O Desfazer do +5: a esquerda, do lado oposto ao +5 que sumiu, pelos 2,4 s do retorno. */
export function ReadyUnsnooze({
  name,
  armed,
  live,
  onUnsnooze,
}: {
  name: string;
  armed: boolean;
  live: boolean;
  onUnsnooze: () => void;
}) {
  const { t } = useTranslation();
  const enter = useBornLive(live);
  useFocusReturn();
  return (
    <div className="tudo-card-actions" data-unsnooze="">
      <button
        type="button"
        className="tudo-btn tudo-unsnooze"
        data-variant="ghost"
        data-in={enter ? "" : undefined}
        aria-disabled={armed ? undefined : true}
        aria-label={t("tudo.ready.btn.unsnoozeAria", { name })}
        onClick={(event) => {
          event.stopPropagation();
          // O gancho recusa o toque antes da guarda (300 ms) e depois do prazo.
          onUnsnooze();
        }}
      >
        <span className="tudo-undo-ico" aria-hidden="true">
          <Undo2 size={16} />
        </span>
        {t("tudo.ready.btn.undoPlain")}
      </button>
    </div>
  );
}

/** Segurando a leitura (+5, "A cozinha marcou"): a mesma altura, nenhum botao para tocar sem querer. */
export function ReadyGhostActions() {
  return (
    <div className="tudo-card-actions" data-ghost="" aria-hidden="true" inert>
      <span className="tudo-btn tudo-confirm" data-grow="" />
      <span className="tudo-btn tudo-slot-keep" />
    </div>
  );
}

/**
 * A linha de acoes do cartao: Confirmar e, na vaga da direita, o +5 (em
 * repouso), o Desfazer (na espera) ou a vaga vazia (no "Pronto", para o
 * Confirmar nao mudar de largura).
 */
export function ReadyCardActions({
  card,
  name,
  ready,
  handlers,
  lead,
  live,
  via = "card",
}: {
  card: TudoCard;
  name: string;
  ready: CardReady;
  handlers: Pick<ReadyHandlers, "confirm" | "undo" | "snooze">;
  lead: boolean;
  live: boolean;
  via?: ReadyConfirmVia;
}) {
  const view = ready.view;
  const wait = view.waits.get(card.key) ?? null;
  const done = view.flash.get(card.key) === "done";
  const k3 = ready.mode === "kitchen" && card.due === "overdue";
  const state: ConfirmState = done ? "done" : wait ? "wait" : ready.online ? "idle" : "off";
  const progress = () => view.progress(card.key);
  const rise = useBornLive(live && !wait && !done);
  useFocusReturn();
  return (
    <div className="tudo-card-actions" data-rise={rise ? "" : undefined}>
      <ReadyConfirm
        name={name}
        state={state}
        variant={lead && !k3 ? "primary" : "tonal"}
        fraction={wait && !wait.sending && !wait.queued ? (progress()?.fraction ?? 1) : null}
        onPress={() => handlers.confirm(card, via)}
      />
      {wait ? (
        <ReadyUndo
          key="undo"
          name={name}
          wait={wait}
          progress={progress}
          ghost={wait.batch}
          live={live}
          onUndo={() => handlers.undo(card)}
        />
      ) : done ? (
        <span key="keep" className="tudo-btn tudo-slot-keep" aria-hidden="true" />
      ) : (
        <ReadySnooze
          key="snooze"
          disabled={!ready.online || view.snoozing.has(card.key)}
          onSnooze={() => handlers.snooze(card, via)}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Preparando: cabecalho do grupo, divisor, "+ N" e as secoes da folha  */
/* ------------------------------------------------------------------ */

/**
 * "Deve estar pronto · 3" (sem tela na cozinha) ou "Passou do prazo · 1"
 * (com tela), com o "Confirmar os 3" so dos cartoes A VISTA que esta pessoa
 * confirma (2 ou mais). No lote: "Confirmando 3..." e [Desfazer todos]; no
 * fim, o resultado no proprio cabecalho (sem toast e sem folha).
 */
type GroupHeadProps = {
  cards: readonly TudoCard[];
  hidden: ReadonlySet<string>;
  can: ReadyAccess;
  ready: Pick<CardReady, "view" | "mode" | "online">;
  picking: boolean;
  onConfirmAll: (cards: TudoCard[]) => void;
  onUndoAll: () => void;
};

export function ReadyGroupHead(props: GroupHeadProps) {
  // Montado com a coluna: o grupo que nasce depois (ao vivo) entra deslizando.
  const live = useSeenBefore();
  const empty = !props.cards.some((card) => card.inGroup) && !props.ready.view.batch;
  return empty ? null : <GroupHead {...props} live={live} />;
}

function GroupHead({
  cards,
  hidden,
  can,
  ready,
  picking,
  live,
  onConfirmAll,
  onUndoAll,
}: GroupHeadProps & { live: boolean }) {
  const { t } = useTranslation();
  const enter = useBornLive(live);
  const view = ready.view;
  const group = cards.filter((card) => card.inGroup);
  const batch = view.batch;
  const clockMode = ready.mode === "clock";
  const Icon = clockMode ? BellRing : AlarmClock;
  // O gancho so redesenha no fim da espera: o "Desfazer todos" se reavalia
  // sozinho quando passa a guarda (o aria-disabled sai, como no cartao).
  const [, setArmTick] = useState(0);
  const armAt = batch && batch.state === "pending" ? batch.armAt : null;
  useEffect(() => {
    if (armAt === null) return undefined;
    const ms = armAt - Date.now();
    if (ms <= 0) return undefined;
    const id = window.setTimeout(() => setArmTick((tick) => tick + 1), ms + 1);
    return () => window.clearTimeout(id);
  }, [armAt]);
  useFocusReturn();
  let left: ReactNode = (
    <span className="tudo-grp-title">
      <Icon size={16} aria-hidden="true" />
      <span className="tudo-grp-words">{t(clockMode ? "tudo.ready.group.due" : "tudo.ready.group.overdue")}</span>
      {group.length > 0 ? (
        <>
          <i aria-hidden="true">·</i>
          <b key={group.length} className={live ? "tudo-bump" : undefined}>
            {group.length}
          </b>
        </>
      ) : null}
    </span>
  );
  let right: ReactNode = null;
  if (batch && batch.state === "pending") {
    const waiting = batch.keys.filter((key) => view.waits.has(key)).length;
    left = (
      <button
        type="button"
        className="tudo-btn tudo-grp-undo"
        data-variant="tonal"
        data-size="sm"
        aria-disabled={Date.now() >= batch.armAt ? undefined : true}
        onClick={onUndoAll}
      >
        <span className="tudo-undo-ico" aria-hidden="true">
          <Undo2 size={15} />
        </span>
        {t("tudo.ready.group.undoAll")}
      </button>
    );
    right = (
      <span className="tudo-grp-title tudo-grp-status" role="status">
        <Icon size={16} aria-hidden="true" />
        <span className="tudo-grp-words">{t("tudo.ready.group.confirming", { count: waiting })}</span>
      </span>
    );
  } else if (batch && batch.state === "done" && batch.text) {
    left = (
      <span className="tudo-grp-title tudo-grp-status" role="status" data-tone={batch.tone}>
        {batch.tone === "warn" ? <AlarmClock size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
        <span className="tudo-grp-words">{batch.text}</span>
      </span>
    );
  } else {
    const visible = visibleBatch(cards, hidden, can).filter(
      (card) => !view.waits.has(card.key) && !view.flash.has(card.key),
    );
    if (visible.length >= 2 && ready.online && !picking) {
      right = (
        <button
          type="button"
          className="tudo-btn"
          data-variant="tonal"
          data-size="sm"
          onClick={() => onConfirmAll(visible)}
        >
          <span className="tudo-lbl-long">{t("tudo.ready.group.confirmAll", { count: visible.length })}</span>
          <span className="tudo-lbl-short">{t("tudo.ready.group.confirmAllShort", { count: visible.length })}</span>
        </button>
      );
    }
  }
  return (
    <div className="tudo-grp" data-in={enter ? "" : undefined}>
      {left}
      <span className="tudo-grp-right">{right}</span>
    </div>
  );
}

/**
 * "no fogo": entre o grupo e o resto, so quando existem os dois. A medicao do
 * "+ N" (`useOverflowCount`) conta a altura dele e o esconde junto com o
 * cartao de baixo (`data-tudo-sep`).
 */
export function ReadyDivider({ hidden = false }: { hidden?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="tudo-divider" data-tudo-sep="" aria-hidden="true" hidden={hidden}>
      {t("tudo.ready.group.divider")}
    </div>
  );
}

/**
 * O "+ N" de Preparando: ambar e "+ 2 a confirmar · ver todos" quando algum
 * "deve estar pronto" ficou escondido ("+ 2 a confirmar e 3 no fogo"); com o
 * nome de quem acabou de subir escondido, por 2,4 s, quando a tela passar.
 */
export function ReadyMore({
  cards,
  hidden,
  riserName = null,
  onShowAll,
}: {
  cards: readonly TudoCard[];
  hidden: ReadonlySet<string>;
  riserName?: string | null;
  onShowAll: () => void;
}) {
  const { t } = useTranslation();
  const split = hiddenSplit(cards, hidden);
  const total = split.group + split.rest;
  if (total === 0) return null;
  if (split.group === 0) {
    return (
      <button type="button" className="tudo-more" onClick={onShowAll}>
        {t("tudo.columns.more", { count: total })}
      </button>
    );
  }
  const short = riserName
    ? split.group > 1
      ? t("tudo.ready.more.riserMany", { name: riserName, count: split.group - 1 })
      : t("tudo.ready.more.riser", { name: riserName })
    : split.rest > 0
      ? t("tudo.ready.more.dueFire", { count: split.group, fire: split.rest })
      : t("tudo.ready.more.due", { count: split.group });
  return (
    <button type="button" className="tudo-more" data-tone="warn" onClick={onShowAll}>
      <span className="tudo-lbl-long">{t("tudo.ready.more.seeAll", { label: short })}</span>
      <span className="tudo-lbl-short">{short}</span>
    </button>
  );
}

/**
 * A folha "ver todos" de Preparando: "Deve estar pronto (N)" e "No fogo (M)",
 * com os mesmos cartoes e acoes. Sem a parte preguicosa, a lista inteira.
 */
export function ReadyListSections({
  cards,
  mode,
  render,
}: {
  cards: readonly TudoCard[];
  mode: TudoReadyMode;
  render: (card: TudoCard, index: number) => ReactNode;
}) {
  const { t } = useTranslation();
  const group = cards.filter((card) => card.inGroup);
  const rest = cards.filter((card) => !card.inGroup);
  const texts = useReadyTexts(group.length > 0);
  if (group.length === 0 || !texts) return <>{cards.map((card, index) => render(card, index))}</>;
  return (
    <>
      <section className="tudo-sec">
        <h3 data-tone="warn">
          {t(mode === "clock" ? "tudoReady.list.due" : "tudoReady.list.overdue", { count: group.length })}
        </h3>
        {group.map((card, index) => render(card, index))}
      </section>
      {rest.length > 0 ? (
        <section className="tudo-sec">
          <h3>{t("tudoReady.list.fire", { count: rest.length })}</h3>
          {rest.map((card, index) => render(card, group.length + index))}
        </section>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* A folha em sequencia: "Deve estar pronto · 1 de 3"                   */
/* ------------------------------------------------------------------ */

export function ReadySeq({ seq, mode }: { seq: ReadySheetSeq; mode: TudoReadyMode }) {
  const { t } = useTranslation();
  const texts = useReadyTexts(true);
  if (!texts) return null;
  const clockMode = mode === "clock";
  const Icon = clockMode ? BellRing : AlarmClock;
  return (
    <div className="tudo-seq">
      <Icon size={15} aria-hidden="true" />
      <span>
        {t(clockMode ? "tudoReady.sheet.seqDue" : "tudoReady.sheet.seqOverdue", {
          index: seq.index + 1,
          total: seq.total,
        })}
      </span>
      <span className="tudo-seq-nav">
        <button
          type="button"
          className="tudo-icon-btn"
          data-size="sm"
          aria-label={t("tudoReady.sheet.prev")}
          disabled={!seq.onPrev}
          onClick={() => seq.onPrev?.()}
        >
          <ChevronLeft size={17} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tudo-icon-btn"
          data-size="sm"
          aria-label={t("tudoReady.sheet.next")}
          disabled={!seq.onNext}
          onClick={() => seq.onNext?.()}
        >
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* A barra do polegar (celular, modo sem tela na cozinha)               */
/* ------------------------------------------------------------------ */

function originLabel(card: TudoCard, t: Translate): string {
  if (card.source === "ifood") return t("tudo.card.ifood");
  if (card.source === "ninetynine") return t("tudo.card.ninetyNineFood");
  if (card.source === "link") return t("tudo.card.link");
  return t(`tudo.card.${card.kind === "table" ? "salon" : card.kind}`);
}

/**
 * 56 px no pe da tela, fora da aba Preparando: o numero ambar (leva a
 * Preparando), o primeiro "deve estar pronto" que esta pessoa confirma e o
 * Confirmar. Na espera, o Desfazer vai para a esquerda e o botao vira um
 * sinal sem toque. A altura nunca muda (sem pulo). Quem mostra (so no modo
 * "clock", fora da aba Preparando) e a tela.
 */
export function TudoThumb({
  cards,
  now,
  can,
  ready,
  handlers,
  quiet = false,
  onShowPrep,
}: {
  cards: readonly TudoCard[];
  now: number;
  can: ReadyAccess;
  ready: CardReady;
  handlers: Pick<ReadyHandlers, "confirm" | "undo">;
  /** A aba aberta tem a propria acao principal: o Confirmar fica tonal. */
  quiet?: boolean;
  onShowPrep: () => void;
}) {
  const { t } = useTranslation();
  const view = ready.view;
  const mine = useRef<string | null>(null);
  const group = cards.filter((card) => card.inGroup);
  const count = group.filter((card) => view.flash.get(card.key) !== "done").length;
  const byThumb =
    group.find((card) => view.waits.get(card.key)?.via === "thumb") ??
    (mine.current ? group.find((card) => card.key === mine.current && view.flash.get(card.key) === "done") : undefined);
  const target =
    byThumb ??
    group.find(
      (card) =>
        card.confirmable &&
        confirmWhyOf(card, can) === null &&
        !view.waits.has(card.key) &&
        !view.flash.has(card.key),
    ) ??
    null;
  const targetKey = target?.key ?? null;
  // Sem alvo, so a falta de permissao diz quem confirma (espec. 8.3, E11): a
  // espera aberta pelo cartao ou pelo lote, o +5 segurando e a contagem 0 sao
  // "Nada a confirmar agora". A cozinha pesa mais que o bar.
  let why: "kitchen" | "bar" | null = null;
  if (!target) {
    for (const card of group) {
      if (!card.confirmable || view.waits.has(card.key) || view.flash.has(card.key)) continue;
      const blocked = confirmWhyOf(card, can);
      if (blocked === "kitchen") {
        why = "kitchen";
        break;
      }
      if (blocked === "bar") why = "bar";
    }
  }
  // O Confirmar que acabou de trocar de pedido so aceita toque depois de 300 ms.
  const [armAt, setArmAt] = useState(0);
  useEffect(() => {
    setArmAt(Date.now() + THUMB_ARM_MS);
  }, [targetKey]);
  useFocusReturn();
  const goPrep = (
    <button
      type="button"
      className="tudo-thumb-n"
      data-zero={count > 0 ? undefined : ""}
      aria-label={count > 0 ? t("tudo.ready.thumb.seeDue", { count }) : t("tudo.ready.thumb.nothingAria")}
      onClick={() => {
        if (count > 0) onShowPrep();
      }}
    >
      {count}
    </button>
  );
  const wait = target ? (view.waits.get(target.key) ?? null) : null;
  const done = target ? view.flash.get(target.key) === "done" : false;
  let body: ReactNode;
  if (target && wait) {
    const name = target.name || t("tudo.card.noName");
    body = (
      <>
        <ReadyUndo
          name={name}
          wait={wait}
          progress={() => view.progress(target.key)}
          live
          onUndo={() => handlers.undo(target)}
        />
        <span className="tudo-thumb-mid" data-wrap="">
          <span>{wait.queued ? t("tudo.ready.line.offlineQueued") : readyWaitText(target, ready, t)}</span>
        </span>
        <span className="tudo-thumb-ok" aria-hidden="true">
          <Check size={18} />
        </span>
      </>
    );
  } else if (target && done) {
    body = (
      <>
        {goPrep}
        <span className="tudo-thumb-mid" role="status">
          <b>{t("tudo.ready.thumb.done")}</b>
        </span>
        <span className="tudo-thumb-ok" data-done="" aria-hidden="true">
          <Check size={18} />
        </span>
      </>
    );
  } else if (target) {
    const name = target.name || t("tudo.card.noName");
    const state = target.due === "overdue" ? t("tudo.ready.seal.overdueNow") : t("tudo.ready.seal.due");
    body = (
      <>
        {goPrep}
        <span className="tudo-thumb-mid" key={target.key}>
          <b>{name}</b>
          <small>
            <span className="tudo-thumb-origin">{originLabel(target, t)} · </span>
            {state}
          </small>
        </span>
        <button
          type="button"
          className="tudo-btn tudo-confirm"
          data-variant={quiet ? "tonal" : "primary"}
          disabled={!ready.online}
          aria-label={t("tudo.ready.btn.confirmAria", { name })}
          onClick={() => {
            if (Date.now() < armAt) return;
            mine.current = target.key;
            handlers.confirm(target, "thumb");
          }}
        >
          {ready.online ? <Check size={17} aria-hidden="true" /> : <WifiOff size={16} aria-hidden="true" />}
          {ready.online ? t("tudo.ready.btn.confirmShort") : t("tudo.ready.btn.offline")}
        </button>
      </>
    );
  } else if (why) {
    // Sem a permissao de quem trava: diz quem confirma, sem botao.
    body = (
      <>
        {goPrep}
        <span className="tudo-thumb-mid" data-wrap="">
          <span>{why === "bar" ? t("tudo.ready.line.noPermBar") : t("tudo.ready.thumb.noPerm", { count })}</span>
        </span>
        <span />
      </>
    );
  } else {
    const soon = cards
      .filter((card) => card.clock && (card.due === "near" || card.due === "fire"))
      .sort((a, b) => (a.clock?.dueAt ?? 0) - (b.clock?.dueAt ?? 0))[0];
    const soonMinutes = soon?.clock ? minutesUntil(soon.clock.dueAt, now) : null;
    body = (
      <>
        {goPrep}
        <span className="tudo-thumb-mid">
          <b>{t("tudo.ready.thumb.nothing")}</b>
          {soon && soonMinutes !== null && soonMinutes <= 5 ? (
            <small>{t("tudo.ready.thumb.next", { name: soon.name || t("tudo.card.noName"), minutes: Math.max(1, soonMinutes) })}</small>
          ) : null}
        </span>
        <span />
      </>
    );
  }
  return (
    <div className="tudo-thumb" data-on="" role="region" aria-label={t("tudo.ready.btn.confirm")}>
      {body}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* O Despachar: "Falta confirmar o pronto (N)", so informativo          */
/* ------------------------------------------------------------------ */

/**
 * As entregas da loja que ainda esperam a confirmacao do pronto. SEM botao
 * de confirmar: "esta pronto" e "pode sair" nunca viram um gesto so. Tocar
 * numa linha fecha a folha e acende o contorno do cartao (a tela faz).
 */
export function ReadyAwaitSection({
  cards,
  onShow,
}: {
  cards: readonly TudoCard[];
  onShow: (card: TudoCard) => void;
}) {
  const { t } = useTranslation();
  const texts = useReadyTexts(cards.length > 0);
  if (cards.length === 0 || !texts) return null;
  return (
    <section className="tudo-sec tudo-await">
      <h3 data-tone="warn">{t("tudoReady.dispatch.waiting", { count: cards.length })}</h3>
      <div className="tudo-await-list">
        {cards.map((card) => (
          <button key={card.key} type="button" className="tudo-await-row" onClick={() => onShow(card)}>
            <b>
              {t("tudoReady.dispatch.row", {
                name: card.name || t("tudo.card.noName"),
                origin: originLabel(card, t),
                state: card.due === "overdue" ? t("tudo.ready.seal.overdueNow") : t("tudo.ready.seal.due"),
              })}
            </b>
            <small>{t("tudoReady.dispatch.rowHint")}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

/** "Nenhuma entrega pronta. 2 esperam confirmar o pronto." (ou o texto de hoje). */
export function ReadyAwaitNothing({ count, fallback }: { count: number; fallback: string }) {
  const { t } = useTranslation();
  const texts = useReadyTexts(count > 0);
  return (
    <p className="tudo-muted">{count > 0 && texts ? t("tudoReady.dispatch.nothing", { count }) : fallback}</p>
  );
}
