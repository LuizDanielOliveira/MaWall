import { useTranslation } from "react-i18next";
import { OrdersTerminalPanel } from "./OrdersTerminalPanel";
import { PointTerminalPanel } from "./PointTerminalPanel";

export function TerminalSettingsPanel(props: {
  token: string | null;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="ptp">
      <OrdersTerminalPanel {...props} />
      <details className="ptp__legacy">
        <summary>{t("settings.ordersTerminal.legacy")}</summary>
        <p>{t("settings.ordersTerminal.legacyHint")}</p>
        <PointTerminalPanel {...props} />
      </details>
    </div>
  );
}
