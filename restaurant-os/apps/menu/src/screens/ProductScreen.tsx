import '../shop-product-v6.css';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import type { MenuItem, ModifierGroup } from '../api';
import { StepBody, StepRail, type ConfiguratorDraft } from '../components/ProductConfigurator';
import { Icon } from '../components/Icon';
import { PriceTicker } from '../components/PriceTicker';
import { ProductMedia } from '../components/ProductMedia';
import { Sheet } from '../components/Sheet';
import { Stepper } from '../components/OrderPanel';
import { money } from '../format';
import { availableDraftSelection, catalogItem } from '../state/catalog-draft';
import { flyToCart } from '../state/fly-to-cart';
import { allSatisfied, configuredUnitCents, groupStates, toChoices, toggleOption, type GroupState, type Selection } from '../state/modifiers';
import { preferredScrollBehavior, prefersReducedMotion } from '../state/motion';
import { productCoverImage } from '../state/product-media';
import { productNameParts } from '../state/product-name';
import {
  autoAdvanceTarget, buildSteps, groupKind, initialSelection, initialStepIndex, lineTotalCents, pickOption, priceOffer,
  productDisplayDescription, productDisplayName, ps, stepCta,
} from '../state/product-steps';
import { useCatalogFooter } from '../state/catalog-footer';
import { useShopShell } from '../state/shop-shell';
import { tp } from '../strings-catalog';
import { t } from '../strings';
import { OptionArt } from '../components/BuilderHalves';
import { GROUP_ANCHOR, advanceTo, nextPendingAfter } from '../components/GroupSteps';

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

/** Quanto a etapa cheia espera antes de seguir: dá tempo de ver a escolha. */
const ADVANCE_MS = 650;

/*
 * O PRODUTO POR ETAPAS (Loja pública 2.0). Todo produto com grupos de opção
 * (combo, promoção, lanche) é configurado por etapas: trilho no topo, uma
 * etapa por vez, avanço sozinho quando a etapa enche e o CTA dizendo o que
 * vem ("Próximo: Refrigerante"). A pizza montável segue no montador.
 *
 * O ITEM DA SACOLA É O DE SEMPRE: `addConfigured(item, { quantity, note:
 * note.trim(), modifiers: toChoices(selection) })` — o mesmo `Selection` que a
 * tela antiga montava; `state/product-steps.test.ts` prova a igualdade.
 */
function ConfiguredProduct({ item, initial, editingIndex, onClose }: ProductScreenProps & { item: MenuItem; onClose: () => void }) {
  const shell = useShopShell();
  const [selection, setSelection] = useState<Selection>(() => initialSelection(item, availableDraftSelection(item, initial?.modifiers ?? [])));
  const [note, setNote] = useState(initial?.note ?? '');
  const [quantity, setQuantity] = useState(initial?.quantity ?? 1);
  const steps = useMemo(() => buildSteps(item), [item]);
  const states = groupStates(item, selection);
  const [current, setCurrent] = useState(() => initialStepIndex(steps, states));
  const currentRef = useRef(current);
  currentRef.current = current;
  const railRef = useRef<HTMLElement | null>(null);
  const advanceTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);
  const ready = allSatisfied(states);
  const unitCents = configuredUnitCents(item, selection);
  const maxQuantity = unitCents > 0 ? Math.min(20, Math.floor(MAX_PUBLIC_ORDER_CENTS / unitCents)) : 20;
  const actualQuantity = Math.max(1, Math.min(quantity, maxQuantity));
  const totalCents = lineTotalCents(item, selection, actualQuantity);
  const format = (value: number) => money(value, { currency: shell.store!.currency, locale: shell.store!.locale });
  // Produto montado por sabor (preco base zero): antes da escolha, "R$ 0,00"
  // parecia preco de verdade. Mostra "A partir de" o sabor mais barato.
  const fromCents = item.priceFromCents ?? 0;
  const fromLabel = !ready && unitCents === 0 && fromCents > 0 ? `${tp.product.from}${format(fromCents)}` : null;
  const sheet = shell.wideViewport || shell.store?.variants?.product !== 'PAGE';
  const { footerRef, footerInFlow } = useCatalogFooter(!sheet);
  const editing = editingIndex !== undefined;
  const cta = stepCta(steps, states, current, editing);
  const blocked = shell.paymentOpen || cta.kind === 'wait' || (cta.kind === 'add' && (!ready || !item.available || !shell.canOrder));

  /** Troca de etapa e traz o trilho de volta à vista (a lista de sabores é longa). */
  const goStep = (index: number) => {
    window.clearTimeout(advanceTimer.current);
    setCurrent(index);
    requestAnimationFrame(() => railRef.current?.scrollIntoView({ block: 'start', behavior: preferredScrollBehavior() }));
  };
  const pick = (group: ModifierGroup, optionId: string) => {
    const next = pickOption(selection, group, optionId, groupKind(group) === 'halves');
    if (next === selection) return;
    const from = currentRef.current;
    const target = autoAdvanceTarget(steps, states, groupStates(item, next), from);
    setSelection(next);
    window.clearTimeout(advanceTimer.current);
    if (target < 0) return;
    // Só avança se o cliente ainda está na mesma etapa quando o tempo acaba.
    advanceTimer.current = window.setTimeout(() => { if (currentRef.current === from) goStep(target); }, prefersReducedMotion() ? 0 : ADVANCE_MS);
  };

  const step = steps[current];
  const hint = steps.length > 1 && ready ? ps.allSet
    : step?.kind === 'halves' && step.main.options.every((option) => option.priceCents === 0) ? ps.halvesFree : '';
  const footer = <div className={steps.length ? "shop-conf__foot shop-product__footer shop-pv6__foot is-wide" : "shop-conf__foot shop-product__footer shop-pv6__foot"}>
    {/* Produto com etapas (combo, promocao): um botao so, largo, com o preco — como no prototipo.
        A quantidade muda na sacola. O produto simples continua com o contador. */}
    {steps.length ? null : <Stepper value={actualQuantity} name={item.name} disabled={shell.paymentOpen} onStep={(delta) => setQuantity((current) => Math.max(1, Math.min(maxQuantity, current + delta)))} />}
    <button type="button" className={`shop-btn shop-btn--primary shop-conf__cta${cta.kind === 'add' && ready ? ' is-ready' : ''}`} disabled={blocked}
      onClick={(event) => {
        if (cta.kind === 'next') { goStep(cta.target); return; }
        if (cta.kind !== 'add') return;
        const from = event.currentTarget.getBoundingClientRect();
        if (!shell.addConfigured(item, { quantity: actualQuantity, note: note.trim(), modifiers: toChoices(selection) }, editingIndex)) return;
        if (!editing) flyToCart({ from, imageUrl: productCoverImage(item) });
        onClose();
      }}>{/* Ao lado do contador nao cabe "Adicionar a sacola" + preco a 360 px: a tela mostra "Adicionar" e o leitor de tela ouve a frase inteira (18/11/2026). */}<span className={cta.kind === 'wait' ? "shop-pv6__ctalabel is-wait" : "shop-pv6__ctalabel"}>{!steps.length && cta.kind === 'add' && cta.label.startsWith(tp.product.add) ? <>{tp.product.add}<span className="shop-sr">{cta.label.slice(tp.product.add.length)}</span></> : cta.label}</span>{/* Esperando escolha: so o pedido, inteiro (o preco ja esta no topo). Regra do dono: texto nunca cortado. */}{cta.kind === 'wait' && !steps.length ? null : <strong className="shop-price"><PriceTicker value={fromLabel ?? format(totalCents)} /></strong>}</button>
    <p className="shop-pv6__hint" aria-live="polite">{hint}</p>
  </div>;
  // O nome com o detalhe numa linha menor, como no cartao (state/product-name.ts),
  // sem o preco colado no fim ("... por R$69,90"): o preco ja esta logo abaixo.
  const displayName = productDisplayName(item.name);
  const nameParts = productNameParts(displayName);
  const title = <>{nameParts.main}{nameParts.detail ? <>{' '}<span className="shop-product__name-detail">{nameParts.detail}</span></> : null}</>;
  // O tempo do prato so aparece quando CABE na promessa da loja: um "65 min"
  // abaixo do "20-40 min" do topo desmente a loja e assusta quem esta pedindo.
  const showPrep = typeof item.prepMinutes === 'number' && item.prepMinutes > 0 && item.prepMinutes <= (shell.store?.prepMinutes?.max ?? 0);
  // Preco de antes: `compareAtCents` do cadastro; sem ele, o "De R$ X" da descricao.
  const offer = priceOffer(item as MenuItem & { compareAtCents?: number | null });
  const description = productDisplayDescription(item.description);
  const tag = item.tags?.[0] && !(offer && /%/.test(item.tags[0])) ? item.tags[0] : null;
  const content = <>
    <ProductMedia item={item} />
    <div className="shop-product__content shop-pv6">
      {offer || tag ? <div className="shop-pv6__badges">
        {offer ? <span className="shop-pv6__off">{ps.off(offer.percent)}</span> : null}
        {tag ? <span className="shop-product__tag">{tag}</span> : null}
      </div> : null}
      {sheet ? <h2 className="shop-product__name">{title}</h2> : <h1 className="shop-product__name" data-step-title tabIndex={-1}>{title}</h1>}
      {description ? <p className="shop-product__description">{description}</p> : null}
      <div className="shop-product__price shop-pv6__price">
        <strong className="shop-price">{offer ? format(item.priceCents) : fromLabel ?? format(unitCents)}</strong>
        {offer ? <>
          <s className="shop-pv6__was"><span className="shop-sr">{ps.wasSr}</span>{format(offer.wasCents)}</s>
          <b className="shop-pv6__save">{ps.save(format(offer.saveCents))}</b>
        </> : null}
        {showPrep ? <span><Icon name="clock" />{tp.product.minutes(item.prepMinutes!)}</span> : null}
      </div>
      <StepRail steps={steps} states={states} selection={selection} current={current} onStep={goStep} railRef={railRef} />
      {step ? <div className="shop-pv6__body" key={current}>
        <StepBody step={step} pizzaSteps={steps.filter((candidate) => candidate.kind === 'halves').length} selection={selection} states={states}
          disabled={shell.paymentOpen} zeroBase={item.priceCents === 0} format={format} onPick={pick} />
      </div> : null}
      <label className="shop-product__note"><strong>{t.item.noteLabel}</strong><textarea value={note} maxLength={280} placeholder={tp.product.noteHint} disabled={shell.paymentOpen} onChange={(event) => setNote(event.target.value)} /><span>{tp.product.noteLength(note.length)}</span></label>
    </div>
  </>;
  if (sheet) return <div className="shop-product shop-product--sheet"><Sheet title={displayName} onClose={onClose} wide footer={footer}>{content}</Sheet></div>;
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
