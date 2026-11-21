/**
 * As leituras da aba Relatorios, cada uma independente: uma que falha nao
 * derruba as outras, e cada bloco desenha o proprio estado.
 *
 * Renovacao (o mesmo desenho de `tabs/today/use-today-data.ts`):
 *  - chaves com o prefixo `report`, que o tempo real invalida em conta,
 *    pagamento, caixa e estoque;
 *  - pedido NOVO nao invalida `report`: todo periodo termina HOJE, entao as
 *    leituras se renovam a cada minuto com o app na frente;
 *  - voltar para o app (`visibilitychange`) renova tudo na hora;
 *  - trocar o periodo ou a marca mantem o dado anterior na tela ate o novo
 *    chegar (`keepPreviousData`): nada some, nada pula.
 *
 * O PERIODO ESCOLHIDO sobrevive a troca de aba (a aba desmonta) e a recarga:
 * fica no modulo (vivo enquanto o app estiver aberto) e no `sessionStorage`.
 */
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  normalizePeriod,
  periodRange,
  type OwnerReportPeriod,
} from "../../../lib/owner-reports-model";
import { paceApi, paceKeys } from "../../api/pace-api";
import { reportsApi, reportsKeys } from "../../api/reports-api";
import { ownerApi, ownerKeys } from "../../owner-api";
import { useBranchDay } from "../../use-branch-day";
import { useOwner } from "../../use-owner";

const REFRESH_MS = 60_000;
const STORAGE_KEY = "ros.dono.relatorios.periodo";

let remembered: OwnerReportPeriod | null = null;

function readPeriod(): OwnerReportPeriod {
  if (remembered) return remembered;
  try {
    remembered = normalizePeriod(window.sessionStorage.getItem(STORAGE_KEY));
  } catch {
    remembered = normalizePeriod(null);
  }
  return remembered;
}

/** O periodo da aba, lembrado entre as trocas de aba. */
export function useReportPeriod() {
  const [period, setPeriod] = useState<OwnerReportPeriod>(readPeriod);
  const choose = useCallback((next: OwnerReportPeriod) => {
    remembered = next;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Sem armazenamento (aba privada): vale so enquanto o app estiver aberto.
    }
    setPeriod(next);
  }, []);
  return [period, choose] as const;
}

/** Status HTTP de um erro do `apiFetch` (0 quando nao for HTTP). */
export const statusOf = (error: unknown) =>
  error && typeof error === "object" && "status" in error && typeof error.status === "number"
    ? error.status
    : 0;

export function useReportsData(period: OwnerReportPeriod) {
  const { access, lens } = useOwner();
  const day = useBranchDay();
  const brandId = lens.brandId;
  const range = periodRange(day, period) ?? { from: day, to: day };
  const queryClient = useQueryClient();
  const enabled = access.can.sales;
  const live = {
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
    staleTime: 30_000,
  } as const;

  const pace = useQuery({
    queryKey: paceKeys.salesPace(period, brandId),
    queryFn: ({ signal }) => paceApi.salesPace(period, brandId, { signal }),
    enabled,
    ...live,
    // 404 = servidor anterior a rota: nao adianta repetir.
    retry: (failures, error) => statusOf(error) !== 404 && failures < 1,
  });

  const channels = useQuery({
    queryKey: reportsKeys.channels(range, brandId),
    queryFn: ({ signal }) => reportsApi.channels(range, brandId, { signal }),
    enabled,
    ...live,
  });

  const products = useQuery({
    queryKey: reportsKeys.products(range, brandId),
    queryFn: ({ signal }) => reportsApi.products(range, brandId, { signal }),
    enabled,
    ...live,
  });

  // A foto mora no cadastro: a MESMA lista leve da aba Hoje (sem parametro).
  const catalog = useQuery({
    queryKey: ownerKeys.products(),
    queryFn: ({ signal }) => ownerApi.products({ signal }),
    enabled: enabled && access.can.menu,
    staleTime: 5 * 60_000,
  });

  const payments = useQuery({
    queryKey: reportsKeys.payments(range),
    queryFn: ({ signal }) => reportsApi.payments(range, { signal }),
    enabled,
    ...live,
  });

  const production = useQuery({
    queryKey: reportsKeys.production(range),
    queryFn: ({ signal }) => reportsApi.production(range, { signal }),
    enabled,
    ...live,
  });

  const keys = JSON.stringify([
    paceKeys.salesPace(period, brandId),
    reportsKeys.channels(range, brandId),
    reportsKeys.products(range, brandId),
    reportsKeys.payments(range),
    reportsKeys.production(range),
  ]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      for (const queryKey of JSON.parse(keys) as unknown[][]) {
        void queryClient.invalidateQueries({ queryKey, exact: true });
      }
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [keys, queryClient]);

  return { range, pace, channels, products, catalog, payments, production };
}

export type ReportsData = ReturnType<typeof useReportsData>;
