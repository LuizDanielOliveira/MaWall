import {
  Activity,
  BellRing,
  ClipboardList,
  CloudOff,
  LayoutGrid,
  LogOut,
  Radio,
  UserRound,
  Vibrate,
  VibrateOff,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/auth-context";
import { haptic, hapticsEnabled, setHapticsEnabled } from "../lib/haptics";
import {
  flushOfflineQueue,
  registerOfflineFlushToken,
  useOfflineQueue,
} from "./offline-queue";
import {
  isWaiterOnly,
  prioritiesFromTables,
  useWaiterTables,
} from "./waiter-data";

export function WaiterShell() {
  const { t } = useTranslation();
  const { user, logout, token } = useAuth();
  const { data: tables } = useWaiterTables();
  const offline = useOfflineQueue();

  // M4: token corrente registrado para o auto-flush do evento `online`;
  // ao montar com fila pendente, tenta sincronizar de imediato.
  useEffect(() => {
    registerOfflineFlushToken(token ?? null);
    if (token && offline.pending.length > 0 && !offline.flushing) {
      void flushOfflineQueue(token);
    }
    return () => registerOfflineFlushToken(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  const location = useLocation();
  const firstName =
    (user?.name ?? "").split(" ")[0] || t("waiter.shell.waiterFallback");
  const ownOnly = isWaiterOnly(user);
  const priorities = useMemo(
    () => prioritiesFromTables(tables ?? [], user?.id, ownOnly),
    [tables, user?.id, ownOnly],
  );
  const urgent = priorities.filter(
    (priority) => priority.severity === 3,
  ).length;

  useLayoutEffect(() => {
    const main = document.querySelector<HTMLElement>(".wt-main");
    if (main) main.scrollTop = 0;
  }, [location.pathname]);

  return (
    <div className="wt-app" data-ui-version="2">
      <aside className="wt-sidebar" aria-label={t("waiter.shell.navAria")}>
        <div
          className="wt-brand wt-brand-desktop"
          aria-label={t("waiter.shell.brandAria")}
        >
          <NexMesaLogo />
          <div>
            <strong>Restaurant OS</strong>
            <span>{t("waiter.shell.mode")}</span>
          </div>
        </div>
        <div className="wt-live-chip">
          <Radio size={13} />
          <span>{t("waiter.shell.synced")}</span>
        </div>
        <nav className="wt-side-nav">
          <WaiterNavLink
            to="/tables"
            icon={<LayoutGrid size={18} />}
            label={t("waiter.shell.tables")}
            detail={t("waiter.shell.tablesDetail")}
          />
          <WaiterNavLink
            to="/orders"
            icon={<BellRing size={18} />}
            label={t("waiter.shell.priorities")}
            detail={t("waiter.shell.actionsNow", { count: urgent })}
            badge={urgent}
          />
        </nav>
        <HapticsToggle variant="side" />
        <div className="wt-side-pulse">
          <span>{t("waiter.shell.yourShift")}</span>
          <strong>
            {t("waiter.shell.shiftTables", {
              count:
                tables?.filter((table) =>
                  table.sessions?.some(
                    (session) =>
                      session.status === "OPEN" &&
                      (!ownOnly || session.waiterId === user?.id),
                  ),
                ).length ?? 0,
            })}
          </strong>
          <small>
            {t("waiter.shell.watchPoints", { count: priorities.length })}
          </small>
        </div>
        <div className="wt-side-user">
          <span>
            <UserRound size={16} />
          </span>
          <div>
            <strong>{user?.name ?? t("waiter.shell.waiterFallback")}</strong>
            <small>{user?.email}</small>
          </div>
          <button
            type="button"
            onClick={logout}
            aria-label={t("waiter.shell.logout")}
          >
            <LogOut size={17} />
          </button>
        </div>
      </aside>

      <header className="wt-header">
        <div className="wt-brand" aria-label={t("waiter.shell.brandAria")}>
          <NexMesaLogo />
          <div>
            <strong>Restaurant OS</strong>
            <span>{t("waiter.shell.mode")}</span>
          </div>
        </div>
        <div className="wt-header-context">
          <Activity size={14} />
          <span>
            {urgent
              ? t("waiter.shell.prioritiesCount", { count: urgent })
              : t("waiter.shell.onTrack")}
          </span>
        </div>
        <div className="wt-header-right">
          {offline.pending.length > 0 && (
            <button
              type="button"
              className="wt-offline-badge"
              onClick={() => token && void flushOfflineQueue(token)}
              aria-live="polite"
              aria-label={t("waiter.offline.pendingAria", {
                count: offline.pending.length,
              })}
            >
              <CloudOff size={14} />
              {offline.flushing
                ? t("waiter.offline.syncing")
                : t("waiter.offline.pending", {
                    count: offline.pending.length,
                  })}
            </button>
          )}
          <span className="wt-user">
            {t("waiter.shell.hello", { name: firstName })}
          </span>
          <HapticsToggle variant="header" />
          <button
            type="button"
            className="wt-iconbtn"
            onClick={logout}
            aria-label={t("waiter.shell.logout")}
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>

      <main className="wt-main">
        <Outlet />
      </main>

      <nav className="wt-bottomnav" aria-label={t("waiter.shell.mainNavAria")}>
        <NavLink to="/tables" className="wt-tab">
          <LayoutGrid size={22} />
          <span>{t("waiter.shell.tables")}</span>
        </NavLink>
        <NavLink to="/orders" className="wt-tab">
          <ClipboardList size={22} />
          <span>{t("waiter.shell.priorities")}</span>
          {urgent > 0 && <b>{urgent}</b>}
        </NavLink>
      </nav>
    </div>
  );
}

/**
 * Liga/desliga o feedback tatil (navigator.vibrate) do modo garcom.
 * Preferencia persistida em localStorage (`ros-haptics`), ligada por padrao.
 */
function HapticsToggle({ variant }: { variant: "header" | "side" }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(hapticsEnabled);

  const toggle = () => {
    const next = !enabled;
    setHapticsEnabled(next);
    setEnabled(next);
    if (next) haptic("confirm");
  };

  if (variant === "header") {
    return (
      <button
        type="button"
        className="wt-iconbtn wt-haptics-btn"
        aria-pressed={enabled}
        aria-label={
          enabled ? t("waiter.haptics.disable") : t("waiter.haptics.enable")
        }
        title={enabled ? t("waiter.haptics.on") : t("waiter.haptics.off")}
        onClick={toggle}
      >
        {enabled ? <Vibrate size={18} /> : <VibrateOff size={18} />}
      </button>
    );
  }

  return (
    <button
      type="button"
      className="wt-haptics-side"
      aria-pressed={enabled}
      onClick={toggle}
    >
      {enabled ? <Vibrate size={16} /> : <VibrateOff size={16} />}
      <div>
        <strong>{t("waiter.haptics.label")}</strong>
        <span>
          {enabled
            ? t("waiter.haptics.feedbackOn")
            : t("waiter.haptics.feedbackOff")}
        </span>
      </div>
    </button>
  );
}

function WaiterNavLink({
  to,
  icon,
  label,
  detail,
  badge = 0,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  detail: string;
  badge?: number;
}) {
  return (
    <NavLink to={to} className="wt-side-link">
      {icon}
      <div>
        <strong>{label}</strong>
        <span>{detail}</span>
      </div>
      {badge > 0 && <b>{badge}</b>}
    </NavLink>
  );
}

function NexMesaLogo() {
  return (
    <span className="wt-logo" aria-hidden="true">
      R
    </span>
  );
}
