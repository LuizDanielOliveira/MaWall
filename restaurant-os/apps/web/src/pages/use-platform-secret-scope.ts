import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "../auth/use-auth";
import { onAuthExpired } from "../lib/api";
import { authenticationContextReady } from "../lib/authentication-transition";
import {
  authorizationFingerprint,
  onAuthenticationTransition,
  onAuthorizationInvalidated,
  readAuthenticationTransition,
} from "../lib/authorization-session";

// Secret-producing requests have no replay receipt and never enter query caches.
export function usePlatformSecretScope(
  target: string,
  onDiscard: (reason?: "context" | "close") => void,
) {
  const auth = useAuth();
  const identity = `${auth.sessionVersion}:${auth.authorizationIdentity}:${auth.user ? authorizationFingerprint(auth.user) : ""}:${target}`;
  const current = useRef({ identity, auth, onDiscard });
  current.current = { identity, auth, onDiscard };
  const epoch = useRef(0);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const blockedRevision = useRef<number | null>(null);
  const transition = useRef(readAuthenticationTransition()[2]);
  const [blocked, setBlocked] = useState(false);
  const previousIdentity = useRef(identity);
  const discard = useCallback((reason: "context" | "close" = "close") => {
    epoch.current += 1;
    request.current?.abort();
    request.current = null;
    current.current.onDiscard(reason);
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    const block = () => {
      blockedRevision.current = current.current.auth.authorizationRevision;
      discard("context");
      setBlocked(true);
    };
    const cleanups = [
      onAuthExpired(block),
      onAuthorizationInvalidated(block),
      onAuthenticationTransition(() => {
        const generation = readAuthenticationTransition()[2];
        if (
          generation !== transition.current ||
          !authenticationContextReady(current.current.auth.user)
        )
          block();
        transition.current = generation;
      }),
    ];
    return () => {
      mounted.current = false;
      discard();
      cleanups.forEach((fn) => fn());
    };
  }, [discard]);
  useLayoutEffect(() => {
    if (previousIdentity.current !== identity) {
      previousIdentity.current = identity;
      discard("context");
    }
  }, [identity, discard]);
  useLayoutEffect(() => {
    if (
      blockedRevision.current !== null &&
      auth.authorizationRevision !== blockedRevision.current &&
      authenticationContextReady(auth.user)
    ) {
      blockedRevision.current = null;
      setBlocked(false);
    }
  }, [auth.authorizationRevision, auth.user]);
  function begin() {
    const a = current.current.auth;
    if (
      request.current ||
      blockedRevision.current !== null ||
      !a.token ||
      a.user?.isSuperAdmin !== true ||
      a.user.supportSession ||
      !authenticationContextReady(a.user)
    )
      return null;
    const controller = new AbortController();
    request.current = controller;
    const version = ++epoch.current,
      origin = current.current.identity;
    return {
      signal: controller.signal,
      current: () =>
        mounted.current &&
        version === epoch.current &&
        origin === current.current.identity &&
        !controller.signal.aborted &&
        authenticationContextReady(current.current.auth.user),
      finish: () => {
        if (request.current === controller) request.current = null;
      },
    };
  }
  return { begin, discard, blocked, actorScope: auth.user?.id ?? "", identity };
}
