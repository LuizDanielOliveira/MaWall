import { useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import type { CardFormHandle } from './CardPaymentForm';
import type { SavedCard } from '../api-wallet';
import type { SealedCard } from '../api';
import { coerceInstallments, installmentPlan } from '../state/card-form';
import { createCardSdk, esperarPerfilDeDispositivo, loadCardSdk, type CardSdk, type CardSdkField } from '../state/card-tokenization';
import type { OnlineCardPolicy } from '../state/online-payment';
import { money } from '../format';
import { Card3D } from './Card3D';
import { PaymentBrand } from './PaymentBrand';

export function SavedCardPaymentForm({ card, policy, totalCents, currency, locale, disabled = false, cardPage, onCardPageChange, onPreparedChange, cardChoices, ref }: {
  card: SavedCard; policy: OnlineCardPolicy; totalCents: number; currency: string; locale: string; disabled?: boolean; cardPage?: boolean; onCardPageChange?: (open: boolean) => void; onPreparedChange?: (ready: boolean) => void; ref?: React.Ref<CardFormHandle>; cardChoices?: React.ReactNode;
}) {
  const id = `saved-card-cvv-${useId().replace(/[^a-z0-9]/gi, '')}`;
  const sdk = useRef<CardSdk | null>(null); const field = useRef<CardSdkField | null>(null);
  const alive = useRef(true); const generation = useRef(0); const running = useRef(false);
  const cvvValid = useRef(false); const [validCvv, setValidCvv] = useState(false); const [confirmed, setConfirmed] = useState(false);
  useEffect(() => { onPreparedChange?.(confirmed); }, [confirmed, onPreparedChange]);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); const [installments, setInstallments] = useState(1);
  const plan = installmentPlan(totalCents, policy); const chosen = coerceInstallments(installments, plan);
  useEffect(() => {
    alive.current = true; let cancelled = false; const revision = ++generation.current; let mounted: CardSdkField | null = null; setLoading(true); setBusy(false); running.current = false; setError(null); cvvValid.current = false; setValidCvv(false); setConfirmed(false);
    void loadCardSdk().then(Sdk => {
      if (cancelled || revision !== generation.current) return;
      const instance = createCardSdk(Sdk, policy.publicKey, locale);
      const secure = instance.fields.create('securityCode', { placeholder: 'CVV', srLabel: 'Código de segurança do cartão', ariaRequired: true, style: { fontSize: '16px' } });
      (secure as CardSdkField & { update?: (settings: unknown) => void }).update?.({ settings: { mode: 'mandatory', length: card.securityCodeLength } });
      secure.on?.('validityChange', (payload: unknown) => { if (cancelled || revision !== generation.current) return; const errors = payload && typeof payload === 'object' ? (payload as { errorMessages?: unknown }).errorMessages : null; cvvValid.current = Array.isArray(errors) && errors.length === 0; setValidCvv(cvvValid.current); if (!cvvValid.current) setConfirmed(false); if (cvvValid.current) setError(null); });
      secure.on?.('change', () => { if (!cancelled && revision === generation.current) setConfirmed(false); });
      secure.mount(id); mounted = secure; sdk.current = instance; field.current = secure; setLoading(false);
    }).catch(() => { if (!cancelled && revision === generation.current) { setLoading(false); setError('Não deu para abrir o campo seguro. Tente outro cartão ou recarregue a página.'); } });
    return () => { cancelled = true; alive.current = false; ++generation.current; mounted?.unmount?.(); field.current = null; sdk.current = null; };
  }, [id, card.id, policy.publicKey, locale]);
  useImperativeHandle(ref, () => ({
    validateHolder() { const ready = Boolean(sdk.current && field.current && cvvValid.current); if (!ready) { setError('Preencha o código de segurança no campo protegido.'); onCardPageChange?.(true); } return ready; },
    async seal(): Promise<SealedCard | null> {
      if (running.current || !sdk.current || !field.current || !cvvValid.current) { onCardPageChange?.(true); return null; }
      const revision = generation.current; const instance = sdk.current;
      const valid = () => alive.current && generation.current === revision && sdk.current === instance;
      running.current = true; setBusy(true); setError(null);
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const token = await Promise.race([instance.fields.createCardToken({ cardId: card.id }), new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('card-token-timeout')), 15000); })]);
        if (!valid() || !token?.id || typeof token.id !== 'string') throw new Error('card-token-unavailable');
        const deviceId = await esperarPerfilDeDispositivo();
        if (!valid()) return null;
        return { token: token.id, savedCardId: card.id, installments: chosen, paymentMethodId: card.paymentMethodId, issuerId: card.issuerId, deviceId };
      } catch { if (valid()) { setError('Confira o código de segurança no campo protegido e tente novamente.'); onCardPageChange?.(true); } return null; }
      finally { clearTimeout(timeout); if (valid()) { running.current = false; setBusy(false); } }
    },
    // O mesmo "Corrigir dados" do cartao novo (`CardFormHandle.reopen`): o
    // cartao salvo tambem volta a pedir "Confirmar cartao" antes de pagar.
    reopen() { setConfirmed(false); },
  }), [card, chosen, onCardPageChange]);
  const locked = disabled || busy || loading;
  // A LINHA DO CARTAO SALVO NAO FINGE PRONTO (R5, borda do r4-final §5.7):
  // depois de "Corrigir dados" (`reopen`) e de voltar sem conferir, o rodape
  // pede o cartao de novo ("Adicionar cartao"), mas a linha seguia com
  // "Trocar", como se o cartao estivesse confirmado. Sem o "Confirmar" da
  // pagina, o botao diz o que falta; ele abre a mesma pagina (CVV e Confirmar).
  return <div className="shop-cardpay shop-cardpay--v5" data-card-page={cardPage || undefined}>
    {!cardPage ? <div className="shop-cardpay__confirmed"><span className="shop-cardpay__mini" aria-hidden="true"><PaymentBrand brand={card.brand} /></span><div><strong>{card.brand} ···· {card.last4}</strong><span>{chosen}x</span></div><button type="button" disabled={locked} onClick={() => onCardPageChange?.(true)}>{confirmed ? 'Trocar' : 'Confirmar'}</button></div> : <header className="shop-cardpay__page-head"><button type="button" aria-label="Voltar ao pedido" disabled={locked} onClick={() => onCardPageChange?.(false)}>←</button><div><h2>Seu cartão</h2><p>{card.brand} ···· {card.last4}</p></div></header>}
    {cardPage ? cardChoices : null}
    <div className="shop-cardpay__editor" hidden={!cardPage}>
      <Card3D holder="Cartão salvo" brand={card.brand} installments={chosen} disabled={locked} focusedBack saved={card} completed={{ number: true, expiry: true, cvc: validCvv }} />
      <p className="shop-cardpay__secure">Digite o código de segurança no campo protegido pelo processador.</p>
      <div className="shop-field"><span className="shop-field__label" id={`${id}-label`}>Código de segurança · {card.securityCodeLength} dígitos</span><div id={id} className="shop-cardpay__secure-field" aria-labelledby={`${id}-label`} /></div>
      {plan.length > 1 ? <fieldset className="shop-cardpay__installments" disabled={locked}><legend className="shop-field__label">Parcelas</legend><div className="shop-cardpay__installment-options">{plan.map(option => <label key={option.count} className={chosen === option.count ? 'is-on' : undefined}><input type="radio" name="saved-card-installments" checked={chosen === option.count} onChange={() => setInstallments(option.count)} /><strong>{option.count}x</strong><span>{money(option.amountCents, { currency, locale })}</span></label>)}</div></fieldset> : null}
      <button type="button" className="shop-action" disabled={locked || !validCvv} onClick={() => { if (!cvvValid.current) { setError("Preencha o código de segurança no campo protegido."); return; } setConfirmed(true); onCardPageChange?.(false); }}>Confirmar cartão</button>
    </div>
    {loading || busy ? <p role="status">{busy ? 'Preparando o pagamento…' : 'Carregando campo seguro…'}</p> : null}
    {error ? <p className="shop-error" role="alert">{error}</p> : null}
  </div>;
}
