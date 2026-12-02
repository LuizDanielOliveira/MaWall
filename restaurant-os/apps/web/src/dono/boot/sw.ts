/**
 * O SERVICE WORKER VISTO PELO APP DO DONO.
 *
 * 1. REGISTRO ADIADO. O worker e o mesmo do painel e do garcom (escopo `/`),
 *    e a pre-carga dele baixa o grafo inteiro do painel (medido em 23/11/2026:
 *    694 arquivos, ~2,9 MB gzip). No painel o `registerSW.js` registra no
 *    `load`; aqui o documento NAO carrega o `registerSW.js`
 *    (`build-owner-document.mjs` o tira), e o registro espera a primeira
 *    leitura da tela inicial assentar e o aparelho ficar ocioso. A pre-carga
 *    nunca disputa banda com a partida.
 * 2. TOQUE NA NOTIFICACAO. Com o app aberto, `push-sw.js` manda
 *    `{ type: "dono:abrir", url }` em vez de recarregar a janela. Aqui isso
 *    vira navegacao interna: `pushState` + `popstate`, que a casca do app ja
 *    escuta para abrir abas e folhas pela query string.
 */
import { early } from "./early";

const OWNER_PATH = "/dono";

function whenIdle(run: () => void): void {
  const idle = (window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  }).requestIdleCallback;
  if (idle) idle(run, { timeout: 4_000 });
  else window.setTimeout(run, 1_500);
}

/** Registra o worker depois da partida (so no build de producao). */
export function registerWorkerAfterBoot(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const register = () =>
    whenIdle(() => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    });
  const settled = early.home() ?? Promise.resolve();
  const afterLoad = new Promise<void>((resolve) => {
    if (document.readyState === "complete") resolve();
    else window.addEventListener("load", () => resolve(), { once: true });
  });
  // Assenta com sucesso OU falha; teto de 10 s para nunca ficar sem worker.
  const ceiling = new Promise<void>((resolve) => window.setTimeout(resolve, 10_000));
  void Promise.race([
    Promise.all([settled.catch(() => undefined), afterLoad]),
    ceiling,
  ]).then(register);
}

/** Navegacao interna pedida pelo toque numa notificacao. */
export function listenWorkerNavigation(): void {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as { type?: unknown; url?: unknown } | null;
    if (!data || data.type !== "dono:abrir" || typeof data.url !== "string") return;
    let target: URL;
    try {
      target = new URL(data.url, window.location.origin);
    } catch {
      return;
    }
    // So caminhos do proprio app: o destino nunca sai de `/dono`.
    if (target.origin !== window.location.origin || target.pathname !== OWNER_PATH) return;
    window.history.pushState(null, "", `${target.pathname}${target.search}`);
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });
}
