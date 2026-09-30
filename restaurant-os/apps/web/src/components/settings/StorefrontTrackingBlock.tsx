import { useTranslation } from "react-i18next";
import {
  StorefrontToggleField,
  StorefrontNumberField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";
export function StorefrontTrackingBlock(props: StorefrontBlockProps) {
  const { t } = useTranslation();
  return (
    <section
      className="sfp__block sfv__block"
      aria-labelledby="sfv-tracking-title"
    >
      <h4 id="sfv-tracking-title">{t("storefrontV5.sections.tracking")}</h4>
      <p className="sfv__hint">{t("storefrontV5.sectionHints.tracking")}</p>
      <StorefrontToggleField {...props} field="trackingShowsItems" />
      <StorefrontToggleField {...props} field="trackingShowsCourier" />
      <StorefrontToggleField {...props} field="trackingShowsMap" />
      <StorefrontNumberField
        {...props}
        field="trackingMapMonthlyCap"
        min={0}
        max={100000}
      />
      <p className="sfv__notice">{t("storefrontV5.trackingReadiness")}</p>
    </section>
  );
}
