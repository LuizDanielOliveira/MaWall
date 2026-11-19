import { useQuery } from "@tanstack/react-query";
import { api } from "../../../lib/api";
import { currentBranchDateKey } from "../../../ui/formatters";
import { topSoldRange } from "../model/hoje";

/*
 * MAIS VENDIDOS NO SALAO: o relatorio de produtos dos ultimos 30 dias (so
 * conta venda com sessao de mesa). So com `report.view` (`canViewReports` da
 * lente); sem a permissao a consulta nem sai e o cartao some. Com a lente
 * numa loja, o servidor recorta por ela (`brandId`; `none` = principal).
 * Comentario sem acento (catraca de i18n).
 */
export function useTopSold(token: string | null, canViewReports: boolean, brandId: string | null) {
  return useQuery({
    queryKey: ["reports", "products", "cardapio-hoje", brandId ?? "all"],
    queryFn: () => api.reportProducts(token as string, { ...topSoldRange(new Date(), currentBranchDateKey), ...(brandId ? { brandId } : {}) }),
    enabled: Boolean(token && canViewReports),
    staleTime: 5 * 60_000,
  });
}
