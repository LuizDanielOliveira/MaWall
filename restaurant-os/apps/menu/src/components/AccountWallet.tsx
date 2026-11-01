import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { newClientRequestId } from '../api';
import { apiWallet, walletUnavailable, walletSaveRejection, type Wallet } from '../api-wallet';
import type { CustomerSession } from '../api-customer';
import { onlineCardPolicy } from '../state/online-payment';
import { loadDeviceSession } from '../state/device-session';
import { useShopShell } from '../state/shop-shell';
import { tu } from '../strings-account';
import type { CardFormHandle } from './CardPaymentForm';
import { Sheet } from './Sheet';
import '../shop-wallet.css';
const CardForm = lazy(() => import('./CardPaymentForm').then(module => ({ default: module.CardPaymentForm })));

export function AccountWallet({ account, onClose, onSaved, onAddRecoveryEmail }: { account: CustomerSession; onClose(): void; onSaved?: () => void; onAddRecoveryEmail?: () => void }) {
  const shell = useShopShell(); const store = shell.store!;
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [adding, setAdding] = useState(false); const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const form = useRef<CardFormHandle>(null); const alive = useRef(true); const running = useRef(false);
  const current = useRef(shell.account?.token); current.current = shell.account?.token;
  const saveCommand = useRef<{ token: string; key: string } | null>(null);
  const valid = () => alive.current && current.current === account.token;
  const policy = onlineCardPolicy(store.onlinePayment?.card);
  const refresh = async () => { const result = await apiWallet.list(store.slug, account.token); if (valid()) setWallet(result); };
  useEffect(() => { alive.current = true; void refresh().catch(() => { if (valid()) setError(tu.wallet.readFailed); }); return () => { alive.current = false; saveCommand.current = null; }; }, [store.slug, account.token]);
  const run = async (work: () => Promise<void>) => { if (running.current || shell.paymentOpen || !valid()) return; running.current = true; setBusy(true); setError(null); try { await work(); } catch (failure) { if (valid()) { const refused = walletSaveRejection(failure); if (refused) saveCommand.current = null; setError(refused ?? tu.wallet.changeFailed); } } finally { running.current = false; if (valid()) setBusy(false); } };
  return <Sheet title={adding ? tu.wallet.newCard : tu.options.payment} onClose={() => { if (!busy && !saveCommand.current) onClose(); }}>
    {!adding ? <div className="shop-wallet">
      {!wallet && !error ? <p role="status">{tu.wallet.loading}</p> : null}
      {wallet && !wallet.available ? <p>{walletUnavailable(wallet.reason)}</p> : null}
      {wallet?.reason === 'EMAIL_VERIFICATION_REQUIRED' && onAddRecoveryEmail ? <button type="button" className="shop-action" disabled={busy} onClick={onAddRecoveryEmail}>{account.recoveryEmailMasked ? tu.wallet.confirmEmail : tu.wallet.addEmail}</button> : null}
      {wallet ? <>
        <p>{tu.wallet.protected}</p>
        {!wallet.cards.length ? <p>{tu.wallet.empty}</p> : wallet.cards.map(card => <div className="shop-wallet__card" key={card.id}>
          <span className="shop-cardpay__mini" aria-hidden="true">{card.brand}</span><div><strong>{card.brand} ···· {card.last4}</strong><small>{tu.wallet.expires(String(card.expirationMonth).padStart(2, '0'), card.expirationYear)}</small></div>
          <button type="button" disabled={busy} onClick={() => setRemoving(card.id)}>{tu.wallet.remove}</button>
          {removing === card.id ? <div className="shop-wallet__confirmation"><p>{tu.wallet.removeQuestion}</p><button type="button" disabled={busy} onClick={() => void run(async () => { await apiWallet.remove(store.slug, account.token, card.id, newClientRequestId()); if (!valid()) return; setRemoving(null); await refresh(); onSaved?.(); })}>{tu.wallet.removeCard}</button><button type="button" disabled={busy} onClick={() => setRemoving(null)}>{tu.wallet.keep}</button></div> : null}
        </div>)}
        {wallet.available && policy.offered && policy.provider === 'mercadopago' ? <button type="button" className="shop-action" disabled={busy} onClick={() => { setConsent(false); setAdding(true); loadDeviceSession(); }}>{tu.wallet.add}</button> : wallet.available ? <p>{tu.wallet.noCard}</p> : null}
      </> : null}
      <button type="button" className="shop-account__edit" disabled={busy} onClick={() => void run(refresh)}>{tu.wallet.refresh}</button>
    </div> : <div className="shop-wallet">
      <Suspense fallback={<p role="status">{tu.wallet.fields}</p>}><CardForm ref={form} policy={{ ...policy, maxInstallments: 1 }} totalCents={0} currency={store.currency} locale={store.locale} disabled={busy || Boolean(saveCommand.current)} /></Suspense>
      <label className="shop-check"><input type="checkbox" checked={consent} disabled={busy || Boolean(saveCommand.current)} onChange={event => setConsent(event.target.checked)} /><span>{tu.wallet.consent}</span></label>
      <p>{tu.wallet.noPurchase}</p>
      <button type="button" className="shop-action" disabled={busy || !consent} onClick={() => void run(async () => {
        if (!consent || !wallet?.available) return;
        if (!saveCommand.current) { const sealed = await form.current?.seal(); if (!sealed?.token || !valid()) return; saveCommand.current = { token: sealed.token, key: newClientRequestId() }; }
        const command = saveCommand.current;
        const result = await apiWallet.save(store.slug, account.token, command.token, command.key);
        if (!valid()) return; saveCommand.current = null; setWallet(result); setAdding(false); setConsent(false); onSaved?.();
      })}>{busy ? tu.wallet.saving : saveCommand.current ? tu.wallet.confirmSave : tu.wallet.save}</button>
      <button type="button" disabled={busy || Boolean(saveCommand.current)} onClick={() => { setAdding(false); void run(refresh); }}>{tu.wallet.back}</button>
    </div>}
    {error ? <p className="shop-error" role="alert">{error}</p> : null}
  </Sheet>;
}
