import { useEffect, useRef, useState } from 'react';
import { ShopError } from '../api';
import type { CustomerSession } from '../api-customer';
import { apiLoyalty, type AccountLoyaltyCatalog, type AccountReward, type RewardCoupon, type RewardReceipt } from '../api-loyalty';
import { money } from '../format';
import { catalogItem } from '../state/catalog-draft';
import { copyText } from '../state/copy-text';
import { acknowledgeLoyaltyCommand, canRetryLoyaltyCommand, clearLoyaltyCommand, prepareLoyaltyCommand, readLoyaltyCommand, type LoyaltyCommand } from '../state/loyalty-command';
import { useShopShell } from '../state/shop-shell';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { tu } from '../strings-account';
import { AccountClubInvitation } from './AccountClubInvitation';
import { ClubArtwork } from './ClubArtwork';
import '../shop-loyalty-account.css';

/** Rewards belong to the authenticated account; balances and coupons always come from the API. */
export function AccountLoyalty({ account }: { account: CustomerSession }) {
  const shell = useShopShell(); const store = shell.store!;
  const scope = `${store.slug}:${account.customerContextRef}`;
  const [catalog, setCatalog] = useState<AccountLoyaltyCatalog | null>(null);
  const [loading, setLoading] = useState(true); const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<LoyaltyCommand | null>(null);
  const [choice, setChoice] = useState<AccountReward | null>(null);
  const [review, setReview] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<(RewardReceipt & { reward: AccountReward | null }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const busyRef = useRef(false);
  const identity = useRef(account.token); identity.current = account.token;
  const alive = useRef(true);
  const valid = () => alive.current && identity.current === account.token;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const abort = new AbortController(); setLoading(true); setError(null);
    try { setPending(readLoyaltyCommand(scope)); } catch { setError(tu.club.readFailed); }
    void apiLoyalty.catalog(store.slug, account.token, abort.signal).then(value => { if (!abort.signal.aborted && valid()) setCatalog(value); }).catch(() => { if (!abort.signal.aborted && valid()) setError(tu.club.catalogFailed); }).finally(() => { if (!abort.signal.aborted && valid()) setLoading(false); });
    return () => abort.abort();
  }, [scope, account.token, reload]);
  const format = (cents: number) => money(cents, { currency: store.currency, locale: store.locale });
  const date = (iso: string) => new Intl.DateTimeFormat(store.locale, { day: '2-digit', month: '2-digit', timeZone: store.timezone }).format(new Date(iso));
  const redeem = async (rewardId: string) => {
    // An existing key may still recover a receipt after the release gate closes.
    if (busyRef.current || shell.paymentOpen || (!pending && (!store.capabilities.coupon || catalog?.enabled === false))) return;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const command = prepareLoyaltyCommand(scope, rewardId); setPending(command);
      if (!canRetryLoyaltyCommand(command)) { setError(tu.club.checkFirst); return; }
      const result = await apiLoyalty.redeem(store.slug, account.token, rewardId, command.key);
      if (!valid()) return;
      // Persist the known receipt in the UI before removing the unknown-command marker.
      setReceipt({ ...result, reward: catalog?.rewards.find(item => item.id === rewardId) ?? null }); setChoice(null);
      clearLoyaltyCommand(scope, command.key); setPending(null);
      if (account.loyalty) shell.setAccount({ ...account, loyalty: { ...account.loyalty, points: result.remainingPoints } });
      setReload(value => value + 1);
    } catch (failure) {
      if (!valid()) return;
      setChoice(null);
      const refused = failure instanceof ShopError && ['LOYALTY_INSUFFICIENT_POINTS', 'LOYALTY_REWARD_UNAVAILABLE', 'LOYALTY_REDEEM_DISABLED'].includes(failure.code);
      if (refused) {
        try {
          const command = readLoyaltyCommand(scope); if (command) clearLoyaltyCommand(scope, command.key);
          setPending(null); setReload(value => value + 1);
        } catch { setError(tu.club.updateFailed); return; }
        setError(failure.code === 'LOYALTY_INSUFFICIENT_POINTS' ? tu.club.balanceChanged : tu.club.rewardUnavailable);
      } else setError(failure instanceof ShopError && failure.status === 401 ? tu.club.signInAgain : tu.club.unconfirmed);
    } finally { busyRef.current = false; if (valid()) setBusy(false); }
  };
  const useCoupon = (coupon: RewardCoupon) => {
    if (shell.paymentOpen || !store.capabilities.coupon) return;
    const item = catalogItem(shell.categories, coupon.productId);
    if (!item?.available) { setError(tu.club.productMissing); return; }
    shell.setCouponCode(coupon.code);
    if (shell.inCart(item.id)) shell.goTo({ step: 'cart' });
    else if (shell.supportsQuickAdd(item)) { if (shell.quickAdd(item)) shell.goTo({ step: 'cart' }); }
    else shell.openProduct(item);
  };
  const acknowledge = () => {
    if (!pending || busyRef.current || shell.paymentOpen) return;
    try { acknowledgeLoyaltyCommand(scope, pending.key); setPending(null); setReview(false); setError(null); }
    catch { setError(tu.club.ackFailed); }
  };
  // OS BOTOES SECUNDARIOS DO CLUBE (R5, achado A3): "Tentar novamente" e "Ja
  // conferi meus cupons" eram `<button>` sem classe — no escuro, caixa clara
  // do navegador com texto quase invisivel. `shop-club__retry` e o contorno da
  // loja (tokens nos dois temas, alvo de 44 px, texto a >= 8 px da borda).
  const pendingPanel = pending ? <div className="shop-club__pending"><p>{tu.club.pending}</p><button type="button" className="shop-action" disabled={busy || !canRetryLoyaltyCommand(pending) || shell.paymentOpen} onClick={() => void redeem(pending.rewardId)}>{busy ? tu.club.checking : tu.club.check}</button>{!canRetryLoyaltyCommand(pending) ? <><p>{tu.club.pendingHelp}</p><button type="button" className="shop-club__retry" disabled={busy || shell.paymentOpen} onClick={() => setReview(true)}>{tu.club.checked}</button></> : null}</div> : null;
  const reviewSheet = review && pending ? <Sheet title={tu.club.reviewTitle} onClose={() => setReview(false)}><div className="shop-club__confirmation"><p>{tu.club.reviewBody}</p><p>{tu.club.reviewNote}</p><small>{tu.club.reference}<code>{pending.key}</code></small><button type="button" className="shop-action" disabled={busy || shell.paymentOpen} onClick={acknowledge}>{tu.club.close}</button>{error ? <p role="alert">{error}</p> : null}</div></Sheet> : null;
  if (loading && !catalog) return <section className="shop-club" aria-label={tu.club.name}><p role="status">{tu.club.loading}</p></section>;
  if (!catalog) return <section className="shop-club" aria-label={tu.club.name}><AccountClubInvitation name={store.loyalty?.name ?? tu.club.name} mark={store.name.slice(0, 1)} detail={error ? tu.club.unavailable : undefined} />{error ? <p role="alert">{error}</p> : null}{error || pending ? <button type="button" className="shop-club__retry" onClick={() => setReload(value => value + 1)}>{tu.club.retry}</button> : null}{pendingPanel}{reviewSheet}</section>;
  const next = catalog.nextReward;
  const programEnabled = catalog.enabled ?? store.capabilities.loyalty;
  return <section className="shop-club" aria-label={catalog.name}>
    {programEnabled ? <><div className="shop-club__card shop-club__card--crafted"><span className="shop-club__mark" aria-hidden="true">{store.name.slice(0, 1)}</span><div className="shop-club__intro"><div><p className="shop-club__eyebrow">{catalog.name}{catalog.level ? tu.club.level(catalog.level) : ''}</p><h2>{catalog.points.toLocaleString(store.locale)} <span>{tu.club.points}</span></h2></div><ClubArtwork /></div>
      {next ? <><progress aria-label={tu.club.progress(next.name)} max={Math.max(1, next.costPoints)} value={Math.min(catalog.points, next.costPoints)} /><div className="shop-club__progress-caption"><p>{catalog.points >= next.costPoints ? tu.club.canRedeem(next.name) : <>{tu.club.missingLead}<strong>{(next.costPoints - catalog.points).toLocaleString(store.locale)}</strong>{tu.club.missingTail(next.name)}</>}</p><small>{next.costPoints.toLocaleString(store.locale)}</small></div></> : <p>{tu.club.ready}</p>}
    </div>
    <div className="shop-club__heading"><h3>{tu.club.exchange}</h3><span>{tu.club.rate(catalog.pointsPerReal)}</span></div></> : <AccountClubInvitation name={catalog.name} mark={store.name.slice(0, 1)} detail={catalog.points > 0 ? tu.club.kept(catalog.points.toLocaleString(store.locale)) : catalog.coupons.length ? tu.club.keptCoupons : undefined} />}
    {error ? <p className="shop-error" role="alert">{error}</p> : null}
    {!store.capabilities.coupon ? <p>{tu.club.paused}</p> : null}
    {pendingPanel}{reviewSheet}
    {programEnabled ? <div className="shop-club__rewards">{catalog.rewards.map(reward => <article className="shop-club__reward" key={reward.id}>
      <span className="shop-club__art" aria-hidden="true">{reward.imageUrl ? <img src={reward.imageUrl} alt="" loading="lazy" /> : reward.emoji || <Icon name="spark" />}</span><strong>{reward.name}</strong><span>{tu.club.pts(reward.costPoints.toLocaleString(store.locale))}</span>
      <button type="button" disabled={!store.capabilities.coupon || !reward.available || !reward.canRedeem || Boolean(pending) || busy || shell.paymentOpen} onClick={() => { setError(null); setChoice(reward); }}>{!store.capabilities.coupon || !reward.available ? tu.club.unavailableShort : reward.canRedeem ? tu.club.redeem : tu.club.missing(Math.max(0, reward.costPoints - catalog.points).toLocaleString(store.locale))}</button>
    </article>)}</div> : null}
    {programEnabled && !catalog.rewards.length ? <p>{tu.club.soon}</p> : null}
    {catalog.coupons.length ? <div className="shop-club__coupons"><h3>{tu.club.redeemed}</h3>{catalog.coupons.map(coupon => <article className="shop-club__coupon" key={coupon.code}><Icon name="ticket" /><div><strong>{coupon.headline}</strong><p>{tu.club.couponLine(format(coupon.amountOffCents), date(coupon.expiresAt))}</p><code>{coupon.code}</code></div><button type="button" disabled={shell.paymentOpen} aria-label={tu.club.copyLabel(coupon.code)} onClick={async () => { const copied = await copyText(coupon.code); if (valid()) setCopyFeedback(copied ? tu.club.copied : tu.club.copyFailed); }}>{tu.club.copy}</button><button type="button" disabled={busy || shell.paymentOpen || !store.capabilities.coupon} onClick={() => useCoupon(coupon)}>{tu.club.use}</button></article>)}{copyFeedback ? <p role="status">{copyFeedback}</p> : null}</div> : null}
    {choice ? <Sheet title={tu.club.confirmTitle(choice.name)} onClose={() => setChoice(null)}><div className="shop-club__confirmation"><p>{tu.club.tradeLead}<strong>{tu.club.tradePoints(choice.costPoints)}</strong>{tu.club.tradeTail(format(choice.amountOffCents), choice.name)}</p><p>{tu.club.confirmNote}</p><button type="button" className="shop-action" disabled={busy || Boolean(pending) || shell.paymentOpen || !store.capabilities.coupon} onClick={() => void redeem(choice.id)}>{busy ? tu.club.redeeming : tu.club.confirm(choice.costPoints)}</button>{error ? <p role="alert">{error}</p> : null}</div></Sheet> : null}
    {receipt ? <Sheet title={tu.club.receiptTitle} onClose={() => setReceipt(null)}><div className="shop-club__confirmation"><Icon name="check" /><p>{receipt.reward?.name ?? tu.club.receiptFallback}{tu.club.receiptSaved}</p><strong className="shop-club__receipt">{receipt.couponCode}</strong><p>{tu.club.receiptLine(date(receipt.expiresAt), receipt.remainingPoints)}</p><button type="button" className="shop-action" onClick={() => setReceipt(null)}>{tu.club.seeRewards}</button></div></Sheet> : null}
  </section>;
}
