import { useQuery } from "@tanstack/react-query";
import { api, type OperationalFlags } from "./api";

const DEFAULTS: OperationalFlags = {
  allowCourtesy: true,
  requireCourtesyReason: true,
  allowDiscounts: true,
  requireDiscountReason: true,
  allowPartialPayments: true,
  allowOverpayment: false,
  requireOpenCashRegisterForPayments: false,
  blockBillRequestWithPendingProduction: true,
  allowNewOrdersAfterBillRequested: false,
  allowNegativeStock: true,
};

/**
 * Flags operacionais da filial para gating de UX (esconder cortesia/desconto
 * quando desativados). Cacheado e disponível a qualquer usuário autenticado.
 * Enquanto carrega, usa defaults permissivos (o backend é a fonte de verdade).
 */
export function useOperationalFlags(token: string | null): OperationalFlags {
  const query = useQuery({
    queryKey: ["operational-flags"],
    queryFn: () => api.operationalFlags(token as string),
    enabled: Boolean(token),
    staleTime: 60_000,
  });
  return query.data ?? DEFAULTS;
}
