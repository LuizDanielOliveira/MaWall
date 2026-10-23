/**
 * A COSTURA: estado + rede + DOM + relogio.
 *
 * Este e o unico modulo do portal que toca `document`, `fetch` (via `api.ts`),
 * `localStorage` (via `storage.ts`) e geolocalizacao (via `position.ts`).
 * Tudo o que decide alguma coisa mora nos modulos puros ao lado; aqui so ha
 * despacho de acoes e assinatura de eventos.
 *
 * O que este arquivo garante:
 *   - a view na tela e a MAIS NOVA que o servidor devolveu, e nao a ultima a
 *     chegar (sem estado otimista: um toque poe o comando em voo e desabilita
 *     os botoes; a parada muda quando a resposta chega; uma leitura mais
 *     velha que a tela e descartada — `admissible`, em `state.ts`);
 *   - uma leitura por vez (`readSnapshot`): o pedido que chega com uma em voo
 *     vira UMA releitura logo depois dela, e nao se perde (V3-SYN04);
 *   - refaz o GET ao voltar ao foco, ao ficar visivel e, quando a API anuncia
 *     o canal de mudancas (`sync.channel`, Entregas V3 3.6), a cada aviso dele
 *     (`sync.ts`); sem canal, a cada 60 s enquanto visivel — sem WebSocket. A
 *     recarga passa mesmo com o dedo num campo do cartao: o redesenho e
 *     localizado (`patch.ts`) e o campo focado, o cursor e o teclado nao sao
 *     tocados;
 *   - a posicao so sai com o interruptor ligado E a pagina visivel; para ao
 *     esconder a aba, ao desligar, ao fechar e quando o link vence;
 *   - 404 vira a tela "Vencido" com a filial do cache local; 429 vira a frase
 *     de espera; falha de rede mantem a tela e avisa.
 */

import {
  ATTEMPT_STALE_CODE,
  CLIENT_OUTDATED_CODE,
  COMMAND_PENDING_CODE,
  COURIER_DECLARED_METHODS,
  CourierRunError,
  fetchChanges,
  fetchReceipt,
  fetchRun,
  fetchRuns,
  fetchJourney,
  newIntentId,
  parseReceipt,
  parseRuns,
  postCommand,
  setTracking,
  reportArrived,
  reportDelivered,
  reportReturn,
  sendPosition,
  stampPlan,
  verifyDeliveryCode,
  type CommandKind,
  type CourierDeclaredMethod,
  type CourierDeliveredDeclaration,
  type CourierRunView,
} from "./api.ts";
import {
  createPositionSharer,
  POSITION_INTERVAL_MS,
  POSITION_ROUTE_INTERVAL_MS,
  type GeolocationLike,
  type PositionOutcome,
} from "./position.ts";
import { patch } from "./patch.ts";
import { createSync } from "./sync.ts";
import {
  captureCompletion,
  completionCompatibility,
  completionContext,
  type CompletionIntent,
} from "./completion.ts";
import { buildApp, focusSelectors } from "./render.ts";
import { agoraPhase, departureKey, splitAddress } from "./portal-model.ts";
import {
  buildEnvelope,
  canStart,
  commandTarget,
  initialState,
  isTab,
  normalizarCodigoDigitado,
  observeCommand,
  reduce,
  uncertainFailure,
  type Action,
  type AppState,
  type CommandBody,
  type CommandEnvelope,
  type Toast,
} from "./state.ts";
import {
  defaultStore,
  readBranchCache,
  readConsent,
  readDeparted,
  readNavigationApp,
  writeBranchCache,
  writeConsent,
  writeDeparted,
  writeNavigationApp,
  type MemoryStore,
} from "./storage.ts";
import {
  declarationRequest,
  formatTime,
  nextOpenStop,
  payChoice,
  PERIODS,
  timeZoneFor,
  type Period,
} from "./model.ts";
import { ct } from "./strings.ts";
import { NAVIGATION_APPS } from "./navigation.ts";
import { TRACKING_CONSENT_VERSION } from "./journey-types.ts";

export const REFRESH_INTERVAL_MS = 60_000;
/** O aviso que desce do topo fica 2,6 s (a barra dele conta o tempo). */
export const TOAST_MS = 2_600;
/** A tela verde do "Entreguei" aceito fica 1,5 s. */
export const CELEBRATE_MS = 1_500;
/** O "ha N s" da posicao anda sozinho, sem re-render da pagina inteira. */
const LIVE_TICK_MS = 1_000;
/**
 * A CONFERENCIA DE UM COMANDO INCERTO que o kernel ainda segura
 * (`IDEMPOTENCY_COMMAND_PENDING`): o MESMO envelope sai de novo depois de 1, 2,
 * 4 e 8 s — cinco envios no maximo — e, sem desfecho, volta a incerto.
 */
export const RECONCILE_BACKOFF_MS: readonly number[] = [
  1_000, 2_000, 4_000, 8_000,
];

export type CourierAppDeps = Readonly<{
  api?: Readonly<{
    fetchRun: typeof fetchRun;
    reportArrived: typeof reportArrived;
    reportDelivered: typeof reportDelivered;
    reportReturn: typeof reportReturn;
    sendPosition: typeof sendPosition;
    verifyDeliveryCode: typeof verifyDeliveryCode;
    fetchJourney?: typeof fetchJourney;
    setTracking?: typeof setTracking;
    fetchChanges?: typeof fetchChanges;
    stampPlan?: typeof stampPlan;
    postCommand?: typeof postCommand;
    fetchReceipt?: typeof fetchReceipt;
    fetchRuns?: typeof fetchRuns;
  }>;
  store?: MemoryStore | null;
  geolocation?: GeolocationLike | null;
  now?: () => number;
  /** A espera entre reenvios da conferencia (os testes a controlam). */
  wait?: (ms: number) => Promise<void>;
  /** Os relogios e o sorteio do canal de mudancas (os testes os controlam). */
  syncTimers?: Readonly<{
    setTimeout(handler: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    random(): number;
    now(): number;
  }>;
  timeZone?: string;
  mapToken?: string | null;
}>;

export type CourierApp = Readonly<{
  state(): AppState;
  refresh(): Promise<void>;
  destroy(): void;
}>;

function tabFromHash(hash: string): "agora" | "hoje" | "posicao" {
  const candidate = hash.replace(/^#/, "");
  if (candidate === "corridas") return "hoje";
  if (candidate === "ajustes") return "posicao";
  return isTab(candidate) ? candidate : "agora";
}

export function mountCourierApp(
  root: HTMLElement,
  token: string,
  deps: CourierAppDeps = {},
): CourierApp {
  const api = deps.api ?? {
    fetchRun,
    reportArrived,
    reportDelivered,
    reportReturn,
    sendPosition,
    verifyDeliveryCode,
    fetchJourney,
    setTracking,
    fetchChanges,
    stampPlan,
    postCommand,
  };
  const store = deps.store === undefined ? defaultStore() : deps.store;
  const geolocation =
    deps.geolocation === undefined
      ? ((globalThis.navigator?.geolocation as GeolocationLike | undefined) ??
        null)
      : deps.geolocation;
  const now = deps.now ?? (() => performance.now());
  const wait =
    deps.wait ??
    ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const visible = () => document.visibilityState !== "hidden";
  const online = () => navigator.onLine !== false;
  let pageSuspended = false;

  let state = initialState({
    tab: tabFromHash(location.hash),
    consent: readConsent(store),
    navigationApp: readNavigationApp(store),
    goneBranch: readBranchCache(store),
    departed: readDeparted(store),
  });
  /*
   * ── PORTAL v2: telas empurradas, aviso que desce e a festa ──────────────
   *
   * O detalhe da entrega, a porta e a viagem sao telas EMPURRADAS: o "voltar"
   * do celular tem de fecha-las, e nao sair do portal (que no Android leva
   * de volta ao WhatsApp). Cada uma abre uma entrada no historico; o "‹ Rota"
   * da tela volta essa entrada, e o `popstate` que isso gera e ignorado.
   */
  let historyDepth = 0;
  let ignorePops = 0;
  let homeScroll = 0;
  let screenTrigger: string | null = null;
  let sheetTrigger: Element | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let celebrateTimer: ReturnType<typeof setTimeout> | null = null;
  let toastSeq = 0;
  let lastPhase: string | null = null;
  const pushHistory = () => {
    try {
      history.pushState({ crun: true }, "", location.href);
      historyDepth++;
    } catch {
      /* sem historico manipulavel: o "‹ Rota" da tela continua fechando */
    }
  };
  const popHistory = () => {
    if (historyDepth <= 0) return;
    historyDepth--;
    try {
      history.back();
      ignorePops++;
    } catch {
      /* sem historico manipulavel: a tela ja fechou pelo estado */
    }
  };
  const toast = (
    title: string,
    sub: string | null = null,
    kind: Toast["kind"] = "ok",
    speak = false,
  ) => {
    if (destroyed) return;
    const id = ++toastSeq;
    dispatch({ type: "toast", toast: { id, title, sub, kind, speak } });
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => {
        toastTimer = null;
        if (state.toast?.id === id) dispatch({ type: "toast", toast: null });
      },
      kind === "err" ? TOAST_MS + 1_400 : TOAST_MS,
    );
  };
  const celebrate = (title: string, sub: string) => {
    if (destroyed) return;
    dispatch({ type: "celebrate", celebrate: { title, sub } });
    if (celebrateTimer !== null) clearTimeout(celebrateTimer);
    celebrateTimer = setTimeout(() => {
      celebrateTimer = null;
      dispatch({ type: "celebrate", celebrate: null });
    }, CELEBRATE_MS);
  };
  /** Depois do redesenho: a tela nova comeca no topo, com o foco no "voltar". */
  const enterScreen = () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    root
      .querySelector<HTMLElement>(".crun-back")
      ?.focus({ preventScroll: true });
  };
  const openScreen = (type: "stop" | "door", id: string) => {
    if (!state.view || state.phase !== "ready") return;
    const already = state.screen !== null;
    if (!already) {
      homeScroll = window.scrollY;
      screenTrigger = id;
      pushHistory();
    }
    dispatch({ type: "screen", screen: { type, id } });
    enterScreen();
  };
  /** Fecha a tela empurrada e devolve o lugar e o foco de onde ela saiu. */
  const leaveScreen = (fromHistory = false) => {
    if (!state.screen) return;
    const trigger = screenTrigger;
    dispatch({ type: "screen", screen: null });
    if (!fromHistory) popHistory();
    window.scrollTo({ top: homeScroll, behavior: "instant" });
    if (trigger && /^[A-Za-z0-9_:.-]+$/.test(trigger))
      (
        root.querySelector<HTMLElement>(
          `[data-action="open-stop"][data-id="${trigger}"]`,
        ) ?? root.querySelector<HTMLElement>(`[data-stop="${trigger}"]`)
      )?.focus({ preventScroll: true });
  };
  const closeSheet = () => {
    if (!state.sheet) return;
    const trigger = sheetTrigger;
    sheetTrigger = null;
    dispatch({ type: "sheet", sheet: null });
    if (trigger instanceof HTMLElement && trigger.isConnected)
      trigger.focus({ preventScroll: true });
  };
  /**
   * O DESFECHO DE UM TOQUE ACEITO, NA TELA: o aviso que desce e, no
   * "Entreguei", a festa e a volta para a rota. O texto ao leitor de tela ja
   * saiu pelo anunciador (`announce`), entao o aviso nao fala de novo.
   */
  const outcome = (envelope: CommandEnvelope) => {
    const view = state.view;
    const id = envelope.target.deliveryId;
    const stop = view?.run.stops.find((entry) => entry.deliveryId === id);
    switch (envelope.kind) {
      case "arrive":
        toast(
          ct.toast.arrived,
          stop ? splitAddress(stop.address).street : null,
        );
        return;
      case "code":
        toast(ct.toast.codeOk, ct.toast.codeOkSub);
        return;
      case "deliver": {
        const next = view ? nextOpenStop(view) : null;
        if (state.screen) {
          dispatch({ type: "screen", screen: null });
          popHistory();
        }
        window.scrollTo({ top: 0, behavior: "instant" });
        celebrate(
          ct.celebrate.title,
          next
            ? ct.celebrate.next(envelope.target.code)
            : ct.celebrate.last(envelope.target.code),
        );
        return;
      }
      case "return":
        toast(ct.toast.returned, ct.toast.returnedSub);
        return;
      case "incident": {
        if (state.sheet?.type === "incident") closeSheet();
        const kind = (envelope.body as Readonly<{ kind?: string }> | null)
          ?.kind;
        toast(
          ct.toast.incident(ct.inc.kinds[kind ?? ""] ?? ct.inc.open),
          ct.toast.incidentSub,
          "warn",
        );
        return;
      }
      case "ack":
        toast(ct.toast.ack);
        return;
      case "payment":
        toast(ct.toast.fixed);
        return;
      default:
        return;
    }
  };
  let lastHtml = "";
  let ownedSurface: Element | null = null;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;
  let liveTimer: ReturnType<typeof setInterval> | null = null;
  /** A leitura em voo (uma so) e o pedido de reler que chegou durante ela. */
  let reading: Promise<void> | null = null;
  let rerun = false;
  /** Tudo o que esta em voo nesta geracao; `gone`/`destroy` cancelam. */
  let requests = new AbortController();
  let destroyed = false;
  let completion: {
    intent: CompletionIntent;
    proofAccepted: boolean;
    startedDelivery: boolean;
  } | null = null;
  let composingCode = false;
  let interactionEpoch = 0;
  const focusTickets = new Map<
    string,
    { epoch: number; element: Element | null }
  >();
  let journeyRequest = 0;
  let receiptRequest = 0;
  let journeyScroll = 0;
  let journeyTrigger: string | null = null;
  let trackingRevision = 0;
  let positionChoice = 0;
  const expandedDetails = new Set<string>();
  /**
   * PAY10 (Entregas V3 4.3): a base da porta no instante em que o dedo
   * ENCOSTOU no "Concluir". Se a tela mudou antes de ele soltar, o toque nao
   * sai — ele confere o valor novo primeiro.
   */
  let armed: Readonly<{
    id: string;
    basis: string;
    identity: string;
    payment: string;
    generation: number;
  }> | null = null;
  const basisOf = (id: string) =>
    JSON.stringify(
      state.view?.run.stops.find((entry) => entry.deliveryId === id)?.payment
        ?.basis ?? null,
    );
  const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");

  const render = () => {
    const theme = document.documentElement.dataset.theme;
    const env = {
      nowPerf: now(),
      timeZone: deps.timeZone,
      mapToken: deps.mapToken ?? null,
      dark:
        theme === "dark" || (theme !== "light" && Boolean(darkQuery?.matches)),
    };
    const output = buildApp(state, env);
    const html = output.html;
    if (html === lastHtml) return;
    /*
     * O FOCO DEPOIS DO REDESENHO: o mesmo controle quando ele sobrevive; o
     * CARTAO da parada quando nao.
     *
     * O plano B nao e luxo. O sucesso de "Cheguei" apaga justamente o botao
     * que foi tocado (o servidor devolve `canArrive` falso) e "Entreguei"
     * troca o cartao aberto pelo relatado: ate 19/09/2026 o `querySelector`
     * devolvia `null` nesses dois casos, o foco caia no `body` e o leitor de
     * tela ficava sem ancora — exatamente nos dois toques que importam.
     * `focusSelectors` diz a ordem; o cartao carrega `data-stop` e
     * `tabindex="-1"` para poder receber o foco.
     */
    const active = document.activeElement;
    const focused =
      active instanceof HTMLElement && root.contains(active) ? active : null;
    const focusKey = focused
      ? (focused.getAttribute("data-action") ??
        focused.getAttribute("data-tab") ??
        focused.getAttribute("data-period"))
      : null;
    /*
     * A PARADA DO CONTROLE FOCADO: a do cartao que o contem — ou, no botao
     * preso embaixo (Portal v2), a do proprio alvo dele (`data-id`), que nao
     * mora dentro de cartao nenhum.
     */
    const focusId = focused?.getAttribute("data-id") ?? null;
    const focusStop =
      focused?.closest<HTMLElement>("[data-stop]")?.getAttribute("data-stop") ??
      (focusId &&
      /^[A-Za-z0-9_:.-]+$/.test(focusId) &&
      root.querySelector(`[data-stop="${focusId}"]`)
        ? focusId
        : null);
    // Os alvos do seletor "Como o cliente pagou" partilham acao e alvo: e a
    // forma que diz qual deles tinha o dedo.
    const focusMethod = focused?.getAttribute("data-method") ?? null;
    /*
     * O CARET TAMBEM SOBREVIVE, e nao so o foco.
     *
     * O campo do codigo e o primeiro texto que este portal aceita, e o valor
     * dele volta pelo HTML (`state.codeDraft`). Sem guardar a posicao do
     * cursor, um redesenho no meio da digitacao devolvia o foco ao campo com o
     * cursor no inicio: o proximo digito entrava ANTES dos ja escritos, e os
     * seis numeros ditados na porta saiam embaralhados.
     */
    const caret =
      focused instanceof HTMLInputElement && focused.selectionStart !== null
        ? { start: focused.selectionStart, end: focused.selectionEnd }
        : null;
    root
      .querySelectorAll<HTMLDetailsElement>("details[data-detail]")
      .forEach((node) => {
        if (!node.dataset.detail) return;
        if (node.open) expandedDetails.add(node.dataset.detail);
        else expandedDetails.delete(node.dataset.detail);
      });
    lastHtml = html;
    /*
     * A RAIZ SO E TROCADA INTEIRA QUANDO A TELA E OUTRA (Entregas V3.5): a fase
     * (carregando, pronta, vencido, falhou) ou a viagem abrindo e fechando.
     * Todo o resto — a leitura de 60 s, a posicao, a resposta de um comando —
     * e escrito so onde mudou (`patch.ts`): o campo em que ele digita, o
     * cursor, o teclado e os `<details>` abertos ficam onde estao.
     */
    const next = output.fragment(root.ownerDocument);
    const shown = root.firstElementChild;
    const incoming = next.firstElementChild;
    if (
      shown &&
      incoming &&
      shown.getAttribute("data-phase") ===
        incoming.getAttribute("data-phase") &&
      shown.hasAttribute("data-journey") ===
        incoming.hasAttribute("data-journey")
    )
      patch(shown, incoming);
    else root.replaceChildren(next);
    ownedSurface = root.firstElementChild;
    if (!root.querySelector('input[data-action="code"]')) composingCode = false;
    root
      .querySelectorAll<HTMLDetailsElement>("details[data-detail]")
      .forEach((node) => {
        if (node.dataset.detail && expandedDetails.has(node.dataset.detail))
          node.open = true;
      });
    // O controle focado sobreviveu: o foco e o scroll sao dele, e nenhuma
    // mudanca de fundo os toma (V3-UX06). So quem SAIU da tela precisa do
    // plano B.
    if (!focused || focused.isConnected) return;
    for (const selector of focusSelectors(
      focusKey,
      focusStop,
      focused.getAttribute("data-id"),
      focusMethod,
    )) {
      const again = root.querySelector<HTMLElement>(selector);
      /*
       * NUNCA O BOTAO DE OUTRA PARADA. O plano B generico
       * (`[data-action="arrive"]`) acharia o "Cheguei" da parada que acabou
       * de virar ativa — e o proximo toque, dado as cegas, iria para ela.
       * Quem estava num cartao volta para um controle DESSE cartao, ou para
       * o proprio cartao.
       */
      const againId = again?.getAttribute("data-id") ?? null;
      const home =
        again?.closest<HTMLElement>("[data-stop]")?.getAttribute("data-stop") ??
        (againId !== null && againId === focusStop ? againId : null);
      if (
        again &&
        (focusStop === null || home === null || home === focusStop) &&
        // O botao preso de OUTRA parada nunca herda o foco desta.
        (focusId === null || againId === null || againId === focusId)
      ) {
        again.focus({ preventScroll: true });
        if (caret && again instanceof HTMLInputElement) {
          const end = Math.min(caret.end ?? caret.start, again.value.length);
          again.setSelectionRange(Math.min(caret.start, end), end);
        }
        break;
      }
    }
  };

  const dispatch = (action: Action) => {
    if (destroyed) return;
    if (
      action.type === "gone" ||
      action.type === "journey-open" ||
      (action.type === "tab" && action.tab !== state.tab)
    )
      completion = null;
    const next = reduce(state, action);
    if (next === state) return;
    const prev = state;
    state = next;
    /*
     * A CORRIDA NOVA FECHOU A TELA EMPURRADA da anterior (`state.ts`): a
     * entrada dela no historico sai junto — o "voltar" do celular nao gasta um
     * toque numa tela que ja nao existe — e a pagina volta ao topo, onde a
     * corrida nova se apresenta.
     */
    if (
      prev.sync.runId !== null &&
      next.sync.runId !== null &&
      prev.sync.runId !== next.sync.runId
    ) {
      if (prev.sheet && !next.sheet) sheetTrigger = null;
      if (prev.screen && !next.screen) {
        screenTrigger = null;
        popHistory();
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    }
    render();
  };

  /**
   * A MESMA TRANSICAO, SEM REDESENHAR — e ela existe por um motivo so.
   *
   * O que o motoboy digita no campo do codigo ja ESTA na tela: quem o desenhou
   * ali foi o navegador, tecla a tecla. Redesenhar a pagina inteira a cada
   * letra para chegar exatamente no mesmo texto e trocar o campo vivo por uma
   * copia, com o cursor a reposicionar e o teclado do celular a reabrir — e
   * tudo isso debaixo do dedo dele, na porta do cliente. O estado guarda o
   * rascunho para o PROXIMO redesenho (a recarga de 60 s, um aviso de rede)
   * nao apagar os digitos; a tela de agora nao precisa dele.
   */
  const quietly = (action: Action) => {
    if (destroyed) return;
    const next = reduce(state, action);
    if (next === state) return;
    state = next;
  };

  /* ── posição ────────────────────────────────────────────────────────── */

  const sharer = createPositionSharer({
    geolocation,
    now,
    intervalMs: () => {
      const phase = state.view ? agoraPhase(state.view, state.departed) : "idle";
      return phase === "route" || phase === "return"
        ? POSITION_ROUTE_INTERVAL_MS
        : POSITION_INTERVAL_MS;
    },
    setInterval: (handler, ms) => setInterval(handler, ms),
    clearInterval: (handle) =>
      clearInterval(handle as ReturnType<typeof setInterval>),
    send: (fix): Promise<PositionOutcome> => {
      const revision = trackingRevision;
      const { generation, commandEpoch } = state.sync;
      return api.sendPosition(token, fix, { signal: requests.signal }).then(
        (view) => {
          // A posicao pode responder a view inteira ou so uma confirmacao
          // barata (ver `sendPosition`). Veio view, ela e uma LEITURA como
          // qualquer outra e passa pela mesma regua; nao veio, a posicao foi
          // gravada do mesmo jeito e a recarga de 60 s traz o estado.
          if (view) accept(view, generation, commandEpoch, revision);
          return "sent" as const;
        },
        (error) => {
          if (error instanceof CourierRunError) {
            if (error.kind === "gone") {
              gone();
              throw error;
            }
            // Keep the last accepted observation; this reading did not move
            // the restaurant's pin (poor/stale/duplicate sample).
            if (error.kind === "unusable") return "discarded" as const;
          }
          throw error;
        },
      );
    },
    onStatus: (status, at, observedAt) => {
      if (status === "denied" || status === "unsupported") {
        // Sem como compartilhar, o interruptor volta a desligado — a frase
        // do estado diz por que.
        writeConsent(store, false);
        dispatch({ type: "position-consent", consent: false });
      }
      dispatch({ type: "position-status", status, at, observedAt });
    },
  });

  const syncPosition = () => {
    if (!state.position.consent || state.phase !== "ready" || destroyed) {
      if (sharer.running()) sharer.stop();
      return;
    }
    if (!online()) sharer.stop("offline");
    else if (!visible() || pageSuspended) sharer.stop("paused");
    else sharer.start();
  };

  /* ── rede ───────────────────────────────────────────────────────────── */

  /**
   * A AUTORIZACAO DE TRAJETO NAO VOLTA POR UMA LEITURA VELHA: a view que saiu
   * antes da ultima escolha do motoboy (ou durante ela) traz o `tracking` de
   * antes, e quem vale e o que esta na tela.
   */
  function withTracking(
    view: CourierRunView,
    revision: number,
  ): CourierRunView {
    return state.view && (state.trackingBusy || revision !== trackingRevision)
      ? { ...view, tracking: state.view.tracking }
      : view;
  }

  /**
   * Depois de uma view ADMITIDA: a filial para a tela "Vencido", o GPS e a
   * conferencia SEM REDE dos comandos incertos — a view que ja mostra o efeito
   * (ou outra tentativa) resolve o incerto sem reenviar nada.
   */
  function admitted(view: CourierRunView): void {
    if (state.view !== view) return;
    /*
     * A ROTA ATUALIZADA PELA LOJA (Entregas V3 5.7): a vista com uma revisao
     * ainda sem carimbo manda o "recebido" sozinho. A chave e da revisao:
     * repetir so repete o recibo, e a falha volta na proxima leitura. A frase
     * ao leitor de tela sai do anunciador (`renderNotice`) ate o carimbo.
     */
    if (view.planUpdate?.receivedAt === null)
      api.stampPlan?.(token, "received", view.planUpdate).catch(() => {});
    writeBranchCache(store, {
      name: view.branch.name,
      phone: view.branch.phone,
    });
    /*
     * O RECIBO DA CORRIDA NA TELA (Entregas V3 6.6): so na volta (o cartao
     * do "Voltei" aparece) ou com o acerto pendente de uma recolhida — na
     * rua o foco e a proxima parada. Lido de novo quando a revisao da vista
     * muda, e so entao.
     */
    const run = view.run;
    /*
     * A FASE DA ABA AGORA (Portal v2): a saida nova acorda o aparelho (o
     * celular vibra, como o desenho promete), e a confirmacao da loja depois
     * do "Voltei" vira o aviso de que ele esta disponivel de novo.
     */
    const phase = agoraPhase(view, state.departed);
    if (lastPhase !== null && lastPhase !== phase) {
      if (lastPhase === "idle" && phase === "dispatch")
        try {
          navigator.vibrate?.([180, 90, 180]);
        } catch {
          /* sem vibracao: a tela muda do mesmo jeito */
        }
      if (lastPhase === "waiting" && phase === "idle")
        toast(ct.toast.confirmed, ct.toast.confirmedSub, "ok", true);
    }
    lastPhase = phase;
    /*
     * O RECIBO DA SAIDA NOVA mostra o "Você recebe ≈" (o resumo ao vivo da
     * mesma projecao do recolhimento, Entregas V3 6.6) — so com a corrida
     * persistida, que e a unica que tem recibo.
     */
    const target =
      (run.canReturn ||
        run.courierReportedReturnAt ||
        run.returnedAt ||
        (phase === "dispatch" && run.dispatchedAt)) &&
      run.id
        ? run.id
        : (run.settlement?.runId ?? null);
    const revision = view.sync?.revision ?? null;
    if (
      target &&
      (state.receipt?.runId !== target || state.receipt.revision !== revision)
    )
      void loadReceipt(target, revision);
    syncPosition();
    listen();
    for (const command of [...state.commands]) {
      if (command.phase !== "uncertain") continue;
      const verdict = observeCommand(state.view, command.envelope);
      if (verdict !== "unknown") {
        focusTickets.delete(command.envelope.intentId);
        dispatch({
          type: verdict === "applied" ? "command-observed" : "command-stale",
          intentId: command.envelope.intentId,
        });
        if (verdict === "applied") {
          completionAccepted(command.envelope);
          outcome(command.envelope);
        } else completionRefused(command.envelope);
      }
    }
    continueCompletion();
  }

  /**
   * Uma LEITURA chegou (GET, ou a view que a posicao devolveu). Quem decide se
   * ela entra e o reducer (`snapshot`): geracao e regua, conferidas contra o
   * que ja esta na tela.
   */
  function accept(
    view: CourierRunView,
    generation: number,
    startedEpoch: number,
    revision: number,
  ): void {
    if (destroyed || state.phase === "gone") return;
    view = withTracking(view, revision);
    dispatch({
      type: "snapshot",
      view,
      receivedAt: now(),
      generation,
      startedEpoch,
    });
    admitted(view);
  }

  /** O recibo de uma corrida, cru do servidor e lido aqui; falha = `null`. */
  async function receiptOf(runId: string) {
    try {
      return parseReceipt(
        await (api.fetchReceipt ?? fetchReceipt)(token, runId, {
          signal: requests.signal,
        }),
      );
    } catch {
      // Um 404 aqui e a corrida sem resumo, nunca o link vencido: quem diz
      // isso e a leitura da vista.
      return null;
    }
  }

  async function loadReceipt(runId: string, revision: number | null) {
    // O resumo que ja estava na tela fica enquanto o novo chega.
    dispatch({
      type: "fin",
      patch: {
        receipt: {
          runId,
          revision,
          data: state.receipt?.runId === runId ? state.receipt.data : undefined,
        },
      },
    });
    const data = await receiptOf(runId);
    if (
      !destroyed &&
      state.receipt?.runId === runId &&
      state.receipt.revision === revision
    )
      dispatch({ type: "fin", patch: { receipt: { runId, revision, data } } });
  }

  /** "Suas corridas" (6.6): a primeira pagina, ou a seguinte pelo cursor. */
  async function loadRuns(more: boolean) {
    const before = more ? state.runs : null;
    if (state.runs?.busy) return;
    dispatch({
      type: "fin",
      patch: {
        runs: { ...before, items: before?.items ?? [], next: null, busy: true },
      },
    });
    try {
      const page = parseRuns(
        await (api.fetchRuns ?? fetchRuns)(token, before?.next ?? null, {
          signal: requests.signal,
        }),
      );
      dispatch({
        type: "fin",
        patch: {
          runs: {
            ...state.runs,
            items: [...(before?.items ?? []), ...page.items],
            next: page.next,
            busy: false,
          },
        },
      });
    } catch {
      dispatch({
        type: "fin",
        patch: {
          runs: {
            ...state.runs,
            items: state.runs?.items ?? [],
            next: before?.next ?? null,
            busy: false,
            failed: true,
          },
        },
      });
    }
  }

  function gone(): void {
    if (destroyed) return;
    focusTickets.clear();
    sharer.stop();
    channel.stop();
    journeyRequest++;
    rerun = false;
    // A geracao sobe no reducer; o que ainda esta em voo e cancelado aqui, e
    // o que voltar mesmo assim cai na conferencia de geracao (V3-SYN08).
    dispatch({ type: "gone" });
    requests.abort();
    requests = new AbortController();
  }

  async function openJourney(id: string, refresh = false): Promise<void> {
    if (!id || destroyed) return;
    const request = ++journeyRequest;
    if (!refresh) {
      journeyScroll = window.scrollY;
      journeyTrigger = id;
      dispatch({ type: "journey-open", id });
      root
        .querySelector<HTMLElement>('[data-action="journey-close"]')
        ?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    try {
      const data = await (api.fetchJourney ?? fetchJourney)(token, id);
      if (destroyed || request !== journeyRequest) return;
      if (data.deliveryId !== id) throw new CourierRunError("malformed", 200);
      dispatch({ type: "journey-loaded", id, data });
    } catch {
      if (!destroyed && request === journeyRequest)
        dispatch({
          type: "journey-failed",
          id,
          error:
            "Não foi possível carregar esta viagem. Sua rota continua disponível ao voltar.",
        });
    }
  }

  async function toggleTracking(): Promise<void> {
    if (state.trackingBusy || !state.view?.tracking) return;
    const enabled = !state.view.tracking.enabled;
    const choice = positionChoice;
    if (
      enabled &&
      state.view.tracking.consentVersion !== TRACKING_CONSENT_VERSION
    ) {
      dispatch({
        type: "notice",
        notice: {
          // Fica na faixa ate ele recarregar: e um passo que so ele da.
          tone: "error",
          text: "Recarregue esta página para conferir o aviso de localização atualizado.",
        },
      });
      return;
    }
    // Revocation stops device reads immediately, even if the network fails.
    if (!enabled) {
      writeConsent(store, false);
      dispatch({ type: "position-consent", consent: false });
      sharer.stop();
    }
    dispatch({ type: "tracking-busy", busy: true });
    trackingRevision++;
    try {
      const tracking = await (api.setTracking ?? setTracking)(
        token,
        enabled,
        TRACKING_CONSENT_VERSION,
      );
      if (destroyed || state.phase === "gone") return;
      trackingRevision++;
      dispatch({ type: "tracking-updated", tracking });
      if (tracking.enabled && choice === positionChoice) {
        writeConsent(store, true);
        dispatch({ type: "position-consent", consent: true });
      }
      syncPosition();
    } catch {
      if (destroyed) return;
      trackingRevision++;
      dispatch({ type: "tracking-busy", busy: false });
      dispatch({
        type: "notice",
        notice: {
          tone: "error",
          text: enabled
            ? "Não foi possível ativar o registro. Tente novamente com conexão."
            : "A localização parou neste aparelho. Falta confirmar a desativação no servidor; tente novamente com conexão.",
        },
      });
    }
  }

  /**
   * UMA LEITURA POR VEZ — e nenhum pedido de reler se perde (V3-SYN04).
   *
   * Foco, aba visivel, os 60 s, o botao "Tentar de novo" e o conflito de um
   * comando pedem a mesma coisa. Com uma leitura em voo, o pedido vira UMA
   * releitura logo depois dela: a mudanca que aconteceu no servidor entre a
   * foto e o pedido e lida, e dez pedidos no meio nao viram dez GETs. Quem
   * chama recebe a promessa da rodada inteira, releitura incluida.
   */
  function readSnapshot(): Promise<void> {
    if (destroyed || state.phase === "gone") return Promise.resolve();
    if (reading) {
      rerun = true;
      return reading;
    }
    const generation = state.sync.generation;
    dispatch({ type: "snapshot-reading", generation, on: true });
    reading = (async () => {
      try {
        do {
          rerun = false;
          await readOnce(generation);
        } while (rerun && !destroyed && generation === state.sync.generation);
      } finally {
        reading = null;
        dispatch({ type: "snapshot-reading", generation, on: false });
      }
    })();
    return reading;
  }

  async function readOnce(generation: number): Promise<void> {
    // A regua da leitura e a de QUANDO ELA SAIU: o comando que for respondido
    // enquanto ela viaja a torna mais velha que a tela (V3-SYN01).
    const startedEpoch = state.sync.commandEpoch;
    const revision = trackingRevision;
    try {
      const view = await api.fetchRun(token, { signal: requests.signal });
      if (generation === state.sync.generation)
        accept(view, generation, startedEpoch, revision);
    } catch (error) {
      if (destroyed || generation !== state.sync.generation) return;
      if (error instanceof CourierRunError) {
        if (error.kind === "gone") gone();
        else
          dispatch({
            type: "load-failed",
            kind: error.kind,
            retryAfterSeconds: error.retryAfterSeconds,
          });
      } else {
        dispatch({ type: "load-failed", kind: "other" });
      }
    }
  }

  /**
   * O que ainda impede fechar o passo do pagamento desta parada — a mesma
   * conta do "Entreguei" (`payChoice`/`declarationRequest`). `null` = fecha;
   * `undefined` = a parada nem esta na tela.
   */
  function payRefusal(id: string): string | null | undefined {
    const stop = state.view?.run.stops.find((entry) => entry.deliveryId === id);
    if (!stop) return undefined;
    if (state.view?.doorV2) {
      const choice = payChoice(stop, state.declarationDraft);
      return choice.error ?? (choice.wait ? choice.label : null);
    }
    const request = declarationRequest(stop, state.declarationDraft);
    return request.ok ? null : request.error;
  }

  function cancelCompletion(): void {
    completion = null;
    dispatch({ type: "completion", completion: null });
  }

  function completionRefused(envelope: CommandEnvelope): void {
    if (
      completion &&
      (completion.intent.verification?.intentId === envelope.intentId ||
        completion.intent.delivery.intentId === envelope.intentId)
    )
      cancelCompletion();
  }

  function completionAccepted(envelope: CommandEnvelope): void {
    if (!completion) return;
    if (completion.intent.delivery.intentId === envelope.intentId) {
      cancelCompletion();
      return;
    }
    if (completion.intent.verification?.intentId !== envelope.intentId) return;
    completion.proofAccepted = true;
    // The code has served its purpose. Drop its envelope as soon as accepted;
    // a delivery retry carries only the approved declaration, never the code.
    completion.intent = { ...completion.intent, verification: null };
    continueCompletion();
  }

  function continueCompletion(): void {
    const held = completion;
    if (!held || held.startedDelivery || destroyed) return;
    const compatible = completionCompatibility(state, held.intent);
    if (compatible !== "same") {
      const stopId = held.intent.delivery.target.deliveryId ?? "";
      completion = null;
      quietly({ type: "completion", completion: null });
      if (compatible === "inactive") render();
      else
        dispatch({
          type: "declare-invalid",
          stopId,
          text: compatible === "payment" ? ct.pay.changed : ct.command.stale,
        });
      return;
    }
    if (!held.proofAccepted) return;
    const envelope = held.intent.delivery;
    const stop = state.view?.run.stops.find(
      (entry) => entry.deliveryId === envelope.target.deliveryId,
    );
    // A command receipt alone never grants permission: the admitted view
    // must also show the proof accepted and this same stop still deliverable.
    if (!stop || stop.requiresCode || !stop.canDeliver) {
      completion = null;
      quietly({ type: "completion", completion: null });
      dispatch({
        type: "declare-invalid",
        stopId: envelope.target.deliveryId ?? "",
        text: ct.command.stale,
      });
      return;
    }
    if (!canStart(state, "deliver", envelope.target)) return;
    held.startedDelivery = true;
    quietly({
      type: "completion",
      completion: { stopId: stop.deliveryId, phase: "delivering" },
    });
    dispatch({ type: "command-start", envelope });
    void sendEnvelope(envelope);
  }

  /** Approve the visible declaration once, before sending either subcommand. */
  function beginCompletion(
    stopId: string,
    picked: string | null = null,
    typed?: string,
  ): void {
    const stop = state.view?.run.stops.find(
      (entry) => entry.deliveryId === stopId,
    );
    if (
      destroyed ||
      !stop?.canDeliver ||
      state.tab !== "agora" ||
      state.journey
    )
      return;
    if (
      completion ||
      !canStart(
        state,
        stop.requiresCode ? "code" : "deliver",
        commandTarget(state.view, "deliver", stopId),
      )
    ) {
      if (stop.requiresCode) dispatch({ type: "code-busy", stopId });
      return;
    }
    const locked = state.codeError?.stopId === stopId && state.codeError.locked;
    if (stop.requiresCode && (typed?.length !== 6 || locked)) {
      if (!locked) dispatch({ type: "code-blank", stopId });
      return;
    }
    const gesture = armed?.id === stopId ? armed : null;
    armed = null;
    const currentContext = completionContext(state.view, stopId);
    if (
      gesture &&
      (gesture.generation !== state.sync.generation ||
        gesture.identity !== currentContext.identity)
    ) {
      dispatch({ type: "declare-invalid", stopId, text: ct.command.stale });
      return;
    }
    if (gesture && gesture.payment !== currentContext.payment) {
      dispatch({ type: "declare-invalid", stopId, text: ct.pay.changed });
      return;
    }
    const seen = gesture?.basis ?? null;
    const basis = basisOf(stopId);
    let body: CommandBody;
    if (state.view?.doorV2) {
      const choice = payChoice(stop, state.declarationDraft, picked);
      const error =
        seen !== null && seen !== basis
          ? ct.pay.changed
          : (choice.error ?? (choice.wait ? ct.pay.choose : null));
      if (error) {
        dispatch({ type: "declare-invalid", stopId, text: error });
        return;
      }
      body = {
        paymentBasis: JSON.parse(basis) as unknown,
        ...(choice.payment ? { payment: choice.payment } : {}),
      };
    } else {
      const request = declarationRequest(stop, state.declarationDraft);
      if (!request.ok) {
        dispatch({ type: "declare-invalid", stopId, text: request.error });
        return;
      }
      body = request.declaration;
    }
    const intent = captureCompletion(
      state,
      stopId,
      body,
      stop.requiresCode ? typed! : null,
      { delivery: newIntentId(), verification: newIntentId() },
    );
    completion = {
      intent,
      proofAccepted: !intent.verification,
      startedDelivery: false,
    };
    if (!intent.verification) {
      continueCompletion();
      return;
    }
    quietly({ type: "completion", completion: { stopId, phase: "verifying" } });
    dispatch({ type: "command-start", envelope: intent.verification });
    void sendEnvelope(intent.verification);
  }

  /**
   * O GESTO VIRA COMANDO: o envelope nasce aqui (intencao nova, alvo, chave e
   * corpo congelados) e so entao sai. `false` = nao podia comecar agora — ha
   * outro comando em voo (V3-CMD02).
   */
  function startCommand(
    kind: CommandKind,
    deliveryId: string,
    body: CommandBody = null,
  ): boolean {
    if (
      destroyed ||
      state.phase !== "ready" ||
      !canStart(state, kind, commandTarget(state.view, kind, deliveryId))
    )
      return false;
    const envelope = buildEnvelope(
      state,
      { kind, deliveryId, body },
      newIntentId(),
    );
    dispatch({ type: "command-start", envelope });
    void sendEnvelope(envelope);
    return true;
  }

  /**
   * O ENVELOPE VAI COMO ESTA — chave e corpo dele (`key`, `json`), sem reler
   * rascunho nenhum: o primeiro envio e cada reenvio da conferencia levam os
   * mesmos bytes. A resposta tambem e uma leitura e passa pela regua; o
   * desfecho fala do alvo do envelope, nunca da parada que esta ativa quando
   * ele volta.
   *
   * Devolve o desfecho para a conferencia (`reconcile`): `pending` so existe
   * nela — o `IDEMPOTENCY_COMMAND_PENDING` de um reenvio espera a proxima
   * volta do intervalo em vez de virar incerto no meio da conferencia.
   */
  async function sendEnvelope(
    envelope: CommandEnvelope,
    reconciling = false,
  ): Promise<"done" | "uncertain" | "pending"> {
    const { kind, target, generation } = envelope;
    const focusTicket = focusTickets.get(envelope.intentId) ?? {
      epoch: interactionEpoch,
      element: document.activeElement,
    };
    focusTickets.set(envelope.intentId, focusTicket);
    const id = target.deliveryId ?? "";
    const deps = {
      signal: requests.signal,
      idempotencyKey: envelope.key,
      body: envelope.json,
    };
    const revision = trackingRevision;
    try {
      const view = await (kind === "arrive"
        ? api.reportArrived(token, id, deps)
        : kind === "deliver"
          ? api.reportDelivered(
              token,
              id,
              envelope.body as CourierDeliveredDeclaration | null,
              deps,
            )
          : kind === "code"
            ? // A view devolvida ja vem com `requiresCode` falso naquela
              // parada: e ela que troca o campo pelo botao "Entreguei".
              api.verifyDeliveryCode(
                token,
                id,
                (envelope.body as Readonly<{ code: string }>).code,
                deps,
              )
            : kind === "return"
              ? api.reportReturn(token, id, deps)
              : /*
                 * OS COMANDOS DO 4.7: o relato (da parada ou da corrida), o
                 * "Entendi" (alvo = a ocorrencia) e a correcao da declaracao.
                 */
                (api.postCommand ?? postCommand)(
                  token,
                  kind === "ack"
                    ? `/incidents/${encodeURIComponent(id)}/ack`
                    : id === "run"
                      ? "/incidents"
                      : `/stops/${encodeURIComponent(id)}/${kind === "payment" ? "payment" : "incidents"}`,
                  deps,
                ));
      if (destroyed || generation !== state.sync.generation) return "done";
      const focused = document.activeElement;
      const focusStop =
        focused instanceof HTMLElement
          ? focused.closest<HTMLElement>("[data-stop]")
          : null;
      const advancesFocus =
        interactionEpoch === focusTicket.epoch &&
        (focused === focusTicket.element ||
          (kind === "return" &&
            focused instanceof HTMLElement &&
            focused.dataset.action === "return") ||
          (focusStop?.dataset.stop === id &&
            (focused === focusStop ||
              (focused instanceof HTMLElement &&
                ["deliver", "code-go"].includes(
                  focused.dataset.action ?? "",
                )))));
      focusTickets.delete(envelope.intentId);
      const shown = withTracking(view, revision);
      dispatch({
        type: "command-response",
        intentId: envelope.intentId,
        view: shown,
        receivedAt: now(),
      });
      admitted(shown);
      completionAccepted(envelope);
      outcome(envelope);
      // Advance only after the server accepts this action. The door closes
      // back to the route (`outcome`), which starts at the top: the next
      // destination (or the return card) is the first thing under the header.
      // The closed door takes its focused button with it; focus he moved to
      // another control in the meantime stays where he put it (V4-UX07).
      const orphaned =
        kind === "deliver" &&
        (!(focused instanceof HTMLElement) ||
          focused === document.body ||
          !focused.isConnected);
      if (
        state.tab === "agora" &&
        !state.journey &&
        visible() &&
        (advancesFocus || orphaned) &&
        (kind === "deliver" || kind === "return")
      ) {
        const nextStep = root.querySelector<HTMLElement>(
          '.crun-stop[data-state="active"], .crun-stop[data-state="arrived"], .crun-ret',
        );
        nextStep?.focus({ preventScroll: true });
      }
      return "done";
    } catch (error) {
      if (destroyed || generation !== state.sync.generation) return "done";
      const failure =
        error instanceof CourierRunError
          ? error
          : new CourierRunError("other", 0);
      if (failure.kind === "gone") {
        gone();
        return "done";
      }
      if (reconciling && failure.code === COMMAND_PENDING_CODE)
        return "pending";
      dispatch({
        type: "command-failed",
        intentId: envelope.intentId,
        kind: failure.kind,
        code: failure.code,
        restantes: failure.restantes,
        status: failure.status,
      });
      /*
       * SEM DESFECHO, NADA MAIS ACONTECE: o envelope fica, o campo fica com o
       * que foi enviado, e ninguem rele a rota como se o servidor tivesse
       * respondido. So a conferencia (foco, aba visivel, "Conferir envio")
       * resolve.
       */
      if (uncertainFailure(failure.kind, failure.code, failure.status)) {
        if (completion)
          dispatch({
            type: "completion",
            completion: {
              stopId: completion.intent.delivery.target.deliveryId ?? "",
              phase: "paused",
            },
          });
        if (!reconciling)
          toast(ct.toast.uncertain, ct.toast.uncertainSub, "warn");
        return "uncertain";
      }
      completionRefused(envelope);
      focusTickets.delete(envelope.intentId);
      /*
       * A RECUSA NA TELA (Portal v2): o campo do codigo balanca e o aviso
       * desce; a frase que fica e a do proprio contexto (`codeError`,
       * `cardError`), que o anunciador ja disse.
       */
      if (kind === "code") {
        dispatch({ type: "shake" });
        const locked = state.codeError?.stopId === id && state.codeError.locked;
        toast(
          locked
            ? (state.codeError?.text ?? ct.code.locked)
            : ct.toast.codeWrong,
          locked ? null : ct.toast.codeWrongSub,
          "err",
        );
      } else
        toast(
          ct.toast.failed,
          state.cardError?.text ?? state.notice?.text ?? null,
          "err",
        );
      /*
       * O CODIGO ERRADO LIMPA O CAMPO — a unica escrita de `value` num campo
       * que pode estar focado, e ela e o desfecho do proprio Enter dele. O
       * redesenho localizado nunca escreve no campo focado (`patch.ts`); sem
       * esta linha os seis digitos errados ficariam la, e o proximo Enter os
       * mandaria de novo, gastando outra tentativa.
       */
      if (kind === "code" && state.codeDraft?.stopId !== id)
        for (const field of root.querySelectorAll<HTMLInputElement>(
          'input[data-action="code"]',
        ))
          if (field.getAttribute("data-id") === id) field.value = "";
      /*
       * CONFLITO E DESACORDO SOBRE O ESTADO, e quem tem razao e o servidor: o
       * "Voltei" so e recusado quando ele conta uma parada sem relato que esta
       * tela nao mostrava, e a tentativa velha (V3-RUN03) quando a entrega ja
       * saiu de novo. Reler e a unica resposta que encerra o desacordo.
       *
       * O CODIGO SO RELE NA TENTATIVA VELHA: fora dela, um 409 do codigo e o
       * servidor respondendo sobre os digitos que ele acabou de mandar, nao um
       * desacordo sobre a rota — reler so apagaria a frase antes de ele ler.
       */
      if (
        failure.kind === "conflict" &&
        (kind !== "code" ||
          failure.code === ATTEMPT_STALE_CODE ||
          failure.code === CLIENT_OUTDATED_CODE)
      )
        void readSnapshot();
      return "done";
    }
  }

  /**
   * "CONFERIR ENVIO" — o desfecho de um comando incerto, sem nunca criar uma
   * segunda intencao (Entregas V3 3.3, V3-CMD01).
   *
   *   1. A view ADMITIDA ja mostra o efeito na mesma tentativa: confirmado por
   *      observacao, nada sai do aparelho.
   *   2. A parada ja e outra tentativa ou corrida: recusado, nada sai.
   *   3. Senao, o MESMO envelope (mesma chave, mesmos bytes) vai de novo. O
   *      servidor que ja gravou responde o recibo; o que nao recebeu grava
   *      agora — uma vez so. Se o kernel ainda segura o primeiro envio
   *      (`IDEMPOTENCY_COMMAND_PENDING`), a conferencia espera 1, 2, 4 e 8 s
   *      entre cinco envios e, sem desfecho, volta a incerto.
   *
   * Roda no foco, na aba visivel e no botao. Um comando que ja esta sendo
   * conferido nao e conferido duas vezes (so `uncertain` entra).
   */
  async function reconcile(intentId: string): Promise<void> {
    const current = () =>
      state.commands.find((entry) => entry.envelope.intentId === intentId);
    const command = current();
    if (destroyed || state.phase !== "ready" || command?.phase !== "uncertain")
      return;
    const verdict = observeCommand(state.view, command.envelope);
    if (verdict !== "unknown") {
      focusTickets.delete(intentId);
      dispatch({
        type: verdict === "applied" ? "command-observed" : "command-stale",
        intentId,
      });
      if (verdict === "applied") {
        completionAccepted(command.envelope);
        outcome(command.envelope);
      } else completionRefused(command.envelope);
      return;
    }
    const { envelope } = command;
    for (let send = 0; ; send++) {
      dispatch({ type: "command-reconcile", intentId });
      if ((await sendEnvelope(envelope, true)) !== "pending") return;
      if (send >= RECONCILE_BACKOFF_MS.length) break;
      await wait(RECONCILE_BACKOFF_MS[send]!);
      if (
        destroyed ||
        envelope.generation !== state.sync.generation ||
        !current()
      )
        return;
    }
    dispatch({
      type: "command-failed",
      intentId,
      kind: "conflict",
      code: COMMAND_PENDING_CODE,
      status: 409,
    });
  }

  /** A conferencia de todo comando incerto, um por vez (foco, aba visivel). */
  async function reconcileAll(): Promise<void> {
    for (const command of [...state.commands])
      if (command.phase === "uncertain")
        await reconcile(command.envelope.intentId);
  }

  /**
   * O CODIGO DA PORTA. A recusa aqui nao e um aviso da pagina: ela pertence
   * AQUELA parada, diz se ainda ha tentativa e pode encerrar o caminho.
   */
  function verifyCode(stopId: string, typed: string): void {
    /*
     * OCUPADO NAO E MUDO.
     *
     * O "Conferir" fica apagado enquanto ha comando em voo, mas o Enter do
     * teclado numerico manda o formulario do mesmo jeito: ele digitava os seis
     * digitos durante o "Cheguei" (ate 25 s na classe "command"), apertava
     * Enter e a tela nao dizia NADA — nem faixa, nem aviso. Aqui a saida
     * ocupada responde na faixa da propria parada, que e onde o olho dele ja
     * esta. Nada falha em silencio nesta casa — e nada sai duas vezes.
     */
    if (!destroyed && !startCommand("code", stopId, { code: typed }))
      dispatch({ type: "code-busy", stopId });
  }

  /* ── canal de mudanças (Entregas V3 3.6) ─────────────────────────────── */

  const timers = deps.syncTimers ?? {
    setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
    clearTimeout: (handle: unknown) =>
      clearTimeout(handle as ReturnType<typeof setTimeout>),
    random: Math.random,
    now: Date.now,
  };
  /*
   * Um aviso do canal e uma LEITURA (com a conferencia dos incertos), pela
   * mesma porta de todas: `readSnapshot`, uma por vez, com a regua da revisao.
   */
  const channel = createSync({
    changes: (after, signal) =>
      (api.fetchChanges ?? fetchChanges)(token, after, { signal }),
    read: () =>
      readSnapshot()
        .then(reconcileAll)
        .catch(() => undefined),
    revision: () => state.sync.revision,
    status: (connection) => dispatch({ type: "connection", connection }),
    ...timers,
  });

  /**
   * O CANAL SO LIGA QUANDO A VISTA O ANUNCIA (`sync.channel`): contra uma API
   * sem a rota nada sai, e o 404 de rota inexistente nunca vira "Vencido". Com
   * a aba escondida tambem nada sai. `start` com o laco rodando nao abre outro.
   */
  function listen(): void {
    if (
      !destroyed &&
      state.phase === "ready" &&
      visible() &&
      state.view?.sync?.channel === "changes-v1"
    )
      channel.start();
  }

  /* ── eventos ────────────────────────────────────────────────────────── */

  const onClick = (event: Event) => {
    interactionEpoch++;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const period = target.closest<HTMLElement>("[data-period]");
    if (period) {
      const value = period.getAttribute("data-period");
      if (PERIODS.includes(value as Period))
        dispatch({ type: "period", period: value as Period });
      return;
    }
    const control = target.closest<HTMLElement>("[data-action]");
    if (!control || control.hasAttribute("disabled")) return;
    const action = control.getAttribute("data-action");
    const id = control.getAttribute("data-id") ?? "";
    /*
     * O BOTAO CINZA RESPONDE (Portal v2): ainda falta um passo, e o toque diz
     * qual — nunca um botao morto debaixo do dedo. O do pagamento confere de
     * novo: a nota digitada nao redesenha a tela, e o cinza pode ser de antes
     * da correcao.
     */
    if (
      control.getAttribute("aria-disabled") === "true" &&
      !(action === "pay-ok" && payRefusal(id) === null)
    ) {
      toast(
        ct.toast.blocked,
        control.getAttribute("data-hint") || null,
        "warn",
        true,
      );
      return;
    }
    switch (action) {
      case "open-stop":
        if (state.view?.run.stops.some((stop) => stop.deliveryId === id))
          openScreen("stop", id);
        return;
      case "door": {
        const stop = state.view?.run.stops.find(
          (entry) => entry.deliveryId === id,
        );
        if (stop && (stop.canDeliver || stop.requiresCode))
          openScreen("door", id);
        return;
      }
      case "back":
        leaveScreen();
        return;
      case "nav-sheet":
        sheetTrigger = control;
        dispatch({ type: "sheet", sheet: { type: "nav", id } });
        root
          .querySelector<HTMLElement>(".crun-sheet__opt")
          ?.focus({ preventScroll: true });
        return;
      case "incident-open":
        sheetTrigger = control;
        if (id === "run" && state.incident?.stopId !== "run")
          dispatch({
            type: "inc",
            stopId: "run",
            field: "kind",
            value: "COURIER_UNABLE",
          });
        dispatch({ type: "sheet", sheet: { type: "incident", id } });
        root
          .querySelector<HTMLElement>(".crun-sheet__panel .crun-reason")
          ?.focus({ preventScroll: true });
        return;
      case "sheet-close":
        closeSheet();
        return;
      case "nav-remember":
        dispatch({ type: "nav-remember", on: !state.navRemember });
        return;
      case "call": {
        // O `tel:` abre o discador sozinho; o aviso so confirma o toque, e
        // desce depois, para nao tirar o link do lugar no meio da ativacao.
        const stop = state.view?.run.stops.find(
          (entry) => entry.deliveryId === id,
        );
        if (stop)
          setTimeout(
            () =>
              toast(
                ct.toast.calling(stop.customerName.split(/\s+/)[0] ?? ""),
                stop.phone,
                "info",
              ),
            0,
          );
        return;
      }
      case "bag":
        dispatch({ type: "bag", id });
        return;
      case "depart": {
        const view = state.view;
        const key = view ? departureKey(view) : null;
        if (!view || !key) return;
        dispatch({ type: "depart", key });
        writeDeparted(store, state.departed);
        syncPosition();
        window.scrollTo({ top: 0, behavior: "instant" });
        const zone = timeZoneFor(view, deps.timeZone);
        const out = formatTime(
          view.run.dispatchedAt ?? view.run.stops[0]?.dispatchedAt ?? null,
          zone ? { timeZone: zone } : {},
        );
        toast(
          ct.dispatch.started,
          out ? ct.dispatch.startedAt(out) : ct.dispatch.startedSub,
          "ok",
          true,
        );
        root
          .querySelector<HTMLElement>('.crun-stop[data-state="active"]')
          ?.focus({ preventScroll: true });
        return;
      }
      case "pay-ok": {
        // O passo do pagamento so avanca quando o que ele vai declarar fecha:
        // a mesma conta do "Entreguei" (`payChoice`/`declarationRequest`).
        const refusal = payRefusal(id);
        if (refusal === undefined) return;
        if (refusal) {
          dispatch({ type: "declare-invalid", stopId: id, text: refusal });
          toast(ct.toast.blocked, refusal, "warn", true);
          return;
        }
        dispatch({ type: "door-paid", stopId: id });
        enterScreen();
        return;
      }
      case "code-go":
        submitCode(id);
        return;
      case "completion-cancel":
        cancelCompletion();
        return;
      case "navigation-reset":
        writeNavigationApp(store, null);
        dispatch({ type: "navigation-app", app: null });
        return;
      case "navigation-preference":
      case "navigate": {
        const provider = control.getAttribute("data-provider");
        if (provider === "google" || provider === "waze") {
          // "Lembrar minha escolha" desmarcado na folha: abre, nao guarda.
          const remember =
            action === "navigation-preference" ||
            !control.closest(".crun-sheet") ||
            state.navRemember;
          if (remember) writeNavigationApp(store, provider);
          // Keep the clicked anchor connected until native activation opens
          // its destination; the sheet closes and the toast lands right after.
          if (action === "navigate") {
            if (remember) quietly({ type: "navigation-app", app: provider });
            const inSheet = Boolean(control.closest(".crun-sheet"));
            setTimeout(() => {
              if (inSheet) closeSheet();
              toast(
                ct.toast.opening(NAVIGATION_APPS[provider]),
                ct.toast.openingSub,
                "info",
              );
            }, 0);
          } else dispatch({ type: "navigation-app", app: provider });
        }
        return;
      }
      case "journey":
        pushHistory();
        void openJourney(id);
        return;
      case "journey-retry":
        if (state.journey) void openJourney(state.journey.id, true);
        return;
      case "journey-close":
        closeJourney();
        return;
      case "journey-leg":
        // As etiquetas do mapa sao filtros (Portal v2): tocar no trecho que
        // ja esta sozinho volta a mostrar ida e volta.
        if (id === "all" || id === "outbound" || id === "returning")
          dispatch({
            type: "journey-leg",
            leg: id !== "all" && state.journey?.leg === id ? "all" : id,
          });
        return;
      case "journey-source":
        if (id === "planned" || id === "observed")
          dispatch({ type: "journey-source", source: id });
        return;
      case "toggle-tracking":
        void toggleTracking();
        return;
      case "copy-address": {
        const stop = state.view?.run.stops.find(
          (entry) => entry.deliveryId === id,
        );
        const address =
          id === "branch" ? state.view?.branch.address : stop?.address;
        if (!address) return;
        const copy = navigator.clipboard?.writeText(address);
        if (!copy) toast(ct.toast.copyFail, ct.toast.copyFailSub, "warn", true);
        else
          void copy.then(
            () => toast(ct.toast.copied, null, "ok", true),
            () => toast(ct.toast.copyFail, ct.toast.copyFailSub, "warn", true),
          );
        return;
      }
      case "arrive":
        startCommand("arrive", id);
        return;
      case "deliver":
        beginCompletion(id, control.getAttribute("data-method"));
        return;
      case "payment": {
        /*
         * O CORPO DO TOQUE NASCE DO PLANO E DO RASCUNHO (`declarationRequest`):
         * sem seletor, ou sem escolha, o POST sobe sem corpo como sempre. O
         * unico caminho que NAO manda e a nota ilegivel — e ele responde
         * dentro do cartao em vez de sumir com o que ele digitou. Montado, o
         * corpo fica CONGELADO no envelope: o rascunho pode mudar, o que esta
         * em voo nao.
         *
         * A FRASE DE SUCESSO nomeia a entrega tocada e aponta a "Próxima" da
         * tela que ficou — e "Voltei" so e citado quando o servidor o liberou.
         */
        const stop = state.view?.run.stops.find(
          (entry) => entry.deliveryId === id,
        );
        if (stop) {
          /*
           * A PORTA v2 (4.3): o corpo leva a base vista no toque e o
           * pagamento que o botao DIZ. A base mudou entre encostar e soltar,
           * ou falta escolher: nada sai, e o cartao diz o que fazer.
           */
          const gesture = armed?.id === id ? armed : null;
          armed = null;
          const context = completionContext(state.view, id);
          if (
            gesture &&
            (gesture.generation !== state.sync.generation ||
              gesture.identity !== context.identity)
          ) {
            dispatch({
              type: "declare-invalid",
              stopId: id,
              text: ct.command.stale,
            });
            return;
          }
          const seen = gesture?.basis ?? null;
          const basis = basisOf(id);
          const choice = payChoice(
            stop,
            state.declarationDraft,
            control.getAttribute("data-method"),
          );
          const refusal =
            seen !== null && seen !== basis
              ? ct.pay.changed
              : (choice.error ?? (choice.wait ? ct.pay.choose : null));
          if (refusal) {
            dispatch({ type: "declare-invalid", stopId: id, text: refusal });
            return;
          }
          // A correcao (4.7) e o mesmo gesto: outro comando, mesma base.
          startCommand("payment", id, {
            paymentBasis: JSON.parse(basis) as unknown,
            ...(choice.payment ? { payment: choice.payment } : {}),
          });
          return;
        }
        return;
      }
      case "pay":
      case "inc": {
        // A porta v2 e "Tive um problema" (4.7): o campo e o valor vem do
        // proprio botao, e so os campos de escolha de cada painel — o DOM nao
        // e fonte de chave livre.
        const [field, value] = (
          control.getAttribute("data-method") ?? ""
        ).split(":");
        if (
          value &&
          (action === "pay"
            ? /^(method2?|mode|reason)$/
            : /^(kind|reason)$/
          ).test(field ?? "")
        )
          dispatch({ type: action, stopId: id, field: field!, value });
        return;
      }
      case "report": {
        // "Enviar a loja": o corpo nasce do rascunho da parada (ou da corrida)
        // e fica congelado no envelope. Sem tipo, nada sai.
        const draft = state.incident?.stopId === id ? state.incident : null;
        if (draft?.kind)
          startCommand("incident", id, {
            kind: draft.kind,
            ...(draft.reason ? { reasonCode: draft.reason } : {}),
            ...(draft.note?.trim() ? { note: draft.note.trim() } : {}),
          });
        return;
      }
      case "ack": {
        // "Entendi": a instrucao que a tela mostra (o numero entra no CAS).
        const said = [
          ...(state.view?.run.incidents ?? []),
          ...(state.view?.run.stops ?? []).flatMap(
            (stop) => stop.incidents ?? [],
          ),
        ].find((entry) => entry.id === id)?.instruction;
        if (said) startCommand("ack", id, { instructionSeq: said.seq });
        return;
      }
      case "declare": {
        // Um toque escolhe. A forma vem do atributo do proprio botao e so
        // entra se for uma das cinco — o DOM nao e fonte de valor livre.
        const method = control.getAttribute("data-method");
        if (COURIER_DECLARED_METHODS.includes(method as CourierDeclaredMethod))
          dispatch({
            type: "declare-method",
            stopId: id,
            method: method as CourierDeclaredMethod,
          });
        return;
      }
      case "return": {
        // A chave do retorno nasce da ULTIMA parada da rota (ver
        // `idempotencyKeyFor`). Sem parada nao ha rota para encerrar — e o
        // botao nem existe nesse caso.
        const stops = state.view?.run.stops ?? [];
        const last = stops[stops.length - 1];
        if (last) startCommand("return", last.deliveryId);
        return;
      }
      case "retry":
        // O botao se apaga enquanto a leitura viaja (`sync.loadingSnapshot`).
        void readSnapshot();
        return;
      case "runs":
        void loadRuns(id === "more");
        return;
      case "run": {
        // O detalhe de uma corrida: abre (e le o recibo dela) ou fecha.
        const runs = state.runs;
        if (!runs) return;
        // Fechar/reabrir a mesma corrida invalida a leitura anterior também.
        const request = ++receiptRequest;
        const open = runs.open === id ? null : id;
        dispatch({
          type: "fin",
          patch: { runs: { ...runs, open, detail: undefined } },
        });
        if (open)
          void receiptOf(open).then((detail) => {
            if (request === receiptRequest && state.runs?.open === open)
              dispatch({
                type: "fin",
                patch: { runs: { ...state.runs, detail } },
              });
          });
        return;
      }
      case "plan-ack": {
        // "Entendi" (5.7): a chave e da revisao, entao o toque repetido so
        // repete o recibo; a leitura seguinte tira o botao.
        const plan = state.view?.planUpdate;
        if (plan)
          void api
            .stampPlan?.(token, "ack", plan)
            .then(readSnapshot, readSnapshot);
        return;
      }
      case "reconcile":
        focusTickets.set(id, {
          epoch: interactionEpoch,
          element: document.activeElement,
        });
        // "Conferir envio": o `data-id` e a intencao, nunca um alvo novo.
        void reconcile(id);
        return;
      case "dismiss":
        dispatch({ type: "notice", notice: null });
        return;
      case "toggle-position": {
        positionChoice++;
        const consent = !state.position.consent;
        writeConsent(store, consent);
        dispatch({ type: "position-consent", consent });
        syncPosition();
        return;
      }
      default:
        return;
    }
  };

  /**
   * Cada tecla so ATUALIZA O RASCUNHO. Ver `quietly`: a tela ja mostra o que
   * ele digitou, e o estado guarda para o proximo redesenho nao apagar.
   */
  const onInput = (event: Event) => {
    interactionEpoch++;
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.getAttribute("data-action") === "pay-amount") {
      // O valor da parte (4.3) reescreve o botao e o medidor na hora: o
      // redesenho localizado nao toca no campo focado (`patch.ts`).
      dispatch({
        type: "pay",
        stopId: target.getAttribute("data-id") ?? "",
        field: "amount",
        value: target.value,
      });
      return;
    }
    if (target.getAttribute("data-action") === "inc-note") {
      // A observacao da ocorrencia (4.7): so o rascunho, sem redesenhar.
      quietly({
        type: "inc",
        stopId: target.getAttribute("data-id") ?? "",
        field: "note",
        value: target.value,
      });
      return;
    }
    if (target.getAttribute("data-action") === "declare-tendered") {
      // A nota recebida segue a mesma disciplina do codigo: cada tecla so
      // atualiza o rascunho, e quem valida e `parseTendered` na hora do toque
      // — reescrever o campo debaixo do dedo enquanto ele digita "100,5"
      // apagaria a virgula antes do proximo digito.
      quietly({
        type: "declare-tendered",
        stopId: target.getAttribute("data-id") ?? "",
        value: target.value,
      });
      return;
    }
    if (target.getAttribute("data-action") !== "code") return;
    if (composingCode || ("isComposing" in event && event.isComposing)) {
      quietly({
        type: "code-draft",
        stopId: target.getAttribute("data-id") ?? "",
        value: target.value,
      });
      return;
    }
    /*
     * O QUE ELE COLOU VIRA DIGITO AQUI, NO PROPRIO CAMPO.
     *
     * A tela do cliente mostra "482 915" e ele cola o texto como o le. O teto
     * do campo e maior que seis de proposito (ver `CODE_FIELD_MAXLENGTH`), so
     * para o navegador nao cortar essa colagem em "482 91"; quem tira o espaco
     * e esta linha. Escrever de volta no campo importa: o campo tem de mostrar
     * exatamente os digitos que vao subir no POST, e nao um texto que ja nao e
     * o que sera mandado. O cursor vai para o fim, que e de onde a mao dele
     * continua — sao seis digitos, nao ha meio de palavra para respeitar.
     */
    const before = state.codeDraft?.value.length === 6;
    const limpo = normalizarCodigoDigitado(target.value);
    if (target.value !== limpo) {
      const caret = normalizarCodigoDigitado(
        target.value.slice(0, target.selectionStart ?? target.value.length),
      ).length;
      target.value = limpo;
      target.setSelectionRange(caret, caret);
    }
    quietly({
      type: "code-draft",
      stopId: target.getAttribute("data-id") ?? "",
      value: limpo,
    });
    /*
     * O "CONFERIR CODIGO" ACENDE NO SEXTO DIGITO (Portal v2): o botao preso
     * embaixo muda de cinza para laranja quando o codigo fica completo — e so
     * nessa virada a tela e redesenhada. O campo focado nao e tocado
     * (`patch.ts`), entao cursor e teclado ficam onde estao.
     */
    if ((limpo.length === 6) !== before) render();
  };

  /**
   * "Conferir" — e o Enter do teclado numerico, que e o mesmo gesto.
   *
   * O valor sai do CAMPO, e nao do rascunho: o campo e o que o dedo dele
   * tocou, e um preenchimento automatico do navegador chega la sem passar por
   * `input`. O rascunho e sincronizado antes de qualquer coisa para que a tela
   * redesenhada mostre exatamente o que foi mandado.
   */
  const onSubmit = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const form = target.closest<HTMLElement>("form[data-code]");
    if (!form) return;
    // Sem isto o navegador navegaria para a propria URL da pagina levando o
    // codigo na query string — e a query string vira log de proxy.
    event.preventDefault();
    submitForm(form);
  };

  /**
   * "CONFERIR CODIGO" (Portal v2) — o botao preso embaixo da porta e o mesmo
   * gesto do Enter do campo: le o formulario daquela parada e segue pelo
   * mesmo caminho. O alvo e achado por atributo, nunca por um seletor montado
   * com texto do servidor.
   */
  function submitCode(stopId: string): void {
    const form = Array.from(
      root.querySelectorAll<HTMLElement>("form[data-code]"),
    ).find((node) => node.getAttribute("data-id") === stopId);
    if (form) submitForm(form);
  }

  function submitForm(form: HTMLElement): void {
    if (composingCode) return;
    const stopId = form.getAttribute("data-id") ?? "";
    // A programmatic submit/Enter on an exhausted form cannot replace the
    // server's lock with a local "empty" validation and reopen attempts.
    if (state.codeError?.stopId === stopId && state.codeError.locked) return;
    const field = form.querySelector<HTMLInputElement>(
      'input[data-action="code"]',
    );
    // O preenchimento automatico chega ao campo sem passar por `input`, entao
    // a limpeza dos separadores se repete aqui: o que sobe e sempre o que o
    // servidor vai comparar, e nao o texto formatado da tela do cliente.
    const typed = normalizarCodigoDigitado(field?.value ?? "");
    quietly({ type: "code-draft", stopId, value: typed });
    // Menos de seis digitos nao sai: seria uma tentativa gasta na calcada
    // por um codigo que ainda nem foi ditado inteiro.
    if (typed.length !== 6) {
      dispatch({ type: "code-blank", stopId });
      return;
    }
    if (form.hasAttribute("data-complete"))
      beginCompletion(stopId, null, typed);
    else verifyCode(stopId, typed);
  }

  const onCompositionStart = (event: Event) => {
    if (
      event.target instanceof HTMLInputElement &&
      event.target.dataset.action === "code"
    )
      composingCode = true;
  };
  const onCompositionEnd = (event: Event) => {
    if (
      event.target instanceof HTMLInputElement &&
      event.target.dataset.action === "code"
    ) {
      composingCode = false;
      onInput(event);
    }
  };

  const onHashChange = () =>
    dispatch({ type: "tab", tab: tabFromHash(location.hash) });

  /** Fecha a viagem e devolve o lugar e o foco de onde ela saiu. */
  function closeJourney(fromHistory = false): void {
    if (!state.journey) return;
    journeyRequest++;
    if (!fromHistory) popHistory();
    dispatch({ type: "journey-close" });
    const trigger = Array.from(
      root.querySelectorAll<HTMLElement>('[data-action="journey"]'),
    ).find((node) => node.dataset.id === journeyTrigger);
    // A server update can move this stop into a collapsed completed card
    // while its trip is open. Restore its disclosure before restoring focus.
    let opened = false;
    for (
      let detail = trigger?.closest<HTMLDetailsElement>("details[data-detail]");
      detail;
      detail = detail.parentElement?.closest<HTMLDetailsElement>(
        "details[data-detail]",
      )
    ) {
      opened ||= !detail.open;
      detail.open = true;
      if (detail.dataset.detail) expandedDetails.add(detail.dataset.detail);
    }
    window.scrollTo({ top: journeyScroll, behavior: "instant" });
    // O gatilho pode ter saido da tela (a entrega foi aceita com a viagem
    // aberta e a tela empurrada fechou): o plano B e a linha da parada.
    const fallback =
      !trigger && journeyTrigger && /^[A-Za-z0-9_:.-]+$/.test(journeyTrigger)
        ? root.querySelector<HTMLElement>(`[data-stop="${journeyTrigger}"]`)
        : null;
    (trigger ?? fallback)?.focus({ preventScroll: true });
    if (opened)
      trigger?.scrollIntoView?.({ block: "nearest", behavior: "auto" });
  }

  /**
   * O "VOLTAR" DO CELULAR (Portal v2): fecha a camada de cima — a viagem, a
   * tela empurrada — em vez de sair do portal. O `popstate` que o proprio
   * "‹ Rota" gera e ignorado.
   */
  const onPopState = () => {
    if (ignorePops > 0) {
      ignorePops--;
      return;
    }
    historyDepth = Math.max(0, historyDepth - 1);
    if (state.sheet) closeSheet();
    if (state.journey) closeJourney(true);
    else if (state.screen) leaveScreen(true);
  };

  /*
   * VOLTAR A TELA E A HORA DE CONFERIR (Entregas V3 3.3): a leitura vem
   * primeiro — ela sozinha confirma o que ja aparece (`admitted`) — e so o
   * que continua incerto sai de novo, com o mesmo envelope.
   */
  const onVisibility = () => {
    syncPosition();
    if (!visible()) {
      cancelCompletion();
      channel.stop();
      return;
    }
    void readSnapshot().then(reconcileAll);
    listen();
  };

  const onFocus = () => {
    syncPosition();
    if (visible()) void readSnapshot().then(reconcileAll);
  };

  const onConnectivity = () => {
    syncPosition();
  };

  /*
   * `pagehide` (outro app por cima, bfcache): nada fica pendurado — o pedido
   * segurado e abortado e os relogios param. O `pageshow` da volta do cache
   * rele e religa, e o `start` guardado garante UM laco so (V3-SYN12).
   */
  const onPageHide = () => {
    pageSuspended = true;
    cancelCompletion();
    syncPosition();
    channel.stop();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    pageSuspended = false;
    syncPosition();
    if (!visible()) return;
    void readSnapshot().then(reconcileAll);
    listen();
  };
  const onImageError = (event: Event) => {
    if (
      event.target instanceof HTMLImageElement &&
      event.target.hasAttribute("data-journey-map")
    )
      dispatch({ type: "journey-map-failed" });
  };

  const tickLive = () => {
    const node = root.querySelector<HTMLElement>("[data-live-seconds]");
    if (!node) return;
    const since = Number(node.getAttribute("data-live-seconds"));
    if (!Number.isFinite(since)) return;
    const seconds = Math.max(0, Math.floor((now() - since) / 1000));
    const text = ct.position.observed(seconds);
    if (node.textContent !== text) node.textContent = text;
  };

  const onPointerDown = (event: Event) => {
    const control =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(
            '[data-action="deliver"],[data-action="payment"],[data-action="code-go"]',
          )
        : null;
    const id = control?.getAttribute("data-id") ?? "";
    armed = control
      ? {
          id,
          basis: basisOf(id),
          ...completionContext(state.view, id),
          generation: state.sync.generation,
        }
      : null;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    interactionEpoch++;
    // Esc fecha a camada de cima: a folha, a viagem, a tela empurrada.
    if (event.key === "Escape" && !event.isComposing) {
      if (state.sheet) closeSheet();
      else if (state.journey) closeJourney();
      else if (state.screen) leaveScreen();
      return;
    }
    if (
      event.repeat ||
      event.isComposing ||
      (event.key !== "Enter" && event.key !== " ")
    )
      return;
    const field = event.target;
    if (
      field instanceof HTMLElement &&
      field.dataset.action === "code" &&
      event.key === "Enter"
    ) {
      const id = field.dataset.id ?? "";
      armed = {
        id,
        basis: basisOf(id),
        ...completionContext(state.view, id),
        generation: state.sync.generation,
      };
    } else onPointerDown(event);
  };

  const onFocusIn = () => {
    interactionEpoch++;
  };

  root.addEventListener("click", onClick);
  root.addEventListener("pointerdown", onPointerDown);
  root.addEventListener("keydown", onKeyDown);
  document.addEventListener("focusin", onFocusIn);
  root.addEventListener("input", onInput);
  root.addEventListener("compositionstart", onCompositionStart);
  root.addEventListener("compositionend", onCompositionEnd);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("error", onImageError, true);
  darkQuery?.addEventListener("change", render);
  window.addEventListener("hashchange", onHashChange);
  window.addEventListener("popstate", onPopState);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", onFocus);
  window.addEventListener("online", onConnectivity);
  window.addEventListener("offline", onConnectivity);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  /*
   * A LEITURA DE 60 S NAO ESPERA ELE SAIR DO CAMPO (Entregas V3.5, V3-SYN05).
   * Ate o redesenho localizado ela era suspensa com o dedo no codigo ou na
   * nota: trocar a raiz custava o teclado e o cursor. Agora o campo focado
   * nao e tocado (`patch.ts`) e a liberacao da loja aparece sem esperar.
   */
  refreshTimer = setInterval(() => {
    if (visible()) {
      // Com o canal ligado, quem le e ele (aviso ou leitura periodica dele).
      if (!channel.running()) void readSnapshot();
      if (state.journey?.data) void openJourney(state.journey.id, true);
    }
  }, REFRESH_INTERVAL_MS);
  liveTimer = setInterval(tickLive, LIVE_TICK_MS);

  render();
  void readSnapshot();

  return {
    state: () => state,
    refresh: readSnapshot,
    destroy() {
      destroyed = true;
      completion = null;
      focusTickets.clear();
      // Release private drafts/history without painting over another mount
      // that may now own the same root. Late async readers are ignored above.
      state = reduce(state, { type: "gone" });
      lastHtml = "";
      expandedDetails.clear();
      armed = null;
      if (root.firstElementChild === ownedSurface) root.replaceChildren();
      ownedSurface = null;
      journeyRequest++;
      sharer.stop();
      channel.stop();
      requests.abort();
      root.removeEventListener("click", onClick);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      root.removeEventListener("input", onInput);
      root.removeEventListener("compositionstart", onCompositionStart);
      root.removeEventListener("compositionend", onCompositionEnd);
      root.removeEventListener("submit", onSubmit);
      root.removeEventListener("error", onImageError, true);
      darkQuery?.removeEventListener("change", render);
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onConnectivity);
      window.removeEventListener("offline", onConnectivity);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      if (refreshTimer !== null) clearInterval(refreshTimer);
      if (liveTimer !== null) clearInterval(liveTimer);
      if (toastTimer !== null) clearTimeout(toastTimer);
      if (celebrateTimer !== null) clearTimeout(celebrateTimer);
    },
  };
}
