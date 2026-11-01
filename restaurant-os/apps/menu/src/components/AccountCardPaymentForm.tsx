import { useEffect, useImperativeHandle, useRef, useState, type ComponentProps } from 'react';
import { newClientRequestId } from '../api';
import { apiWallet, walletSaveRejection, type Wallet } from '../api-wallet';
import type { CustomerSession } from '../api-customer';
import { CardPaymentForm, type CardFormHandle } from './CardPaymentForm';
import { SavedCardPaymentForm } from './SavedCardPaymentForm';
import '../shop-wallet.css';

/**
 * Cartao salvo e coisa do Mercado Pago (o cofre e dele). Quando a filial
 * recebe cartao pelo PagBank, quem tem conta usa o formulario de cartao novo.
 */
export function AccountCardPaymentForm(props: ComponentProps<typeof CardPaymentForm> & { account: CustomerSession; slug: string }) {
  if (props.policy.provider === 'pagbank') {
    const { account: _account, slug: _slug, ...rest } = props;
    return <CardPaymentForm {...rest} />;
  }
  return <WalletCardPaymentForm {...props} />;
}

function WalletCardPaymentForm({ account, slug, ref, ...props }: ComponentProps<typeof CardPaymentForm> & { account: CustomerSession; slug: string }) {
  const [wallet, setWallet] = useState<Wallet | null>(null); const [selected, setSelected] = useState<string | null>(null);
  const [consent, setConsent] = useState(false); const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null); const [saved, setSaved] = useState(false);
  const revision = useRef(0);
  const child = useRef<CardFormHandle>(null); const alive = useRef(true); const running = useRef(false);
  const identity = useRef(account.token + ':' + slug); identity.current = account.token + ':' + slug;
  const command = useRef<{ token: string; key: string } | null>(null);
  useEffect(() => { let cancelled = false; ++revision.current; alive.current = true; running.current = false; setSaving(false); setWallet(null); setSelected(null); setConsent(false); setError(null); command.current = null;
    void apiWallet.list(slug, account.token).then(result => { if (!cancelled) setWallet(result); }).catch(() => { if (!cancelled) setError('Não foi possível consultar os cartões salvos. Você pode usar um cartão novo.'); });
    return () => { cancelled = true; ++revision.current; alive.current = false; command.current = null; };
  }, [slug, account.token]);
  const card = wallet?.available ? wallet.cards.find(card => card.id === selected) : null;
  useImperativeHandle(ref, () => ({
    validateHolder: () => child.current?.validateHolder() ?? false,
    // Repassa ao formulario montado (novo ou salvo): sem isto, quem tem conta
    // ficaria no beco do "Confirmar" sem efeito depois de "Corrigir dados".
    reopen: () => child.current?.reopen(),
    async seal() {
      if (running.current) return null;
      const captured = identity.current; const generation = revision.current; const form = child.current;
      const valid = () => alive.current && revision.current === generation && identity.current === captured && child.current === form;
      if (!form) return null;
      running.current = true;
      try {
        if (!card && consent && wallet?.available) {
          setSaving(true); setError(null);
          if (!command.current) { const sealed = await form.seal(); if (!sealed?.token || !valid()) return null; command.current = { token: sealed.token, key: newClientRequestId() }; }
          const pending = command.current;
          const updated = await apiWallet.save(slug, account.token, pending.token, pending.key);
          if (!valid()) return null;
          command.current = null; setWallet(updated); setConsent(false); setSaved(true);
          // Saving consumes its token. Charge always receives a second, fresh
          // token from the SAME mounted provider fields; nothing is persisted.
        }
        const sealed = await form.seal();
        return valid() ? sealed : null;
      } catch (failure) { if (valid()) { const refused = walletSaveRejection(failure); if (refused) { command.current = null; setConsent(false); } setError(refused ?? 'Salvamento sem confirmação. Tente de novo a mesma operação antes de pagar.'); props.onCardPageChange?.(true); } return null; }
      finally { if (valid()) { running.current = false; setSaving(false); } }
    },
  }), [account.token, slug, card, consent, wallet, props.onCardPageChange]);
  const locked = props.disabled || saving || Boolean(command.current);
  const choices = props.cardPage && wallet?.available ? <div className="shop-wallet__tabs" aria-label="Escolha seu cartão">{wallet.cards.map(card => <button type="button" key={card.id} disabled={locked} aria-pressed={selected === card.id} onClick={() => { setSelected(card.id); setSaved(false); }}>{card.brand} ···· {card.last4}</button>)}<button type="button" disabled={locked} aria-pressed={!selected} onClick={() => { setSelected(null); setSaved(false); }}>+ Novo cartão</button></div> : null;
  const cardFooter = props.cardPage && wallet?.available && !card ? <label className="shop-check shop-wallet__save"><input type="checkbox" checked={consent} disabled={locked} onChange={event => { setConsent(event.target.checked); setSaved(false); }} /><span><strong>Salvar cartão</strong><small>Na próxima compra é só o CVV.</small></span></label> : null;
  return <>

    {card ? <SavedCardPaymentForm key={card.id} {...props} ref={child} disabled={locked} card={card} cardChoices={choices} /> : <CardPaymentForm {...props} ref={child} disabled={locked} cardChoices={choices} cardFooter={cardFooter} />}

    {saving ? <p role="status">Salvando seu cartão com segurança…</p> : null}
    {saved ? <p role="status">Cartão salvo na sua conta.</p> : null}
    {error ? <p className="shop-error" role="alert">{error}</p> : null}
  </>;
}
