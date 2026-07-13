import { lazy, Suspense, type ReactNode } from "react";
import { useAuth } from "../auth/auth-context";
import { LoginPage } from "../auth/LoginPage";
import { RecoveryCodesPage } from "../auth/RecoveryCodesPage";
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

function BootScreen() {
  return (
    <main className="boot-screen">
      <div className="boot-card">
        <div className="boot-spinner" />
        <strong>Carregando Restaurant OS</strong>
        <span>Preparando operação...</span>
      </div>
    </main>
  );
}

function LazyScreen({ children }: { children: ReactNode }) {
  return <Suspense fallback={<BootScreen />}>{children}</Suspense>;
}

export function App() {
  const { token, user, initializing, recoveryCodes } = useAuth();

  if (recoveryCodes) {
    return <RecoveryCodesPage />;
  }

  if (initializing) {
    return <BootScreen />;
  }

  if (!token || !user) {
    return <LoginPage />;
  }

  const path = typeof window !== "undefined" ? window.location.pathname : "/";

  // Área da plataforma (super-admin): criação/gestão de contas de clientes.
  if (path.startsWith("/platform")) {
    return (
      <LazyScreen>
        <PlatformAccountsPage />
      </LazyScreen>
    );
  }

  // Modo aplicativo do garçom (mobile-first, instalável). Subtree isolado —
  // o dashboard administrativo não é montado aqui.
  if (path.startsWith("/waiter")) {
    return (
      <LazyScreen>
        <WaiterApp />
      </LazyScreen>
    );
  }

  // Garçom "puro" cai direto no app de salão, sem ver o dashboard.
  if (isWaiterOnly(user)) {
    window.location.replace("/waiter/tables");
    return <BootScreen />;
  }

  return (
    <LazyScreen>
      <OperationalDashboard />
    </LazyScreen>
  );
}
