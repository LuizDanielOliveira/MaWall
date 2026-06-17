import { useAuth } from '../auth/auth-context';
import { LoginPage } from '../auth/LoginPage';
import { OperationalDashboard } from '../pages/OperationalDashboard';
import { PlatformAccountsPage } from '../pages/PlatformAccountsPage';
import { WaiterApp } from '../waiter/WaiterApp';
import { isWaiterOnly } from '../waiter/waiter-data';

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

export function App() {
  const { token, user, loading } = useAuth();

  if (loading) {
    return <BootScreen />;
  }

  if (!token || !user) {
    return <LoginPage />;
  }

  const path = typeof window !== 'undefined' ? window.location.pathname : '/';

  // Área da plataforma (super-admin): criação/gestão de contas de clientes.
  if (path.startsWith('/platform')) {
    return <PlatformAccountsPage />;
  }

  // Modo aplicativo do garçom (mobile-first, instalável). Subtree isolado —
  // o dashboard administrativo não é montado aqui.
  if (path.startsWith('/waiter')) {
    return <WaiterApp />;
  }

  // Garçom "puro" cai direto no app de salão, sem ver o dashboard.
  if (isWaiterOnly(user)) {
    window.location.replace('/waiter/tables');
    return <BootScreen />;
  }

  return <OperationalDashboard />;
}
