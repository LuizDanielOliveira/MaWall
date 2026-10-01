import { useId, useState } from 'react';
import type { Quote } from '../api';
import { Icon } from './Icon';
import { tp } from '../strings-catalog';

export function CouponChip({ quote, initialCode, apply, format, disabled, needsAddress, publicCount, onList }: {
  quote: Quote | null; initialCode: string; apply: (code: string) => Promise<boolean>;
  format: (value: number) => string; disabled: boolean; needsAddress: boolean;
  publicCount?: number | null; onList?: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(initialCode);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const coupon = quote?.coupon;
  const applied = coupon?.applied && coupon.code;
  const submit = async (value: string) => {
    if (disabled || pending) return;
    setPending(true); setError('');
    try {
      const okay = await apply(value);
      if (okay) { setOpen(false); if (!value) setCode(''); }
      else setError(value ? tp.coupon.refused : tp.coupon.removalFailed);
    } catch { setError(value ? tp.coupon.refused : tp.coupon.removalFailed); }
    finally { setPending(false); }
  };
  return <section className="shop-cart__coupon" aria-label={tp.cart.coupon}>
    {applied ? <div className="shop-coupon-chip shop-catalog-coupon is-applied"><Icon name="ticket" /><div><strong>{tp.coupon.applied(coupon.code!)}</strong>{coupon.discountCents > 0 ? <p>{tp.coupon.discount(format(coupon.discountCents))}</p> : null}</div><button type="button" disabled={disabled || pending} onClick={() => void submit('')}>{pending ? tp.coupon.applying : tp.coupon.remove}</button></div> : <>
      <button type="button" className="shop-co__couponopen shop-catalog-coupon" disabled={disabled} aria-expanded={open} aria-controls={`${id}-form`} onClick={() => { setOpen((current) => !current); setError(''); }}><Icon name="ticket" /><span><strong>{tp.coupon.add}</strong>{typeof publicCount === 'number' && publicCount > 0 ? <small>{tp.coupon.count(publicCount)}</small> : null}</span><Icon name="chevron-right" /></button>
      {open ? <form id={`${id}-form`} className="shop-catalog-coupon__form" onSubmit={(event) => { event.preventDefault(); void submit(code.trim().toUpperCase()); }}><label htmlFor={`${id}-code`}>{tp.coupon.code}</label><div className="shop-catalog-coupon__entry"><input id={`${id}-code`} value={code} maxLength={40} autoCapitalize="characters" autoComplete="off" spellCheck={false} disabled={disabled || pending} onChange={(event) => setCode(event.target.value.toUpperCase())} /><button type="submit" disabled={!code.trim() || disabled || pending || needsAddress}>{pending ? tp.coupon.applying : tp.coupon.apply}</button></div>{needsAddress ? <p>{tp.coupon.addressFirst}</p> : null}{onList ? <button type="button" className="shop-catalog-coupon__browse" disabled={disabled || pending} onClick={onList}><Icon name="ticket" /><span>{tp.coupon.list}</span><Icon name="chevron-right" /></button> : null}</form> : null}
    </>}
    {error ? <p className="shop-catalog__error" role="alert">{error}</p> : null}
  </section>;
}
