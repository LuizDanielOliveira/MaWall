import { lazy, Suspense, type ReactNode } from "react";
import { useAuth } from "../auth/auth-context";
import { LoginPage } from "../auth/LoginPage";
import { RecoveryCodesPage } from "../auth/RecoveryCodesPage";
import { SetPasswordPage } from "../auth/SetPasswordPage";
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
const KdsKioskPage = lazy(() =>
  import("../kds/KdsKioskPage").then((module) => ({
    default: module.KdsKioskPage,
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

  if (path === "/auth/set-password") {
    return <SetPasswordPage />;
  }

  if (initializing) {
    return <RestaurantBootScreen routePath={path} phase="session" />;
  }

  if (!token || !user) {
    return <LoginPage />;
  }

  // Area da plataforma (super-admin): criacao/gestao de contas de clientes.
  if (path.startsWith("/platform")) {
    return (
      <LazyScreen routePath={path}>
        <PlatformAccountsPage />
      </LazyScreen>
    );
  }

  // Modo aplicativo do garcom (mobile-first, instalavel). Subtree isolado —
  // o dashboard administrativo nao e montado aqui.
  if (path.startsWith("/waiter")) {
    return (
      <LazyScreen routePath={path}>
        <WaiterApp />
      </LazyScreen>
    );
  }

  // Modo cozinha dedicado (KDS em monitor/touchscreen). Sem shell global —
  // cada monitor pode fixar uma praça via /kds?station=...
  if (path.startsWith("/kds")) {
    return (
      <LazyScreen routePath={path}>
        <KdsKioskPage />
      </LazyScreen>
    );
  }

  // Garcom "puro" cai direto no app de salao, sem ver o dashboard.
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
