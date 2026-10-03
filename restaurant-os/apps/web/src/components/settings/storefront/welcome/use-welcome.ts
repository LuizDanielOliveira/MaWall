import { useStorefrontEngine } from "../engine-context";
import { couponSignal } from "../signals";
import { useNow } from "../status-text";
import { welcomeCandidates, welcomeCouponOf } from "./welcome-rules";

/*
 * As leituras que as quatro abas do presente usam, tiradas do motor numa
 * chamada so. Tudo do que esta GRAVADO (`data`), nunca do rascunho: a regra
 * que vale para o cliente e a da configuracao salva.
 */
export function useWelcomeInputs() {
  const engine = useStorefrontEngine();
  const now = useNow();
  const coupons = engine.coupons.data;
  const coupon = welcomeCouponOf(coupons);
  const signal = couponSignal(engine.publishedState, coupons);
  const data = engine.data;
  return {
    engine,
    now,
    coupon,
    candidates: welcomeCandidates(coupons),
    signal,
    platform: signal.platform,
    requireAccount: data.requireCustomerAccountBeforePayment === true,
    accountsExist: data.customerLoginEnabled === true,
    acceptsPickup: data.acceptsPickup,
    acceptsDelivery: data.acceptsDelivery,
    // Contrato c3: so `true` vale. API anterior (ausente) ou janela sem
    // observacao = a tela nao promete nada sobre "mesma internet".
    clientIpTrusted: data.clientIpTrusted === true,
    avgTicketCents30d: data.avgTicketCents30d,
    accent: engine.accentColor,
    loading: engine.coupons.isLoading,
    failed: engine.coupons.isError,
  };
}
