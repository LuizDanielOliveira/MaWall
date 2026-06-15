import { LayoutGrid, ClipboardList, LogOut } from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth/auth-context";

export function WaiterShell() {
  const { user, logout } = useAuth();
  const firstName = (user?.name ?? "").split(" ")[0] || "Garçom";

  return (
    <div className="wt-app">
      <header className="wt-header">
        <div className="wt-brand">
          <img src="/icons/icon.svg" alt="" width={26} height={26} />
          <span>MaWall</span>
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

      <nav className="wt-bottomnav">
        <NavLink to="/tables" className="wt-tab">
          <LayoutGrid size={22} />
          <span>Mesas</span>
        </NavLink>
        <NavLink to="/orders" className="wt-tab">
          <ClipboardList size={22} />
          <span>Pedidos</span>
        </NavLink>
      </nav>
    </div>
  );
}
