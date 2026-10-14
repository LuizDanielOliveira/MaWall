import { DialogPresence, DialogSurface } from "../../ui/dialog-presence";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useBranchSettingsContext,
} from "../../app/use-branch-settings-context";
import { useAuth } from "../../auth/use-auth";
import { api, type OperationalAlert } from "../../lib/api";
import { playAlertSound, primeAlertSound } from "../../lib/alert-sound";
import { elapsedLabel, moduleLabel, severityTone } from "./alerts.utils";
import "./alerts-bell.css";

const CRITICAL_REMINDER_INTERVAL_MS = 18_000;
const DROPDOWN_OPEN_LIMIT = 6;
const DROPDOWN_ACKNOWLEDGED_LIMIT = 3;

type AlertPressure = {
  total: number;
  critical: number;
  warning: number;
};

function alertPressureIncreased(
  previous: AlertPressure,
  current: AlertPressure,
) {
  return (
    current.total > previous.total ||
    current.critical > previous.critical ||
    (current.critical === previous.critical &&
      current.warning > previous.warning)
  );
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function AlertsBell({
  onOpenCenter,
}: {
  onOpenCenter: (alertId?: string) => void;
}) {
  const { t } = useTranslation();
  const { token, user } = useAuth();
  const { settings } = useBranchSettingsContext();
  const canView = Boolean(user?.permissions.includes("alert.view"));
  const [open, setOpen] = useState(false);
  const [isShaking, setIsShaking] = useState(false);
  const [hasUnacknowledgedSignal, setHasUnacknowledgedSignal] = useState(false);
  const [liveMessage, setLiveMessage] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  const dropdownId = useId();
  const dropdownTitleId = useId();

  const summaryQuery = useQuery({
    queryKey: ["operational-alerts-summary"],
    queryFn: () => api.alertSummary(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: 30_000,
  });

  const total = summaryQuery.data?.totalOpen ?? 0;
  const critical = summaryQuery.data?.totalCritical ?? 0;
  const warning = summaryQuery.data?.totalWarning ?? 0;
  const alertsEnabled = settings?.enableOperationalAlerts ?? true;
  const soundEnabled = Boolean(settings?.enableSoundAlerts) && alertsEnabled;
  const notifyEnabled =
    Boolean(settings?.enableBrowserNotifications) && alertsEnabled;

  // Unlock audio on the first gesture. Browser autoplay policy still decides
  // whether a configured audible notification may start.
  useEffect(() => {
    if (!soundEnabled) return;
    const prime = () => primeAlertSound();
    window.addEventListener("pointerdown", prime, { once: true });
    window.addEventListener("keydown", prime, { once: true });
    return () => {
      window.removeEventListener("pointerdown", prime);
      window.removeEventListener("keydown", prime);
    };
  }, [soundEnabled]);

  useEffect(() => {
    if (
      notifyEnabled &&
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission();
    }
  }, [notifyEnabled]);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // The first response only marks the queue as unseen (static tint + label).
  // The one-shot shake and the sound/desktop notification remain reserved for
  // alerts that actually arrive after that initial snapshot.
  const previousSummary = useRef<AlertPressure | null>(null);
  useEffect(() => {
    if (summaryQuery.data?.totalOpen == null) return;

    const current = { total, critical, warning };
    const previous = previousSummary.current;
    previousSummary.current = current;

    if (total <= 0) {
      setHasUnacknowledgedSignal(false);
      setLiveMessage("");
      return;
    }

    const isInitialState = previous == null;
    const pressureIncreased =
      previous != null && alertPressureIncreased(previous, current);
    if (!isInitialState && !pressureIncreased) return;

    // If the panel is open, the operator is already looking at this queue.
    if (openRef.current) {
      setHasUnacknowledgedSignal(false);
      return;
    }

    setHasUnacknowledgedSignal(true);
    setLiveMessage(
      isInitialState
        ? t("alerts.bell.initialAnnouncement", { count: total })
        : `${t("alerts.bell.newAnnouncement", { count: total })}${
            critical > 0
              ? `, ${t("alerts.bell.criticalCount", { count: critical })}`
              : ""
          }.`,
    );

    // One-shot shake, only when the OPEN total grows. Never on the first load
    // and never as a periodic reminder.
    const totalIncreased = previous != null && current.total > previous.total;
    if (totalIncreased && !prefersReducedMotion()) setIsShaking(true);

    if (isInitialState) return;

    if (soundEnabled) playAlertSound(critical > 0);
    if (
      notifyEnabled &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification(t("alerts.bell.notificationTitle"), {
          body: `${t("alerts.bell.activeCount", { count: total })}${
            critical > 0
              ? ` · ${t("alerts.bell.criticalCount", { count: critical })}`
              : ""
          }`,
        });
      } catch {
        // Desktop notifications are best-effort.
      }
    }
  }, [
    critical,
    notifyEnabled,
    soundEnabled,
    summaryQuery.data?.totalOpen,
    t,
    total,
    warning,
  ]);

  // The recurring reminder is AUDIBLE only, and only for unacknowledged
  // critical pressure. The bell itself never re-animates periodically —
  // opening the dropdown acknowledges the queue and cancels the reminder
  // without silently changing the auditable backend status.
  useEffect(() => {
    if (open || !hasUnacknowledgedSignal || total <= 0) return;
    if (critical <= 0 || !soundEnabled) return;

    const timer = window.setInterval(() => {
      playAlertSound(true);
    }, CRITICAL_REMINDER_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [critical, hasUnacknowledgedSignal, open, soundEnabled, total]);

  const listQuery = useQuery({
    queryKey: ["operational-alerts", "ACTIVE", "ALL", "ALL"],
    queryFn: () => api.operationalAlerts(token as string, {}),
    enabled: Boolean(token && canView && open),
  });

  const acknowledgedQuery = useQuery({
    queryKey: ["operational-alerts", "ACKNOWLEDGED", "ALL", "ALL"],
    queryFn: () =>
      api.operationalAlerts(token as string, { status: "ACKNOWLEDGED" }),
    enabled: Boolean(token && canView && open),
  });

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (!open || event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function toggleDropdown() {
    const nextOpen = !open;
    openRef.current = nextOpen;
    if (nextOpen) {
      setHasUnacknowledgedSignal(false);
      setLiveMessage("");
    }
    setOpen(nextOpen);
  }

  if (!canView) return null;

  const openAlerts = (listQuery.data ?? []).filter(
    (alert) => alert.status === "OPEN",
  );
  const nowAlerts = openAlerts
    .filter((alert) => alert.severity === "CRITICAL")
    .slice(0, DROPDOWN_OPEN_LIMIT);
  const operationAlerts = openAlerts
    .filter((alert) => alert.severity !== "CRITICAL")
    .slice(0, Math.max(0, DROPDOWN_OPEN_LIMIT - nowAlerts.length));
  const acknowledgedAlerts = (acknowledgedQuery.data ?? []).slice(
    0,
    DROPDOWN_ACKNOWLEDGED_LIMIT,
  );
  const dropdownIsEmpty =
    nowAlerts.length === 0 &&
    operationAlerts.length === 0 &&
    acknowledgedAlerts.length === 0;

  const alertMotion = hasUnacknowledgedSignal
    ? critical > 0
      ? "critical"
      : "unread"
    : "idle";
  const buttonClassName = [
    "alr-bell-btn",
    critical > 0 ? "has-critical" : "",
    hasUnacknowledgedSignal ? "has-unacknowledged" : "",
  ]
    .filter(Boolean)
    .join(" ");

  // The counts live in the accessible name; the badge itself is decorative.
  const buttonLabel =
    total > 0
      ? `${t("alerts.bell.aria")}: ${t("alerts.bell.activeCount", {
          count: total,
        })}${
          critical > 0
            ? `, ${t("alerts.bell.criticalCount", { count: critical })}`
            : ""
        }${hasUnacknowledgedSignal ? `, ${t("alerts.bell.unseen")}` : ""}`
      : `${t("alerts.bell.aria")}: ${t("alerts.bell.noneActive")}`;

  const badgeTone = critical > 0 ? "critical" : warning > 0 ? "warning" : "info";
  const badgeValue = total > 9 ? "9+" : String(total);

  const groupNowLabel = t("alerts.bell.groupNow", "Agora");
  const groupOperationLabel = t("alerts.bell.groupOperation", "Operação");
  const groupAcknowledgedLabel = t("alerts.bell.groupAcknowledged", "Lidas");

  const renderAlertItem = (alert: OperationalAlert, acknowledged = false) => (
    <button
      type="button"
      key={alert.id}
      className={
        acknowledged ? "alr-dropdown-item is-acknowledged" : "alr-dropdown-item"
      }
      onClick={() => {
        setOpen(false);
        onOpenCenter(alert.id);
      }}
    >
      <span className={`alr-dot sev-${severityTone[alert.severity]}`} />
      <span className="alr-dropdown-copy">
        <strong>{alert.title}</strong>
        <small>
          {moduleLabel(t, alert.module)} · {elapsedLabel(alert.createdAt)}
        </small>
      </span>
    </button>
  );

  return (
    <div
      className="alr-bell"
      ref={ref}
      data-alert-motion={alertMotion}
      data-alert-acknowledged={hasUnacknowledgedSignal ? "false" : "true"}
    >
      <button
        type="button"
        ref={triggerRef}
        className={buttonClassName}
        onClick={toggleDropdown}
        aria-label={buttonLabel}
        aria-expanded={open}
        aria-controls={open ? dropdownId : undefined}
        aria-haspopup="dialog"
        title={
          total > 0
            ? t("alerts.bell.titleActive", { count: total })
            : t("alerts.bell.noneActive")
        }
      >
        <span
          className={["alr-bell-glyph", isShaking ? "is-shaking" : ""]
            .filter(Boolean)
            .join(" ")}
          onAnimationEnd={() => setIsShaking(false)}
          aria-hidden="true"
        >
          <Bell size={18} />
        </span>
      </button>

      {total > 0 && (
        <span className={`alr-bell-badge tone-${badgeTone}`} aria-hidden="true">
          <span key={badgeValue} className="alr-bell-badge-value">
            {badgeValue}
          </span>
        </span>
      )}

      <span
        className="alr-bell-live"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {liveMessage}
      </span>

      <DialogPresence>{open && (
        <DialogSurface as="div"
          id={dropdownId}
          className="alr-dropdown"
          role="dialog"
          aria-labelledby={dropdownTitleId}
        >
          <header>
            <strong id={dropdownTitleId}>{t("alerts.bell.headerTitle")}</strong>
            <span>{total}</span>
          </header>
          <div className="alr-dropdown-list">
            {dropdownIsEmpty ? (
              <div className="alr-dropdown-empty">{t("alerts.bell.empty")}</div>
            ) : (
              <>
                {nowAlerts.length > 0 && (
                  <section className="alr-group" aria-label={groupNowLabel}>
                    <div className="alr-group-title">{groupNowLabel}</div>
                    {nowAlerts.map((alert) => renderAlertItem(alert))}
                  </section>
                )}
                {operationAlerts.length > 0 && (
                  <section
                    className="alr-group"
                    aria-label={groupOperationLabel}
                  >
                    <div className="alr-group-title">{groupOperationLabel}</div>
                    {operationAlerts.map((alert) => renderAlertItem(alert))}
                  </section>
                )}
                {acknowledgedAlerts.length > 0 && (
                  <section
                    className="alr-group"
                    aria-label={groupAcknowledgedLabel}
                  >
                    <div className="alr-group-title">
                      {groupAcknowledgedLabel}
                    </div>
                    {acknowledgedAlerts.map((alert) =>
                      renderAlertItem(alert, true),
                    )}
                  </section>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            className="alr-dropdown-foot"
            onClick={() => {
              setOpen(false);
              onOpenCenter();
            }}
          >
            {t("alerts.bell.openCenter")}
            <ChevronRight size={15} />
          </button>
        </DialogSurface>
      )}</DialogPresence>
    </div>
  );
}
