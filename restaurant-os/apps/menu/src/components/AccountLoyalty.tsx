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
    try { setPending(readLoyaltyCommand(scope)); } catch { setError('Não foi possível abrir o registro do último resgate. Tente novamente neste navegador.'); }
    void apiLoyalty.catalog(store.slug, account.token, abort.signal).then(value => { if (!abort.signal.aborted && valid()) setCatalog(value); }).catch(() => { if (!abort.signal.aborted && valid()) setError('Não foi possível consultar seu Clube. Tente novamente.'); }).finally(() => { if (!abort.signal.aborted && valid()) setLoading(false); });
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
      if (!canRetryLoyaltyCommand(command)) { setError('Confira as recompensas já resgatadas abaixo antes de solicitar outro resgate. Se este resgate não aparecer, fale com a loja.'); return; }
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
        } catch { setError('Não foi possível atualizar o registro do resgate. Confira seus cupons antes de tentar novamente.'); return; }
        setError(failure.code === 'LOYALTY_INSUFFICIENT_POINTS' ? 'Seu saldo mudou. Confira seus pontos antes de resgatar.' : 'Esta recompensa não está disponível agora. Seus pontos não foram usados.');
      } else setError(failure instanceof ShopError && failure.status === 401 ? 'Entre novamente na sua conta para conferir este resgate.' : 'Ainda não conseguimos confirmar o resgate. Confira novamente usando o mesmo pedido de resgate.');
    } finally { busyRef.current = false; if (valid()) setBusy(false); }
  };
  const useCoupon = (coupon: RewardCoupon) => {
    if (shell.paymentOpen || !store.capabilities.coupon) return;
    const item = catalogItem(shell.categories, coupon.productId);
    if (!item?.available) { setError('O produto desta recompensa está indisponível nesta filial. Seu cupom continua salvo.'); return; }
    shell.setCouponCode(coupon.code);
    if (shell.inCart(item.id)) shell.goTo({ step: 'cart' });
    else if (shell.supportsQuickAdd(item)) { if (shell.quickAdd(item)) shell.goTo({ step: 'cart' }); }
    else shell.openProduct(item);
  };
  const acknowledge = () => {
    if (!pending || busyRef.current || shell.paymentOpen) return;
    try { acknowledgeLoyaltyCommand(scope, pending.key); setPending(null); setReview(false); setError(null); }
    catch { setError('Não foi possível guardar sua conferência. O registro do resgate continua protegido. Tente novamente.'); }
  };
  const pendingPanel = pending ? <div className="shop-club__pending"><p>Há um resgate aguardando confirmação.</p><button type="button" className="shop-action" disabled={busy || !canRetryLoyaltyCommand(pending) || shell.paymentOpen} onClick={() => void redeem(pending.rewardId)}>{busy ? 'Conferindo…' : 'Conferir meu resgate'}</button>{!canRetryLoyaltyCommand(pending) ? <><p>Confira seus cupons abaixo e fale com a loja se a recompensa não aparecer. Não repetiremos o desconto de pontos automaticamente.</p><button type="button" disabled={busy || shell.paymentOpen} onClick={() => setReview(true)}>Já conferi meus cupons</button></> : null}</div> : null;
  const reviewSheet = review && pending ? <Sheet title="Encerrar esta conferência?" onClose={() => setReview(false)}><div className="shop-club__confirmation"><p>Confira os cupons resgatados e seu saldo. Se ainda tiver dúvida, fale com a loja antes de continuar.</p><p>Encerrar a conferência não cancela o cupom nem devolve pontos. Um próximo resgate terá uma nova confirmação e usará pontos novamente.</p><small>Referência do resgate: <code>{pending.key}</code></small><button type="button" className="shop-action" disabled={busy || shell.paymentOpen} onClick={acknowledge}>Já conferi; encerrar</button>{error ? <p role="alert">{error}</p> : null}</div></Sheet> : null;
  if (loading && !catalog) return <section className="shop-club" aria-label="Clube de pontos"><p role="status">Consultando seus pontos…</p></section>;
  if (!catalog) return <section className="shop-club" aria-label="Clube de pontos"><AccountClubInvitation name={store.loyalty?.name ?? 'Clube de pontos'} mark={store.name.slice(0, 1)} detail={error ? 'Não conseguimos consultar o Clube agora.' : undefined} />{error ? <p role="alert">{error}</p> : null}{error || pending ? <button type="button" onClick={() => setReload(value => value + 1)}>Tentar novamente</button> : null}{pendingPanel}{reviewSheet}</section>;
  const next = catalog.nextReward;
  const programEnabled = catalog.enabled ?? store.capabilities.loyalty;
  return <section className="shop-club" aria-label={catalog.name}>
    {programEnabled ? <><div className="shop-club__card shop-club__card--crafted"><span className="shop-club__mark" aria-hidden="true">{store.name.slice(0, 1)}</span><div className="shop-club__intro"><div><p className="shop-club__eyebrow">{catalog.name}{catalog.level ? ` · Nível ${catalog.level}` : ''}</p><h2>{catalog.points.toLocaleString(store.locale)} <span>pontos</span></h2></div><ClubArtwork /></div>
      {next ? <><progress aria-label={`Progresso para ${next.name}`} max={Math.max(1, next.costPoints)} value={Math.min(catalog.points, next.costPoints)} /><div className="shop-club__progress-caption"><p>{catalog.points >= next.costPoints ? <>Você já pode resgatar {next.name}.</> : <>Faltam <strong>{(next.costPoints - catalog.points).toLocaleString(store.locale)}</strong> pontos para {next.name}.</>}</p><small>{next.costPoints.toLocaleString(store.locale)}</small></div></> : <p>Seus pontos estão prontos para novas recompensas.</p>}
    </div>
    <div className="shop-club__heading"><h3>Troque seus pontos</h3><span>R$ 1 = {catalog.pointsPerReal} {catalog.pointsPerReal === 1 ? 'ponto' : 'pontos'}</span></div></> : <AccountClubInvitation name={catalog.name} mark={store.name.slice(0, 1)} detail={catalog.points > 0 ? `${catalog.points.toLocaleString(store.locale)} pontos guardados na sua conta. Novos resgates estão indisponíveis nesta filial.` : catalog.coupons.length ? 'Suas recompensas já resgatadas continuam salvas abaixo.' : undefined} />}
    {error ? <p className="shop-error" role="alert">{error}</p> : null}
    {!store.capabilities.coupon ? <p>Os resgates estão temporariamente indisponíveis. Seus pontos e cupons continuam salvos.</p> : null}
    {pendingPanel}{reviewSheet}
    {programEnabled ? <div className="shop-club__rewards">{catalog.rewards.map(reward => <article className="shop-club__reward" key={reward.id}>
      <span className="shop-club__art" aria-hidden="true">{reward.imageUrl ? <img src={reward.imageUrl} alt="" loading="lazy" /> : reward.emoji || <Icon name="spark" />}</span><strong>{reward.name}</strong><span>{reward.costPoints.toLocaleString(store.locale)} pts</span>
      <button type="button" disabled={!store.capabilities.coupon || !reward.available || !reward.canRedeem || Boolean(pending) || busy || shell.paymentOpen} onClick={() => { setError(null); setChoice(reward); }}>{!store.capabilities.coupon || !reward.available ? 'Indisponível' : reward.canRedeem ? 'Resgatar' : `Faltam ${Math.max(0, reward.costPoints - catalog.points).toLocaleString(store.locale)}`}</button>
    </article>)}</div> : null}
    {programEnabled && !catalog.rewards.length ? <p>As recompensas desta filial aparecerão aqui quando estiverem disponíveis.</p> : null}
    {catalog.coupons.length ? <div className="shop-club__coupons"><h3>Recompensas já resgatadas</h3>{catalog.coupons.map(coupon => <article className="shop-club__coupon" key={coupon.code}><Icon name="ticket" /><div><strong>{coupon.headline}</strong><p>{format(coupon.amountOffCents)} no produto · válido até {date(coupon.expiresAt)}</p><code>{coupon.code}</code></div><button type="button" disabled={shell.paymentOpen} aria-label={`Copiar código ${coupon.code}`} onClick={async () => { const copied = await copyText(coupon.code); if (valid()) setCopyFeedback(copied ? 'Código copiado.' : 'Não foi possível copiar. Selecione o código acima para copiar.'); }}>Copiar código</button><button type="button" disabled={busy || shell.paymentOpen || !store.capabilities.coupon} onClick={() => useCoupon(coupon)}>Usar no pedido</button></article>)}{copyFeedback ? <p role="status">{copyFeedback}</p> : null}</div> : null}
    {choice ? <Sheet title={`Resgatar ${choice.name}?`} onClose={() => setChoice(null)}><div className="shop-club__confirmation"><p>Troque <strong>{choice.costPoints} pontos</strong> por {format(choice.amountOffCents)} de desconto em uma unidade de {choice.name}.</p><p>O cupom ficará salvo na sua conta para usar nesta filial. Adicionais e entrega são cobrados à parte.</p><button type="button" className="shop-action" disabled={busy || Boolean(pending) || shell.paymentOpen || !store.capabilities.coupon} onClick={() => void redeem(choice.id)}>{busy ? 'Resgatando…' : `Confirmar por ${choice.costPoints} pontos`}</button>{error ? <p role="alert">{error}</p> : null}</div></Sheet> : null}
    {receipt ? <Sheet title="Recompensa resgatada" onClose={() => setReceipt(null)}><div className="shop-club__confirmation"><Icon name="check" /><p>{receipt.reward?.name ?? 'Sua recompensa'} está salva na sua conta.</p><strong className="shop-club__receipt">{receipt.couponCode}</strong><p>Válida até {date(receipt.expiresAt)} · saldo de {receipt.remainingPoints} pontos.</p><button type="button" className="shop-action" onClick={() => setReceipt(null)}>Ver minhas recompensas</button></div></Sheet> : null}
  </section>;
}
