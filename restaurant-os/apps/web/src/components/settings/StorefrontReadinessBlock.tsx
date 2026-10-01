import { useTranslation } from "react-i18next";
import type { StorefrontConfig, StorefrontPublishedState } from "../../lib/api";

/** GET administrativo mostra cadastro; a projecao anonima mostra resolucao. Nenhum dos dois prova fornecedores. */
export function StorefrontReadinessBlock({
  data,
  published,
  failed,
  pending,
  onRetry,
}: {
  data: StorefrontConfig;
  published?: StorefrontPublishedState;
  failed: boolean;
  pending: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const observed =
    failed || !data.enabled || !data.slug ? undefined : published;
  const rows = [
    {
      id: "login",
      configured: data.customerLoginEnabled,
      resolved: observed?.capabilities.customerLogin,
    },
    {
      id: "reviews",
      configured: data.reviewsEnabled,
      resolved: observed?.capabilities.reviews,
    },
    {
      id: "table",
      configured: data.acceptsTable,
      resolved: observed?.capabilities.table,
    },
    {
      id: "coupons",
      configured: null,
      resolved: observed?.capabilities.coupon,
    },
  ];
  return (
    <section
      className="sfp__block sfv__block"
      aria-labelledby="sfv-readiness-title"
    >
      <h4 id="sfv-readiness-title">{t("storefrontV5.readiness.title")}</h4>
      <p className="sfv__hint">{t("storefrontV5.readiness.hint")}</p>
      <div className="sfv__readiness-table">
        <table>
          <thead>
            <tr>
              <th scope="col">{t("storefrontV5.readiness.feature")}</th>
              <th scope="col">{t("storefrontV5.readiness.configured")}</th>
              <th scope="col">{t("storefrontV5.readiness.observed")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">{t(`storefrontV5.readiness.${row.id}`)}</th>
                <td>
                  {t(
                    row.configured === null
                      ? "storefrontV5.readiness.release"
                      : row.configured
                        ? "storefrontV5.readiness.on"
                        : "storefrontV5.readiness.off",
                  )}
                </td>
                <td>
                  {t(
                    row.resolved === undefined
                      ? "storefrontV5.readiness.unknown"
                      : row.resolved
                        ? "storefrontV5.readiness.available"
                        : "storefrontV5.readiness.unavailable",
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {failed ? (
        <div className="sfv__notice" role="alert">
          <p>{t("storefrontV5.readiness.failed")}</p>
          <button type="button" disabled={pending} onClick={onRetry}>
            {t("common.retry")}
          </button>
        </div>
      ) : !data.enabled || !data.slug ? (
        <p className="sfv__notice">{t("storefrontV5.readiness.unpublished")}</p>
      ) : pending ? (
        <p role="status">{t("storefrontV5.readiness.loading")}</p>
      ) : null}
      <p className="sfv__notice">{t("storefrontV5.readiness.deviceProfile")}</p>
      <p className="sfv__hint">
        {t(
          data.imageStorageActive
            ? "storefrontV5.media.configured"
            : "storefrontV5.media.unavailable",
        )}
      </p>
      <p className="sfv__hint">{t("storefrontV5.readiness.tablePolicy")}</p>
      <p className="sfv__hint">{t("storefrontV5.readiness.tracking")}</p>
    </section>
  );
}
