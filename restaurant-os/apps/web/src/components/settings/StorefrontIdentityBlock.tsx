import { useTranslation } from "react-i18next";
import { dashboardSettingsPath } from "../../lib/dashboard-route";
import { useImageProbe } from "../../lib/image-probe";
import {
  adviseImage,
  formatImageBytes,
  type ImageUsage,
} from "../../lib/image-weight";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import {
  StorefrontTextField,
  StorefrontToggleField,
  StorefrontSelectField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";

export function StorefrontIdentityBlock(
  props: StorefrontBlockProps & {
    storeName: string;
    canManageNetwork: boolean;
    onMediaPreview: (field: "logoUrl" | "coverUrl", url: string | null) => void;
  },
) {
  const { t } = useTranslation();
  return (
    <section
      className="sfp__block sfv__block"
      aria-labelledby="sfv-identity-title"
    >
      <h4 id="sfv-identity-title">{t("storefrontV5.sections.identity")}</h4>
      <p className="sfv__hint">
        {t("storefrontV5.sectionHints.identity", { name: props.storeName })}
      </p>
      <StorefrontTextField {...props} field="tagline" maxLength={48} />
      <div className="sfv__grid">
        <div>
          <StoreMediaField
            kind="STORE_LOGO"
            value={props.data.logoUrl}
            label={t("storefrontV5.fields.logoUrl")}
            disabled={props.disabled}
            storageConfigured={props.data.imageStorageActive}
            onDraft={(logoUrl) => props.onDraft({ logoUrl })}
            onPreview={(url) => props.onMediaPreview("logoUrl", url)}
            onChange={(logoUrl) => props.onCommit({ logoUrl })}
          />
          <ImageWeightNote
            id="sfv-logo-weight"
            usage="logo"
            url={props.data.logoUrl ?? ""}
          />
        </div>
        <div>
          <StoreMediaField
            kind="STORE_COVER"
            value={props.data.coverUrl}
            label={t("storefrontV5.fields.coverUrl")}
            disabled={props.disabled}
            storageConfigured={props.data.imageStorageActive}
            onDraft={(coverUrl) => props.onDraft({ coverUrl })}
            onPreview={(url) => props.onMediaPreview("coverUrl", url)}
            onChange={(coverUrl) => props.onCommit({ coverUrl })}
          />
          <ImageWeightNote
            id="sfv-cover-weight"
            usage="cover"
            url={props.data.coverUrl ?? ""}
          />
        </div>
      </div>
      <StorefrontTextField
        {...props}
        field="description"
        maxLength={280}
        multiline
      />
      <StorefrontTextField
        {...props}
        field="contactPhone"
        maxLength={24}
        sanitize={(value) => value.replace(/[^\d()+\-\s]/g, "")}
      />
      <details className="sfv__advanced">
        <summary>{t("storefrontV5.setup.identityDetails")}</summary>
        <StorefrontTextField
          {...props}
          field="networkName"
          maxLength={48}
          disabled={props.disabled || !props.canManageNetwork}
          hint={t(
            props.canManageNetwork
              ? "storefrontV5.hints.networkName"
              : "storefrontV5.networkPermission",
          )}
        />
        <StorefrontTextField {...props} field="branchLabel" maxLength={24} />
        <StorefrontToggleField {...props} field="contactWhatsApp" />
        <StorefrontSelectField
          {...props}
          field="theme"
          options={["light", "dark", "auto"]}
        />
        <p className="sfv__hint">
          {t("storefrontV5.accentHint")}{" "}
          <a href={dashboardSettingsPath("personalization")}>
            {t("storefrontV5.accentLink")}
          </a>
        </p>
      </details>
    </section>
  );
}

function ImageWeightNote({
  id,
  usage,
  url,
}: {
  id: string;
  usage: ImageUsage;
  url: string;
}) {
  const { t, i18n } = useTranslation();
  const probe = useImageProbe(url);

  if (probe.status === "idle") return null;

  if (probe.status === "loading") {
    return (
      <p className="sfp__hint" id={id}>
        {t("imageAdvice.measuring")}
      </p>
    );
  }

  // A previa cai nas iniciais quando o endereco falha, e o bloco de falha dela
  // ja diz isso. Aqui basta nao mentir um veredito sobre foto que nao existe.
  if (probe.status === "broken") return null;

  const { measurement } = probe;
  const advice = adviseImage(usage, measurement);

  return (
    <p
      className={`sfp__weight sfp__weight--${advice.level}`}
      id={id}
      role="status"
    >
      <strong>
        {t("imageAdvice.size", {
          width: measurement.width,
          height: measurement.height,
        })}
        {measurement.bytes === null ? null : (
          <>
            {" · "}
            {t("imageAdvice.weight", {
              size: formatImageBytes(measurement.bytes, i18n.language),
              seconds: advice.slow4gSeconds,
            })}
          </>
        )}
      </strong>
      <span>
        {t(`imageAdvice.${advice.level}`, {
          shown: advice.shownWidth,
          ideal: advice.idealWidth,
        })}
      </span>
    </p>
  );
}
