import { useCallback, useEffect, useRef, useState } from 'react';
import { apiCustomer, type CustomerSession } from '../api-customer';
import { ShopError, type Store } from '../api';

const keyOf = (scope: string) => `shop:account-session:v1:${scope}`;
const expiredKey = (scope: string) => `shop:account-expired:v1:${scope}`;
function sessionExpired(scope: string) { try { return sessionStorage.getItem(expiredKey(scope)) === '1'; } catch { return false; } }
function writeExpired(scope: string, expired: boolean) { try { if (expired) sessionStorage.setItem(expiredKey(scope), '1'); else sessionStorage.removeItem(expiredKey(scope)); } catch { /* Same-tab state still holds the decision. */ } }
/** Only the opaque login proof survives reload, in this tab. No OTP or private profile is persisted. */
export function readCustomerSession(scope: string): string | null {
  try { const token = sessionStorage.getItem(keyOf(scope)); return token && token.length >= 20 && token.length <= 2048 && /^[\w.~-]+$/.test(token) ? token : null; } catch { return null; }
}
export function writeCustomerSession(scope: string, token: string | null) {
  try { if (token) sessionStorage.setItem(keyOf(scope), token); else sessionStorage.removeItem(keyOf(scope)); } catch { /* A verified session still works in memory. */ }
}
export function useCustomerSession(store: Store | null) {
  const [account, setCurrent] = useState<CustomerSession | null>(null);
  const [accountScope, setAccountScope] = useState('');
  const [loading, setLoading] = useState(false);
  const [restoreIssue, setRestoreIssue] = useState<'unavailable' | 'expired' | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const revision = useRef(0);
  const scope = store?.tenantRef ?? store?.slug ?? '';
  const slug = store?.slug;
  const enabled = store?.capabilities.customerLogin === true;
  const setAccount = useCallback((next: CustomerSession | null) => { revision.current += 1; setLoading(false); setRestoreIssue(null); setAccountScope(scope); setCurrent(next); if (scope) { writeCustomerSession(scope, next?.token ?? null); writeExpired(scope, false); } }, [scope]);
  const expireAccount = useCallback(() => { setAccount(null); setRestoreIssue('expired'); if (scope) writeExpired(scope, true); }, [scope, setAccount]);
  useEffect(() => {
    const currentRevision = ++revision.current;
    setAccountScope(scope);
    setCurrent(null);
    setRestoreIssue(null);
    if (!slug || !scope || !enabled) { setLoading(false); return; }
    const token = readCustomerSession(scope); if (!token) { setLoading(false); if (sessionExpired(scope)) setRestoreIssue('expired'); return; }
    const controller = new AbortController(); setLoading(true);
    const isCurrent = () => !controller.signal.aborted && revision.current === currentRevision;
    void apiCustomer.me(slug, token, controller.signal).then(profile => { if (isCurrent()) setCurrent({ ...profile, token }); }).catch(error => {
      if (!isCurrent()) return;
      const expired = error instanceof ShopError && (error.status === 401 || error.status === 403);
      if (expired) { writeCustomerSession(scope, null); writeExpired(scope, true); }
      setRestoreIssue(expired ? 'expired' : 'unavailable');
    }).finally(() => { if (isCurrent()) setLoading(false); });
    return () => controller.abort();
  }, [slug, scope, enabled, restoreAttempt]);
  const retryRestore = useCallback(() => setRestoreAttempt(value => value + 1), []);
  const continueAsVisitor = useCallback(() => setAccount(null), [setAccount]);
  const logout = useCallback(async () => { if (!slug || !account) return false; const currentRevision = revision.current; try { await apiCustomer.logout(slug, account.token); } catch (error) { if (!(error instanceof ShopError && error.status === 401)) throw error; } if (revision.current !== currentRevision) return false; setAccount(null); return true; }, [slug, account, setAccount]);
  return { account: enabled && accountScope === scope ? account : null, setAccount, loading,
    restoreIssue: enabled && accountScope === scope ? restoreIssue : null,
    retryRestore, continueAsVisitor, expireAccount, logout };
}
