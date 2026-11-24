/**
 * SESSAO DO APP DO DONO (`SessionApi`).
 *
 * O acesso vive em cookie httpOnly; o app so guarda QUANDO ele vence
 * (`accessExpiresAt`, relogio do aparelho), para pedir o refresh antes de
 * gastar uma leitura com 401. O `POST /auth/refresh` responde `{ user,
 * csrfToken }` sem a validade, entao a validade e estimada pelo lado seguro:
 * o acesso da casa dura 15 min (`JWT_ACCESS_EXPIRES_IN`), e o app conta 14.
 *
 * REGRA DE OURO: so um 401 do proprio refresh prova que a sessao acabou.
 * Rede, prazo, 403 de CSRF e 5xx rejeitam a promessa com `BootHttpError`
 * (`network`/`timeout`/...), nunca resolvem `false`, nunca avisam `onLost` e
 * nunca apagam o que esta guardado.
 */
import type { SessionApi } from "../contract";
import {
  BootHttpError,
  bootFetch,
  csrfHeader,
  forgetCsrfToken,
  readJson,
  rememberCsrfToken,
} from "./net";

const ACCESS_KEY = "dono:access-expires-at";
/** 14 min: um minuto antes dos 15 do servidor. */
export const ACCESS_TTL_MS = 14 * 60_000;
/** Folga para o relogio e a viagem da requisicao. */
const EXPIRY_SKEW_MS = 20_000;

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Sem armazenamento: o app so deixa de antecipar o refresh. */
  }
}

/** Instante (ms) em que o acesso vence pelo relogio do aparelho; `null` = nao sabido. */
export function readAccessExpiresAt(): number | null {
  const raw = Number(readStored(ACCESS_KEY));
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

/** Guardado a cada login e refresh bem-sucedidos. */
export function rememberAccessIssuedNow(now = Date.now()): void {
  writeStored(ACCESS_KEY, String(now + ACCESS_TTL_MS));
}

/** `true` so quando o relogio local SABE que o acesso venceu. */
export function accessLikelyExpired(now = Date.now()): boolean {
  const expiresAt = readAccessExpiresAt();
  return expiresAt !== null && now >= expiresAt - EXPIRY_SKEW_MS;
}

/**
 * Tudo que o app do dono guardou no aparelho: chaves `dono:*` e `dono/*`
 * (instantaneo da camada de dados, regiao, validade do acesso). A conta
 * lembrada da tela de entrada e so o e-mail e fica.
 */
export function clearDonoStorage(): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && /^dono[:/]/.test(key)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    /* Armazenamento bloqueado: nada foi guardado. */
  }
  forgetCsrfToken();
}

const lostListeners = new Set<() => void>();
let lost = false;
let inflight: Promise<boolean> | null = null;

function announceLost(): void {
  if (lost) return;
  lost = true;
  for (const listener of [...lostListeners]) {
    try {
      listener();
    } catch {
      /* Um ouvinte quebrado nao impede os outros. */
    }
  }
}

/** A sessao ja foi dada como encerrada nesta abertura do app. */
export function sessionLost(): boolean {
  return lost;
}

async function runRefresh(): Promise<boolean> {
  try {
    const response = await bootFetch("/auth/refresh", {
      method: "POST",
      headers: csrfHeader(),
    });
    const body = await readJson<{ csrfToken?: unknown }>(response).catch(() => null);
    rememberCsrfToken(body?.csrfToken);
    rememberAccessIssuedNow();
    lost = false;
    return true;
  } catch (error) {
    if (error instanceof BootHttpError && error.kind === "unauthorized") {
      announceLost();
      return false;
    }
    throw error;
  }
}

export const session: SessionApi = {
  refresh() {
    // Depois de um 401 do refresh, so um novo login (que recarrega a
    // entrada) devolve a sessao: repetir o POST so gastaria o limite.
    if (lost) return Promise.resolve(false);
    if (!inflight) {
      inflight = runRefresh().finally(() => {
        inflight = null;
      });
    }
    return inflight;
  },

  async signOut() {
    try {
      await bootFetch("/auth/logout", { method: "POST", headers: csrfHeader() }, 5_000);
    } catch {
      /*
       * Sair funciona mesmo sem rede: o aparelho esquece tudo agora, e o
       * refresh que sobrou no servidor vence sozinho.
       */
    }
    clearDonoStorage();
    announceLost();
  },

  onLost(listener) {
    lostListeners.add(listener);
    return () => {
      lostListeners.delete(listener);
    };
  },
};
