import { useTranslation } from "react-i18next";
import type { DashboardSection } from "../../lib/dashboard-route";
import { SECTION_ACCESS } from "../../lib/section-access";
import "./safe-error-boundary.css";

type Props = {
  section: DashboardSection;
  reason: string | null;
  fullScreen?: boolean;
};

function AccessCard({ section, reason }: Omit<Props, "fullScreen">) {
  const { t } = useTranslation();
  const definition = SECTION_ACCESS[section];
  return (
    <section
      className="ros-safe-error__card"
      role="status"
      data-http-status="403"
      data-access-reason={reason ?? "permission"}
      data-access-surface={definition.telemetry}
    >
      <p className="ros-safe-error__eyebrow">Restaurant OS · 403</p>
      <h1>{t("common.accessRestricted")}</h1>
      <p>{t("settings.noPermission")}</p>
      <dl className="ros-safe-error__reference">
        <div>
          <dt>{t("common.section")}</dt>
          <dd>{t(`nav.${section}.label`)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Mantem a rota que o operador tentou abrir, sem montar chunk, query ou dado. */
export function SectionAccessDenied({
  section,
  reason,
  fullScreen = false,
}: Props) {
  if (fullScreen) {
    return (
      <main className="ros-safe-error" data-access-denied="true">
        <AccessCard section={section} reason={reason} />
      </main>
    );
  }
  return <AccessCard section={section} reason={reason} />;
}
