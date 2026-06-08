import { LockKeyhole, Store } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from './auth-context';

export function LoginPage() {
  const { login, loading, error } = useAuth();

  const [email, setEmail] = useState('admin@demo.com');
  const [password, setPassword] = useState('admin123');
  const [localError, setLocalError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);

    try {
      await login(email, password);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Erro ao entrar');
    }
  }

  return (
    <main className="login-page">
      <section className="login-hero">
        <div className="brand-mark">
          <Store size={32} />
        </div>

        <p className="eyebrow">Restaurant OS</p>
        <h1>Sistema operacional para restaurantes, bares e salões.</h1>
        <p className="hero-copy">
          Operação de mesas, pedidos, cozinha, bar, conta e realtime em uma base
          única. O mapa visual vem por cima dessa estrutura.
        </p>

        <div className="hero-grid">
          <span>Mapa em tempo real</span>
          <span>Cozinha/bar</span>
          <span>Pedidos</span>
          <span>Conta externa</span>
        </div>
      </section>

      <section className="login-card">
        <div className="login-card-header">
          <div className="login-icon">
            <LockKeyhole size={22} />
          </div>
          <div>
            <h2>Entrar</h2>
            <p>Acesse a operação da filial.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="login-form">
          <label>
            E-mail
            <input
              value={email}
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>

          <label>
            Senha
            <input
              value={password}
              type="password"
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>

          {(localError || error) && (
            <div className="form-error">{localError ?? error}</div>
          )}

          <button type="submit" disabled={loading}>
            {loading ? 'Entrando...' : 'Entrar no sistema'}
          </button>
        </form>
      </section>
    </main>
  );
}