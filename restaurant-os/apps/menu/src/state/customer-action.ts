export type CustomerAction = { kind: 'verify-email' | 'reset-password'; token: string | null };

/** Mail proofs stay in memory and never enter router state, storage or query strings. */
export function readCustomerAction(hash: string): CustomerAction | null {
  const params = new URLSearchParams(hash.slice(1));
  const kind = params.get('customer-action');
  if (kind !== 'verify-email' && kind !== 'reset-password') return null;
  const token = params.get('token');
  return { kind, token: token && /^[A-Za-z0-9_-]{32,512}$/.test(token) ? token : null };
}
export function captureCustomerAction(location: Pick<Location, 'hash' | 'pathname' | 'search'>, history: Pick<History, 'state' | 'replaceState'>): CustomerAction | null {
  const action = readCustomerAction(location.hash);
  if (action) history.replaceState(history.state, '', location.pathname + location.search);
  return action;
}
