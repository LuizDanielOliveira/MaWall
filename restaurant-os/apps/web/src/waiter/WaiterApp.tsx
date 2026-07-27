import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./waiter-v3.css";
import { useAuth } from "../auth/auth-context";
import { WaiterShell } from "./WaiterShell";
import { canUseWaiterApp } from "./waiter-data";
import { WaiterDemoProvider } from "./waiter-demo";
import { WaiterTables } from "./routes/WaiterTables";
import { WaiterTableDetail } from "./routes/WaiterTableDetail";
import { WaiterOrder } from "./routes/WaiterOrder";
import { WaiterCheckout } from "./routes/WaiterCheckout";
import { WaiterOrders } from "./routes/WaiterOrders";

export function WaiterApp() {
  const { t } = useTranslation();
  const { user } = useAuth();

  if (!canUseWaiterApp(user)) {
    return (
      <div className="wt-denied" data-ui-version="2">
        <strong>{t("waiter.denied.title")}</strong>
        <p>{t("waiter.denied.body")}</p>
        <a className="wt-btn wt-btn-primary" href="/">
          {t("waiter.denied.back")}
        </a>
      </div>
    );
  }

  return (
    <WaiterDemoProvider>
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
    </WaiterDemoProvider>
  );
}
