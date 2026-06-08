import { useAuth } from '../auth/auth-context';
import { LoginPage } from '../auth/LoginPage';
import { OperationalDashboard } from '../pages/OperationalDashboard';

export function App() {
  const { token, user, loading } = useAuth();

  if (loading) {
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

  if (!token || !user) {
    return <LoginPage />;
  }

  return <OperationalDashboard />;
}