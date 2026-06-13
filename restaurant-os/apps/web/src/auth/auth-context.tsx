import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { api, type AuthUser } from '../lib/api';
import { tokenStorage } from '../lib/token-storage';

/** Cross-fade cinematográfico entre login e dashboard (View Transitions API). */
function withViewTransition(update: () => void) {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => void;
  };
  const reduce =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (doc.startViewTransition && !reduce) {
    doc.startViewTransition(() => flushSync(update));
  } else {
    update();
  }
}

type AuthContextValue = {
  token: string | null;
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => tokenStorage.get());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(Boolean(tokenStorage.get()));
  const [error, setError] = useState<string | null>(null);

  const loadUser = useCallback(async (accessToken: string) => {
    setLoading(true);
    setError(null);

    try {
      const currentUser = await api.me(accessToken);
      withViewTransition(() => setUser(currentUser));
    } catch (err) {
      tokenStorage.clear();
      setToken(null);
      setUser(null);
      setError(err instanceof Error ? err.message : 'Erro ao carregar usuário');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const storedToken = tokenStorage.get();

    if (!storedToken) {
      setLoading(false);
      return;
    }

    void loadUser(storedToken);
  }, [loadUser]);

  const login = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      setError(null);

      try {
        const response = await api.login(email, password);
        tokenStorage.set(response.accessToken);
        setToken(response.accessToken);
        await loadUser(response.accessToken);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao fazer login');
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [loadUser],
  );

  const logout = useCallback(() => {
    tokenStorage.clear();
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      loading,
      error,
      login,
      logout,
    }),
    [token, user, loading, error, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider');
  }

  return context;
}