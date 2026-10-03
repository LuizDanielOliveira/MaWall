import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronRight,
  MessageSquareText,
  TriangleAlert,
} from "lucide-react";
import type { StorefrontConfigInput } from "../../../../lib/api";
import { KFieldState } from "../clients-kit";
import { useStorefrontEngine } from "../engine-context";
import { PanelNote, SwitchRow } from "../panel-kit";
import { useStorefrontShell } from "../shell-context";
import { accountSignal } from "../signals";

/*
 * Clientes e promocoes › Conta do cliente (K10-K12, captura 48).
 *
 * "EXIGIR CONTA" VALE PARA TODO PEDIDO — inclusive dinheiro e mesa (decisao
 * D3, 02/10). Ele so liga com o login da filial ligado, e o login nao desliga
 * com a exigencia ligada: as duas travas existiam antes da aba nova e
 * continuam aqui. Desde o contrato c6 o servidor tambem recusa ligar a
 * exigencia quando a conta nao pode funcionar (409, com a frase dele, que
 * aparece no proprio interruptor).
 *
 * S6, DITO COM A RESPOSTA DO SERVIDOR (contrato c3): se a exigencia esta ligada
 * mas nao pode valer (`requireAccountBlockedReason`), a loja NAO zera os
 * pedidos — eles entram como visitante e a equipe recebe um alerta. A tela diz
 * exatamente isso, em vermelho, em vez do texto antigo de "pedidos
 * bloqueados", que deixou de ser verdade.
 */
type Field =
  | "customerLoginEnabled"
  | "requireCustomerAccountBeforePayment"
  | "customerSavedCardsEnabled";

export function ContaclientePanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const { data, view, states } = engine;
  const signal = accountSignal(data, engine.publishedState);
  const required = data.requireCustomerAccountBeforePayment === true;
  const blocked = data.requireAccountBlockedReason ?? null;
  const labels = {
    dirty: t("storefrontV5.dirty"),
    saving: t("storefrontV5.saving"),
    saved: t("storefrontV5.saved"),
    error: t("storefrontV5.error"),
  };
  const status = (field: Field) => (
    <KFieldState
      state={states[field]?.state}
      message={states[field]?.message}
      labels={labels}
    />
  );
  const commit = (field: Field, value: boolean) =>
    void engine.onCommit({ [field]: value } as Partial<StorefrontConfigInput>);
  const disabled = !engine.canManage;
  const pill =
    signal === "available" ? (
      <span className="sfx-pill sfx-pill--ok">
        <Check size={13} aria-hidden="true" />
        {t("storefrontV5.panels.contacliente.status.available")}
      </span>
    ) : signal === "off" ? (
      <span className="sfx-pill sfx-pill--off">
        {t("storefrontV5.panels.contacliente.status.off")}
      </span>
    ) : signal === "requiredDown" ? (
      <span className="sfx-pill sfx-pill--bad">
        {t("storefrontV5.panels.contacliente.status.requiredDown")}
      </span>
    ) : signal === "unavailable" ? (
      <span className="sfx-pill sfx-pill--warn">
        {t("storefrontV5.panels.contacliente.status.unavailable")}
      </span>
    ) : (
      <span className="sfx-pill sfx-pill--info">
        {t("storefrontV5.panels.contacliente.status.unknown")}
      </span>
    );
  return (
    <div className="sfx-pbody sfk-pbody">
      <div className="sfk-statusline">
        {pill}
        <span className="sfk-f__hint">
          {t(
            signal === "available"
              ? "storefrontV5.panels.contacliente.status.checked"
              : signal === "unknown"
                ? "storefrontV5.panels.contacliente.status.unknownHint"
                : "storefrontV5.panels.contacliente.status.configured",
          )}
        </span>
      </div>
      {signal === "requiredDown" ? (
        <PanelNote tone="bad" role="alert" icon={<TriangleAlert size={16} />}>
          <p>
            <strong>
              {t("storefrontV5.panels.contacliente.blocked.title")}
            </strong>{" "}
            {t(
              blocked === "LOGIN_DISABLED"
                ? "storefrontV5.panels.contacliente.blocked.loginDisabled"
                : blocked === "LOGIN_UNAVAILABLE"
                  ? "storefrontV5.panels.contacliente.blocked.loginUnavailable"
                  : blocked === "REGISTRATION_CAPPED"
                    ? "storefrontV5.panels.contacliente.blocked.registrationCapped"
                    : "storefrontV5.panels.contacliente.blocked.unconfirmed",
            )}
          </p>
        </PanelNote>
      ) : null}
      <SwitchRow
        field="customerLoginEnabled"
        label={t("storefrontV5.fields.customerLoginEnabled")}
        hint={t(
          view.customerLoginEnabled
            ? "storefrontV5.panels.contacliente.login.on"
            : "storefrontV5.panels.contacliente.login.off",
        )}
        status={
          required && view.customerLoginEnabled ? (
            <span className="sfk-f__hint">
              {t("storefrontV5.panels.contacliente.login.locked")}
            </span>
          ) : (
            status("customerLoginEnabled")
          )
        }
        checked={view.customerLoginEnabled}
        disabled={disabled || required}
        onChange={(value) => commit("customerLoginEnabled", value)}
      />
      <SwitchRow
        field="requireCustomerAccountBeforePayment"
        label={t("storefrontV5.panels.contacliente.require.label")}
        hint={t(
          view.requireCustomerAccountBeforePayment
            ? "storefrontV5.panels.contacliente.require.on"
            : "storefrontV5.panels.contacliente.require.off",
        )}
        status={
          !view.customerLoginEnabled && !view.requireCustomerAccountBeforePayment ? (
            <span className="sfk-f__hint">
              {t("storefrontV5.panels.contacliente.require.needsLogin")}
            </span>
          ) : (
            status("requireCustomerAccountBeforePayment")
          )
        }
        checked={view.requireCustomerAccountBeforePayment}
        disabled={
          disabled ||
          typeof data.requireCustomerAccountBeforePayment !== "boolean" ||
          (!data.customerLoginEnabled && !data.requireCustomerAccountBeforePayment)
        }
        onChange={(value) =>
          commit("requireCustomerAccountBeforePayment", value)
        }
      />
      <SwitchRow
        field="customerSavedCardsEnabled"
        label={t("storefrontV5.panels.contacliente.cards.label")}
        hint={t(
          view.customerSavedCardsEnabled
            ? "storefrontV5.panels.contacliente.cards.on"
            : "storefrontV5.panels.contacliente.cards.off",
        )}
        status={status("customerSavedCardsEnabled")}
        checked={view.customerSavedCardsEnabled}
        disabled={
          disabled ||
          typeof data.customerSavedCardsEnabled !== "boolean" ||
          (!data.customerLoginEnabled && !data.customerSavedCardsEnabled)
        }
        onChange={(value) => commit("customerSavedCardsEnabled", value)}
      />
      {/* Com login ligado e sem telefone de 8+ digitos (a loja esconde o
          numero curto), a recuperacao sem e-mail nao tem saida: o dono fica
          sabendo aqui, e nao pelo cliente. */}
      {view.customerLoginEnabled &&
      (view.contactPhone ?? "").replace(/\D/g, "").length < 8 ? (
        <PanelNote tone="warn" icon={<TriangleAlert size={16} />}>
          <p>{t("storefrontV5.panels.contacliente.noPhone")}</p>
          <button
            type="button"
            className="sfx-linkbtn"
            onClick={() => shell.openPanel("sobre", "contato")}
          >
            {t("storefrontV5.panels.contacliente.noPhoneAction")}
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </PanelNote>
      ) : null}
      <PanelNote>
        <p>{t("storefrontV5.panels.contacliente.marketing")}</p>
      </PanelNote>
      <button
        type="button"
        className="sfx-linkbtn sfk-self-start"
        onClick={() => shell.openPanel("sms")}
      >
        <MessageSquareText size={15} aria-hidden="true" />
        {t("storefrontV5.panels.contacliente.sms")}
        <ChevronRight size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
