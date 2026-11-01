import { Suspense, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { retryableLazyComponent } from "../../../lib/retryable-lazy";
import { withLocalePart } from "../../../i18n";
import { SafeErrorBoundary } from "../../errors/SafeErrorBoundary";
import { withFiscalLocale } from "../fiscal/fiscal-locale";
import { useKitPanelChrome } from "../kit/kit-context";
import { useSpecialSettings } from "./section-context";
import { SpecialHelp } from "./SpecialHelp";
import type { SpecialTaskId } from "./section-model";

const Authentication = retryableLazyComponent(() =>
  import("../MfaSecurityPanel").then((m) => ({ default: m.MfaSecurityPanel })),
);
const Color = retryableLazyComponent(() =>
  import("../PersonalizationPanel").then((m) => ({
    default: m.PersonalizationPanel,
  })),
);
const Performance = retryableLazyComponent(() =>
  import("../PowerModePanel").then((m) => ({ default: m.PowerModePanel })),
);
const Notifications = retryableLazyComponent(() =>
  import("../AlertDeliveryPanel").then((m) => ({
    default: m.AlertDeliveryPanel,
  })),
);
const Account = retryableLazyComponent(() =>
  import("../PaymentAccountPanel").then((m) => ({
    default: m.PaymentAccountPanel,
  })),
);
const PagBank = retryableLazyComponent(() =>
  import("../PagBankAccountPanel").then((m) => ({
    default: m.PagBankAccountPanel,
  })),
);
const Terminal = retryableLazyComponent(() =>
  import("../TerminalSettingsPanel").then((m) => ({
    default: m.TerminalSettingsPanel,
  })),
);
const Reconciliation = retryableLazyComponent(() =>
  import("../SettlementReconciliationPanel").then((m) => ({
    default: m.SettlementReconciliationPanel,
  })),
);
const Invoices = retryableLazyComponent(
  withFiscalLocale(() =>
    import("../fiscal/FiscalPanel").then((m) => ({ default: m.FiscalPanel })),
  ),
);
const Arrival = retryableLazyComponent(
  withLocalePart("sinapseConfig", () =>
    import("../SinapseArrivalPanel").then((m) => ({
      default: m.SinapseArrivalPanel,
    })),
  ),
);
const Team = retryableLazyComponent(() =>
  import("../../admin/AdminCenter").then((m) => ({ default: m.AdminCenter })),
);
const Plan = retryableLazyComponent(() =>
  import("../../commercial/SubscriptionPanel").then((m) => ({
    default: m.SubscriptionPanel,
  })),
);

function SpecialPanelFrame({
  task,
  children,
}: {
  task: SpecialTaskId;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { sectionId } = useSpecialSettings();
  useKitPanelChrome({
    footer: {
      mode: "list",
      hint: t(`settings.sections.${sectionId}.panels.${task}.saveHint`),
    },
  });
  return (
    <div className={`ssec-panel ssec-panel--${task}`}>
      <SafeErrorBoundary
        surface={`settings-${sectionId}-${task}`}
        resetKey={task}
      >
        <Suspense
          fallback={
            <p className="ssec-loading" role="status">
              {t("settings.sections.common.loading")}
            </p>
          }
        >
          <div className="ssec-panel__content">{children}</div>
        </Suspense>
      </SafeErrorBoundary>
      <div className="ssec-panel__guide">
        <span>{t(`settings.sections.${sectionId}.panels.${task}.title`)}</span>
        <SpecialHelp task={task} detailed />
      </div>
    </div>
  );
}

export function AuthenticationTask() {
  const { token } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="authentication">
      <Authentication token={token as string} />
    </SpecialPanelFrame>
  );
}
export function ColorTask() {
  const { token, canManage } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="color">
      <Color token={token} canManage={canManage} />
    </SpecialPanelFrame>
  );
}
export function PerformanceTask() {
  return (
    <SpecialPanelFrame task="performance">
      <Performance />
    </SpecialPanelFrame>
  );
}
export function NotificationsTask() {
  return (
    <SpecialPanelFrame task="notifications">
      <Notifications />
    </SpecialPanelFrame>
  );
}
export function AccountTask() {
  const { token, canManage } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="account">
      <Account token={token} canManage={canManage} />
      <PagBank token={token} canManage={canManage} />
    </SpecialPanelFrame>
  );
}
export function TerminalTask() {
  const { token, canManage } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="terminal">
      <Terminal token={token} canManage={canManage} />
    </SpecialPanelFrame>
  );
}
export function ReconciliationTask() {
  const { token, canManage } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="reconciliation">
      <Reconciliation token={token} canManage={canManage} />
    </SpecialPanelFrame>
  );
}
export function InvoicesTask() {
  const { token, canManage, onLocalDraftChange } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="invoices">
      <Invoices
        token={token as string}
        canManage={canManage}
        onLocalDraftChange={onLocalDraftChange}
      />
    </SpecialPanelFrame>
  );
}
export function ArrivalTask() {
  const { token, onLocalDraftChange } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="arrival">
      <Arrival
        token={token as string}
        onLocalDraftChange={onLocalDraftChange}
      />
    </SpecialPanelFrame>
  );
}
export function TeamTask() {
  const {
    token,
    canViewUsers = false,
    canManageUsers = false,
    canViewRoles = false,
    canManageRoles = false,
    canManageTenant = false,
  } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="team">
      <Team
        key={`${canViewUsers}:${canViewRoles}:${canManageTenant}`}
        token={token}
        canViewUsers={canViewUsers}
        canManageUsers={canManageUsers}
        canViewRoles={canViewRoles}
        canManageRoles={canManageRoles}
        canManageTenant={canManageTenant}
      />
    </SpecialPanelFrame>
  );
}
export function PlanTask() {
  const { token, canManageTenant = false } = useSpecialSettings();
  return (
    <SpecialPanelFrame task="plan">
      <Plan token={token as string} canManageTenant={canManageTenant} />
    </SpecialPanelFrame>
  );
}
