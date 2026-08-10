import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CloudOff,
  LayoutGrid,
  LogOut,
  RefreshCw,
  UserRound,
  Vibrate,
  VibrateOff,
  Wifi,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/auth-context";
import { haptic, hapticsEnabled, setHapticsEnabled } from "../lib/haptics";
import { useRealtime } from "../realtime/RealtimeProvider";
import { StandaloneHelpEntry } from "../components/help/StandaloneHelpEntry";
import {
  clearDroppedCount,
  flushOfflineQueue,
  offlineQueueScopeFor,
  registerOfflineFlushToken,
  useOfflineQueue,
} from "./offline-queue";
import { useWaiterDemo } from "./waiter-demo";
import {
  isWaiterOnly,
  prioritiesFromTables,
  useWaiterTables,
} from "./waiter-data";

type ConnectionState =
  | "synced"
  | "syncing"
  | "pending"
  | "offline"
  | "degraded"
  | "conflict"
  | "failed";

export function WaiterShell() {
  const { t } = useTranslation();
  const { user, logout, token } = useAuth();
  const { demoMode, enterDemo, exitDemo } = useWaiterDemo();
  const realtime = useRealtime();
  const { data: tables } = useWaiterTables();
  const offlineScope = useMemo(() => offlineQueueScopeFor(user), [user]);
  const offline = useOfflineQueue(offlineScope);
  const browserOnline = useBrowserOnlineStatus();
  const location = useLocation();
  const previousAppliedRef = useRef(offline.appliedCount);
  const [syncConfirmation, setSyncConfirmation] = useState<number | null>(null);

  const connectivityState: ConnectionState = !browserOnline
    ? "offline"
    : offline.conflictCount > 0
      ? "conflict"
      : offline.droppedCount > 0
        ? "failed"
        : offline.flushing || realtime.connecting
          ? "syncing"
          : offline.pending.length > 0
            ? "pending"
            : !realtime.connected
              ? "degraded"
              : "synced";

  const connectionLabel =
    connectivityState === "offline"
      ? offline.pending.length > 0
        ? t("waiter.offline.offlinePending", {
            count: offline.pending.length,
          })
        : t("waiter.offline.offline")
      : connectivityState === "syncing"
        ? t("waiter.offline.syncing")
        : connectivityState === "pending"
          ? t("waiter.offline.pending", {
              count: offline.pending.length,
            })
          : connectivityState === "conflict"
            ? t("waiter.shell.syncConflict")
            : connectivityState === "failed"
              ? t("waiter.shell.syncFailed")
              : connectivityState === "degraded"
                ? t("waiter.shell.reconnecting")
                : t("waiter.shell.online");

  const ownOnly = isWaiterOnly(user);
  const priorities = useMemo(
    () =>
      prioritiesFromTables(tables ?? [], user?.id, ownOnly, user?.permissions),
    [tables, user?.id, user?.permissions, ownOnly],
  );
  const priorityCount = priorities.length;

  useEffect(() => {
    registerOfflineFlushToken(token ?? null, offlineScope);
    if (token && offlineScope && browserOnline && offline.pending.length > 0) {
      void flushOfflineQueue(token, offlineScope);
    }
    return () => registerOfflineFlushToken(null, null);
  }, [token, offlineScope, browserOnline, offline.pending.length]);

  useEffect(() => {
    const applied = offline.appliedCount - previousAppliedRef.current;
    previousAppliedRef.current = offline.appliedCount;
    if (applied > 0 && browserOnline) {
      setSyncConfirmation((current) => (current ?? 0) + applied);
      const timer = window.setTimeout(() => setSyncConfirmation(null), 2_400);
      return () => window.clearTimeout(timer);
    }
  }, [browserOnline, offline.appliedCount]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    const main = document.querySelector<HTMLElement>(".wt-main");
    if (main) main.scrollTop = 0;
  }, [location.pathname]);

  const retryConnection = () => {
    if (!browserOnline) return;
    if (offline.pending.length > 0 && token && offlineScope) {
      void flushOfflineQueue(token, offlineScope);
    }
    if (!realtime.connected) realtime.reconnect();
  };

  const connectionIcon =
    connectivityState === "synced" ? (
      <Wifi size={15} />
    ) : connectivityState === "offline" ? (
      <CloudOff size={15} />
    ) : connectivityState === "failed" || connectivityState === "conflict" ? (
      <AlertTriangle size={15} />
    ) : (
      <RefreshCw size={15} />
    );

  return (
    <div className="wt-app" data-ui-version="2">
      <header className="wt-header wt-mobile-header">
        <div className="wt-brand" aria-label={t("waiter.shell.brandAria")}>
          <NexMesaLogo />
          <div>
            <strong>Restaurant OS</strong>
            <span>{t("waiter.shell.mode")}</span>
          </div>
        </div>

        <div className="wt-header-actions">
          <StandaloneHelpEntry audience="waiter" compact />
          {/* Volatil como o aviso la embaixo: o selo troca de estado sozinho
              (`is-syncing` <-> `is-degraded`) sem ninguem tocar em nada. */}
          <button
            type="button"
            data-visual-volatile="true"
            className={`wt-connection-control wt-offline-badge is-${connectivityState}`}
            onClick={retryConnection}
            disabled={
              connectivityState === "synced" ||
              connectivityState === "offline" ||
              connectivityState === "failed" ||
              connectivityState === "conflict"
            }
            aria-label={connectionLabel}
            title={connectionLabel}
          >
            <span className="wt-connection-dot" aria-hidden="true" />
            {connectivityState !== "synced" && connectionIcon}
            <span className="wt-connection-label">{connectionLabel}</span>
          </button>

          <details className="wt-profile-menu">
            <summary aria-label={t("waiter.shell.profileMenu")}>
              <UserRound size={18} />
              <ChevronDown size={13} aria-hidden="true" />
            </summary>
            <div className="wt-profile-popover">
              <div className="wt-profile-identity">
                <strong>
                  {user?.name ?? t("waiter.shell.waiterFallback")}
                </strong>
                <span>{user?.email}</span>
              </div>
              <HapticsToggle />
              {import.meta.env.DEV && !demoMode && (
                <button type="button" onClick={enterDemo}>
                  <CheckCircle2 size={17} />
                  {t("waiter.demo.enter")}
                </button>
              )}
              {demoMode && (
                <button type="button" onClick={exitDemo}>
                  <X size={17} />
                  {t("waiter.demo.exit")}
                </button>
              )}
              <button type="button" onClick={logout}>
                <LogOut size={17} />
                {t("waiter.shell.logout")}
              </button>
            </div>
          </details>
        </div>
      </header>

      {demoMode && (
        <div className="wt-demo-banner" role="status">
          <span>
            <strong>{t("waiter.demo.bannerTitle")}</strong>
            {t("waiter.demo.bannerBody")}
          </span>
          <button type="button" onClick={exitDemo}>
            {t("waiter.demo.exit")}
          </button>
        </div>
      )}

      {connectivityState !== "synced" && (
        <ConnectionNotice
          state={connectivityState}
          pending={offline.pending.length}
          dropped={offline.droppedCount}
          conflicts={offline.conflictCount}
          onRetry={retryConnection}
          onAcknowledge={() => offlineScope && clearDroppedCount(offlineScope)}
        />
      )}

      {syncConfirmation !== null && (
        <div className="wt-sync-confirmation" role="status" aria-live="polite">
          <CheckCircle2 size={16} />
          {t("waiter.shell.actionsSynced", {
            count: syncConfirmation,
          })}
        </div>
      )}

      <main className="wt-main" id="waiter-main">
        <Outlet />
      </main>

      <nav className="wt-bottomnav" aria-label={t("waiter.shell.mainNavAria")}>
        <NavLink
          to="/tables"
          className={({ isActive }) => `wt-tab${isActive ? " active" : ""}`}
        >
          <LayoutGrid size={22} />
          <span>{t("waiter.shell.tables")}</span>
        </NavLink>
        <NavLink
          to="/orders"
          className={({ isActive }) => `wt-tab${isActive ? " active" : ""}`}
        >
          <AlertTriangle size={22} />
          <span>{t("waiter.shell.priorities")}</span>
          {priorityCount > 0 && (
            <b aria-label={String(priorityCount)}>
              {Math.min(priorityCount, 99)}
            </b>
          )}
        </NavLink>
      </nav>
    </div>
  );
}

function ConnectionNotice({
  state,
  pending,
  dropped,
  conflicts,
  onRetry,
  onAcknowledge,
}: {
  state: ConnectionState;
  pending: number;
  dropped: number;
  conflicts: number;
  onRetry: () => void;
  onAcknowledge: () => void;
}) {
  const { t } = useTranslation();
  const canRetry = state === "pending" || state === "degraded";
  const body =
    state === "offline"
      ? t("waiter.shell.offlineBody")
      : state === "conflict"
        ? t("waiter.shell.conflictBody", {
            count: conflicts,
          })
        : state === "failed"
          ? t("waiter.shell.failedBody", {
              count: dropped,
            })
          : state === "pending"
            ? t("waiter.shell.pendingBody", {
                count: pending,
              })
            : state === "degraded"
              ? t("waiter.shell.realtimeBody")
              : t("waiter.shell.syncingBody");

  return (
    // Volatil pelo mesmo motivo do selo do shell: o estado de conexao troca
    // sozinho, e com ele o texto, o tom e o botao de repetir. Marcar aqui tira
    // esta faixa da evidencia de regressao visual sem tirar nada da tela.
    <div
      className={`wt-connection-notice is-${state}`}
      data-visual-volatile="true"
      role={state === "failed" || state === "conflict" ? "alert" : "status"}
    >
      {state === "offline" ? (
        <CloudOff size={17} />
      ) : state === "failed" || state === "conflict" ? (
        <AlertTriangle size={17} />
      ) : (
        <RefreshCw size={17} />
      )}
      <span>{body}</span>
      {canRetry && (
        <button type="button" onClick={onRetry}>
          {t("waiter.shell.retry")}
        </button>
      )}
      {(state === "failed" || state === "conflict") && (
        <button
          type="button"
          onClick={onAcknowledge}
          aria-label={t("waiter.offline.droppedAria", { count: dropped })}
        >
          {t("waiter.shell.dismiss")}
        </button>
      )}
    </div>
  );
}

function useBrowserOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const markOnline = () => setOnline(true);
    const markOffline = () => setOnline(false);
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  return online;
}

function HapticsToggle() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(hapticsEnabled);

  const toggle = () => {
    const next = !enabled;
    setHapticsEnabled(next);
    setEnabled(next);
    if (next) haptic("confirm");
  };

  return (
    <button type="button" aria-pressed={enabled} onClick={toggle}>
      {enabled ? <Vibrate size={17} /> : <VibrateOff size={17} />}
      <span>
        {t("waiter.haptics.label")} ·{" "}
        {enabled
          ? t("waiter.haptics.feedbackOn")
          : t("waiter.haptics.feedbackOff")}
      </span>
    </button>
  );
}

function NexMesaLogo() {
  return (
    <span className="wt-logo" aria-hidden="true">
      R
    </span>
  );
}
