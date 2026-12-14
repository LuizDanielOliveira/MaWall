import { useId, useState } from 'react';
import { checkedMultiplyCents, MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import type { MenuItem } from '../api';
import { BuilderHalves, OptionArt } from '../components/BuilderHalves';
import { Icon } from '../components/Icon';
import { PriceTicker } from '../components/PriceTicker';
import { money } from '../format';
import { availableDraftSelection, builderGroups, catalogItem, selectedHalfIds, toggleBuilderHalf } from '../state/catalog-draft';
import { allSatisfied, configuredUnitCents, groupStates, modifierOptionCents, toChoices, toggleOption, type Selection } from '../state/modifiers';
import { useShopShell } from '../state/shop-shell';
import { useCatalogFooter } from '../state/catalog-footer';
import { tp } from '../strings-catalog';
import { ProductModifierGroups, ProductScreen, type ProductScreenProps } from './ProductScreen';
import { t } from '../strings';
import { GROUP_ANCHOR, GroupSteps, PendingJump, advanceTo, firstPending } from '../components/GroupSteps';

export function BuilderScreen(props: ProductScreenProps) {
  const shell = useShopShell();
  const item = catalogItem(shell.categories, props.itemId ?? shell.route.param);
  if (!shell.store || !item || !builderGroups(item)) return <ProductScreen {...props} />;
  return <HalfBuilder key={`${item.id}:${props.editingIndex ?? 'new'}`} item={item} {...props} />;
}
function HalfBuilder({ item, initial, editingIndex, onClose }: ProductScreenProps & { item: MenuItem }) {
  const shell = useShopShell();
  const id = useId();
  const { footerRef, footerInFlow } = useCatalogFooter();
  const [selection, setSelection] = useState<Selection>(() => availableDraftSelection(item, initial?.modifiers ?? []));
  const groups = builderGroups(item)!;
  const states = groupStates(item, selection);
  const ready = allSatisfied(states);
  const halfIds = selectedHalfIds(selection, groups.halves);
  const options = halfIds.flatMap((halfId) => groups.halves.options.filter((option) => option.id === halfId));
  const unitCents = configuredUnitCents(item, selection);
  const quantity = editingIndex === undefined ? 1 : (initial?.quantity ?? 1);
  const totalCents = checkedMultiplyCents(unitCents, quantity, { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS });
  const format = (value: number) => money(value, { currency: shell.store!.currency, locale: shell.store!.locale });
  const close = onClose ?? shell.back;
  // Etapas na ordem da tela: tamanho, metades, depois os demais grupos.
  const ordered = [groups.size, groups.halves].flatMap((group) => states.filter((state) => state.group === group)).concat(states.filter((state) => state.group !== groups.size && state.group !== groups.halves));
  const hint = options.length >= 2 ? tp.builder.twoHint(options[0].name, options[1].name) : options.length ? tp.builder.oneHint(options[0].name) : tp.builder.emptyHint;
  return <main id="conteudo-principal" className="shop-builder" data-footer-flow={footerInFlow ? 'true' : undefined}>
    <header className="shop-catalog__header"><button type="button" className="shop-catalog__back" aria-label={tp.product.back} onClick={close}><Icon name="chevron-left" /></button><div>{/* O titulo e o nome do produto (lei L:291/L:1043, m31): "Monte Travessa de peixe meio a meio" repetia o verbo que o proprio nome ja diz. */}<h1 data-step-title tabIndex={-1}>{item.name}</h1><p>{tp.builder.subtitle}</p></div></header>
    <div className="shop-builder__preview"><BuilderHalves options={options} /><p aria-live="polite">{hint}</p></div>
    <div className="shop-builder__content">
      <GroupSteps states={ordered} />
      {groups.size ? <fieldset className="shop-mod shop-builder__sizes" {...{ [GROUP_ANCHOR]: groups.size.id }}><legend><strong>{groups.size.name}</strong><span className="shop-product__badge">{states.find((state) => state.group === groups.size)?.satisfied ? tp.product.ready : tp.product.required}</span></legend><p className="shop-product__rule">{groups.size.rule}</p><div>{groups.size.options.map((option) => <label key={option.id} className={`shop-mod__option${selection[option.id] ? ' is-selected' : ''}${!option.available ? ' is-disabled' : ''}`}><input type="radio" name={`${id}-size`} checked={Boolean(selection[option.id])} disabled={!option.available || shell.paymentOpen} onChange={() => setSelection((current) => toggleOption(current, groups.size!, option.id, 'single'))} /><span><strong>{option.name}</strong><small>{option.available ? format(configuredUnitCents(item, { [option.id]: 1 })) : t.item.optionOut}</small></span></label>)}</div></fieldset> : null}
      <fieldset className="shop-builder__choices shop-mod" aria-describedby={`${id}-halfrule`} {...{ [GROUP_ANCHOR]: groups.halves.id }}><legend><strong>{groups.halves.name || tp.builder.halves}</strong><span className="shop-product__badge">{tp.product.selected(halfIds.length, 2)}</span></legend><p id={`${id}-halfrule`} className="shop-product__rule">{groups.halves.rule}</p><p className="shop-product__rule">{tp.builder.replacement}</p><div className="shop-builder__grid">{groups.halves.options.map((option) => {
        const position = halfIds.indexOf(option.id);
        const surcharge = modifierOptionCents(item, groups.halves, option, selection);
        return <button key={option.id} type="button" className={`shop-builder__option shop-mod__option${position >= 0 ? ' is-selected' : ''}`} aria-pressed={position >= 0} disabled={!option.available || shell.paymentOpen} onClick={() => {
          const next = toggleBuilderHalf(selection, groups.halves, option.id);
          setSelection(next);
          // Segunda metade escolhida: o que falta (ex.: massa e borda) mora la embaixo.
          if (halfIds.length < 2 && selectedHalfIds(next, groups.halves).length >= 2) advanceTo(firstPending(groupStates(item, next).filter((state) => state.group !== groups.halves)));
        }}><OptionArt option={option} /><strong>{option.name}</strong>{option.description ? <span className="shop-builder__desc">{option.description}</span> : null}<small>{option.available ? (surcharge ? `+ ${format(surcharge)}` : tp.product.noExtra) : t.item.optionOut}</small>{position >= 0 ? <span className="shop-builder__position">{position === 0 ? tp.builder.first : tp.builder.second}</span> : null}</button>;
      })}</div></fieldset>
      <ProductModifierGroups states={states.filter((state) => state.group !== groups.size && state.group !== groups.halves)} selection={selection} onChange={setSelection} disabled={shell.paymentOpen} format={format} />
      {editingIndex !== undefined ? <p className="shop-product__rule">{tp.builder.preservedNote}</p> : null}
    </div>
    <footer ref={footerRef} className="shop-builder__footer"><button type="button" className="shop-btn shop-btn--primary shop-conf__cta" disabled={!ready || !item.available || shell.paymentOpen || !shell.canOrder} aria-describedby={!ready ? `${id}-pending` : undefined} onClick={() => { if (shell.addConfigured(item, { quantity, note: initial?.note ?? '', modifiers: toChoices(selection) }, editingIndex)) close(); }}><span>{editingIndex === undefined ? tp.product.add : tp.product.update}</span><strong className="shop-price"><PriceTicker value={format(totalCents)} /></strong></button>{!ready ? <PendingJump id={`${id}-pending`} states={ordered} /> : null}</footer>
  </main>;
}
