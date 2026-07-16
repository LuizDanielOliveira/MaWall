import {
  Activity,
  BellRing,
  ClipboardList,
  LayoutGrid,
  LogOut,
  Radio,
  UserRound,
} from "lucide-react";
import { useLayoutEffect, useMemo, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/auth-context";
import {
  isWaiterOnly,
  prioritiesFromTables,
  useWaiterTables,
} from "./waiter-data";

export function WaiterShell() {
  const { user, logout } = useAuth();
  const { data: tables } = useWaiterTables();
  const location = useLocation();
  const firstName = (user?.name ?? "").split(" ")[0] || "Garçom";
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
      <aside className="wt-sidebar" aria-label="Navegação do garçom">
        <div
          className="wt-brand wt-brand-desktop"
          aria-label="Restaurant OS Garçom"
        >
          <NexMesaLogo />
          <div>
            <strong>Restaurant OS</strong>
            <span>Modo garçom</span>
          </div>
        </div>
        <div className="wt-live-chip">
          <Radio size={13} />
          <span>Operação sincronizada</span>
        </div>
        <nav className="wt-side-nav">
          <WaiterNavLink
            to="/tables"
            icon={<LayoutGrid size={18} />}
            label="Salão"
            detail="Mesas e atendimento"
          />
          <WaiterNavLink
            to="/orders"
            icon={<BellRing size={18} />}
            label="Prioridades"
            detail={`${urgent} ação(ões) agora`}
            badge={urgent}
          />
        </nav>
        <div className="wt-side-pulse">
          <span>Seu turno</span>
          <strong>
            {tables?.filter((table) =>
              table.sessions?.some(
                (session) =>
                  session.status === "OPEN" &&
                  (!ownOnly || session.waiterId === user?.id),
              ),
            ).length ?? 0}{" "}
            mesas
          </strong>
          <small>{priorities.length} ponto(s) para acompanhar</small>
        </div>
        <div className="wt-side-user">
          <span>
            <UserRound size={16} />
          </span>
          <div>
            <strong>{user?.name ?? "Garçom"}</strong>
            <small>{user?.email}</small>
          </div>
          <button type="button" onClick={logout} aria-label="Sair">
            <LogOut size={17} />
          </button>
        </div>
      </aside>

      <header className="wt-header">
        <div className="wt-brand" aria-label="Restaurant OS Garçom">
          <NexMesaLogo />
          <div>
            <strong>Restaurant OS</strong>
            <span>Modo garçom</span>
          </div>
        </div>
        <div className="wt-header-context">
          <Activity size={14} />
          <span>{urgent ? `${urgent} prioridade(s)` : "Turno em dia"}</span>
        </div>
        <div className="wt-header-right">
          <span className="wt-user">Olá, {firstName}</span>
          <button
            type="button"
            className="wt-iconbtn"
            onClick={logout}
            aria-label="Sair"
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>

      <main className="wt-main">
        <Outlet />
      </main>

      <nav className="wt-bottomnav" aria-label="Navegação principal">
        <NavLink to="/tables" className="wt-tab">
          <LayoutGrid size={22} />
          <span>Salão</span>
        </NavLink>
        <NavLink to="/orders" className="wt-tab">
          <ClipboardList size={22} />
          <span>Prioridades</span>
          {urgent > 0 && <b>{urgent}</b>}
        </NavLink>
      </nav>
    </div>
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
