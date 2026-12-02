/**
 * O COORDENADOR UNICO DA VOLTA AO APP (`LifecycleApi`).
 *
 * `visibilitychange` (visivel), `pageshow` (volta do bfcache) e `online` viram
 * UMA "volta": eventos colados (o iPhone manda dois ou tres ao destravar)
 * dentro de 1,5 s contam uma vez. Em cada volta, nesta ordem:
 *   1. se o relogio do aparelho sabe que o acesso venceu, renova a sessao;
 *   2. chama cada ouvinte de `onResume` (a camada de dados pede as leituras
 *      ativas uma vez);
 *   3. confere `/version.json`; com versao nova e nenhuma folha segurando
 *      (`holdReload`), recarrega. Com folha aberta, a recarga espera a proxima
 *      volta: nunca tira a tela de quem esta no meio de uma acao.
 * Em segundo plano o coordenador nao faz rede nenhuma.
 */
import type { LifecycleApi } from "../contract";
import { accessLikelyExpired, session } from "./session";

const COALESCE_MS = 1_500;

const resumeListeners = new Set<() => void>();
const holds = new Map<number, string>();
let nextHold = 1;
let installed = false;
let lastResumeAt = 0;
let scheduled = false;
let wasHidden = false;
let checkingVersion = false;

function readMeta(name: string): string | null {
  const content = document
    .querySelector(`meta[name="${name}"]`)
    ?.getAttribute("content");
  return content ? content : null;
}

/**
 * Versao nova publicada? Compara o carimbo do documento aberto
 * (`app-built-at`, escrito pelo build) com o `/version.json`
 * servido agora. Sem carimbo (desenvolvimento) nao ha o que conferir.
 */
async function newVersionPublished(): Promise<boolean> {
  const builtAt = readMeta("app-built-at");
  if (!builtAt) return false;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch("/version.json", {
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const stamp = (await response.json()) as { builtAt?: unknown };
    // `builtAt` muda a cada build publicado (mesmo commit com outra config).
    return typeof stamp.builtAt === "string" && stamp.builtAt !== builtAt;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

async function runResume(): Promise<void> {
  if (accessLikelyExpired()) {
    try {
      await session.refresh();
    } catch {
      // Sem rede, prazo, 403 ou 5xx: a sessao segue, os ouvintes rodam e a
      // camada de dados mostra "sem conexao" com a copia do aparelho.
    }
  }
  for (const listener of [...resumeListeners]) {
    try {
      listener();
    } catch {
      /* Um ouvinte quebrado nao impede os outros. */
    }
  }
  if (checkingVersion) return;
  checkingVersion = true;
  try {
    if ((await newVersionPublished()) && holds.size === 0 && document.visibilityState === "visible") {
      window.location.reload();
    }
  } finally {
    checkingVersion = false;
  }
}

function requestResume(): void {
  if (document.visibilityState !== "visible" || scheduled) return;
  if (Date.now() - lastResumeAt < COALESCE_MS) return;
  scheduled = true;
  // Um tique para juntar `visibilitychange` + `pageshow` + `online` colados.
  window.setTimeout(() => {
    scheduled = false;
    if (document.visibilityState !== "visible") return;
    lastResumeAt = Date.now();
    void runResume();
  }, 50);
}

function install(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      wasHidden = true;
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      requestResume();
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) requestResume();
  });
  window.addEventListener("online", requestResume);
}

/** Liga os ouvintes globais. A entrada chama antes do primeiro render. */
export function startLifecycle(): void {
  install();
}

export const lifecycle: LifecycleApi = {
  onResume(listener) {
    install();
    resumeListeners.add(listener);
    return () => {
      resumeListeners.delete(listener);
    };
  },

  holdReload(reason) {
    install();
    const id = nextHold;
    nextHold += 1;
    holds.set(id, reason);
    return () => {
      holds.delete(id);
    };
  },
};
