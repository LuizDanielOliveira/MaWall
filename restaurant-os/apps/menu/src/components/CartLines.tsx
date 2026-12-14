import { useLayoutEffect, useRef } from 'react';
import { checkedMultiplyCents, MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import type { MenuCategory } from '../api';
import type { CartLine } from '../state/cart';
import { catalogItem, cartLinePresentation } from '../state/catalog-draft';
import { hueOf, initialsOf } from '../state/menu-view';
import { productCoverImage } from '../state/product-media';
import { t } from '../strings';
import { Stepper } from './OrderPanel';

export function CartLines({ lines, categories, format, onEdit, onRemove, onStepQuantity, disabled, reducedMotion }: {
  lines: CartLine[]; categories: MenuCategory[]; format: (value: number) => string;
  onEdit: (index: number) => void; onRemove: (index: number) => void;
  onStepQuantity: (index: number, delta: 1 | -1) => boolean;
  disabled: boolean; reducedMotion: boolean;
}) {
  const list = useRef<HTMLUListElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-cart-line]') ?? []);
    const next = new Map<string, number>();
    for (const row of rows) {
      const key = row.dataset.cartLine!;
      const top = row.getBoundingClientRect().top;
      const before = tops.current.get(key);
      if (!reducedMotion && before !== undefined && Math.abs(before - top) > 1 && typeof row.animate === 'function') {
        const styles = getComputedStyle(row);
        const duration = Number.parseFloat(styles.getPropertyValue('--store-dur-standard'));
        const easing = styles.getPropertyValue('--store-ease-enter').trim();
        if (duration > 0 && easing) row.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'translateY(0)' }], { duration, easing });
      }
      next.set(key, top);
    }
    tops.current = next;
  }, [lines, reducedMotion]);
  const rows = lines.map((line, index) => {
    const item = catalogItem(categories, line.productId);
    const title = cartLinePresentation(line, item);
    const image = item ? productCoverImage(item) : null;
    const key = JSON.stringify([line.productId, line.note, line.modifiers]);
    return <li key={key} data-cart-line={key} className="shop-cart__line">
      <span className="shop-cart__media" aria-hidden="true" style={{ ['--h' as string]: String(hueOf(line.name)) }}>{image ? <img src={image} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} /> : null}<span>{initialsOf(line.name)}</span></span>
      <div className="shop-cart__linebody"><strong>{title.name}</strong>{title.halves ? <span>{title.halves}</span> : null}{title.summary ? <small>{title.summary}</small> : null}{line.note ? <p>{line.note}</p> : null}</div>
      <div className="shop-cart__linefoot"><strong className="shop-price">{format(checkedMultiplyCents(line.priceCents, line.quantity, { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS }))}</strong><button type="button" className="shop-cart__edit" disabled={disabled || !item} onClick={() => onEdit(index)} aria-label={`${t.cart.edit} ${title.name}`}>{t.cart.edit}</button>
      <Stepper value={line.quantity} name={title.name} disabled={disabled} removeAtOne onStep={(delta) => { if (delta === -1 && line.quantity === 1) onRemove(index); else onStepQuantity(index, delta); }} /></div>
    </li>;
  });
  return <ul className="shop-cart__lines" ref={list}>{rows}</ul>;
}
