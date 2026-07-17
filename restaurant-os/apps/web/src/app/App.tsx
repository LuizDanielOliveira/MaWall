import { lazy, Suspense, type ReactNode } from "react";
import { useAuth } from "../auth/auth-context";
import { LoginPage } from "../auth/LoginPage";
import { RecoveryCodesPage } from "../auth/RecoveryCodesPage";
import { RestaurantBootScreen } from "../components/boot/RestaurantBootScreen";
import { isWaiterOnly } from "../waiter/waiter-data";

const OperationalDashboard = lazy(() =>
  import("../pages/OperationalDashboard").then((module) => ({
    default: module.OperationalDashboard,
  })),
);
const PlatformAccountsPage = lazy(() =>
  import("../pages/PlatformAccountsPage").then((module) => ({
    default: module.PlatformAccountsPage,
  })),
);
const WaiterApp = lazy(() =>
  import("../waiter/WaiterApp").then((module) => ({
    default: module.WaiterApp,
  })),
);

function LazyScreen({
  children,
  routePath,
}: {
  children: ReactNode;
  routePath: string;
}) {
  return (
    <Suspense fallback={<RestaurantBootScreen routePath={routePath} />}>
      {children}
    </Suspense>
  );
}

export function App() {
  const { token, user, initializing, recoveryCodes } = useAuth();
  const path = typeof window !== "undefined" ? window.location.pathname : "/";

  if (recoveryCodes) {
    return <RecoveryCodesPage />;
  }

  if (initializing) {
    return <RestaurantBootScreen routePath={path} phase="session" />;
  }

  if (!token || !user) {
    return <LoginPage />;
  }

  // Área da plataforma (super-admin): criação/gestão de contas de clientes.
  if (path.startsWith("/platform")) {
    return (
      <LazyScreen routePath={path}>
        <PlatformAccountsPage />
      </LazyScreen>
    );
  }

  // Modo aplicativo do garçom (mobile-first, instalável). Subtree isolado —
  // o dashboard administrativo não é montado aqui.
  if (path.startsWith("/waiter")) {
    return (
      <LazyScreen routePath={path}>
        <WaiterApp />
      </LazyScreen>
    );
  }

  // Garçom "puro" cai direto no app de salão, sem ver o dashboard.
  if (isWaiterOnly(user)) {
    window.location.replace("/waiter/tables");
    return <RestaurantBootScreen routePath="/waiter/tables" phase="redirect" />;
  }

  return (
    <LazyScreen routePath={path}>
      <OperationalDashboard />
    </LazyScreen>
  );
}
