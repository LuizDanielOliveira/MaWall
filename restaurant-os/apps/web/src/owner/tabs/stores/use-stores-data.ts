/**
 * A leitura da aba Lojas e o "Atualizando" depois de escrever.
 *
 * Renovacao (o servidor aceita 60 leituras por minuto):
 *  - ao abrir a aba (a consulta monta com ela);
 *  - a cada 60 s com a aba aberta e o app na frente (o React Query pausa o
 *    intervalo em segundo plano);
 *  - ao voltar para o app (`visibilitychange`);
 *  - logo depois de cada escrita e, enquanto um canal ainda nao mostra o que
 *    a escrita pediu (cache curto do parceiro), mais 4 releituras espacadas
 *    ate o prazo de `OWNER_UPDATING_MS`. Nunca mais que isso.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEffectiveFeatureFlags } from "../../../app/use-effective-feature-flags";
import {
  applyExpectations,
  buildStores,
  errorKind,
  storesPermissions,
  type OwnerStoreExpectation,
} from "../../../lib/owner-stores-model";
import { storesApi, storesKeys } from "../../api/stores-api";
import { ownerKeys } from "../../owner-api";
import { useOwner } from "../../use-owner";

const REFRESH_MS = 60_000;
/** As releituras depois de escrever, contadas da anterior. */
const FOLLOW_UP_MS = [5_000, 8_000, 12_000, 18_000];

export function useStoresData() {
  const { access, lens, user } = useOwner();
  const flags = useEffectiveFeatureFlags();
  const queryClient = useQueryClient();
  const brandId = lens.brandId;
  const key = storesKeys.overview(brandId);

  const overview = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => storesApi.overview(brandId, { signal }),
    enabled: access.can.stores,
    // SEM `keepPreviousData`: trocar a lente muda a chave, e a leitura da marca
    // anterior (o servidor filtra as conexoes pela marca pedida) nunca pode
    // aparecer como atual nem dar origem a uma escrita. Ate a leitura nova
    // chegar a aba mostra os cartoes de carregando; se ela falhar, o erro com
    // "Tentar de novo".
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: false,
    staleTime: 20_000,
    // 429 nao se repete sozinho: so na proxima volta do relogio.
    retry: (count, error) => count < 1 && errorKind(error) !== "rateLimit",
  });

  const [expectations, setExpectations] = useState<OwnerStoreExpectation[]>([]);
  const [clock, setClock] = useState(() => Date.now());
  const nowMs = Math.max(clock, overview.dataUpdatedAt || 0);

  const permissions = useMemo(
    () => storesPermissions(access.can, flags.releaseCapabilities.IFOOD_MANAGEMENT_ENABLED === true),
    [access.can, flags.releaseCapabilities.IFOOD_MANAGEMENT_ENABLED],
  );

  const built = useMemo(
    () =>
      overview.data
        ? buildStores({ overview: overview.data, brands: lens.brands, lensBrandId: brandId, nowMs })
        : null,
    [brandId, lens.brands, nowMs, overview.data],
  );
  const applied = useMemo(
    () => (built ? applyExpectations(built.stores, expectations, nowMs) : null),
    [built, expectations, nowMs],
  );
  const pendingCount = applied?.pending.length ?? 0;

  const refresh = useCallback(() => {
    setClock(Date.now());
    void queryClient.invalidateQueries({ queryKey: key, exact: true });
  }, [key, queryClient]);

  // Voltar para o app rele na hora.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  // Depois de escrever: releituras espacadas enquanto algum canal nao bateu.
  const followUps = useRef(0);
  useEffect(() => {
    if (pendingCount === 0) {
      followUps.current = 0;
      return;
    }
    const delay = FOLLOW_UP_MS[followUps.current];
    if (delay === undefined) {
      // Acabaram as releituras: o relogio anda ate o prazo e a tela mostra a verdade.
      const timer = window.setTimeout(() => setClock(Date.now()), 5_000);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      followUps.current += 1;
      refresh();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [pendingCount, overview.dataUpdatedAt, clock, refresh]);

  /** Chamado depois de uma escrita que deu certo (inteira ou em parte). */
  const afterWrite = useCallback(
    (next: OwnerStoreExpectation[]) => {
      followUps.current = 0;
      setExpectations(next);
      refresh();
      // Servidor antigo: a pausa da marca sem conexao mora na lista de marcas
      // (`publicPausedUntil`). No novo ela vem no proprio `overview`.
      void queryClient.invalidateQueries({ queryKey: ownerKeys.brands(user.branchId), exact: true });
    },
    [queryClient, refresh, user.branchId],
  );

  return {
    overview,
    /** Servidor novo (`overview.brands`): cartao com capa e cor da marca. */
    rich: Array.isArray(overview.data?.brands),
    stores: applied?.stores ?? null,
    branchPausedUntil: built?.branchPausedUntil ?? null,
    permissions,
    nowMs,
    refresh,
    afterWrite,
  };
}

export type StoresData = ReturnType<typeof useStoresData>;
