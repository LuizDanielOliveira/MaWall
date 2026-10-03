import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, Hourglass, Info, Wallet, X } from "lucide-react";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import { HOME_PAYMENT_ORDER, paymentChipTone } from "./home-model";

/*
 * COMO O CLIENTE PAGA (S4): as seis formas, lidas da loja PUBLICADA — o que o
 * cliente ve agora, e nao o que esta gravado. Estado nunca so por cor: cada
 * chip tem o icone (feito, desligado, esperando liberacao) e o estado escrito
 * para o leitor de tela; desligado tambem aparece riscado.
 */
const TONE_ICON = {
  ok: Check,
  off: X,
  wait: Hourglass,
  info: Info,
} as const;

export function PaymentsTile({ wide }: { wide?: boolean }) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const titleId = useId();
  return (
    <section
      className={`sfx-tile sfx-tile--pay${wide ? " sfx-tile--wide" : ""}`}
      aria-labelledby={titleId}
      data-tile="pay"
    >
      <div className="sfx-tile__h">
        <span className="sfx-tile__ic" aria-hidden="true">
          <Wallet size={18} />
        </span>
        <h3 id={titleId} className="sfx-tile__title">
          {t("storefrontV5.home.pay.title")}
        </h3>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon sfx-btn--ghost"
          aria-label={t("storefrontV5.home.pay.open")}
          onClick={() => shell.goArea("pagamentos")}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      <p className="sfx-tile__p sfx-tile__p--pay">
        {t("storefrontV5.home.pay.hint")}
      </p>
      <ul className="sfx-paychips">
        {HOME_PAYMENT_ORDER.map((method) => {
          const state = engine.paymentStates[method];
          const tone = paymentChipTone(state);
          const Icon = TONE_ICON[tone];
          return (
            <li key={method} className={`sfx-paychip sfx-paychip--${tone}`}>
              <Icon size={15} aria-hidden="true" />
              <span className="sfx-paychip__t">
                {t(`storefrontV5.home.pay.chips.${method}`)}
              </span>
              <span className="sr-only">
                {t(`settings.storefront.payment.status.${state}`)}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
