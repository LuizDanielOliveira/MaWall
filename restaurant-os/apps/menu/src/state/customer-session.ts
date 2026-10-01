import { useCallback, useEffect, useRef, useState } from 'react';
import { apiCustomer, type CustomerSession } from '../api-customer';
import { ShopError, type Store } from '../api';

const keyOf = (scope: string) => `shop:account-session:v1:${scope}`;
const expiredKey = (scope: string) => `shop:account-expired:v1:${scope}`;
function sessionExpired(scope: string) { try { return sessionStorage.getItem(expiredKey(scope)) === '1'; } catch { return false; } }
function writeExpired(scope: string, expired: boolean) { try { if (expired) sessionStorage.setItem(expiredKey(scope), '1'); else sessionStorage.removeItem(expiredKey(scope)); } catch { /* Same-tab state still works. */ } }
/** Legacy short access proof only. Persistent authority is the HttpOnly revocable server cookie. */
export function readCustomerSession(scope: string): string | null {
  try { const token = sessionStorage.getItem(keyOf(scope)); return token && token.length >= 20 && token.length <= 2048 && /^[\w.~-]+$/.test(token) ? token : null; } catch { return null; }
}
export function writeCustomerSession(scope: string, token: string | null) {
  try { if (token) sessionStorage.setItem(keyOf(scope), token); else sessionStorage.removeItem(keyOf(scope)); } catch { /* Verified access works in memory. */ }
}
export function customerCsrf(scope: string, previousRefs: string[] = []): string | null {
  for (const ref of [scope, ...previousRefs].slice(0, 9)) {
    if (!/^[A-Za-z0-9_-]{22}$/.test(ref)) continue;
    const names = [`__Secure-mw_customer_csrf_${ref}`, `mw_customer_csrf_${ref}`];
    for (const part of document.cookie.split(';')) {
      const [name, value] = part.trim().split('=');
      if (names.includes(name) && /^[A-Za-z0-9._~-]{20,2048}$/.test(value ?? '')) return value;
    }
  }
  return null;
}
const expired = (error: unknown) => error instanceof ShopError && (error.status === 401 || error.status === 403);

export function useCustomerSession(store: Store | null) {
  const [account, setCurrent] = useState<CustomerSession | null>(null);
  const [accountScope, setAccountScope] = useState('');
  const [loading, setLoading] = useState(false);
  const [restoreIssue, setRestoreIssue] = useState<'unavailable' | 'expired' | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const revision = useRef(0);
  const refreshPending = useRef<Promise<void> | null>(null);
  const currentAccount = useRef(account); currentAccount.current = account;
  const scope = store?.tenantRef ?? store?.slug ?? '';
  const slug = store?.slug;
  const enabled = store?.capabilities.customerLogin === true;
  const cookieRefs = useRef(store?.customerSessionTenantRefs ?? []); cookieRefs.current = store?.customerSessionTenantRefs ?? [];
  const setAccount = useCallback((next: CustomerSession | null) => {
    const previous = currentAccount.current;
    if (next && previous && next.token === previous.token && next.customerContextRef === previous.customerContextRef) next = { ...previous, ...next };
    currentAccount.current = next;
    revision.current += 1; setLoading(false); setRestoreIssue(null); setAccountScope(scope); setCurrent(next);
    if (scope) { writeCustomerSession(scope, next?.persistent ? null : next?.token ?? null); writeExpired(scope, false); }
  }, [scope]);

  const refresh = useCallback(async () => {
    if (refreshPending.current) return refreshPending.current;
    const csrf = customerCsrf(scope, cookieRefs.current) ?? currentAccount.current?.csrfToken;
    if (!slug || !enabled || !csrf) return;
    const currentRevision = revision.current;
    const task = (async () => {
      try {
        const session = await apiCustomer.refreshSession(slug, csrf);
        const profile = await apiCustomer.me(slug, session.token);
        if (revision.current !== currentRevision) return;
        writeCustomerSession(scope, null); writeExpired(scope, false); setCurrent({ ...session, ...profile }); setRestoreIssue(null);
      } catch (error) {
        if (revision.current !== currentRevision) return;
        if (expired(error)) { setCurrent(null); writeCustomerSession(scope, null); writeExpired(scope, true); }
        setRestoreIssue(expired(error) ? 'expired' : 'unavailable');
      }
    })();
    refreshPending.current = task;
    try { await task; } finally { if (refreshPending.current === task) refreshPending.current = null; }
  }, [slug, scope, enabled]);
  const expireAccount = useCallback(() => {
    if (currentAccount.current?.persistent) {
      const currentRevision = revision.current; setLoading(true);
      void refresh().finally(() => { if (revision.current === currentRevision) setLoading(false); });
      return;
    }
    setAccount(null); setRestoreIssue('expired'); if (scope) writeExpired(scope, true);
  }, [scope, setAccount, refresh]);

  useEffect(() => {
    const currentRevision = ++revision.current;
    setAccountScope(scope); setCurrent(null); setRestoreIssue(null); refreshPending.current = null;
    if (!slug || !scope || !enabled) { setLoading(false); return; }
    const csrf = customerCsrf(scope, cookieRefs.current);
    const token = readCustomerSession(scope);
    if (!csrf && !token) { setLoading(false); if (sessionExpired(scope)) setRestoreIssue('expired'); return; }
    const controller = new AbortController(); setLoading(true);
    const isCurrent = () => !controller.signal.aborted && revision.current === currentRevision;
    void (async () => {
      try {
        const session = csrf ? await apiCustomer.refreshSession(slug, csrf, controller.signal) : { token: token! };
        const profile = await apiCustomer.me(slug, session.token, controller.signal);
        if (isCurrent()) { setCurrent({ ...session, ...profile }); if ('persistent' in session && session.persistent) writeCustomerSession(scope, null); }
      } catch (error) {
        if (!isCurrent()) return;
        if (expired(error)) { writeCustomerSession(scope, null); writeExpired(scope, true); }
        setRestoreIssue(expired(error) ? 'expired' : 'unavailable');
      } finally { if (isCurrent()) setLoading(false); }
    })();
    return () => { controller.abort(); revision.current += 1; };
  }, [slug, scope, enabled, restoreAttempt]);

  useEffect(() => {
    if (!account?.persistent || !account.sessionExpiresAt) return;
    const timeout = window.setTimeout(() => { void refresh(); }, Math.max(1_000, Date.parse(account.sessionExpiresAt) - Date.now() - 60_000));
    const focus = () => { if (document.visibilityState === 'visible' && Date.parse(currentAccount.current?.sessionExpiresAt ?? '') - Date.now() < 60_000) void refresh(); };
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus);
    return () => { window.clearTimeout(timeout); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus); };
  }, [account?.persistent, account?.sessionExpiresAt, refresh]);
  useEffect(() => {
    if (!enabled || !scope || typeof window.BroadcastChannel !== 'function') return;
    const channel = new window.BroadcastChannel(`shop:customer-session:${scope}`);
    channel.onmessage = event => { if (event.data === 'logout') setAccount(null); };
    return () => channel.close();
  }, [scope, enabled, setAccount]);
  const retryRestore = useCallback(() => setRestoreAttempt(value => value + 1), []);
  const continueAsVisitor = useCallback(() => setAccount(null), [setAccount]);
  const logout = useCallback(async () => {
    if (!slug || !account) return false;
    const currentRevision = revision.current;
    try {
      const csrf = customerCsrf(scope, cookieRefs.current) ?? account.csrfToken;
      if (account.persistent && csrf) await apiCustomer.logoutSession(slug, csrf);
      else await apiCustomer.logout(slug, account.token);
    } catch (error) { if (account.persistent || !expired(error)) throw error; }
    if (revision.current !== currentRevision) return false;
    setAccount(null);
    if (typeof window.BroadcastChannel === 'function') { const channel = new window.BroadcastChannel(`shop:customer-session:${scope}`); channel.postMessage('logout'); channel.close(); }
    return true;
  }, [slug, scope, account, setAccount]);
  return { account: enabled && accountScope === scope ? account : null, setAccount,
    loading: loading || (enabled && accountScope !== scope),
    restoreIssue: enabled && accountScope === scope ? restoreIssue : null,
    retryRestore, continueAsVisitor, expireAccount, logout };
}
