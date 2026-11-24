/**
 * LEITURAS DO APP DO DONO.
 *
 * - `useBootstrap` (10 min), `useHome(brandId?)` (15 s), `useStores` (30 s).
 * - A primeira leitura de bootstrap e home e a que a partida ja disparou
 *   (`early`): a camada de dados nunca faz a mesma chamada duas vezes. Se o
 *   React montar com a copia do aparelho ainda fresca (sem leitura nova), a
 *   resposta cedo entra no cache quando chegar (`primeFromEarly`).
 * - `If-None-Match` em toda leitura; 304 mantem o dado que ja esta no cache.
 * - Home a cada 20 s, so com o app na frente (`refetchIntervalInBackground`
 *   falso: em segundo plano, zero rede). A volta ao app e do coordenador
 *   (`useResumeRefresh`): as leituras ativas UMA vez.
 */
import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { early } from "../boot/early";
import { lifecycle } from "../boot/lifecycle";
import { etags } from "./cache";
import { noteServerTime } from "./clock";
import { DonoHttpError, fromBootError, getJson } from "./http";
import type { OwnerBootstrap, OwnerHome, OwnerStores } from "./types";

export const STALE = { bootstrap: 10 * 60_000, home: 15_000, stores: 30_000 } as const;
export const HOME_POLL_MS = 20_000;

export const donoKeys = {
  all: ["dono"] as const,
  bootstrap: ["dono", "bootstrap"] as const,
  home: (brandId?: string | null) => ["dono", "home", brandId ?? "all"] as const,
  homeAll: ["dono", "home"] as const,
  stores: ["dono", "stores"] as const,
};

const homePath = (brandId?: string | null) =>
  brandId ? `/owner/home?brandId=${encodeURIComponent(brandId)}` : "/owner/home";

/**
 * Leitura com ETag. 304 devolve o que o cache ja tem; se o cache nao tem
 * (copia apagada com a ETag ainda guardada), pede de novo sem a ETag.
 */
async function readWithEtag<T>(client: QueryClient, key: QueryKey, path: string, signal?: AbortSignal): Promise<T> {
  const known = client.getQueryData<T>(key);
  const first = await getJson<T>(path, { etag: known === undefined ? null : etags.get(path), signal });
  if (first.notModified) {
    if (known !== undefined) return known;
    const again = await getJson<T>(path, { signal });
    if (again.notModified) throw new DonoHttpError("server", 304);
    if (again.etag) etags.set(path, again.etag);
    return again.data;
  }
  if (first.etag) etags.set(path, first.etag);
  else etags.delete(path);
  return first.data;
}

/* ------------------------------------------------ leituras cedo (early) */

let earlyBootstrapTaken = false;
let earlyHomeTaken = false;

function takeEarlyBootstrap(): Promise<OwnerBootstrap> | null {
  if (earlyBootstrapTaken) return null;
  earlyBootstrapTaken = true;
  return early.bootstrap();
}

function takeEarlyHome(): Promise<OwnerHome> | null {
  if (earlyHomeTaken) return null;
  earlyHomeTaken = true;
  return early.home();
}

function acceptBootstrap(data: OwnerBootstrap): OwnerBootstrap {
  if (data && typeof data.serverTime === "string") noteServerTime(data.serverTime);
  return data;
}

/**
 * Chamado uma vez na criacao da casca: se nenhuma leitura consumir as
 * promessas cedo (copia ainda fresca), o resultado delas entra no cache
 * mesmo assim. Erro aqui e silencioso: a tela segue com a copia.
 */
export function primeFromEarly(client: QueryClient): void {
  // So OLHA as promessas: se uma leitura as consumir antes de resolverem, ela
  // e quem grava; senao, a resposta entra aqui (e conta como consumida).
  early.bootstrap()?.then(
    (data) => {
      if (earlyBootstrapTaken) return;
      earlyBootstrapTaken = true;
      client.setQueryData(donoKeys.bootstrap, acceptBootstrap(data));
    },
    () => undefined,
  );
  early.home()?.then(
    (data) => {
      if (earlyHomeTaken) return;
      earlyHomeTaken = true;
      client.setQueryData(donoKeys.home(null), data);
    },
    () => undefined,
  );
}

/* ------------------------------------------------------------- leituras */

export function useBootstrap() {
  const client = useQueryClient();
  return useQuery({
    queryKey: donoKeys.bootstrap,
    staleTime: STALE.bootstrap,
    queryFn: async ({ signal }) => {
      const pending = takeEarlyBootstrap();
      if (pending) {
        try {
          return acceptBootstrap(await pending);
        } catch (error) {
          throw fromBootError(error);
        }
      }
      return acceptBootstrap(await readWithEtag<OwnerBootstrap>(client, donoKeys.bootstrap, "/owner/bootstrap", signal));
    },
  });
}

/** As opcoes da leitura da home (as mesmas para quem le tudo e para o sino). */
function homeOptions(client: QueryClient, brandId?: string | null) {
  const key = donoKeys.home(brandId);
  return {
    queryKey: key,
    staleTime: STALE.home,
    refetchInterval: HOME_POLL_MS,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<OwnerHome> => {
      if (!brandId) {
        const pending = takeEarlyHome();
        if (pending) {
          try {
            return await pending;
          } catch (error) {
            throw fromBootError(error);
          }
        }
      }
      return readWithEtag<OwnerHome>(client, key, homePath(brandId), signal);
    },
  };
}

export function useHome(brandId?: string | null, enabled = true) {
  const client = useQueryClient();
  return useQuery({ ...homeOptions(client, brandId), enabled });
}

const selectNeedOpen = (home: OwnerHome) => home.need?.open ?? 0;

/**
 * So a contagem do sino: o mesmo cache e a mesma leitura da home, mas quem
 * usa so renderiza quando o NUMERO muda (o topo nao redesenha a cada 20 s).
 */
export function useNeedCount(enabled = true): number {
  const client = useQueryClient();
  const query = useQuery({ ...homeOptions(client, null), enabled, select: selectNeedOpen });
  return query.data ?? 0;
}

export function useStores(enabled = true) {
  const client = useQueryClient();
  return useQuery({
    queryKey: donoKeys.stores,
    staleTime: STALE.stores,
    enabled,
    queryFn: ({ signal }) => readWithEtag<OwnerStores>(client, donoKeys.stores, "/owner/stores", signal),
  });
}

/** A volta ao app: as leituras ATIVAS do dono, uma vez. */
export function useResumeRefresh(): void {
  const client = useQueryClient();
  useEffect(
    () =>
      lifecycle.onResume(() => {
        void client.refetchQueries({ queryKey: donoKeys.all, type: "active" });
      }),
    [client],
  );
}
