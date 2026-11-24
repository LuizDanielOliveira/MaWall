/**
 * AS DUAS LEITURAS QUE SAEM ANTES DO REACT (`EarlyReads`).
 *
 * `startEarlyReads()` roda no primeiro modulo da entrada (`boot/start.ts`),
 * antes de o React ser avaliado: `GET /owner/bootstrap` e `GET /owner/home`
 * saem EM PARALELO. Se o relogio do aparelho ja sabe que o acesso venceu, o
 * refresh vai primeiro (uma ida a menos que esperar o 401). Um 401 de qualquer
 * das duas faz UM refresh compartilhado e repete; refresh com 401 encerra a
 * sessao (`session.onLost`). Rede ou prazo apenas rejeitam a promessa: o
 * instantaneo do aparelho continua valendo e ninguem vai para o login.
 *
 * A camada de dados consome as promessas uma vez (`early.bootstrap()`,
 * `early.home()`); cada chamada devolve a MESMA promessa.
 */
import type { EarlyReads, OwnerBootstrap, OwnerHome } from "../contract";
import { BootHttpError, bootFetch, readJson } from "./net";
import { accessLikelyExpired, session } from "./session";

let bootstrapRead: Promise<OwnerBootstrap> | null = null;
let homeRead: Promise<OwnerHome> | null = null;

async function readWithRefresh<T>(path: string, ready: Promise<unknown>): Promise<T> {
  await ready;
  try {
    return await readJson<T>(await bootFetch(path));
  } catch (error) {
    if (!(error instanceof BootHttpError) || error.kind !== "unauthorized") throw error;
    // Rede no refresh rejeita aqui mesmo, como `network`: nunca vira login.
    if (!(await session.refresh())) throw error;
    return readJson<T>(await bootFetch(path));
  }
}

/** Promessa observada: quem nunca consumir nao gera "unhandled rejection". */
function quiet<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

/** Dispara as leituras uma vez. `brandId` omitido = visao de todas as lojas. */
export function startEarlyReads(): void {
  if (bootstrapRead || homeRead) return;
  // Refresh antecipado so quando o aparelho SABE que venceu. Se o refresh
  // falhar por rede, as leituras tentam mesmo assim: o cookie pode valer.
  const ready = accessLikelyExpired()
    ? session.refresh().catch(() => true)
    : Promise.resolve(true);
  bootstrapRead = quiet(readWithRefresh<OwnerBootstrap>("/owner/bootstrap", ready));
  homeRead = quiet(readWithRefresh<OwnerHome>("/owner/home", ready));
}

export const early: EarlyReads = {
  bootstrap: () => bootstrapRead,
  home: () => homeRead,
};
