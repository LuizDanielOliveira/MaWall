import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronRight,
  Clock,
  Info,
  Landmark,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";
import { dashboardSettingsPath } from "../../../../lib/dashboard-route";
import { mpLinked, useMercadoPagoAccount } from "../cards/mp-account";
import { usePanelChrome } from "../panel-chrome";

/*
 * Pagamentos › Conta que recebe ($13, S5): SO LEITURA. Pix e cartao pelo site
 * caem na conta Mercado Pago da filial, vinculada na aba Recebimento — com
 * outra permissao, outra rota e o MFA dela. Aqui a aba diz o estado (conta,
 * cartao, renovacao) e leva ate la; nada de pagamento muda neste painel.
 */
export function ContampPanel() {
  const { t } = useTranslation();
  const account = useMercadoPagoAccount();
  usePanelChrome({
    footer: { mode: "list", hint: t("storefrontV5.ops.contamp.readOnly") },
  });
  return (
    <div className="sfx-pbody">
      <div className="sfx-mphead">
        <span className="sfx-mpmark sfx-mpmark--lg" aria-hidden="true">
          {t("storefrontV5.ops.contamp.mark")}
        </span>
        <div>
          <h4 className="sfx-mphead__title">
            {t("storefrontV5.ops.contamp.provider")}
          </h4>
          {account.kind === "ready" &&
          (account.status.displayName || account.status.accountRef) ? (
            <p className="sfx-field__hint">
              {account.status.displayName ?? account.status.accountRef}
            </p>
          ) : null}
        </div>
      </div>
      {account.kind === "denied" ? (
        <p className="sfx-note">
          <Info size={16} aria-hidden="true" />
          <span>{t("storefrontV5.ops.contamp.denied")}</span>
        </p>
      ) : account.kind === "loading" ? (
        <p className="sfx-phint" role="status">
          {t("storefrontV5.admin.loading")}
        </p>
      ) : account.kind === "failed" ? (
        <div className="sfx-note sfx-note--bad" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <span className="sfx-note__text">
            <span>{t("storefrontV5.ops.contamp.failed")}</span>
            <button
              type="button"
              className="sfx-linkbtn"
              onClick={account.retry}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {t("common.retry")}
            </button>
          </span>
        </div>
      ) : (
        <AccountTable status={account.status} />
      )}
      <p className="sfx-note">
        <Landmark size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.contamp.whereMoney")}</span>
      </p>
      <a
        className="sfx-btn sfx-btn--primary sfx-self-start"
        href={dashboardSettingsPath("payment-account")}
      >
        <Landmark size={16} aria-hidden="true" />
        {t("storefrontV5.panels.contamp.open")}
        <ChevronRight size={16} aria-hidden="true" />
      </a>
    </div>
  );
}

function AccountTable({ status }: { status: Parameters<typeof mpLinked>[0] }) {
  const { t } = useTranslation();
  const linked = mpLinked(status);
  const days = status.renewalDueInDays;
  const renewal =
    days === null
      ? null
      : days < 0
        ? { tone: "bad", text: t("storefrontV5.ops.contamp.expired") }
        : days <= 30
          ? {
              tone: "warn",
              text: t("storefrontV5.ops.contamp.renewIn", { count: days }),
            }
          : {
              tone: "ok",
              text: t("storefrontV5.ops.contamp.renewIn", { count: days }),
            };
  const rows: Array<{ label: string; tone: string; text: string }> = [
    {
      label: t("storefrontV5.ops.contamp.account"),
      tone: linked ? "ok" : "bad",
      text: t(
        linked
          ? "storefrontV5.ops.contamp.linked"
          : `storefrontV5.ops.contamp.state.${status.state}`,
      ),
    },
    {
      label: t("storefrontV5.ops.contamp.card"),
      tone: linked && status.cardReady ? "ok" : "warn",
      text: t(
        linked && status.cardReady
          ? "storefrontV5.ops.contamp.cardReady"
          : "storefrontV5.ops.contamp.cardPending",
      ),
    },
  ];
  if (renewal)
    rows.push({
      label: t("storefrontV5.ops.contamp.authorization"),
      tone: renewal.tone,
      text: renewal.text,
    });
  return (
    <dl className="sfx-dtable">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>
            <span className={`sfx-pill sfx-pill--${row.tone}`}>
              {row.tone === "ok" ? (
                <Check size={13} aria-hidden="true" />
              ) : row.tone === "bad" ? (
                <X size={13} aria-hidden="true" />
              ) : (
                <Clock size={13} aria-hidden="true" />
              )}
              {row.text}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
