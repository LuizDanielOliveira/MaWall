import { useId, useState } from 'react';
import { MAX_PUBLIC_ORDER_CENTS, checkedMultiplyCents } from '@restaurant-os/money-core';
import type { MenuItem } from '../api';
import type { ConfiguratorDraft } from '../components/ProductConfigurator';
import { Icon } from '../components/Icon';
import { PriceTicker } from '../components/PriceTicker';
import { ProductMedia } from '../components/ProductMedia';
import { Sheet } from '../components/Sheet';
import { Stepper } from '../components/OrderPanel';
import { money } from '../format';
import { availableDraftSelection, catalogItem } from '../state/catalog-draft';
import { flyToCart } from '../state/fly-to-cart';
import { allSatisfied, configuredUnitCents, groupStates, toChoices, toggleOption, type GroupState, type Selection } from '../state/modifiers';
import { productCoverImage } from '../state/product-media';
import { productNameParts } from '../state/product-name';
import { useCatalogFooter } from '../state/catalog-footer';
import { useShopShell } from '../state/shop-shell';
import { tp } from '../strings-catalog';
import { t } from '../strings';
import { OptionArt } from '../components/BuilderHalves';
import { GROUP_ANCHOR, GroupSteps, PendingJump, advanceTo, nextPendingAfter } from '../components/GroupSteps';

export type ProductScreenProps = {
  itemId?: string; initial?: ConfiguratorDraft; editingIndex?: number; onClose?: () => void;
};

export function ProductScreen({ itemId, initial, editingIndex, onClose }: ProductScreenProps) {
  const shell = useShopShell();
  const item = catalogItem(shell.categories, itemId ?? shell.route.param);
  const close = onClose ?? shell.back;
  if (!shell.store || !shell.categories) return <p role="status">{tp.product.loading}</p>;
  if (!item) return <main id="conteudo-principal" className="shop-product shop-product--missing"><h1 data-step-title tabIndex={-1}>{tp.product.missing}</h1><button className="shop-btn" onClick={() => shell.goTo({ step: 'menu' }, { replace: true })}>{tp.product.back}</button></main>;
  return <ConfiguredProduct key={`${item.id}:${editingIndex ?? 'new'}`} item={item} initial={initial} editingIndex={editingIndex} onClose={close} />;
}

function ConfiguredProduct({ item, initial, editingIndex, onClose }: ProductScreenProps & { item: MenuItem; onClose: () => void }) {
  const shell = useShopShell();
  const id = useId();
  const [selection, setSelection] = useState<Selection>(() => availableDraftSelection(item, initial?.modifiers ?? []));
  const [note, setNote] = useState(initial?.note ?? '');
  const [quantity, setQuantity] = useState(initial?.quantity ?? 1);
  const states = groupStates(item, selection);
  const ready = allSatisfied(states);
  const unitCents = configuredUnitCents(item, selection);
  const maxQuantity = unitCents > 0 ? Math.min(20, Math.floor(MAX_PUBLIC_ORDER_CENTS / unitCents)) : 20;
  const actualQuantity = Math.max(1, Math.min(quantity, maxQuantity));
  const totalCents = checkedMultiplyCents(unitCents, actualQuantity, { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS });
  const format = (value: number) => money(value, { currency: shell.store!.currency, locale: shell.store!.locale });
  // Produto montado por sabor (preco base zero): antes da escolha, "R$ 0,00"
  // parecia preco de verdade. Mostra "A partir de" o sabor mais barato.
  const fromCents = item.priceFromCents ?? 0;
  const fromLabel = !ready && unitCents === 0 && fromCents > 0 ? `${tp.product.from}${format(fromCents)}` : null;
  const sheet = shell.wideViewport || shell.store?.variants?.product !== 'PAGE';
  const { footerRef, footerInFlow } = useCatalogFooter(!sheet);
  const blocked = !ready || !item.available || shell.paymentOpen || !shell.canOrder;
  const footer = <div className="shop-conf__foot shop-product__footer">
    <Stepper value={actualQuantity} name={item.name} disabled={shell.paymentOpen} onStep={(delta) => setQuantity((current) => Math.max(1, Math.min(maxQuantity, current + delta)))} />
    <button type="button" className="shop-btn shop-btn--primary shop-conf__cta" disabled={blocked} aria-describedby={!ready ? `${id}-pending` : undefined}
      onClick={(event) => {
        const from = event.currentTarget.getBoundingClientRect();
        if (!shell.addConfigured(item, { quantity: actualQuantity, note: note.trim(), modifiers: toChoices(selection) }, editingIndex)) return;
        if (editingIndex === undefined) flyToCart({ from, imageUrl: productCoverImage(item) });
        onClose();
      }}><span>{editingIndex === undefined ? tp.product.add : tp.product.update}</span><strong className="shop-price"><PriceTicker value={fromLabel ?? format(totalCents)} /></strong></button>
    {!ready ? <PendingJump id={`${id}-pending`} states={states} /> : null}
  </div>;
  // O nome com o detalhe numa linha menor, como no cartao (state/product-name.ts).
  const nameParts = productNameParts(item.name);
  const title = <>{nameParts.main}{nameParts.detail ? <>{' '}<span className="shop-product__name-detail">{nameParts.detail}</span></> : null}</>;
  // O tempo do prato so aparece quando CABE na promessa da loja: um "65 min"
  // abaixo do "20-40 min" do topo desmente a loja e assusta quem esta pedindo.
  const showPrep = typeof item.prepMinutes === 'number' && item.prepMinutes > 0 && item.prepMinutes <= (shell.store?.prepMinutes?.max ?? 0);
  const content = <>
    <ProductMedia item={item} />
    <div className="shop-product__content">
      {item.tags?.[0] ? <span className="shop-product__tag">{item.tags[0]}</span> : null}
      {sheet ? <h2 className="shop-product__name">{title}</h2> : <h1 className="shop-product__name" data-step-title tabIndex={-1}>{title}</h1>}
      {item.description ? <p className="shop-product__description">{item.description}</p> : null}
      <div className="shop-product__price"><strong className="shop-price">{fromLabel ?? format(unitCents)}</strong>{showPrep ? <span><Icon name="clock" />{tp.product.minutes(item.prepMinutes!)}</span> : null}</div>
      <GroupSteps states={states} />
      <ProductModifierGroups states={states} selection={selection} onChange={setSelection} disabled={shell.paymentOpen} format={format} />
      <label className="shop-product__note"><strong>{t.item.noteLabel}</strong><textarea value={note} maxLength={280} placeholder={tp.product.noteHint} disabled={shell.paymentOpen} onChange={(event) => setNote(event.target.value)} /><span>{tp.product.noteLength(note.length)}</span></label>
    </div>
  </>;
  if (sheet) return <div className="shop-product shop-product--sheet"><Sheet title={item.name} onClose={onClose} wide footer={footer}>{content}</Sheet></div>;
  return <main id="conteudo-principal" className="shop-product shop-product--page" data-footer-flow={footerInFlow ? 'true' : undefined}><button type="button" className="shop-product__back" onClick={onClose} aria-label={tp.product.back}><Icon name="chevron-left" /></button>{content}<footer ref={footerRef} className="shop-product__pagefooter">{footer}</footer></main>;
}

/** Native grouped inputs retain keyboard semantics in both the page and builder. */
export function ProductModifierGroups({ states, selection, onChange, disabled, format }: {
  states: GroupState[]; selection: Selection; onChange: (selection: Selection) => void; disabled: boolean; format: (value: number) => string;
}) {
  const prefix = useId();
  return <>{states.map((state) => {
    const single = state.max === 1;
    const withArt = state.group.options.some((option) => option.imageUrl);
    return <fieldset key={state.group.id} className="shop-mod" aria-describedby={`${prefix}-${state.group.id}-rule`} {...{ [GROUP_ANCHOR]: state.group.id }}>
      <legend><strong>{state.group.name}</strong><span className={`shop-product__badge${state.satisfied && state.min > 0 ? ' is-ready' : ''}`}>{state.min > 0 ? (state.satisfied ? tp.product.ready : tp.product.required) : tp.product.selected(state.chosen, state.max)}</span></legend>
      <p id={`${prefix}-${state.group.id}-rule`} className="shop-product__rule">{state.group.rule}</p>
      {state.group.description ? <p className="shop-product__rule">{state.group.description}</p> : null}
      <div className="shop-mod__options">
        {single && state.min === 0 ? <label className="shop-mod__option"><input type="radio" name={`${prefix}-${state.group.id}`} checked={state.chosen === 0} disabled={disabled} onChange={() => { const next = { ...selection }; for (const option of state.group.options) delete next[option.id]; onChange(next); }} /><span>{t.item.noAdditional}</span></label> : null}
        {state.group.options.map((option) => {
          const selected = (selection[option.id] ?? 0) > 0;
          const unavailable = !option.available;
          const off = disabled || unavailable || (!single && state.full && !selected);
          return <label className={`shop-mod__option${selected ? ' is-selected' : ''}${off ? ' is-disabled' : ''}`} key={option.id}>
            <input type={single ? 'radio' : 'checkbox'} name={`${prefix}-${state.group.id}`} checked={selected} disabled={off} onChange={() => {
              onChange(toggleOption(selection, state.group, option.id, single ? 'single' : 'multi'));
              // Escolha unica que completa a etapa leva a proxima pendente a vista.
              if (single && !state.satisfied) advanceTo(nextPendingAfter(states, state.group.id));
            }} />
            {withArt ? <span className="shop-mod__thumb">{option.imageUrl ? <OptionArt option={option} /> : null}</span> : null}
            <span>{option.name}{option.description ? <small className="shop-mod__desc">{option.description}</small> : null}{unavailable ? <small>{t.item.optionOut}</small> : null}</span>
            <strong>{option.priceCents ? `+ ${format(option.priceCents)}` : tp.product.noExtra}</strong>
          </label>;
        })}
      </div>
    </fieldset>;
  })}</>;
}
