import { useEffect, useId, useRef, useState } from 'react';
import type { Quote } from '../api';
import { couponRefusalOf, type CouponSelection } from '../state/coupon';
import { CouponPendingNotice, CouponRefusalNotice } from './CouponRefusalNotice';
import { Icon } from './Icon';
import { tp } from '../strings-catalog';
import { tco } from '../strings-coupons';
import { t } from '../strings';

const NO_COUPON: CouponSelection = { kind: 'none' };

/**
 * O CUPOM NA SACOLA (02/10/2026: o escolhido tem tres estados, e os tres sao
 * ditos). Aplicado e o chip de sempre; recusado e o cartao "Nao aplicado" com
 * o motivo (so para a conta dona); escolhido e ainda sem resposta — o pop-up de
 * boas-vindas, um banner, a lista, ou a recotacao depois do login — e
 * "conferindo", sem desconto na conta ate o token carrega-lo. A promocao
 * automatica da casa (ninguem escolheu nada) continua aparecendo como chip.
 */
export function CouponChip({ quote, initialCode, apply, format, disabled, needsAddress, publicCount, onList, selection = NO_COUPON, checking = false, onRemove }: {
  quote: Quote | null; initialCode: string; apply: (code: string) => Promise<boolean>;
  format: (value: number) => string; disabled: boolean; needsAddress: boolean;
  publicCount?: number | null; onList?: () => void;
  /** O cupom escolhido perante a cotacao da sacola: aplicado, recusado ou conferindo. */
  selection?: CouponSelection;
  /** Uma cotacao esta no ar e o escolhido ainda nao tem veredito. */
  checking?: boolean;
  /** Tira o cupom escolhido (recota sem ele quando o token o carregava). */
  onRemove?: () => Promise<boolean>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(initialCode);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  /*
   * O FOCO NAO CAI NO `body` (revisao de UX da onda R0, M4). "Aplicar" que
   * vira recusa desmonta o formulario: o foco vai para o "Remover" do cartao
   * que nasceu no lugar. "Remover" desmonta o cartao: o foco vai para
   * "Adicionar cupom" e a remocao e DITA — antes a regiao viva ficava com a
   * frase velha da recusa e "Cupom removido" nunca era anunciado.
   */
  const [focusRefusal, setFocusRefusal] = useState(false);
  const [focusAdd, setFocusAdd] = useState(false);
  const [spoken, setSpoken] = useState('');
  const addRef = useRef<HTMLButtonElement | null>(null);
  const refusalRemoveRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!focusRefusal || pending || disabled || !refusalRemoveRef.current) return;
    refusalRemoveRef.current.focus();
    setFocusRefusal(false);
  }, [focusRefusal, pending, disabled, selection.kind]);
  useEffect(() => {
    if (!focusAdd || !addRef.current) return;
    addRef.current.focus();
    setFocusAdd(false);
  }, [focusAdd, selection.kind, quote]);
  const coupon = quote?.coupon;
  const refusal = couponRefusalOf(selection);
  const applied = selection.kind === 'applied' || (selection.kind === 'none' && Boolean(coupon?.applied && coupon.code));
  const submit = async (value: string) => {
    if (disabled || pending) return;
    setPending(true); setError(''); setSpoken(''); setFocusRefusal(false);
    // O foco so vai ao Remover DEPOIS de o cartao reabilitar: focar um botao
    // desabilitado nao faz nada.
    let focusRemove = false;
    try {
      const okay = await apply(value);
      if (okay) { setOpen(false); if (!value) setCode(''); }
      else { setError(value ? tp.coupon.refused : tp.coupon.removalFailed); focusRemove = Boolean(value); }
    } catch { setError(value ? tp.coupon.refused : tp.coupon.removalFailed); }
    finally { setPending(false); if (focusRemove) setFocusRefusal(true); }
  };
  const remove = async () => {
    if (disabled || pending) return;
    setPending(true); setError(''); setSpoken(''); setFocusRefusal(false);
    try {
      const okay = onRemove ? await onRemove() : await apply('');
      if (okay) { setCode(''); setOpen(false); setFocusAdd(true); setSpoken(tco.removed); } else setError(tp.coupon.removalFailed);
    } catch { setError(tp.coupon.removalFailed); }
    finally { setPending(false); }
  };
  return <section className="shop-cart__coupon" aria-label={tp.cart.coupon}>
    <p className="shop-sr" role="status">{spoken}</p>
    {refusal ? <CouponRefusalNotice refusal={refusal} disabled={disabled || pending} removeRef={refusalRemoveRef} onRemove={() => void remove()} /> : null}
    {selection.kind === 'pending' ? <CouponPendingNotice code={selection.code} disabled={disabled || pending}
      text={needsAddress ? tco.pendingAddress(selection.code) : checking || pending ? tco.checking(selection.code) : tco.pendingRetry(selection.code)}
      onRetry={needsAddress || checking || pending ? undefined : () => void submit(selection.code)}
      onRemove={() => void remove()} /> : null}
    {applied && coupon?.code ? <div className="shop-coupon-chip shop-catalog-coupon is-applied"><Icon name="ticket" /><div><strong>{tp.coupon.applied(coupon.code)}</strong>{coupon.discountCents > 0 ? <p>{tp.coupon.discount(format(coupon.discountCents))}</p> : null}</div><button type="button" disabled={disabled || pending} onClick={() => void remove()}>{pending ? t.coupon.checking : tp.coupon.remove}</button></div> : selection.kind === 'none' ? <>
      <button ref={addRef} type="button" className="shop-co__couponopen shop-catalog-coupon" disabled={disabled} aria-expanded={open} aria-controls={`${id}-form`} onClick={() => { setOpen((current) => !current); setError(''); }}><Icon name="ticket" /><span><strong>{tp.coupon.add}</strong>{typeof publicCount === 'number' && publicCount > 0 ? <small>{tp.coupon.count(publicCount)}</small> : null}</span><Icon name="chevron-right" /></button>
      {open ? <form id={`${id}-form`} className="shop-catalog-coupon__form" onSubmit={(event) => { event.preventDefault(); void submit(code.trim().toUpperCase()); }}><label htmlFor={`${id}-code`}>{tp.coupon.code}</label><div className="shop-catalog-coupon__entry"><input id={`${id}-code`} value={code} maxLength={40} autoCapitalize="characters" autoComplete="off" spellCheck={false} disabled={disabled || pending} onChange={(event) => setCode(event.target.value.toUpperCase())} /><button type="submit" disabled={!code.trim() || disabled || pending || needsAddress}>{pending ? t.coupon.checking : t.coupon.apply}</button></div>{needsAddress ? <p>{tp.coupon.addressFirst}</p> : null}{onList ? <button type="button" className="shop-catalog-coupon__browse" disabled={disabled || pending} onClick={onList}><Icon name="ticket" /><span>{tp.coupon.list}</span><Icon name="chevron-right" /></button> : null}</form> : null}
    </> : null}
    {/* Recusa e espera registradas falam pelos cartoes acima (a recusa ja foi
        anunciada pela casca); a frase solta fica para a falha que nao deixou
        registro (rede). */}
    {error && (selection.kind === 'none' || error === tp.coupon.removalFailed) ? <p className="shop-catalog__error" role="alert">{error}</p> : null}
  </section>;
}
