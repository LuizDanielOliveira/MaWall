import { useTranslation } from "react-i18next";

export function PlatformPanelReadNotice({ query }: { query: {
  failed: boolean; denied: boolean; isFetching: boolean; dataUpdatedAt: number;
} }) {
  const { t, i18n } = useTranslation();
  return <div className="pt-read-notice">
    <p role="status">{query.denied ? t("platformPage.tenant.read.denied") : query.failed
      ? `${t("platformPage.tenant.read.previous")} · ${t("platformPage.tenant.read.refreshFailed")}`
      : query.isFetching ? t("platformPage.common.refreshing") : null}</p>
    {!query.denied && query.dataUpdatedAt > 0 && <time dateTime={new Date(query.dataUpdatedAt).toISOString()}>
      {t("platformPage.tenant.read.updatedAt", { date: new Date(query.dataUpdatedAt).toLocaleString(i18n.language) })}
    </time>}
  </div>;
}
