import { useTranslation } from "react-i18next";
import { Info, Link2, RefreshCw } from "lucide-react";
import { AirNotes } from "../home/AirSwitch";
import { useAirSwitch } from "../home/use-air-switch";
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
  // A mesma chave do Inicio: dentro de uma marca, liga e desliga so a marca.
  const air = useAirSwitch();
  return (
    <div className="sfx-pbody">
      <AirNotes air={air} />
      {hasStoreAddress(data) ? (
        <SwitchRow
          field="enabled"
          label={
            air.brandName
              ? t("shell.brand.airBrand", { name: air.brandName })
              : air.allCount
                ? t("shell.brand.airAll")
                : t("settings.storefront.published.label")
          }
          hint={
            data.enabled
              ? t("settings.storefront.published.on")
              : t("settings.storefront.published.off")
          }
          checked={data.enabled}
          disabled={air.disabled}
          onChange={(enabled) =>
            enabled
              ? air.onToggle(true)
              : air.confirmOff({ closeIfood: air.closePartners })
          }
          confirmOff={{
            question: air.brandName
              ? t("shell.brand.confirmOffBrand", { name: air.brandName })
              : air.allCount
                ? t("shell.brand.confirmOffAll", { count: air.allCount })
                : t("storefrontV5.shell.confirm.offline"),
            keep: t("storefrontV5.shell.confirm.keep"),
            confirm: t("storefrontV5.shell.confirm.turnOffStore"),
            // A mesma caixa do Inicio: marca com loja no iFood fecha la
            // tambem, ja marcada a cada pergunta (decisao do dono).
            onAsk: () => air.setClosePartners(true),
            option: air.partnerNames.length
              ? {
                  label: t("shell.brand.closeIfood", {
                    names: air.partnerNames.join(" · "),
                  }),
                  checked: air.closePartners,
                  onChange: air.setClosePartners,
                }
              : undefined,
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
