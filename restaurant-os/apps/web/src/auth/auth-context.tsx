import { useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { AuthContext } from "./use-auth";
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
import {
  authorizationFingerprint,
  decideAuthorizationAdvance,
  onAuthorizationInvalidated,
  advanceAuthenticationTransition,
  readAuthenticationTransition,
} from "../lib/authorization-session";
import { safeAuthErrorMessage } from "../lib/async-auth-error-message";
import type { SafeAuthErrorMessageOptions } from "../lib/auth-error-message.js";
import { isLowPowerMode } from "../design-system/v2/theme";
import {
  beginLogoutIntent,
  clearLogoutIntent,
  onLogoutIntent,
  readLogoutIntent,
  settleLogoutIntent,
  type LogoutIntent,
} from "./logout-intent";

/**
 * Sentinela de sessao. O access token vive apenas em cookie httpOnly (inacessivel
 * ao JS), entao o front nao guarda o token de verdade — usa este marcador so para
 * sinalizar "logado" aos componentes que ainda recebem `token`.
 */
const COOKIE_SESSION = "cookie";
const LoginWelcome = lazy(() =>
  import("./LoginWelcome").catch(() => ({ default: () => null })),
);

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
  // Modo leve (Mac Intel): entra direto, sem o cruzamento com desfoque da
  // tela inteira (`isLowPowerMode`, design-system/v2/theme.ts).
  if (doc.startViewTransition && !reduce && !isLowPowerMode()) {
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

/** Visual feedback must never delay or reject an authenticated session. */
function notifyLoginSuccess(
  user: AuthUser,
  callback?: (user: AuthUser) => Promise<void> | void,
) {
  try {
    void Promise.resolve(callback?.(user)).catch(() => undefined);
  } catch {
    // The server already authenticated: an optional animation is best effort.
  }
}

export type AuthContextValue = {
  token: string | null;
  user: AuthUser | null;
  /** Changes only when a session is replaced, never for an ordinary /me. */
  sessionVersion: number;
  /** Advances only after confirmed HTTP authorization in this session. */
  authorizationRevision: number;
  /**
   * QUEM VOCE E E O QUE VOCE PODE — e SO isso.
   *
   * `authorizationRevision` avanca a cada `/me` confirmado, inclusive quando
   * nada mudou: o realtime precisa desse pulso para liberar um socket que
   * espera verificacao. Quem usa o numero como CHAVE DE MONTAGEM precisa do
   * outro significado, e confundir os dois custou caro.
   *
   * Ate 09/09/2026 o salao 3D montava `<FloorStudioBridge key={...revision}>` e
   * incluia a revisao na chave da consulta. Como o intervalo de `/me` e de 30 s,
   * a cada 30 segundos a ponte inteira desmontava: a consulta perdia o dado, o
   * painel "Carregando dados" voltava, o `<canvas>` era destruido e um contexto
   * WebGL novo era criado. Passado o limite de contextos do navegador, o
   * Chromium comecava a derrubar os antigos — dai a enxurrada de
   * `THREE.WebGLRenderer: Context Lost.` no console e a sensacao de 15 fps.
   *
   * Esta identidade avanca so quando a impressao digital da autorizacao muda —
   * a MESMA condicao que ja decidia limpar o cache de sessao.
   */
  authorizationIdentity: number;
  revalidateAuthorization: () => Promise<boolean>;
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
    beforeCommit?: (user: AuthUser) => Promise<void> | void,
  ) => Promise<LoginResponse>;
  completeMfaLogin: (
    challengeToken: string,
    type: MfaFactorType,
    code: string,
    beforeCommit?: (user: AuthUser) => Promise<void> | void,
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
  logoutIntent: LogoutIntent | null;
  logoutInFlight: boolean;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [sessionVersion, setSessionVersion] = useState(0);
  const [authorizationRevision, setAuthorizationRevision] = useState(0);
  const [authorizationIdentity, setAuthorizationIdentity] = useState(0);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loginWelcome, setLoginWelcome] = useState<AuthUser | null>(null);
  const dismissLoginWelcome = useCallback(() => setLoginWelcome(null), []);
  const presentLoginWelcome = useCallback((nextUser: AuthUser) => {
    setLoginWelcome(
      !nextUser.mustChangePassword &&
        !isLowPowerMode() &&
        !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        ? nextUser
        : null,
    );
  }, []);
  const [loading, setLoading] = useState(true);
  const [initializing, setInitializing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [logoutIntent, setLogoutIntent] = useState(readLogoutIntent);
  const [logoutInFlight, setLogoutInFlight] = useState(false);
  const logoutRequestRef = useRef<Promise<void> | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<{
    codes: string[];
    reauthenticationRequired: boolean;
  } | null>(null);
  const authenticatedRef = useRef(false);
  const authorizationSessionEpochRef = useRef(0);
  const authorizationFingerprintRef = useRef<string | null>(null);
  const authorizationRefreshRef = useRef<Promise<boolean> | null>(null);
  const authorizationRefreshQueuedRef = useRef(false);
  const isolateSessionQueries = useCallback(() => {
    void clearSessionQueryCache(queryClient);
  }, [queryClient]);
  const invalidateAuthorizationReads = useCallback(() => {
    authorizationSessionEpochRef.current += 1;
    authorizationRefreshRef.current = null;
    authorizationRefreshQueuedRef.current = false;
  }, []);
  const transitionCookies = useCallback(
    (generation?: number) => {
      // A /me started while cookies were being replaced cannot settle the
      // uncertainty after a failed replacement. Require a new HTTP read.
      invalidateAuthorizationReads();
      return advanceAuthenticationTransition(undefined, generation);
    },
    [invalidateAuthorizationReads],
  );
  const reportAuthenticationError = useCallback(
    async (cause: unknown, options: SafeAuthErrorMessageOptions) => {
      const epoch = authorizationSessionEpochRef.current;
      const scope = JSON.stringify(readAuthenticationTransition());
      const message = await safeAuthErrorMessage(cause, options);
      if (
        epoch === authorizationSessionEpochRef.current &&
        scope === JSON.stringify(readAuthenticationTransition())
      )
        setError(message);
    },
    [],
  );
  const advanceAuthorizationSession = useCallback(
    (nextUser: AuthUser | null) => {
      invalidateAuthorizationReads();
      setSessionVersion(authorizationSessionEpochRef.current);
      authorizationFingerprintRef.current = nextUser
        ? authorizationFingerprint(nextUser)
        : null;
      // Uma leitura da sessao anterior pode continuar na rede, mas deixa de
      // bloquear o primeiro refresh da identidade nova e seu resultado e
      // descartado pelo epoch capturado em `runRefresh`.
    },
    [invalidateAuthorizationReads],
  );

  const clearLocalSession = useCallback(() => {
    isolateSessionQueries();
    resetAuthSessionState();
    advanceAuthorizationSession(null);
    authenticatedRef.current = false;
    setLoading(false);
    setInitializing(false);
    setError(null);
    setNotice(null);
    setRecoveryCodes(null);
    setToken(null);
    setUser(null);
  }, [advanceAuthorizationSession, isolateSessionQueries]);

  useEffect(() => onLogoutIntent((intent) => {
    setLogoutIntent(intent);
    if (intent) clearLocalSession();
  }), [clearLocalSession]);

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
    if (!authenticatedRef.current) return Promise.resolve(false);
    if (authorizationRefreshRef.current) {
      authorizationRefreshQueuedRef.current = true;
      return authorizationRefreshRef.current;
    }

    const runRefresh = (): Promise<boolean> => {
      authorizationRefreshQueuedRef.current = false;
      const sessionEpoch = authorizationSessionEpochRef.current;
      const refresh: Promise<boolean> = api
        .me()
        .then((currentUser) => {
          const intent = readLogoutIntent();
          if (intent) {
            setLogoutIntent(intent);
            clearLocalSession();
            return false;
          }
          if (
            !authenticatedRef.current ||
            authorizationSessionEpochRef.current !== sessionEpoch
          ) {
            return false;
          }
          const advance = decideAuthorizationAdvance(
            authorizationFingerprintRef.current,
            currentUser,
          );
          if (advance.changed) {
            isolateSessionQueries();
          }
          authorizationFingerprintRef.current = advance.fingerprint;
          advanceAuthenticationTransition(currentUser);
          // Bytes iguais, mesmo objeto: um `/me` que nao trouxe novidade nao
          // pode re-renderizar o aplicativo inteiro de 30 em 30 segundos.
          setUser((previous) =>
            previous && JSON.stringify(previous) === JSON.stringify(currentUser)
              ? previous
              : currentUser,
          );
          if (advance.verified) {
            // O PULSO: avanca sempre, e e o que destrava um socket que espera
            // verificacao (`RealtimeProvider`). Nao serve como chave de tela.
            setAuthorizationRevision((revision) => revision + 1);
            // A IDENTIDADE: avanca so quando a autorizacao mudou de verdade.
            if (advance.changed) {
              setAuthorizationIdentity((identity) => identity + 1);
            }
          }
          return advance.verified;
        })
        // 401/refresh-401 ja dispara o fluxo canonico de sessao expirada no
        // cliente HTTP. Rede/5xx nao provam revogacao e preservam o contexto.
        .catch(() => false)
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
  }, [isolateSessionQueries, clearLocalSession]);

  // A socket expiry must validate cookies after the event, even if an older
  // /me was already in flight. Session replacement invalidates both reads.
  const revalidateAuthorization = useCallback(async () => {
    const sessionEpoch = authorizationSessionEpochRef.current;
    await authorizationRefreshRef.current;
    if (
      !authenticatedRef.current ||
      authorizationSessionEpochRef.current !== sessionEpoch
    ) {
      return false;
    }
    return refreshAuthorization();
  }, [refreshAuthorization]);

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
    if (readLogoutIntent()) {
      clearLocalSession();
      return;
    }
    let active = true;
    isolateSessionQueries();
    let restoreEpoch = authorizationSessionEpochRef.current;
    const restoreTransition = readAuthenticationTransition();
    const restoreIsCurrent = () => {
      const currentTransition = readAuthenticationTransition();
      return (
        active &&
        !readLogoutIntent() &&
        restoreTransition[0] !== 1 &&
        authorizationSessionEpochRef.current === restoreEpoch &&
        currentTransition.every(
          (value, index) => value === restoreTransition[index],
        )
      );
    };

    void (async () => {
      try {
        const currentUser = await api.me();
        if (!restoreIsCurrent()) return;
        advanceAuthorizationSession(currentUser);
        restoreEpoch = authorizationSessionEpochRef.current;
        authenticatedRef.current = true;
        // Session restore still sits behind the fullscreen boot. Updating it
        // directly avoids snapshotting that boot into an auth transition.
        setUser(currentUser);
        setToken(COOKIE_SESSION);
        // Only this fresh /me can confirm the restored cookie identity. A
        // pending cookie replacement or a superseded read must stay blocked.
        advanceAuthenticationTransition(currentUser, restoreTransition[2]);
      } catch {
        if (!restoreIsCurrent()) return;
        advanceAuthorizationSession(null);
        restoreEpoch = authorizationSessionEpochRef.current;
        authenticatedRef.current = false;
        setUser(null);
        setToken(null);
      } finally {
        if (active) {
          const intent = readLogoutIntent();
          if (intent) {
            setLogoutIntent(intent);
            clearLocalSession();
          }
          const [phase, , generation] = readAuthenticationTransition();
          // The boot may finish after logout, but cannot finish a newer
          // login/MFA request that still owns the loading indicator.
          if (
            phase !== 1 &&
            ((authorizationSessionEpochRef.current === restoreEpoch &&
              generation === restoreTransition[2]) ||
              (phase === 0 && !authenticatedRef.current))
          ) {
            setLoading(false);
          }
          setInitializing(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [advanceAuthorizationSession, isolateSessionQueries, clearLocalSession]);

  const login = useCallback(
    async (
      email: string,
      password: string,
      remember = false,
      beforeCommit?: (user: AuthUser) => Promise<void> | void,
    ) => {
      const intentId = readLogoutIntent()?.id ?? null;
      const transition = transitionCookies();
      isolateSessionQueries();
      setLoading(true);
      setError(null);
      setNotice(null);

      try {
        await logoutRequestRef.current;
        if (readLogoutIntent()?.status === "pending") throw new Error("AUTH_LOGOUT_PENDING");
        const response = await api.login(email, password, remember);
        if (readAuthenticationTransition()[2] !== transition ||
            (readLogoutIntent()?.id ?? null) !== intentId) throw new Error("AUTHENTICATION_SUPERSEDED");
        if (!response.mfaRequired) {
          clearLogoutIntent(intentId);
          notifyLoginSuccess(response.user, beforeCommit);
          presentLoginWelcome(response.user);
          advanceAuthorizationSession(response.user);
          const sessionEpoch = authorizationSessionEpochRef.current;
          authenticatedRef.current = true;
          withViewTransition(() => {
            // The browser may defer this callback past a logout or another login.
            if (authorizationSessionEpochRef.current !== sessionEpoch ||
                readAuthenticationTransition()[2] !== transition) return;
            const intent = readLogoutIntent();
            if (intent) {
              setLogoutIntent(intent);
              clearLocalSession();
              return;
            }
            setUser(response.user);
            setToken(COOKIE_SESSION);
            advanceAuthenticationTransition(response.user, transition);
          });
        }
        return response;
      } catch (err) {
        if (readAuthenticationTransition()[2] === transition) {
          transitionCookies(transition);
          await reportAuthenticationError(err, {
            surface: "login",
            fallback: i18n.t("auth.errors.login"),
            translate: (key, values) =>
              i18n.t(`auth.safeErrors.${key}`, values),
          });
        }
        throw err;
      } finally {
        if (readAuthenticationTransition()[2] === transition) setLoading(false);
      }
    },
    [
      advanceAuthorizationSession,
      isolateSessionQueries,
      transitionCookies,
      reportAuthenticationError,
      presentLoginWelcome,
      clearLocalSession,
    ],
  );

  const completeMfaLogin = useCallback(
    async (
      challengeToken: string,
      type: MfaFactorType,
      code: string,
      beforeCommit?: (user: AuthUser) => Promise<void> | void,
    ) => {
      const intentId = readLogoutIntent()?.id ?? null;
      const transition = transitionCookies();
      isolateSessionQueries();
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        await logoutRequestRef.current;
        if (readLogoutIntent()?.status === "pending") throw new Error("AUTH_LOGOUT_PENDING");
        const response = await api.completeMfaLogin(challengeToken, type, code);
        if (readAuthenticationTransition()[2] !== transition ||
            (readLogoutIntent()?.id ?? null) !== intentId) throw new Error("AUTHENTICATION_SUPERSEDED");
        clearLogoutIntent(intentId);
        notifyLoginSuccess(response.user, beforeCommit);
        presentLoginWelcome(response.user);
        advanceAuthorizationSession(response.user);
        const sessionEpoch = authorizationSessionEpochRef.current;
        authenticatedRef.current = true;
        withViewTransition(() => {
          if (authorizationSessionEpochRef.current !== sessionEpoch ||
              readAuthenticationTransition()[2] !== transition) return;
          const intent = readLogoutIntent();
          if (intent) {
            setLogoutIntent(intent);
            clearLocalSession();
            return;
          }
          setUser(response.user);
          setToken(COOKIE_SESSION);
          advanceAuthenticationTransition(response.user, transition);
        });
      } catch (err) {
        if (readAuthenticationTransition()[2] === transition) {
          transitionCookies(transition);
          await reportAuthenticationError(err, {
            surface: "mfa-login",
            fallback: i18n.t("auth.errors.mfaConfirm"),
            translate: (key, values) =>
              i18n.t(`auth.safeErrors.${key}`, values),
          });
        }
        throw err;
      } finally {
        if (readAuthenticationTransition()[2] === transition) setLoading(false);
      }
    },
    [
      advanceAuthorizationSession,
      isolateSessionQueries,
      transitionCookies,
      reportAuthenticationError,
      presentLoginWelcome,
      clearLocalSession,
    ],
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
    const transition = transitionCookies();
    isolateSessionQueries();
    try {
      await api.stopSupportSession();
    } catch (error) {
      transitionCookies(transition);
      throw error;
    }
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
      advanceAuthenticationTransition(actorUser, transition);
      setError(null);
      setNotice(null);
    } catch (error) {
      advanceAuthorizationSession(null);
      authenticatedRef.current = false;
      setUser(null);
      setToken(null);
      advanceAuthenticationTransition(null, transition);
      throw error;
    }
  }, [
    advanceAuthorizationSession,
    isolateSessionQueries,
    user?.supportSession,
    transitionCookies,
  ]);

  const logout = useCallback(() => {
    if (user?.supportSession) {
      void stopSupportSession().catch((err) => {
        return reportAuthenticationError(err, {
          surface: "support-session",
          fallback: i18n.t("supportSession.stopError"),
          translate: (key, values) => i18n.t(`auth.safeErrors.${key}`, values),
        });
      });
      return;
    }
    if (logoutRequestRef.current) return;
    // Persist intent before starting HTTP. A failed request cannot restore the
    // surviving cookie on reload; only a new explicit login/MFA removes it.
    const intent = beginLogoutIntent();
    clearLocalSession();
    setLogoutInFlight(true);
    const request = Promise.resolve().then(() => api.logout()).then(
      () => settleLogoutIntent(intent.id, true),
      () => settleLogoutIntent(intent.id, false),
    ).finally(() => {
      if (logoutRequestRef.current !== request) return;
      logoutRequestRef.current = null;
      setLogoutInFlight(false);
    });
    logoutRequestRef.current = request;
  }, [
    stopSupportSession,
    user?.supportSession,
    reportAuthenticationError,
    clearLocalSession,
  ]);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      sessionVersion,
      authorizationRevision,
      authorizationIdentity,
      revalidateAuthorization,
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
      logoutIntent,
      logoutInFlight,
    }),
    [
      token,
      user,
      sessionVersion,
      authorizationRevision,
      authorizationIdentity,
      revalidateAuthorization,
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
      logoutIntent,
      logoutInFlight,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {loginWelcome &&
        user?.id === loginWelcome.id &&
        !user.mustChangePassword && (
          <Suspense fallback={null}>
            <LoginWelcome
              user={loginWelcome}
              onComplete={dismissLoginWelcome}
            />
          </Suspense>
        )}
    </AuthContext.Provider>
  );
}
