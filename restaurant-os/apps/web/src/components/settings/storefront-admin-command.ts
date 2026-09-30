import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import type { StorefrontAdminRequest } from "../../lib/storefront-admin-api";
import { authorizationFingerprint } from "../../lib/authorization-session";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  authenticationContextReady,
  onAuthenticationTransition,
} from "../../lib/authentication-transition";

/** Editors are keyed by authorization identity. Attempt UUIDs exist only in editor memory. */
export function useStorefrontCommand(token: string | null) {
  const { t } = useTranslation();
  const { user, sessionVersion, authorizationIdentity } = useAuth();
  const currentUser = useRef(user);
  currentUser.current = user;
  const identity = [
    user ? authorizationFingerprint(user) : "",
    sessionVersion,
    authorizationIdentity,
  ].join(":");
  const active = useRef(identity);
  active.current = identity;
  const lifetime = useRef(new AbortController());
  const attempts = useRef(new Map<string, string>());
  const pending = useRef<AbortSignal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(!authenticationContextReady(user));
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const sync = () => {
      const ready = authenticationContextReady(currentUser.current);
      setBlocked(!ready);
      if (!ready) {
        lifetime.current.abort();
        pending.current = null;
        setBusy(false);
      } else if (lifetime.current.signal.aborted)
        lifetime.current = new AbortController();
    };
    sync();
    const unsubscribe = onAuthenticationTransition(sync);
    return () => {
      unsubscribe();
      controller.abort();
      lifetime.current.abort();
    };
  }, [identity]);
  async function run<T>(
    key: string,
    operation: (token: string, options: StorefrontAdminRequest) => Promise<T>,
  ): Promise<T | undefined> {
    if (
      !token ||
      !authenticationContextReady(user) ||
      pending.current ||
      lifetime.current.signal.aborted
    )
      return;
    const captured = identity,
      signal = lifetime.current.signal;
    let command = attempts.current.get(key);
    if (!command) {
      command = crypto.randomUUID();
      attempts.current.set(key, command);
    }
    pending.current = signal;
    setBusy(true);
    setError(null);
    try {
      signal.throwIfAborted();
      const value = await operation(token, { signal, idempotencyKey: command });
      if (signal.aborted || active.current !== captured) return;
      attempts.current.delete(key);
      return value;
    } catch (cause) {
      if (!signal.aborted && active.current === captured)
        setError(
          operatorErrorMessage(cause, t, t("storefrontV5.admin.failed")),
        );
      return;
    } finally {
      if (pending.current === signal) {
        pending.current = null;
        if (!signal.aborted && active.current === captured) setBusy(false);
      }
    }
  }
  return { identity, busy: busy || blocked, error, setError, run, blocked };
}
export function dateInput(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function dateOutput(value?: string | null) {
  return value ? new Date(value).toISOString() : null;
}
