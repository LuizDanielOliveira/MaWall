/**
 * As leituras da aba Hoje, cada uma so com a permissao dela.
 *
 * Renovacao:
 *  - Tempo real: as chaves usam os prefixos que o socket invalida (`report`
 *    em conta/pagamento/estoque, `orders` em todo evento de pedido,
 *    `operational-alerts`, `products`).
 *  - Pedido NOVO nao invalida `report` no roteador do painel (so conta e
 *    pagamento): por isso as duas leituras de venda tambem se renovam a cada
 *    minuto enquanto o app esta na frente (o React Query pausa em segundo plano).
 *  - Voltar para o app (`visibilitychange`) renova tudo na hora.
 *  - Trocar a marca ou o dia mantem o numero anterior na tela ate o novo
 *    chegar (`keepPreviousData`): o odometro rola de um para o outro.
 */
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { ownerApi, ownerKeys } from "../../owner-api";
import { alertsApi, alertsKeys } from "../../sheets/alerts/alerts-api";
import { useBranchDay } from "../../use-branch-day";
import { useOwner } from "../../use-owner";

const SALES_REFRESH_MS = 60_000;

export function useTodayData() {
  const { access, lens } = useOwner();
  const day = useBranchDay();
  const brandId = lens.brandId;
  const queryClient = useQueryClient();

  const channels = useQuery({
    queryKey: ownerKeys.channels(day, brandId),
    queryFn: ({ signal }) => ownerApi.channels(day, brandId, { signal }),
    enabled: access.can.sales,
    placeholderData: keepPreviousData,
    refetchInterval: SALES_REFRESH_MS,
    staleTime: 30_000,
  });

  const productSales = useQuery({
    queryKey: ownerKeys.productSales(day, brandId),
    queryFn: ({ signal }) => ownerApi.productSales(day, brandId, { signal }),
    enabled: access.can.sales,
    placeholderData: keepPreviousData,
    refetchInterval: SALES_REFRESH_MS,
    staleTime: 30_000,
  });

  // A foto mora no cadastro do produto (`imageUrl`); so quem ve o cardapio le.
  const products = useQuery({
    queryKey: ownerKeys.products(),
    queryFn: ({ signal }) => ownerApi.products({ signal }),
    enabled: access.can.sales && access.can.menu,
    staleTime: 5 * 60_000,
  });

  const summary = useQuery({
    queryKey: ownerKeys.ordersSummary(brandId),
    queryFn: ({ signal }) => ownerApi.ordersSummary(brandId, { signal }),
    enabled: access.can.liveOrders,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  // A MESMA leitura do sino e da folha de avisos (ativos = abertos e
  // assumidos): uma lista so no cache, e os tres numeros batem.
  const alerts = useQuery({
    queryKey: alertsKeys.active(),
    queryFn: ({ signal }) => alertsApi.active({ signal }),
    enabled: access.can.alerts,
    staleTime: 15_000,
  });

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      for (const queryKey of [
        ownerKeys.channels(day, brandId),
        ownerKeys.productSales(day, brandId),
        ownerKeys.ordersSummary(brandId),
        alertsKeys.active(),
      ]) {
        void queryClient.invalidateQueries({ queryKey, exact: true });
      }
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [brandId, day, queryClient]);

  return { day, channels, productSales, products, summary, alerts };
}

export type TodayData = ReturnType<typeof useTodayData>;
