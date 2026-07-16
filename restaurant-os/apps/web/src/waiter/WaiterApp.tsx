import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./waiter.css";
import { useAuth } from "../auth/auth-context";
import { WaiterShell } from "./WaiterShell";
import { canUseWaiterApp } from "./waiter-data";
import { WaiterTables } from "./routes/WaiterTables";
import { WaiterTableDetail } from "./routes/WaiterTableDetail";
import { WaiterOrder } from "./routes/WaiterOrder";
import { WaiterCheckout } from "./routes/WaiterCheckout";
import { WaiterOrders } from "./routes/WaiterOrders";

export function WaiterApp() {
  const { user } = useAuth();

  if (!canUseWaiterApp(user)) {
    return (
      <div className="wt-denied" data-ui-version="2">
        <strong>Sem acesso ao salão</strong>
        <p>Seu usuário não tem permissão para operar mesas.</p>
        <a className="wt-btn wt-btn-primary" href="/">
          Voltar
        </a>
      </div>
    );
  }

  return (
    <div className="wt-runtime" data-ui-version="2">
      <BrowserRouter basename="/waiter">
        <Routes>
          <Route element={<WaiterShell />}>
            <Route index element={<Navigate to="tables" replace />} />
            <Route path="tables" element={<WaiterTables />} />
            <Route path="tables/:tableId" element={<WaiterTableDetail />} />
            <Route path="tables/:tableId/order" element={<WaiterOrder />} />
            <Route
              path="tables/:tableId/checkout"
              element={<WaiterCheckout />}
            />
            <Route path="orders" element={<WaiterOrders />} />
            <Route path="*" element={<Navigate to="tables" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </div>
  );
}
