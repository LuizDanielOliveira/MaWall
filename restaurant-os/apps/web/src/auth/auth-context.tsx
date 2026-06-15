import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  api,
  onAuthExpired,
  resetAuthSessionState,
  type AuthUser,
} from '../lib/api';

/**
 * Sentinela de sessão. O access token vive apenas em cookie httpOnly (inacessível
 * ao JS), então o front não guarda o token de verdade — usa este marcador só para
 * sinalizar "logado" aos componentes que ainda recebem `token`.
 */
const COOKIE_SESSION = 'cookie';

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
  login: (email: string, password: string, remember?: boolean) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const authenticatedRef = useRef(false);

  useEffect(
    () =>
      onAuthExpired(() => {
        const wasAuthenticated = authenticatedRef.current;
        authenticatedRef.current = false;
        withViewTransition(() => {
          setToken(null);
          setUser(null);
          setLoading(false);
          setError(
            wasAuthenticated
              ? 'Sua sessão expirou. Entre novamente para continuar.'
              : null,
          );
        });
      }),
    [],
  );

  // Restaura a sessão pelo cookie (api.me tenta refresh automático no 401).
  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const currentUser = await api.me();
        if (!active) return;
        authenticatedRef.current = true;
        withViewTransition(() => {
          setUser(currentUser);
          setToken(COOKIE_SESSION);
        });
      } catch {
        if (!active) return;
        authenticatedRef.current = false;
        setUser(null);
        setToken(null);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string, remember = false) => {
    setLoading(true);
    setError(null);

    try {
      const { user: loggedUser } = await api.login(email, password, remember);
      authenticatedRef.current = true;
      withViewTransition(() => {
        setUser(loggedUser);
        setToken(COOKIE_SESSION);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao fazer login');
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(() => {
    // Encerra a sessão no servidor (limpa cookies + revoga refresh token).
    void api.logout().catch(() => {
      /* logout é best-effort no cliente */
    });
    resetAuthSessionState();
    authenticatedRef.current = false;
    setError(null);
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
