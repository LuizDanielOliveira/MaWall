import { useStorefrontEngine } from "./engine-context";
import type { SignalInputs } from "./signals";
import { useNow } from "./status-text";

/**
 * As leituras que todo sinal usa, tiradas do motor. A situacao da loja vem do
 * que esta GRAVADO (`data`), nunca do rascunho: "No ar" com o interruptor
 * ainda salvando seria uma promessa.
 */
export function useSignalInputs(): SignalInputs {
  const engine = useStorefrontEngine();
  const now = useNow();
  return {
    data: engine.data,
    hours: engine.hours.data,
    published: engine.publishedState,
    coupons: engine.coupons.data,
    catalogCount:
      engine.canViewCatalog && engine.catalog.data
        ? engine.catalog.data.length
        : undefined,
    paymentStates: engine.paymentStates,
    now,
  };
}
