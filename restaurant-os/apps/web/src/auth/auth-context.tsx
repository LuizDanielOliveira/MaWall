import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  api,
  onAuthExpired,
  resetAuthSessionState,
  type AuthUser,
  type LoginResponse,
  type MfaFactorType,
} from "../lib/api";
import { clearSessionQueryCache } from "../lib/session-query-isolation";

/**
 * Sentinela de sessão. O access token vive apenas em cookie httpOnly (inacessível
 * ao JS), então o front não guarda o token de verdade — usa este marcador só para
 * sinalizar "logado" aos componentes que ainda recebem `token`.
 */
const COOKIE_SESSION = "cookie";

/** Cross-fade cinematográfico entre login e dashboard (View Transitions API). */
function withViewTransition(update: () => void) {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => void;
  };
  const reduce =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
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
  initializing: boolean;
  error: string | null;
  notice: string | null;
  recoveryCodes: {
    codes: string[];
    reauthenticationRequired: boolean;
  } | null;
  login: (
    email: string,
    password: string,
    remember?: boolean,
  ) => Promise<LoginResponse>;
  completeMfaLogin: (
    challengeToken: string,
    type: MfaFactorType,
    code: string,
  ) => Promise<void>;
  presentRecoveryCodes: (
    codes: string[],
    reauthenticationRequired: boolean,
  ) => void;
  acknowledgeRecoveryCodes: () => void;
  requireReauthentication: (message: string) => void;
  clearAuthMessages: () => void;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [initializing, setInitializing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<{
    codes: string[];
    reauthenticationRequired: boolean;
  } | null>(null);
  const authenticatedRef = useRef(false);
  const isolateSessionQueries = useCallback(() => {
    void clearSessionQueryCache(queryClient);
  }, [queryClient]);

  useEffect(
    () =>
      onAuthExpired(() => {
        isolateSessionQueries();
        const wasAuthenticated = authenticatedRef.current;
        authenticatedRef.current = false;
        withViewTransition(() => {
          setToken(null);
          setUser(null);
          setLoading(false);
          setInitializing(false);
          setError(
            wasAuthenticated
              ? "Sua sessão expirou. Entre novamente para continuar."
              : null,
          );
        });
      }),
    [isolateSessionQueries],
  );

  // Restaura a sessão pelo cookie (api.me tenta refresh automático no 401).
  useEffect(() => {
    let active = true;
    isolateSessionQueries();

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
        if (active) {
          setLoading(false);
          setInitializing(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [isolateSessionQueries]);

  const login = useCallback(
    async (email: string, password: string, remember = false) => {
      isolateSessionQueries();
      setLoading(true);
      setError(null);
      setNotice(null);

      try {
        const response = await api.login(email, password, remember);
        if (!response.mfaRequired) {
          authenticatedRef.current = true;
          withViewTransition(() => {
            setUser(response.user);
            setToken(COOKIE_SESSION);
          });
        }
        return response;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erro ao fazer login");
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [isolateSessionQueries],
  );

  const completeMfaLogin = useCallback(
    async (challengeToken: string, type: MfaFactorType, code: string) => {
      isolateSessionQueries();
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const response = await api.completeMfaLogin(challengeToken, type, code);
        authenticatedRef.current = true;
        withViewTransition(() => {
          setUser(response.user);
          setToken(COOKIE_SESSION);
        });
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Erro ao confirmar o segundo fator",
        );
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [isolateSessionQueries],
  );

  const presentRecoveryCodes = useCallback(
    (codes: string[], reauthenticationRequired: boolean) => {
      setRecoveryCodes({
        codes: [...codes],
        reauthenticationRequired,
      });
    },
    [],
  );

  const acknowledgeRecoveryCodes = useCallback(() => {
    const mustReauthenticate = recoveryCodes?.reauthenticationRequired === true;
    setRecoveryCodes(null);
    if (!mustReauthenticate) return;

    isolateSessionQueries();
    authenticatedRef.current = false;
    resetAuthSessionState();
    setUser(null);
    setToken(null);
    setError(null);
    setNotice("MFA ativado. Entre novamente usando seu segundo fator.");
  }, [isolateSessionQueries, recoveryCodes]);

  const requireReauthentication = useCallback((message: string) => {
    isolateSessionQueries();
    void api.logout().catch(() => {
      /* o servidor ja pode ter invalidado a sessao */
    });
    resetAuthSessionState();
    authenticatedRef.current = false;
    setRecoveryCodes(null);
    setUser(null);
    setToken(null);
    setError(null);
    setNotice(message);
  }, [isolateSessionQueries]);

  const clearAuthMessages = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  const logout = useCallback(() => {
    isolateSessionQueries();
    // Encerra a sessão no servidor (limpa cookies + revoga refresh token).
    void api.logout().catch(() => {
      /* logout é best-effort no cliente */
    });
    resetAuthSessionState();
    authenticatedRef.current = false;
    setError(null);
    setNotice(null);
    setRecoveryCodes(null);
    setToken(null);
    setUser(null);
  }, [isolateSessionQueries]);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      loading,
      initializing,
      error,
      notice,
      recoveryCodes,
      login,
      completeMfaLogin,
      presentRecoveryCodes,
      acknowledgeRecoveryCodes,
      requireReauthentication,
      clearAuthMessages,
      logout,
    }),
    [
      token,
      user,
      loading,
      initializing,
      error,
      notice,
      recoveryCodes,
      login,
      completeMfaLogin,
      presentRecoveryCodes,
      acknowledgeRecoveryCodes,
      requireReauthentication,
      clearAuthMessages,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth deve ser usado dentro de AuthProvider");
  }

  return context;
}
