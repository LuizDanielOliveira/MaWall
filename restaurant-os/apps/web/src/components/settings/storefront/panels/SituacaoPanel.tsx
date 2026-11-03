import { useTranslation } from "react-i18next";
import { Info, Link2, RefreshCw } from "lucide-react";
import { useStorefrontEngine } from "../engine-context";
import { PanelNote, PanelSection, SwitchRow } from "../panel-kit";
import { useStorefrontShell } from "../shell-context";
import { StoreLinkButtons, StoreQr } from "../StoreLinkActions";
import { hasStoreAddress } from "../signals";

/*
 * Inicio › Situacao da loja (P1, P4): a chave "Loja no ar", a conferencia da
 * loja publicada e o QR DA LOJA. Desligar a loja pergunta no proprio cartao
 * (com o foco em "Manter"): e a unica chave da aba que zera as vendas.
 */
export function SituacaoPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const { data, published } = engine;
  return (
    <div className="sfx-pbody">
      {hasStoreAddress(data) ? (
        <SwitchRow
          field="enabled"
          label={t("settings.storefront.published.label")}
          hint={
            data.enabled
              ? t("settings.storefront.published.on")
              : t("settings.storefront.published.off")
          }
          checked={data.enabled}
          disabled={!engine.canManage || !hasStoreAddress(data)}
          onChange={(enabled) => engine.update.mutate({ enabled })}
          confirmOff={{
            question: t("storefrontV5.shell.confirm.offline"),
            keep: t("storefrontV5.shell.confirm.keep"),
            confirm: t("storefrontV5.shell.confirm.turnOffStore"),
          }}
        />
      ) : (
        <PanelNote tone="warn" icon={<Link2 size={16} />}>
          <p>{t("storefrontV5.panels.situacao.needsAddress")}</p>
          <button
            type="button"
            className="sfx-linkbtn"
            onClick={() => shell.openPanel("endereco", "endereco")}
          >
            {t("storefrontV5.shell.store.chooseAddress")}
          </button>
        </PanelNote>
      )}
      <p
        className={published.isError ? "sfx-phint sfx-phint--bad" : "sfx-phint"}
        role="status"
      >
        {t(
          !data.enabled || !hasStoreAddress(data)
            ? "storefrontV5.setup.publicationOff"
            : !data.slug
              ? "storefrontV5.setup.publicationBrands"
              : published.isError
              ? "storefrontV5.setup.publicationFailed"
              : published.isFetching
                ? "storefrontV5.setup.publicationChecking"
                : published.data
                  ? "storefrontV5.setup.publicationRead"
                  : "storefrontV5.setup.publicationUnknown",
        )}
      </p>
      {published.isError ? (
        <button
          type="button"
          className="sfx-btn"
          disabled={published.isFetching || engine.transitionBlocked}
          onClick={() => void published.refetch()}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t("common.retry")}
        </button>
      ) : null}
      {data.slug ? (
        <PanelSection title={t("storefrontV5.panels.situacao.qrTitle")}>
          <div className="sfx-qrrow">
            <StoreQr />
            <StoreLinkButtons />
          </div>
          <PanelNote icon={<Info size={16} />}>
            {t("storefrontV5.panels.situacao.qrNote")}
          </PanelNote>
        </PanelSection>
      ) : null}
    </div>
  );
}
