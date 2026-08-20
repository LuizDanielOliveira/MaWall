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
import i18n from "../i18n";
import { onAuthorizationInvalidated } from "../lib/authorization-session";
import { safeAuthErrorMessage } from "../lib/auth-error-message.js";

/**
 * Sentinela de sessao. O access token vive apenas em cookie httpOnly (inacessivel
 * ao JS), entao o front nao guarda o token de verdade — usa este marcador so para
 * sinalizar "logado" aos componentes que ainda recebem `token`.
 */
const COOKIE_SESSION = "cookie";

function authorizationFingerprint(user: AuthUser) {
  return JSON.stringify([
    user.id,
    user.tenantId,
    user.branchId,
    user.status ?? null,
    user.operationalView ?? null,
    user.isSuperAdmin === true,
    user.supportSession?.id ?? null,
    user.supportSession?.actorUserId ?? null,
    user.supportSession?.subjectUserId ?? null,
    [...user.roles].sort(),
    [...user.permissions].sort(),
  ]);
}

/** Cross-fade cinematografico entre login e dashboard (View Transitions API). */
function withViewTransition(update: () => void) {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => {
      finished?: Promise<unknown>;
    };
  };
  const reduce =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (doc.startViewTransition && !reduce) {
    const root = document.documentElement;
    const transitionClass = "ros-auth-transition";
    const cleanup = () => root.classList.remove(transitionClass);
    root.classList.add(transitionClass);
    try {
      const transition = doc.startViewTransition(() => flushSync(update));
      if (transition.finished) {
        void transition.finished.then(cleanup, cleanup);
      } else {
        window.setTimeout(cleanup, 680);
      }
    } catch {
      cleanup();
      update();
    }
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
    beforeCommit?: () => Promise<void> | void,
  ) => Promise<LoginResponse>;
  completeMfaLogin: (
    challengeToken: string,
    type: MfaFactorType,
    code: string,
    beforeCommit?: () => Promise<void> | void,
  ) => Promise<void>;
  presentRecoveryCodes: (
    codes: string[],
    reauthenticationRequired: boolean,
  ) => void;
  acknowledgeRecoveryCodes: () => void;
  requireReauthentication: (message: string) => void;
  clearAuthMessages: () => void;
  stopSupportSession: () => Promise<void>;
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
  const authorizationSessionEpochRef = useRef(0);
  const authorizationFingerprintRef = useRef<string | null>(null);
  const authorizationRefreshRef = useRef<Promise<void> | null>(null);
  const authorizationRefreshQueuedRef = useRef(false);
  const isolateSessionQueries = useCallback(() => {
    void clearSessionQueryCache(queryClient);
  }, [queryClient]);
  const advanceAuthorizationSession = useCallback(
    (nextUser: AuthUser | null) => {
      authorizationSessionEpochRef.current += 1;
      authorizationFingerprintRef.current = nextUser
        ? authorizationFingerprint(nextUser)
        : null;
      // Uma leitura da sessao anterior pode continuar na rede, mas deixa de
      // bloquear o primeiro refresh da identidade nova e seu resultado e
      // descartado pelo epoch capturado em `runRefresh`.
      authorizationRefreshRef.current = null;
      authorizationRefreshQueuedRef.current = false;
    },
    [],
  );

  useEffect(
    () =>
      onAuthExpired(() => {
        isolateSessionQueries();
        const wasAuthenticated = authenticatedRef.current;
        advanceAuthorizationSession(null);
        authenticatedRef.current = false;
        withViewTransition(() => {
          setToken(null);
          setUser(null);
          setLoading(false);
          setInitializing(false);
          setError(wasAuthenticated ? i18n.t("auth.session.expired") : null);
        });
      }),
    [advanceAuthorizationSession, isolateSessionQueries],
  );

  const refreshAuthorization = useCallback(() => {
    if (!authenticatedRef.current) return Promise.resolve();
    if (authorizationRefreshRef.current) {
      authorizationRefreshQueuedRef.current = true;
      return authorizationRefreshRef.current;
    }

    const runRefresh = (): Promise<void> => {
      authorizationRefreshQueuedRef.current = false;
      const sessionEpoch = authorizationSessionEpochRef.current;
      const refresh: Promise<void> = api
        .me()
        .then((currentUser) => {
          if (
            !authenticatedRef.current ||
            authorizationSessionEpochRef.current !== sessionEpoch
          ) {
            return;
          }
          const nextFingerprint = authorizationFingerprint(currentUser);
          if (authorizationFingerprintRef.current !== nextFingerprint) {
            isolateSessionQueries();
          }
          authorizationFingerprintRef.current = nextFingerprint;
          setUser(currentUser);
        })
        // 401/refresh-401 ja dispara o fluxo canonico de sessao expirada no
        // cliente HTTP. Rede/5xx nao provam revogacao e preservam o contexto.
        .catch(() => undefined)
        .finally(() => {
          if (authorizationRefreshRef.current !== refresh) return;
          authorizationRefreshRef.current = null;
          if (
            authorizationRefreshQueuedRef.current &&
            authenticatedRef.current
          ) {
            void runRefresh();
          }
        });
      authorizationRefreshRef.current = refresh;
      return refresh;
    };

    return runRefresh();
  }, [isolateSessionQueries]);

  useEffect(() => {
    if (!token || !user?.id) return;
    const refreshOnFocus = () => {
      void refreshAuthorization();
    };
    const refreshOnVisibility = () => {
      if (document.visibilityState === "visible") refreshOnFocus();
    };
    const interval = window.setInterval(refreshOnFocus, 30_000);
    const unsubscribe = onAuthorizationInvalidated(refreshOnFocus);
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnVisibility);
    return () => {
      window.clearInterval(interval);
      unsubscribe();
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnVisibility);
    };
  }, [refreshAuthorization, token, user?.id]);

  // Restaura a sessao pelo cookie (api.me tenta refresh automatico no 401).
  useEffect(() => {
    let active = true;
    isolateSessionQueries();

    void (async () => {
      try {
        const currentUser = await api.me();
        if (!active) return;
        advanceAuthorizationSession(currentUser);
        authenticatedRef.current = true;
        // Session restore still sits behind the fullscreen boot. Updating it
        // directly avoids snapshotting that boot into an auth transition.
        setUser(currentUser);
        setToken(COOKIE_SESSION);
      } catch {
        if (!active) return;
        advanceAuthorizationSession(null);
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
  }, [advanceAuthorizationSession, isolateSessionQueries]);

  const login = useCallback(
    async (
      email: string,
      password: string,
      remember = false,
      beforeCommit?: () => Promise<void> | void,
    ) => {
      isolateSessionQueries();
      setLoading(true);
      setError(null);
      setNotice(null);

      try {
        const response = await api.login(email, password, remember);
        if (!response.mfaRequired) {
          // Deixa a tela de login celebrar o sucesso antes do cross-fade.
          await beforeCommit?.();
          advanceAuthorizationSession(response.user);
          authenticatedRef.current = true;
          withViewTransition(() => {
            setUser(response.user);
            setToken(COOKIE_SESSION);
          });
        }
        return response;
      } catch (err) {
        setError(
          safeAuthErrorMessage(err, {
            surface: "login",
            fallback: i18n.t("auth.errors.login"),
            translate: (key, values) =>
              i18n.t(`auth.safeErrors.${key}`, values),
          }),
        );
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [advanceAuthorizationSession, isolateSessionQueries],
  );

  const completeMfaLogin = useCallback(
    async (
      challengeToken: string,
      type: MfaFactorType,
      code: string,
      beforeCommit?: () => Promise<void> | void,
    ) => {
      isolateSessionQueries();
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const response = await api.completeMfaLogin(challengeToken, type, code);
        await beforeCommit?.();
        advanceAuthorizationSession(response.user);
        authenticatedRef.current = true;
        withViewTransition(() => {
          setUser(response.user);
          setToken(COOKIE_SESSION);
        });
      } catch (err) {
        setError(
          safeAuthErrorMessage(err, {
            surface: "mfa-login",
            fallback: i18n.t("auth.errors.mfaConfirm"),
            translate: (key, values) =>
              i18n.t(`auth.safeErrors.${key}`, values),
          }),
        );
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [advanceAuthorizationSession, isolateSessionQueries],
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
    advanceAuthorizationSession(null);
    authenticatedRef.current = false;
    resetAuthSessionState();
    setUser(null);
    setToken(null);
    setError(null);
    setNotice(i18n.t("auth.mfa.enabledReauth"));
  }, [advanceAuthorizationSession, isolateSessionQueries, recoveryCodes]);

  const requireReauthentication = useCallback(
    (message: string) => {
      isolateSessionQueries();
      void api.logout().catch(() => {
        /* o servidor ja pode ter invalidado a sessao */
      });
      resetAuthSessionState();
      advanceAuthorizationSession(null);
      authenticatedRef.current = false;
      setRecoveryCodes(null);
      setUser(null);
      setToken(null);
      setError(null);
      setNotice(message);
    },
    [advanceAuthorizationSession, isolateSessionQueries],
  );

  const clearAuthMessages = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  const stopSupportSession = useCallback(async () => {
    if (!user?.supportSession) return;

    await api.stopSupportSession();
    isolateSessionQueries();
    resetAuthSessionState();

    try {
      // O access support foi removido, mas o refresh do ator continua intacto.
      // `me` recebe 401, rotaciona esse refresh e restaura a conta real.
      const actorUser = await api.me();
      advanceAuthorizationSession(actorUser);
      authenticatedRef.current = true;
      setUser(actorUser);
      setToken(COOKIE_SESSION);
      setError(null);
      setNotice(null);
    } catch (error) {
      advanceAuthorizationSession(null);
      authenticatedRef.current = false;
      setUser(null);
      setToken(null);
      throw error;
    }
  }, [
    advanceAuthorizationSession,
    isolateSessionQueries,
    user?.supportSession,
  ]);

  const logout = useCallback(() => {
    if (user?.supportSession) {
      void stopSupportSession().catch((err) => {
        setError(
          safeAuthErrorMessage(err, {
            surface: "support-session",
            fallback: i18n.t("supportSession.stopError"),
            translate: (key, values) =>
              i18n.t(`auth.safeErrors.${key}`, values),
          }),
        );
      });
      return;
    }
    isolateSessionQueries();
    // Encerra a sessao no servidor (limpa cookies + revoga refresh token).
    void api.logout().catch(() => {
      /* logout e best-effort no cliente */
    });
    resetAuthSessionState();
    advanceAuthorizationSession(null);
    authenticatedRef.current = false;
    setError(null);
    setNotice(null);
    setRecoveryCodes(null);
    setToken(null);
    setUser(null);
  }, [
    advanceAuthorizationSession,
    isolateSessionQueries,
    stopSupportSession,
    user?.supportSession,
  ]);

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
      stopSupportSession,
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
      stopSupportSession,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }

  return context;
}
