import { useId, useState } from 'react';
import { checkedMultiplyCents, MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import type { MenuItem, ModifierOption } from '../api';
import { OptionArt } from '../components/BuilderHalves';
import { Icon } from '../components/Icon';
import { IngredientSentence, ingredientsOf } from '../components/IngredientSentence';
import { Stepper } from '../components/OrderPanel';
import { PriceTicker } from '../components/PriceTicker';
import { money } from '../format';
import { catalogItem } from '../state/catalog-draft';
import { useCatalogFooter } from '../state/catalog-footer';
import { flyToCart } from '../state/fly-to-cart';
import { allSatisfied, configuredUnitCents, groupStates, toChoices, toggleOption, type Selection } from '../state/modifiers';
import {
  brotoSiblingOf, carryCrust, crustLabel, flavorParam, flavorPizzaCents, kitchenNote, normalizeText, parsePizzaParam, pizzaShape, presetCrust,
  singleFlavorShape, sortedCrusts, spans, type PizzaShape,
} from '../state/pizza-builder';
import { shortCategoryName } from '../state/menu-view';
import { useShopShell } from '../state/shop-shell';
import { t } from '../strings';
import { tp } from '../strings-catalog';
import { tz } from '../strings-pizza';
import { ProductModifierGroups, ProductScreen } from './ProductScreen';

/*
 * A FICHA DO SABOR (Loja publica 2.0): a tela da pizza de 1 sabor. Foto
 * grande, a frase "Do que e feita" (tocar risca; "sem cebola" vai a cozinha
 * pela nota do item), tamanho com o preco DESTE sabor na broto e na grande,
 * borda, quantidade e "Dividir com outro sabor".
 *
 * O item e o mesmo que o montador produz: a grande com UMA metade (o grupo
 * HALVES aceita 1) ou a broto com o sabor dela — mesmos ids de produto e opcao.
 */

export type FlavorScreenProps = {
  /** Produto montavel (a grande). Ausente: lido do endereco `<produto>~<sabor>`. */
  itemId?: string;
  optionId?: string;
  /** A broto da mesma categoria. Ausente: procurada aqui; `null`: nao ha. */
  broto?: MenuItem | null;
  onClose?: () => void;
};

export function FlavorScreen(props: FlavorScreenProps) {
  const shell = useShopShell();
  const parsed = parsePizzaParam(shell.route.param);
  const itemId = props.itemId ?? parsed.itemId;
  const optionId = props.optionId ?? parsed.optionId;
  const item = catalogItem(shell.categories, itemId);
  const big = item ? pizzaShape(item) : null;
  const option = big?.flavors.options.find((candidate) => candidate.id === optionId) ?? null;
  if (!shell.store || !shell.categories) return <p role="status">{tp.product.loading}</p>;
  if (!item || !big) return <ProductScreen itemId={itemId} onClose={props.onClose} />;
  if (!option) return <main id="conteudo-principal" className="shop-product shop-product--missing"><h1 data-step-title tabIndex={-1}>{tz.flavor.missing}</h1><button type="button" className="shop-btn" onClick={() => shell.goTo({ step: 'builder', param: item.id }, { replace: true })}>{tp.product.back}</button></main>;
  const broto = props.broto !== undefined ? props.broto : brotoSiblingOf(shell.categories, item);
  return <FlavorSheet key={`${item.id}:${option.id}`} big={big} small={broto ? singleFlavorShape(broto) : null} option={option} onClose={props.onClose ?? shell.back} />;
}

type SizeChoice = { key: string; label: string; shape: PizzaShape; option: ModifierOption; extras: Selection };

function FlavorSheet({ big, small, option, onClose }: { big: PizzaShape; small: PizzaShape | null; option: ModifierOption; onClose: () => void }) {
  const shell = useShopShell();
  const id = useId();
  const { footerRef, footerInFlow } = useCatalogFooter();
  // Os tamanhos: o grupo SIZE da propria pizza, ou broto (outro produto, mesmo sabor pelo nome) e grande.
  const sameFlavor = small?.flavors.options.find((candidate) => normalizeText(candidate.name) === normalizeText(option.name)) ?? null;
  const sized: SizeChoice[] = big.size ? big.size.options.filter((size) => size.available).map((size) => ({ key: size.id, label: size.name, shape: big, option, extras: { [size.id]: 1 } })) : [];
  // "Pizza salgada · 1 sabor": o tipo vem da categoria ("Pizzas Salgadas" -> "salgada"); sem ele, so "Pizza".
  const home = shell.categories?.find((category) => category.items.some((entry) => entry.id === big.item.id));
  const short = home ? shortCategoryName(home.name) : '';
  const kind = home && short !== home.name && !/\s/.test(short) ? short.replace(/s$/i, '').toLowerCase() : '';
  const slicesOf = (of: PizzaShape) => { const found = /(\d{1,2})\s*fatias/i.exec(of.item.description ?? ''); return found ? Number(found[1]) : null; };
  const sizes: SizeChoice[] = sized.length
    ? sized
    : [
      ...(small && sameFlavor ? [{ key: 'small', label: tz.stage.small, shape: small, option: sameFlavor, extras: {} }] : []),
      { key: 'big', label: small && sameFlavor ? tz.stage.large : big.item.name, shape: big, option, extras: {} },
    ];
  const [sizeKey, setSizeKey] = useState(sizes[sizes.length - 1].key);
  const size = sizes.find((candidate) => candidate.key === sizeKey) ?? sizes[sizes.length - 1];
  const [extrasBySize, setExtrasBySize] = useState<Record<string, Selection>>({});
  const extras = extrasBySize[size.key] ?? presetCrust(size.shape, size.extras);
  const setExtras = (next: Selection) => setExtrasBySize((current) => ({ ...current, [size.key]: next }));
  // Trocar de tamanho leva a borda escolhida PELO NOME (Grande -> Broto sao
  // produtos diferentes); sem a mesma borda no outro tamanho, volta a pre-selecao.
  const chooseSize = (choice: SizeChoice) => {
    if (choice.key === size.key) return;
    setExtrasBySize((current) => ({ ...current, [choice.key]: carryCrust(size.shape, extras, choice.shape, choice.extras) }));
    setSizeKey(choice.key);
  };
  const [removed, setRemoved] = useState<number[]>([]);
  const [quantity, setQuantity] = useState(1);
  const shape = size.shape;
  const flavor = size.option;
  const selection: Selection = { [flavor.id]: 1, ...extras };
  const states = groupStates(shape.item, selection);
  const ready = allSatisfied(states);
  const unitCents = configuredUnitCents(shape.item, selection);
  const maxQuantity = unitCents > 0 ? Math.min(20, Math.floor(MAX_PUBLIC_ORDER_CENTS / unitCents)) : 20;
  const actualQuantity = Math.max(1, Math.min(quantity, maxQuantity));
  const totalCents = checkedMultiplyCents(unitCents, actualQuantity, { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS });
  const format = (value: number) => money(value, { currency: shell.store!.currency, locale: shell.store!.locale });
  const locked = shell.paymentOpen;
  // A frase vem da descricao do sabor na grande (a broto costuma repetir a mesma).
  const description = option.description ?? flavor.description ?? '';
  const ingredients = ingredientsOf(description);
  const note = kitchenNote(ingredients, removed);
  const restStates = states.filter((state) => state.group !== shape.flavors && state.group !== shape.size && state.group !== shape.crust);
  const crusts = shape.crust ? sortedCrusts(shape.crust) : [];
  const crustSpans = spans(crusts.length, 3);
  const sizeSpans = spans(sizes.length, sizes.length > 2 ? 3 : 2);
  const photo = flavor.imageUrl ?? option.imageUrl ?? null;
  const blocked = !ready || !flavor.available || !shape.item.available || locked || !shell.canOrder;

  return <main id="conteudo-principal" className="shop-builder shop-pz shop-pz-flavor" data-footer-flow={footerInFlow ? 'true' : undefined}>
    <div className="shop-pz-photo">
      {photo ? <img src={photo} alt="" decoding="async" /> : <OptionArt option={option} className="shop-pz-photo__art" />}
      <button type="button" className="shop-catalog__back shop-pz-photo__back" aria-label={tp.product.back} onClick={onClose}><Icon name="chevron-left" /></button>
    </div>
    <div className="shop-pz-sheetc">
      <span className="shop-pz-badge">{kind ? tz.flavor.badgeKind(kind) : tz.flavor.badge}</span>
      <h1 data-step-title tabIndex={-1}>{option.name}</h1>

      {ingredients.length ? <section aria-labelledby={`${id}-made`}>
        <h2 id={`${id}-made`} className="shop-pz-h3">{tz.flavor.made}</h2>
        <IngredientSentence text={description} removed={removed} onToggle={(index) => setRemoved((current) => current.includes(index) ? current.filter((value) => value !== index) : [...current, index])} />
        <p className="shop-pz-kitchen" aria-live="polite">{note ? <>{tz.flavor.kitchen}<b>{note}</b>.</> : tz.flavor.tapHint}</p>
      </section> : null}

      {sizes.length > 1 ? <section aria-labelledby={`${id}-size`}>
        <h2 id={`${id}-size`} className="shop-pz-h3">{tz.flavor.size}</h2>
        <div className="shop-pz-sizes" role="group" aria-labelledby={`${id}-size`}>{sizes.map((choice, index) => <button key={choice.key} type="button" className="shop-pz-size" style={{ gridColumn: `span ${sizeSpans[index]}` }} aria-pressed={choice.key === size.key} disabled={!choice.option.available || locked} onClick={() => chooseSize(choice)}>
          <b>{choice.label}</b>{slicesOf(choice.shape) ? <small>{tz.stage.slices(slicesOf(choice.shape)!)}</small> : null}<em>{choice.option.available ? format(flavorPizzaCents(choice.shape, choice.option, choice.extras)) : tz.sheet.soldOut}</em>
        </button>)}</div>
      </section> : null}

      {shape.crust ? <section aria-labelledby={`${id}-crust`}>
        <div className="shop-pz-ghead"><h2 id={`${id}-crust`} className="shop-pz-h3">{tz.flavor.crust}</h2>{states.find((state) => state.group === shape.crust)?.satisfied && shape.crust.required ? <span className="shop-pz-ok">{tz.flavor.ready}</span> : null}</div>
        <div className="shop-pz-opts" role="group" aria-labelledby={`${id}-crust`}>{crusts.map((crust, index) => {
          const selected = (extras[crust.id] ?? 0) > 0;
          return <button key={crust.id} type="button" className="shop-pz-opt" style={{ gridColumn: `span ${crustSpans[index]}` }} aria-pressed={selected} disabled={!crust.available || locked}
            onClick={() => { if (!(selected && shape.crust!.required)) setExtras(toggleOption(extras, shape.crust!, crust.id, 'single')); }}>
            {crustLabel(crust.name, tz.crust.none)}<span>{!crust.available ? t.item.optionOut : crust.priceCents ? tz.crust.plus(format(crust.priceCents)) : tz.crust.free}</span>
          </button>;
        })}</div>
      </section> : null}

      {restStates.length ? <ProductModifierGroups states={restStates} selection={selection} onChange={(next) => setExtras(Object.fromEntries(Object.entries(next).filter(([key]) => key !== flavor.id)))} disabled={locked} format={format} /> : null}

      {big.halves === 2 && option.available ? <button type="button" className="shop-pz-halflink" onClick={() => shell.goTo({ step: 'builder', param: flavorParam(big.item.id, option.id) }, { replace: true })}>
        <span className="shop-pz-halflink__disc" aria-hidden="true"><OptionArt option={option} /></span>
        <span><b>{tz.flavor.split}</b><span>{tz.flavor.splitHint(option.name)}</span></span><Icon name="chevron-right" />
      </button> : null}
    </div>

    <footer ref={footerRef} className="shop-builder__footer shop-pz-foot">
      <div className="shop-conf__foot shop-pz-qrow">
        <Stepper value={actualQuantity} name={option.name} disabled={locked} onStep={(delta) => setQuantity((current) => Math.max(1, Math.min(maxQuantity, current + delta)))} />
        <button type="button" className="shop-btn shop-btn--primary shop-conf__cta shop-pz-cta" disabled={blocked}
          onClick={(event) => {
            const from = event.currentTarget.getBoundingClientRect();
            if (!shell.addConfigured(shape.item, { quantity: actualQuantity, note, modifiers: toChoices(selection) })) return;
            flyToCart({ from, imageUrl: photo ?? shape.item.imageUrl });
            onClose();
          }}>
          <span>{flavor.available ? tz.flavor.add : tz.sheet.soldOut}</span><strong className="shop-price"><PriceTicker value={format(totalCents)} /></strong>
        </button>
      </div>
    </footer>
  </main>;
}
