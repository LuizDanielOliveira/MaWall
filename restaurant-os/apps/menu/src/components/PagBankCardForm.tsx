import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { SealedCard } from '../api';
import { tc } from '../card-strings';
import { money } from '../format';
import {
  coerceInstallments,
  EMPTY_CARD_HOLDER_FIELDS,
  holderFieldError,
  installmentPlan,
  maskTaxId,
  type CardHolderField,
  type CardHolderFields,
} from '../state/card-form';
import type { OnlineCardPolicy } from '../state/online-payment';
import {
  brandOf,
  cvcValid,
  encryptPagBankCard,
  expiryValid,
  loadPagBankSdk,
  luhnValid,
  maskCardNumber,
  maskExpiry,
  onlyDigits,
} from '../state/pagbank-card';
import { Card3D } from './Card3D';
import { BRAND_LABEL, BrandStrip, PaymentBrand } from './PaymentBrand';
import type { CardFormHandle } from './CardPaymentForm';
import type { CardPreviewField } from '../state/card-preview-focus';

type Phase = 'idle' | 'loading' | 'preparing' | 'approved';
type Failure = 'sdk' | 'tokenize';
type CardField = 'number' | 'expiry' | 'cvc';

/**
 * O FORMULARIO DE CARTAO QUANDO A FILIAL RECEBE PELO PAGBANK.
 *
 * Mesma casca, mesmas classes e a mesma ilustracao do formulario do Mercado
 * Pago (`CardPaymentForm`), para o cliente nao perceber troca de provedor. A
 * diferenca e a fronteira: aqui os tres campos do cartao sao inputs da loja, e
 * a cifra com a chave publica da conta do restaurante acontece no `seal()`,
 * dentro deste aparelho. O que sai daqui e `encrypted` — nunca os digitos.
 */
export function PagBankCardForm({
  policy,
  totalCents,
  currency,
  locale,
  disabled = false,
  cardPage = false,
  onCardPageChange,
  onPreparedChange,
  branchLabel,
  cardChoices,
  cardFooter,
  ref,
}: {
  policy: OnlineCardPolicy;
  totalCents: number;
  currency: string;
  locale: string;
  disabled?: boolean;
  cardPage?: boolean;
  onCardPageChange?: (open: boolean) => void;
  onPreparedChange?: (ready: boolean) => void;
  branchLabel?: string;
  cardChoices?: React.ReactNode;
  cardFooter?: React.ReactNode;
  ref?: React.Ref<CardFormHandle>;
}) {
  const [fields, setFields] = useState<CardHolderFields>(EMPTY_CARD_HOLDER_FIELDS);
  const [card, setCard] = useState({ number: '', expiry: '', cvc: '' });
  const [visited, setVisited] = useState<Partial<Record<CardField, boolean>>>({});
  const [focus, setFocus] = useState<CardPreviewField | null>(null);
  const [installments, setInstallments] = useState(1);
  const [confirmed, setConfirmed] = useState(false);
  const [phase, setPhase] = useState<Phase>('loading');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [invalid, setInvalid] = useState<{ field: CardHolderField; message: string } | null>(null);
  const inputs = useRef<Partial<Record<CardHolderField | CardField, HTMLInputElement | null>>>({});
  const pageTitleRef = useRef<HTMLHeadingElement | null>(null);

  const plan = installmentPlan(totalCents, policy);
  const chosen = coerceInstallments(installments, plan);
  const brand = brandOf(card.number);
  const numberOk = luhnValid(onlyDigits(card.number));
  const expiryOk = expiryValid(card.expiry);
  const cvcOk = cvcValid(card.cvc, card.number);

  useEffect(() => { if (chosen !== installments) setInstallments(chosen); }, [chosen, installments]);
  useEffect(() => { onPreparedChange?.(confirmed); }, [confirmed, onPreparedChange]);
  useEffect(() => { if (cardPage) pageTitleRef.current?.focus({ preventScroll: true }); }, [cardPage]);
  useEffect(() => {
    let alive = true;
    setPhase('loading');
    void loadPagBankSdk()
      .then(() => { if (alive) setPhase('idle'); })
      .catch(() => { if (alive) { setPhase('idle'); setFailure('sdk'); } });
    return () => { alive = false; };
  }, []);

  function change(field: CardHolderField, raw: string) {
    const value = field === 'taxId' ? maskTaxId(raw) : field === 'email' ? raw.trimStart().slice(0, 120) : raw.slice(0, 60);
    setFields(current => ({ ...current, [field]: value }));
    setConfirmed(false);
    if (invalid?.field === field) setInvalid(null);
    if (failure === 'tokenize') setFailure(null);
  }

  function changeCard(field: CardField, raw: string) {
    const value = field === 'number' ? maskCardNumber(raw) : field === 'expiry' ? maskExpiry(raw) : onlyDigits(raw).slice(0, 4);
    setCard(current => ({ ...current, [field]: value }));
    setConfirmed(false);
    if (failure === 'tokenize') setFailure(null);
  }

  function cardReady(): boolean {
    const ready = numberOk && expiryOk && cvcOk;
    if (!ready) {
      setVisited({ number: true, expiry: true, cvc: true });
      onCardPageChange?.(true);
      const first: CardField = !numberOk ? 'number' : !expiryOk ? 'expiry' : 'cvc';
      requestAnimationFrame(() => inputs.current[first]?.focus());
    }
    return ready;
  }

  function holderOk(): boolean {
    const problem = holderFieldError(fields, policy.publicKey);
    setInvalid(problem);
    if (problem) {
      onCardPageChange?.(true);
      requestAnimationFrame(() => inputs.current[problem.field]?.focus());
    }
    return problem === null;
  }

  useImperativeHandle(ref, (): CardFormHandle => ({
    validateHolder() {
      return holderOk() && cardReady();
    },
    async seal(): Promise<SealedCard | null> {
      if (!holderOk() || !cardReady()) return null;
      setFailure(null);
      setPhase('preparing');
      const result = await encryptPagBankCard({
        publicKey: policy.publicKey,
        holder: fields.holder,
        number: card.number,
        expiry: card.expiry,
        cvc: card.cvc,
      });
      if (!result.ok) {
        setPhase('idle');
        setFailure(result.reason);
        onCardPageChange?.(true);
        return null;
      }
      // Os digitos nao ficam: so o blob cifrado segue adiante.
      setCard({ number: '', expiry: '', cvc: '' });
      setPhase('approved');
      const taxDigits = fields.taxId.replace(/\D+/g, '');
      return {
        encrypted: result.encrypted,
        holderName: fields.holder.trim().replace(/\s+/g, ' '),
        installments: chosen,
        paymentMethodId: brand ?? 'credit_card',
        payerEmail: fields.email.trim() || null,
        payerDocument: taxDigits === '' ? null : taxDigits,
      };
    },
    reopen() { setConfirmed(false); },
  }), [fields, card, chosen, brand, numberOk, expiryOk, cvcOk, onCardPageChange, policy.publicKey]);

  const busy = phase === 'loading' || phase === 'preparing';
  const locked = disabled || busy;
  const errorOf = (field: CardHolderField) => invalid?.field === field ? invalid.message : null;
  const cardError = (field: CardField, ok: boolean) => visited[field] && !ok;

  return (
    <div className="shop-cardpay shop-cardpay--v5" data-card-page={cardPage || undefined} data-card-provider="pagbank">
      {cardPage ? <header className="shop-cardpay__page-head">
        <button type="button" disabled={locked} aria-label={tc.preview.back} onClick={() => onCardPageChange?.(false)}>←</button>
        <div><h2 id="card-title" ref={pageTitleRef} tabIndex={-1} data-step-title="card">{tc.preview.title}</h2>
          <p>{tc.preview.terms(plan.length)}{branchLabel ? ` · ${branchLabel}` : ''}</p></div>
      </header> : null}
      {confirmed && !cardPage ? <div className="shop-cardpay__confirmed" role="status">
        <span className="shop-cardpay__mini" aria-hidden="true">{brand ? <PaymentBrand brand={brand} /> : 'Crédito'}</span>
        <div><strong>{tc.preview.ready}</strong><span>{fields.holder.trim()} · {chosen}x</span></div>
        <button type="button" disabled={locked} onClick={() => { setConfirmed(false); onCardPageChange?.(true); inputs.current.holder?.focus(); }}>{tc.preview.change}</button>
      </div> : null}
      {!cardPage && onCardPageChange && !confirmed ? <button type="button" className="shop-cardpay__open" disabled={locked} onClick={() => onCardPageChange(true)}>Adicionar cartão</button> : null}
      {cardPage ? cardChoices : null}

      <div className="shop-cardpay__editor" hidden={Boolean(onCardPageChange) && !cardPage}>
        <Card3D holder={fields.holder} brand={brand} installments={chosen} disabled={locked}
          focusedBack={focus === 'cvc'} focusedField={focus}
          completed={{ number: numberOk, expiry: expiryOk, cvc: cvcOk }} />
        <div className="shop-cardpay__accepted"><span>{brand ? tc.brandDetected(BRAND_LABEL[brand] ?? brand) : tc.preview.generic}</span><BrandStrip active={brand} /></div>

        <label className="shop-field">
          <span className="shop-cardpay__numrow">
            <span className="shop-field__label">{tc.numberLabel}</span>
            <BrandStrip active={brand} />
          </span>
          <input ref={node => { inputs.current.number = node; }} value={card.number}
            onChange={event => changeCard('number', event.target.value)}
            onFocus={() => setFocus('number')} onBlur={() => { setFocus(null); setVisited(v => ({ ...v, number: true })); }}
            inputMode="numeric" autoComplete="cc-number" placeholder="0000 0000 0000 0000" disabled={locked}
            aria-invalid={cardError('number', numberOk) || undefined} />
          {cardError('number', numberOk) ? <span className="shop-field__error" role="alert">Confira o número do cartão.</span> : null}
        </label>

        <label className="shop-field">
          <span className="shop-field__label">{tc.holderLabel}</span>
          <input ref={node => { inputs.current.holder = node; }} value={fields.holder}
            onChange={event => change('holder', event.target.value)}
            onFocus={() => setFocus('holder')} onBlur={() => { setFocus(null); const problem = holderFieldError(fields, policy.publicKey); if (problem?.field === 'holder') setInvalid(problem); }}
            autoComplete="cc-name" type="text" autoCapitalize="characters" placeholder={tc.holderPlaceholder} disabled={locked}
            aria-invalid={errorOf('holder') ? 'true' : undefined} />
          {errorOf('holder') ? <span className="shop-field__error" role="alert">{errorOf('holder')}</span> : null}
        </label>

        <div className="shop-cardpay__row">
          <label className="shop-field">
            <span className="shop-field__label">{tc.expiryLabel}</span>
            <input ref={node => { inputs.current.expiry = node; }} value={card.expiry}
              onChange={event => changeCard('expiry', event.target.value)}
              onFocus={() => setFocus('expiry')} onBlur={() => { setFocus(null); setVisited(v => ({ ...v, expiry: true })); }}
              inputMode="numeric" autoComplete="cc-exp" placeholder="MM/AA" disabled={locked}
              aria-invalid={cardError('expiry', expiryOk) || undefined} />
          </label>
          <label className="shop-field">
            <span className="shop-field__label">{tc.cvcLabel}</span>
            <input ref={node => { inputs.current.cvc = node; }} value={card.cvc}
              onChange={event => changeCard('cvc', event.target.value)}
              onFocus={() => setFocus('cvc')} onBlur={() => { setFocus(null); setVisited(v => ({ ...v, cvc: true })); }}
              inputMode="numeric" autoComplete="cc-csc" type="password" disabled={locked}
              aria-invalid={cardError('cvc', cvcOk) || undefined} aria-describedby="pagbank-cvc-hint" />
          </label>
        </div>
        {cardError('expiry', expiryOk) || cardError('cvc', cvcOk)
          ? <span className="shop-field__error" role="alert">Confira a validade e o código de segurança.</span>
          : <span className="shop-field__hint" id="pagbank-cvc-hint">{tc.cvcHint}</span>}

        <label className="shop-field">
          <span className="shop-field__label">{tc.taxIdLabel}</span>
          <input ref={node => { inputs.current.taxId = node; }} value={fields.taxId}
            onChange={event => change('taxId', event.target.value)}
            onBlur={() => { const problem = holderFieldError(fields, policy.publicKey); if (problem?.field === 'taxId') setInvalid(problem); }}
            inputMode="numeric" autoComplete="off" disabled={locked} aria-invalid={errorOf('taxId') ? 'true' : undefined} />
          {errorOf('taxId') ? <span className="shop-field__error" role="alert">{errorOf('taxId')}</span> : null}
        </label>

        <label className="shop-field">
          <span className="shop-field__label">{tc.emailLabel}</span>
          <input ref={node => { inputs.current.email = node; }} value={fields.email}
            onChange={event => change('email', event.target.value)}
            onBlur={() => { const problem = holderFieldError(fields, policy.publicKey); if (problem?.field === 'email') setInvalid(problem); }}
            type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={locked}
            aria-invalid={errorOf('email') ? 'true' : undefined} />
          {errorOf('email') ? <span className="shop-field__error" role="alert">{errorOf('email')}</span> : null}
        </label>

        {plan.length > 1 ? (
          <fieldset className="shop-cardpay__installments" disabled={locked}>
            <legend className="shop-field__label">{tc.installmentsLabel}</legend>
            <div className="shop-cardpay__installment-options">
              {plan.map(option => <label key={option.count} className={chosen === option.count ? 'is-on' : undefined}>
                <input type="radio" name="card-installments" value={option.count} checked={chosen === option.count}
                  onChange={() => { setInstallments(option.count); setConfirmed(false); }} />
                <strong>{option.count}x</strong><span>{money(option.amountCents, { currency, locale })}</span>
              </label>)}
            </div>
            {policy.minInstallmentCents > 0 ? <p className="shop-field__hint">{tc.installmentsFloor(money(policy.minInstallmentCents, { currency, locale }))}</p> : null}
          </fieldset>
        ) : null}

        {busy ? <p className="shop-cardpay__status" role="status">
          <strong>{phase === 'loading' ? tc.statusLoading : tc.statusPreparing}</strong>
          {phase === 'preparing' ? <span>{tc.statusTokenizing}</span> : null}
        </p> : null}
        {phase === 'approved' && disabled ? <p className="shop-cardpay__status" role="status"><strong>{tc.statusApproved}</strong></p> : null}
        {failure ? <p className="shop-cardpay__failure" role="alert">
          <strong>{failure === 'sdk' ? tc.errorSdk : tc.errorTokenize}</strong>
          <span>{failure === 'sdk' ? tc.errorSdkHint : tc.errorTokenizeHint}</span>
        </p> : null}

        {cardFooter}
        <p className="shop-cardpay__secure">
          <svg className="shop-cardpay__lock" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4.5" y="10.5" width="15" height="9" rx="2" />
            <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
          </svg>
          {tc.secure}
        </p>
        <div className="shop-cardpay__confirmation">
          <button type="button" className="shop-cardpay__confirm"
            disabled={locked || !numberOk || !expiryOk || !cvcOk || holderFieldError(fields, policy.publicKey) !== null}
            onClick={() => { if (holderOk() && cardReady()) { setConfirmed(true); onCardPageChange?.(false); } }}>
            {tc.preview.confirm}<span>{tc.preview.confirmInstallment(chosen, money(plan.find(option => option.count === chosen)?.amountCents ?? totalCents, { currency, locale }))}</span>
          </button>
          <p>{tc.preview.confirmHint}</p>
        </div>
      </div>
    </div>
  );
}
