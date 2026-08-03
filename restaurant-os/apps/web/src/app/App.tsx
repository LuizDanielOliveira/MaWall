import { lazy, Suspense, type ReactNode } from "react";
import { useAuth } from "../auth/auth-context";
import { LoginPage } from "../auth/LoginPage";
import { RecoveryCodesPage } from "../auth/RecoveryCodesPage";
import { SetPasswordPage } from "../auth/SetPasswordPage";
import { RestaurantBootScreen } from "../components/boot/RestaurantBootScreen";
import { SmallScreenGate } from "../components/layout/SmallScreenGate";
import { withLocalePart } from "../i18n";
import { useViewportAccess } from "../lib/use-viewport-access";
import { isWaiterOnly } from "../waiter/waiter-data";

const OperationalDashboard = lazy(() =>
  import("../pages/OperationalDashboard").then((module) => ({
    default: module.OperationalDashboard,
  })),
);
// O catalogo de traducao e nucleo + partes: `withLocalePart` faz a parte da
// rota chegar junto com o chunk da rota, entao a tela nunca monta com chave
// crua e ninguem baixa o texto de uma tela que nunca abriu.
const PlatformAccountsPage = lazy(
  withLocalePart("platform", () =>
    import("../pages/PlatformAccountsPage").then((module) => ({
      default: module.PlatformAccountsPage,
    })),
  ),
);
const WaiterApp = lazy(
  withLocalePart("waiter", () =>
    import("../waiter/WaiterApp").then((module) => ({
      default: module.WaiterApp,
    })),
  ),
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
  // A trava de viewport e avaliada em todo render autenticado, mas a decisao e
  // pura e vive em lib/viewport-gate — aqui so escolhemos o que montar.
  const { access, width } = useViewportAccess({ pathname: path, user });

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

  // Celular e territorio do modo garcom. Abaixo do limiar o shell operacional
  // NAO monta — nada de 12 queries pollando atras de uma tela espremida.
  if (!access.allowed) {
    return <SmallScreenGate access={access} width={width} />;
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
