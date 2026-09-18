/**
 * A COSTURA: estado + rede + DOM + relogio.
 *
 * Este e o unico modulo do portal que toca `document`, `fetch` (via `api.ts`),
 * `localStorage` (via `storage.ts`) e geolocalizacao (via `position.ts`).
 * Tudo o que decide alguma coisa mora nos modulos puros ao lado; aqui so ha
 * despacho de acoes e assinatura de eventos.
 *
 * O que este arquivo garante:
 *   - a view na tela e SEMPRE a ultima que o servidor devolveu (sem estado
 *     otimista: um toque poe a acao em voo e desabilita os botoes; a parada
 *     muda quando a resposta chega);
 *   - refaz o GET ao voltar ao foco, ao ficar visivel e a cada 60 s enquanto
 *     visivel — sem WebSocket;
 *   - a posicao so sai com o interruptor ligado E a pagina visivel; para ao
 *     esconder a aba, ao desligar, ao fechar e quando o link vence;
 *   - 404 vira a tela "Vencido" com a filial do cache local; 429 vira a frase
 *     de espera; falha de rede mantem a tela e avisa.
 */

import {
  CourierRunError,
  fetchRun,
  reportArrived,
  reportDelivered,
  reportReturn,
  sendPosition,
  type CourierRunView,
} from "./api.ts";
import {
  createPositionSharer,
  type GeolocationLike,
  type PositionOutcome,
} from "./position.ts";
import { focusSelectors, renderApp } from "./render.ts";
import {
  initialState,
  isTab,
  reduce,
  type Action,
  type AppState,
} from "./state.ts";
import {
  defaultStore,
  readBranchCache,
  readConsent,
  writeBranchCache,
  writeConsent,
  type MemoryStore,
} from "./storage.ts";
import { PERIODS, type Period } from "./model.ts";
import { ct } from "./strings.ts";

export const REFRESH_INTERVAL_MS = 60_000;
/** O "ha N s" da posicao anda sozinho, sem re-render da pagina inteira. */
const LIVE_TICK_MS = 1_000;

export type CourierAppDeps = Readonly<{
  api?: Readonly<{
    fetchRun: typeof fetchRun;
    reportArrived: typeof reportArrived;
    reportDelivered: typeof reportDelivered;
    reportReturn: typeof reportReturn;
    sendPosition: typeof sendPosition;
  }>;
  store?: MemoryStore | null;
  geolocation?: GeolocationLike | null;
  now?: () => number;
  timeZone?: string;
}>;

export type CourierApp = Readonly<{
  state(): AppState;
  refresh(): Promise<void>;
  destroy(): void;
}>;

function tabFromHash(hash: string): "agora" | "hoje" | "posicao" {
  const candidate = hash.replace(/^#/, "");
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
  };
  const store = deps.store === undefined ? defaultStore() : deps.store;
  const geolocation =
    deps.geolocation === undefined
      ? ((globalThis.navigator?.geolocation as GeolocationLike | undefined) ?? null)
      : deps.geolocation;
  const now = deps.now ?? (() => performance.now());
  const visible = () => document.visibilityState !== "hidden";

  let state = initialState({
    tab: tabFromHash(location.hash),
    consent: readConsent(store),
    goneBranch: readBranchCache(store),
  });
  let lastHtml = "";
  let refreshTimer: ReturnType<typeof setInterval> | null = null;
  let liveTimer: ReturnType<typeof setInterval> | null = null;
  let loading = false;
  let destroyed = false;

  const render = () => {
    const html = renderApp(state, { nowPerf: now(), timeZone: deps.timeZone });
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
    const focusStop =
      focused?.closest<HTMLElement>("[data-stop]")?.getAttribute("data-stop") ?? null;
    lastHtml = html;
    root.innerHTML = html;
    for (const selector of focusSelectors(focusKey, focusStop)) {
      const again = root.querySelector<HTMLElement>(selector);
      if (again) {
        again.focus({ preventScroll: true });
        break;
      }
    }
  };

  const dispatch = (action: Action) => {
    const next = reduce(state, action);
    if (next === state) return;
    state = next;
    render();
  };

  /* ── posição ────────────────────────────────────────────────────────── */

  const sharer = createPositionSharer({
    geolocation,
    now,
    setInterval: (handler, ms) => setInterval(handler, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    send: (fix): Promise<PositionOutcome> =>
      api.sendPosition(token, fix).then(
        (view) => {
          // A posicao pode responder a view inteira ou so uma confirmacao
          // barata (ver `sendPosition`). Veio view, a tela se atualiza de
          // graca; nao veio, a posicao foi gravada do mesmo jeito e a recarga
          // de 60 s traz o estado.
          if (view) accept(view);
          return "sent" as const;
        },
        (error) => {
          if (error instanceof CourierRunError) {
            if (error.kind === "gone") {
              gone();
              throw error;
            }
            // Coordenada que o servidor nao usa: some sem alarde. O ritmo
            // continua, e a proxima leitura pode ser boa.
            if (error.kind === "unusable") return "discarded" as const;
          }
          throw error;
        },
      ),
    onStatus: (status, at) => {
      if (status === "denied" || status === "unsupported") {
        // Sem como compartilhar, o interruptor volta a desligado — a frase
        // do estado diz por que.
        writeConsent(store, false);
        dispatch({ type: "position-consent", consent: false });
      }
      dispatch({ type: "position-status", status, at });
    },
  });

  const syncPosition = () => {
    const shouldRun =
      state.position.consent && state.phase === "ready" && visible() && !destroyed;
    if (shouldRun && !sharer.running()) sharer.start();
    else if (!shouldRun && sharer.running()) sharer.stop();
  };

  /* ── rede ───────────────────────────────────────────────────────────── */

  /**
   * `success` e a frase do relato que TROUXE esta view — a unica resposta
   * visivel de um toque que deu certo. Leitura de rotina e posicao nao trazem
   * nenhuma: nada aqui inventa um desfecho que o servidor nao devolveu.
   */
  function accept(view: CourierRunView, success: string | null = null): void {
    if (destroyed) return;
    dispatch({ type: "view", view, receivedAt: now(), success });
    writeBranchCache(store, { name: view.branch.name, phone: view.branch.phone });
    syncPosition();
  }

  function gone(): void {
    if (destroyed) return;
    sharer.stop();
    dispatch({ type: "gone" });
  }

  async function load(): Promise<void> {
    if (loading || destroyed || state.phase === "gone") return;
    loading = true;
    try {
      accept(await api.fetchRun(token));
    } catch (error) {
      if (destroyed) return;
      if (error instanceof CourierRunError) {
        if (error.kind === "gone") gone();
        else dispatch({ type: "load-failed", kind: error.kind, retryAfterSeconds: error.retryAfterSeconds });
      } else {
        dispatch({ type: "load-failed", kind: "other" });
      }
    } finally {
      loading = false;
    }
  }

  async function act(
    id: string,
    call: () => Promise<CourierRunView>,
    success: string,
  ): Promise<void> {
    if (state.busy !== null || destroyed) return;
    dispatch({ type: "busy", id });
    try {
      accept(await call(), success);
    } catch (error) {
      if (destroyed) return;
      if (error instanceof CourierRunError) {
        if (error.kind === "gone") {
          gone();
        } else {
          dispatch({
            type: "action-failed",
            kind: error.kind,
            retryAfterSeconds: error.retryAfterSeconds,
            code: error.code,
          });
          // CONFLITO E DESACORDO SOBRE O ESTADO, e quem tem razao e o
          // servidor: o "Voltei" so e recusado quando ele conta uma parada sem
          // relato que esta tela nao mostrava. Reler e a unica resposta que
          // encerra o desacordo em vez de deixar o motoboy tocando de novo.
          if (error.kind === "conflict") void load();
        }
      } else {
        dispatch({ type: "action-failed", kind: "other" });
      }
    }
  }

  /* ── eventos ────────────────────────────────────────────────────────── */

  const onClick = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const period = target.closest<HTMLElement>("[data-period]");
    if (period) {
      const value = period.getAttribute("data-period");
      if (PERIODS.includes(value as Period)) dispatch({ type: "period", period: value as Period });
      return;
    }
    const control = target.closest<HTMLElement>("[data-action]");
    if (!control || control.hasAttribute("disabled")) return;
    const action = control.getAttribute("data-action");
    const id = control.getAttribute("data-id") ?? "";
    switch (action) {
      case "arrive":
        void act(`arrive:${id}`, () => api.reportArrived(token, id), ct.status.arriveOk);
        return;
      case "deliver":
        void act(`deliver:${id}`, () => api.reportDelivered(token, id), ct.status.deliverOk);
        return;
      case "return": {
        // A chave do retorno nasce da ULTIMA parada da rota (ver
        // `idempotencyKeyFor`). Sem parada nao ha rota para encerrar — e o
        // botao nem existe nesse caso.
        const stops = state.view?.run.stops ?? [];
        const last = stops[stops.length - 1];
        if (!last) return;
        void act("return", () => api.reportReturn(token, last.deliveryId), ct.status.returnOk);
        return;
      }
      case "retry":
        dispatch({ type: "busy", id: "retry" });
        void load().finally(() => {
          if (state.busy === "retry") dispatch({ type: "busy", id: null });
        });
        return;
      case "dismiss":
        dispatch({ type: "notice", notice: null });
        return;
      case "toggle-position": {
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

  const onHashChange = () => dispatch({ type: "tab", tab: tabFromHash(location.hash) });

  const onVisibility = () => {
    syncPosition();
    if (visible()) void load();
  };

  const onFocus = () => {
    if (visible()) void load();
  };

  const onPageHide = () => sharer.stop();

  const tickLive = () => {
    const node = root.querySelector<HTMLElement>("[data-live-seconds]");
    if (!node) return;
    const since = Number(node.getAttribute("data-live-seconds"));
    if (!Number.isFinite(since)) return;
    const seconds = Math.max(0, Math.floor((now() - since) / 1000));
    const text = ct.position.sending(seconds);
    if (node.textContent !== text) node.textContent = text;
  };

  root.addEventListener("click", onClick);
  window.addEventListener("hashchange", onHashChange);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", onFocus);
  window.addEventListener("pagehide", onPageHide);
  refreshTimer = setInterval(() => {
    if (visible()) void load();
  }, REFRESH_INTERVAL_MS);
  liveTimer = setInterval(tickLive, LIVE_TICK_MS);

  render();
  void load();

  return {
    state: () => state,
    refresh: load,
    destroy() {
      destroyed = true;
      sharer.stop();
      root.removeEventListener("click", onClick);
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", onPageHide);
      if (refreshTimer !== null) clearInterval(refreshTimer);
      if (liveTimer !== null) clearInterval(liveTimer);
    },
  };
}
