import { useTranslation } from "react-i18next";
import type {
  StorefrontPaymentMethod,
  StorefrontPaymentState,
} from "../../lib/storefront-payment-status";

/**
 * O selo do estado PUBLICADO de uma forma de pagamento, com o motivo quando
 * ela esta ligada aqui e ainda nao aparece na loja. O juizo e de
 * `storefrontPaymentState`; este componente so pinta, para o redesenho da aba
 * reaproveitar sem levar o painel junto.
 */
export function StorefrontPaymentStatus({
  method,
  state,
}: {
  method: StorefrontPaymentMethod;
  state: StorefrontPaymentState;
}) {
  const { t } = useTranslation();
  return (
    <span className="sfp__pub-wrap" data-payment-method={method}>
      <span className="sfp__pub" data-state={state}>
        {t(`settings.storefront.payment.status.${state}`)}
      </span>
      {state === "pending" ? (
        <span className="sfp__pub-why">
          {t(`settings.storefront.payment.pending.${method}`)}
        </span>
      ) : null}
    </span>
  );
}
