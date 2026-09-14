import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./waiter-v3.css";
import "./waiter-workspace.css";
import "./waiter-service.css";
import { useAuth } from "../auth/use-auth";
import { resolveWaiterAppAccess } from "../lib/waiter-app-access";
import { WaiterShell } from "./WaiterShell";
import { WaiterDemoProvider } from "./waiter-demo";
import { WaiterTables } from "./routes/WaiterTables";
import { WaiterTableDetail } from "./routes/WaiterTableDetail";
import { WaiterOrder } from "./routes/WaiterOrder";
import { WaiterCheckout } from "./routes/WaiterCheckout";
import { WaiterOrders } from "./routes/WaiterOrders";

export function WaiterApp() {
  const { t } = useTranslation();
  const { user } = useAuth();

  const access = resolveWaiterAppAccess(user);

  if (!access.allowed) {
    // O motivo muda a acao de quem le. "Sem permissao" manda pedir permissao
    // ao gerente; para um garcom em visao de rua isso seria FALSO — ele TEM as
    // chaves de mesa, e pedi-las de novo nao destrava nada. Cada negacao conta
    // a sua propria verdade.
    const isStreetView = access.reason === "street-view";
    return (
      <div className="wt-denied" data-ui-version="2">
        <strong>
          {isStreetView
            ? t("waiter.denied.streetTitle")
            : t("waiter.denied.title")}
        </strong>
        <p>
          {isStreetView
            ? t("waiter.denied.streetBody")
            : t("waiter.denied.body")}
        </p>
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
