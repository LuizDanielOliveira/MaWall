import { useTranslation } from "react-i18next";
import { Check, CircleHelp } from "lucide-react";
import { formatCurrency } from "../clients-format";
import { previewBus, usePreviewBus } from "../preview-bus";
import { useStoreQr } from "../store-qr";
import { useWelcomeInputs } from "./use-welcome";
import { WELCOME_RULE, welcomeTestSteps } from "./welcome-rules";

/*
 * Presente de boas-vindas › Testar como cliente novo (SPEC §4.3, aba 4;
 * capturas 24-26 e 75).
 *
 * O caminho do cliente novo em passos, com o celular ao lado acompanhando
 * cada um (o passo aberto e publicado em `previewBus.welcomeStep` e a previa
 * troca de tela; o perfil da previa trava em "Visitante novo, sem conta").
 * Cada passo diz o que o dono DEVE ver e, no passo aberto, o que fazer se nao
 * vir — inclusive o caso em que nao e regra, e defeito ("avise o suporte").
 */
export function WelcomeTest() {
  const { t } = useTranslation();
  const inputs = useWelcomeInputs();
  const step = usePreviewBus((state) => state.welcomeStep);
  const steps = welcomeTestSteps(inputs.requireAccount);
  const current = steps.includes(step) ? step : steps[0];
  const qr = useStoreQr(inputs.engine.publicLink);
  const code = inputs.coupon?.code ?? t("storefrontV5.welcome.test.theCoupon");
  const min =
    inputs.coupon && inputs.coupon.minSubtotalCents > 0
      ? formatCurrency(inputs.coupon.minSubtotalCents)
      : null;
  const values = { code, min: min ?? "", hours: WELCOME_RULE.ipWindowHours };
  const variant = (id: string) => {
    if (id === "sacola") return min ? "sacola" : "sacolaFree";
    if (id === "pagar") return inputs.requireAccount ? "pagarAccount" : "pagar";
    return id;
  };
  return (
    <>
      <div className="sfk-testhead">
        <div>
          <b>{t("storefrontV5.welcome.test.title")}</b>
          <span>
            {t(
              inputs.requireAccount
                ? "storefrontV5.welcome.test.introAccount"
                : "storefrontV5.welcome.test.introGuest",
            )}{" "}
            <span className="sfk-follow sfk-follow--beside">
              {t("storefrontV5.welcome.test.followBeside")}
            </span>
            <span className="sfk-follow sfk-follow--sheet">
              {t("storefrontV5.welcome.test.followSheet")}
            </span>
          </span>
        </div>
        {qr ? (
          <figure className="sfk-qrmini">
            <img src={qr} alt={t("storefrontV5.welcome.test.qrAlt")} />
            <figcaption>{t("storefrontV5.welcome.test.qrHint")}</figcaption>
          </figure>
        ) : null}
      </div>
      <ol className="sfk-wsteps">
        {steps.map((id, index) => {
          const on = id === current;
          const key = `storefrontV5.welcome.test.steps.${variant(id)}`;
          // A dica da "mesma internet" so aparece com o IP de verdade do
          // cliente (contrato c3).
          const ifKey =
            id === "pagar" && !inputs.requireAccount && !inputs.clientIpTrusted
              ? `${key}.ifNoIp`
              : `${key}.if`;
          return (
            <li key={id}>
              <button
                type="button"
                className={`sfk-wstep${on ? " is-on" : ""}`}
                aria-pressed={on}
                onClick={() => previewBus.set({ welcomeStep: id })}
              >
                <span className="sfk-wstep__n" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="sfk-wstep__t">
                  <b>{t(`${key}.title`, values)}</b>
                  <small>
                    <Check size={14} aria-hidden="true" />
                    {t(`${key}.ok`, values)}
                  </small>
                </span>
              </button>
              {on ? (
                <p className="sfk-wstep__if">
                  <CircleHelp size={16} aria-hidden="true" />
                  <span>{t(ifKey, values)}</span>
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </>
  );
}
