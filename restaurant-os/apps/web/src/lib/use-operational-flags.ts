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
 * quando desativados). Cacheado e disponivel a qualquer usuario autenticado.
 * Enquanto carrega, usa os defaults acima (o backend e a fonte de verdade).
 *
 * O RESULTADO E MESCLADO, e nao substituido. `query.data ?? DEFAULTS` so cobria
 * "ainda nao chegou"; um corpo PARCIAL — versao antiga do servidor, campo novo
 * que ainda nao viajou, duble de teste devolvendo `{}` — passava pelo `??` e
 * cada flag ausente virava `undefined`. Toda leitura no app e booleana, entao
 * a flag ausente lia como FALSA, o oposto do default conservador que estes
 * consumidores acreditam ter: `blockBillRequestWithPendingProduction` ausente
 * apaga da tela a regra de producao pendente e reabre um botao que o servidor
 * recusa com 400. Uma guarda de dinheiro nao pode desligar por omissao.
 */
export function useOperationalFlags(token: string | null): OperationalFlags {
  const query = useQuery({
    queryKey: ["operational-flags"],
    queryFn: () => api.operationalFlags(token as string),
    enabled: Boolean(token),
    staleTime: 60_000,
  });
  return mergeOperationalFlags(query.data);
}

/** Preenche com o default TODA flag que o servidor nao afirmou. */
export function mergeOperationalFlags(
  data: Partial<OperationalFlags> | null | undefined,
): OperationalFlags {
  if (!data) return DEFAULTS;
  const merged = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof OperationalFlags)[]) {
    if (typeof data[key] === "boolean") merged[key] = data[key];
  }
  return merged;
}
