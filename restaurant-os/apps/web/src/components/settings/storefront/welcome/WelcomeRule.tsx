import { useTranslation } from "react-i18next";
import {
  Check,
  Info,
  Minus,
  Smartphone,
  UserRound,
  X,
} from "lucide-react";
import { useWelcomeInputs } from "./use-welcome";
import { WELCOME_RULE, welcomeRuleToday } from "./welcome-rules";

/*
 * Presente de boas-vindas › Quem ganha (SPEC §4.3, aba 2; capturas 21 e 22).
 *
 * Abre com a frase que resolve a duvida do dono — "O aparelho nao conta." —
 * e mostra as DUAS regras do servidor lado a lado, com a que vale HOJE na loja
 * realcada. Sem "Exigir conta", as duas convivem: quem entra na conta cai na
 * primeira, quem pede como visitante na segunda — e o cartao diz isso em vez
 * de apagar a regra de quem tem conta. A linha da "mesma internet" so existe
 * com `clientIpTrusted` (contrato c3): enquanto a API ve o IP do proxy, ela
 * seria falsa.
 *
 * O cartao da regra que NAO vale hoje vira uma linha de resumo no celular
 * (desenho 74): empilhados, os dois cartoes completos nao cabem na gaveta sem
 * rolagem (SPEC §11). No desktop, lado a lado, ele mostra a lista apagada.
 *
 * As frases que o cliente le quando nao ganha sao CITADAS da loja
 * (`apps/menu/src/strings-app.ts`, `ta.coupon.generic` e `ta.coupon.first`):
 * copiadas no catalogo, nunca importadas, e o teste `welcome-rules.test.mjs`
 * reprova se a loja mudar a frase e o painel nao acompanhar.
 */

function Line({ k, values }: { k: string; values?: Record<string, unknown> }) {
  const { t } = useTranslation();
  return (
    <span>
      <b>{t(`${k}.b`, values)}</b> {t(`${k}.t`, values)}
    </span>
  );
}

export function WelcomeRule() {
  const { t } = useTranslation();
  const inputs = useWelcomeInputs();
  const today = welcomeRuleToday(inputs.requireAccount);
  const ip = inputs.clientIpTrusted;
  const accountState =
    today === "account"
      ? "today"
      : inputs.accountsExist
        ? "optional"
        : "off";
  return (
    <>
      <div className="sfk-truth">
        <span className="sfk-truth__ic" aria-hidden="true">
          <Smartphone size={22} />
          <i>
            <X size={12} />
          </i>
        </span>
        <div>
          <b>{t("storefrontV5.welcome.rule.truthTitle")}</b>
          <span>{t("storefrontV5.welcome.rule.truthBody")}</span>
        </div>
      </div>
      <div className="sfk-rules">
        <section
          className={`sfk-rulec ${
            accountState === "today"
              ? "is-now"
              : accountState === "off"
                ? "is-dim"
                : ""
          }`}
          aria-labelledby="sfk-rule-account"
        >
          <div className="sfk-rulec__h">
            <UserRound size={17} aria-hidden="true" />
            <h4 id="sfk-rule-account">
              {t("storefrontV5.welcome.rule.accountTitle")}
            </h4>
            <span
              className={`sfx-pill ${
                accountState === "today"
                  ? "sfk-pill--brand"
                  : accountState === "optional"
                    ? "sfx-pill--info"
                    : "sfx-pill--off"
              }`}
            >
              {t(`storefrontV5.welcome.rule.account.${accountState}`)}
            </span>
          </div>
          <p className="sfk-rulec__sum">
            {t("storefrontV5.welcome.rule.accountSummary")}
          </p>
          <ul>
            <li>
              <Check size={15} aria-hidden="true" />
              <Line k="storefrontV5.welcome.rule.accountClean" />
            </li>
            <li>
              <Check size={15} aria-hidden="true" />
              <Line k="storefrontV5.welcome.rule.phoneClean" />
            </li>
            <li className="is-neutral">
              <Minus size={15} aria-hidden="true" />
              <span>{t("storefrontV5.welcome.rule.internetIgnored")}</span>
            </li>
          </ul>
          {accountState === "today" ? (
            <small className="sfk-rulec__note">
              {t("storefrontV5.welcome.rule.accountNote")}
            </small>
          ) : null}
        </section>
        <section
          className={`sfk-rulec ${today === "guest" ? "is-now" : "is-dim"}`}
          aria-labelledby="sfk-rule-guest"
        >
          <div className="sfk-rulec__h">
            <Smartphone size={17} aria-hidden="true" />
            <h4 id="sfk-rule-guest">
              {t("storefrontV5.welcome.rule.guestTitle")}
            </h4>
            <span
              className={`sfx-pill ${today === "guest" ? "sfk-pill--brand" : "sfx-pill--off"}`}
            >
              {t(
                today === "guest"
                  ? "storefrontV5.welcome.rule.guest.today"
                  : "storefrontV5.welcome.rule.guest.off",
              )}
            </span>
          </div>
          <p className="sfk-rulec__sum">
            {ip
              ? t("storefrontV5.welcome.rule.guestSummary", {
                  hours: WELCOME_RULE.ipWindowHours,
                })
              : t("storefrontV5.welcome.rule.guestSummaryNoIp")}
          </p>
          <ul>
            <li>
              <Check size={15} aria-hidden="true" />
              <Line k="storefrontV5.welcome.rule.phoneClean" />
            </li>
            {ip ? (
              <li>
                <Check size={15} aria-hidden="true" />
                <Line
                  k="storefrontV5.welcome.rule.internetClean"
                  values={{ hours: WELCOME_RULE.ipWindowHours }}
                />
              </li>
            ) : null}
          </ul>
        </section>
      </div>
      <p className="sfk-f__hint sfk-iconline">
        <Info size={14} aria-hidden="true" />
        {t("storefrontV5.welcome.rule.ignored")}
      </p>
      <h4 className="sfx-psec__title">
        {t("storefrontV5.welcome.rule.quotesTitle")}
      </h4>
      <div className="sfk-quotes">
        <figure>
          <figcaption>
            <Smartphone size={14} aria-hidden="true" />
            {t("storefrontV5.welcome.rule.quoteGuestLabel")}
          </figcaption>
          <blockquote>{t("storefrontV5.welcome.quotes.generic")}</blockquote>
        </figure>
        <figure>
          <figcaption>
            <UserRound size={14} aria-hidden="true" />
            {t("storefrontV5.welcome.rule.quoteAccountLabel")}
          </figcaption>
          <blockquote>{t("storefrontV5.welcome.quotes.first")}</blockquote>
        </figure>
      </div>
    </>
  );
}
