import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBranchSettingsContext } from "../../app/settings-context";
import { useAuth } from "../../auth/auth-context";
import { api } from "../../lib/api";
import { playAlertSound, primeAlertSound } from "../../lib/alert-sound";
import { elapsedLabel, moduleLabel, severityTone } from "./alerts.utils";
import "./alerts-bell.css";

const STANDARD_REMINDER_INTERVAL_MS = 45_000;
const CRITICAL_REMINDER_INTERVAL_MS = 18_000;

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
  const [signalVersion, setSignalVersion] = useState(0);
  const [signalIsCritical, setSignalIsCritical] = useState(false);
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

  const signalBell = useCallback(
    (isCritical: boolean, announcement?: string) => {
      setSignalIsCritical(isCritical);
      setSignalVersion((version) => version + 1);
      // Periodic visual reminders do not repeatedly interrupt screen readers.
      setLiveMessage(announcement ?? "");
    },
    [],
  );

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // The first response matters too: when the application starts with active
  // alerts, show one visual signal. Sound and desktop notifications remain
  // reserved for alerts that actually arrive after that initial snapshot.
  const previousSummary = useRef<AlertPressure | null>(null);
  useEffect(() => {
    if (summaryQuery.data?.totalOpen == null) return;

    const current = { total, critical, warning };
    const previous = previousSummary.current;
    previousSummary.current = current;

    if (total <= 0) {
      setHasUnacknowledgedSignal(false);
      setSignalIsCritical(false);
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
    signalBell(
      critical > 0,
      isInitialState
        ? t("alerts.bell.initialAnnouncement", { count: total })
        : `${t("alerts.bell.newAnnouncement", { count: total })}${
            critical > 0
              ? `, ${t("alerts.bell.criticalCount", { count: critical })}`
              : ""
          }.`,
    );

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
    signalBell,
    soundEnabled,
    summaryQuery.data?.totalOpen,
    t,
    total,
    warning,
  ]);

  // A short periodic reminder replaces continuous decorative motion. Opening
  // the dropdown recognizes the current queue and cancels visual and audible
  // reminders without silently changing the auditable backend status.
  useEffect(() => {
    if (open || !hasUnacknowledgedSignal || total <= 0) return;

    const isCritical = critical > 0;
    const interval = isCritical
      ? CRITICAL_REMINDER_INTERVAL_MS
      : STANDARD_REMINDER_INTERVAL_MS;
    const timer = window.setInterval(() => {
      signalBell(isCritical);
      if (isCritical && soundEnabled) playAlertSound(true);
    }, interval);

    return () => window.clearInterval(timer);
  }, [
    critical,
    hasUnacknowledgedSignal,
    open,
    signalBell,
    soundEnabled,
    total,
  ]);

  const listQuery = useQuery({
    queryKey: ["operational-alerts", "ACTIVE", "ALL", "ALL"],
    queryFn: () => api.operationalAlerts(token as string, {}),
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

  const top = (listQuery.data ?? []).slice(0, 6);
  const shouldAnimate =
    total > 0 && hasUnacknowledgedSignal && signalVersion > 0;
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
        aria-label={`${t("alerts.bell.aria")}${
          total > 0 ? `, ${t("alerts.bell.activeCount", { count: total })}` : ""
        }${hasUnacknowledgedSignal ? `, ${t("alerts.bell.unseen")}` : ""}`}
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
          key={`bell-${signalVersion}`}
          className={[
            "alr-bell-glyph",
            shouldAnimate ? "is-signaling" : "",
            shouldAnimate && signalIsCritical ? "is-critical-signal" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-hidden="true"
        >
          <Bell size={18} />
        </span>
      </button>

      {total > 0 && (
        <span
          key={`badge-${signalVersion}`}
          className={
            shouldAnimate ? "alr-bell-badge is-signaling" : "alr-bell-badge"
          }
          aria-hidden="true"
        >
          {total > 99 ? "99+" : total}
        </span>
      )}

      <span
        key={`alert-announcement-${signalVersion}`}
        className="alr-bell-live"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {liveMessage}
      </span>

      {open && (
        <div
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
            {top.length === 0 ? (
              <div className="alr-dropdown-empty">{t("alerts.bell.empty")}</div>
            ) : (
              top.map((alert) => (
                <button
                  type="button"
                  key={alert.id}
                  className="alr-dropdown-item"
                  onClick={() => {
                    setOpen(false);
                    onOpenCenter(alert.id);
                  }}
                >
                  <span
                    className={`alr-dot sev-${severityTone[alert.severity]}`}
                  />
                  <span className="alr-dropdown-copy">
                    <strong>{alert.title}</strong>
                    <small>
                      {moduleLabel(t, alert.module)} ·{" "}
                      {elapsedLabel(alert.createdAt)}
                    </small>
                  </span>
                </button>
              ))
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
        </div>
      )}
    </div>
  );
}
