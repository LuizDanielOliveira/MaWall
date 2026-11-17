import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import type { ModifierChoice, ModifierGroup, ModifierOption } from "../api";
import { hueOf, initialsOf } from "../state/menu-view";
import type { GroupState, Selection } from "../state/modifiers";
import { preferredScrollBehavior } from "../state/motion";
import {
  chosenIds,
  cleanOptionName,
  harmonySpans,
  isNoneOption,
  orderedOptions,
  ps,
  stepComplete,
  stepStatus,
  type GroupKind,
  type ProductStep,
} from "../state/product-steps";
import { Icon } from "./Icon";
import { PizzaStage, crustOf } from "./PizzaStage";

export type ConfiguratorDraft = {
  quantity: number;
  note: string;
  modifiers: ModifierChoice[];
};

/*
 * O CONFIGURADOR POR ETAPAS (Loja pública 2.0, 17/11/2026).
 *
 * Todo produto com grupos de opção — combo, promoção, lanche com ponto da
 * carne — passa por aqui; a pizza montável (meio a meio publicado) continua no
 * montador. As etapas ficam num trilho que rola de lado, cada uma com o nome
 * inteiro, o que já foi escolhido e o ✓: nunca as pílulas espremidas
 * "E… O…" da tela antiga. A regra (o que é etapa, qual vem agora, quando
 * avançar) mora em `state/product-steps.ts`; aqui só se desenha.
 *
 * O item que vai à sacola não muda: as escolhas são o mesmo `Selection`
 * (id → quantidade) que a tela de produto converte com `toChoices`.
 */

/** O trilho de etapas. Com uma etapa só não há o que navegar. */
export function StepRail({
  steps,
  states,
  selection,
  current,
  onStep,
  railRef,
}: {
  steps: readonly ProductStep[];
  states: readonly GroupState[];
  selection: Selection;
  current: number;
  onStep: (index: number) => void;
  railRef?: RefObject<HTMLElement | null>;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    // Só o trilho anda de lado; scrollIntoView global moveria a folha junto.
    const list = listRef.current;
    const chip = list?.children[current] as HTMLElement | undefined;
    if (!list || !chip) return;
    const left = chip.offsetLeft - (list.clientWidth - chip.offsetWidth) / 2;
    list.scrollTo({ left: Math.max(0, left), behavior: preferredScrollBehavior() });
  }, [current]);
  if (steps.length < 2) return null;
  return (
    <nav className="shop-pv6__rail" aria-label={ps.stepsLabel} ref={railRef}>
      <ol ref={listRef}>
        {steps.map((step, index) => {
          const done = stepComplete(step, states);
          return (
            <li key={step.main.id}>
              <button
                type="button"
                className={`shop-pv6__step${done ? " is-done" : ""}${index === current ? " is-current" : ""}`}
                aria-current={index === current ? "step" : undefined}
                onClick={() => onStep(index)}
              >
                <span className="shop-pv6__stepk" aria-hidden="true">
                  {done ? <Icon name="check" /> : index + 1}
                </span>
                <span className="shop-pv6__steptx">
                  <b>{step.title}</b>
                  <span>{stepStatus(step, selection)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

type PickFn = (group: ModifierGroup, optionId: string) => void;

/** O corpo da etapa da vez: disco da pizza, cartões ou etiquetas. */
export function StepBody({
  step,
  pizzaSteps,
  selection,
  states,
  disabled,
  zeroBase,
  format,
  onPick,
}: {
  step: ProductStep;
  /** Quantas etapas de metades o produto tem ("Borda da 1ª pizza"). */
  pizzaSteps: number;
  selection: Selection;
  states: readonly GroupState[];
  disabled: boolean;
  /** Produto de preço base zero: a opção mostra o preço sem "+". */
  zeroBase: boolean;
  format: (cents: number) => string;
  onPick: PickFn;
}) {
  const main = step.main;
  const state = states.find((candidate) => candidate.group.id === main.id);
  const chosen = chosenIds(selection, main).map((id) => main.options.find((option) => option.id === id)!);
  const required = main.required || main.minSelected > 0;
  const included = main.options.every((option) => option.priceCents === 0);
  const crustGroup = step.extra[0];
  const crustChoice = crustGroup ? crustGroup.options.find((option) => (selection[option.id] ?? 0) > 0) : undefined;
  const crust = crustChoice && !isNoneOption(crustChoice) ? crustOf(crustChoice.name) : "none";
  const half = (option: ModifierOption | undefined) => option ? { name: cleanOptionName(option.name, step.kind), imageUrl: option.imageUrl ?? null } : null;
  const priceLabel = (option: ModifierOption, zeroLabel: string) =>
    !option.available ? ps.soldOut : option.priceCents ? (zeroBase ? format(option.priceCents) : `+ ${format(option.priceCents)}`) : zeroLabel;
  let head: ReactNode;
  if (step.kind === "halves") {
    const halves = [half(chosen[0]), half(chosen[1])];
    const empty = halves.findIndex((slot) => !slot);
    head = <>
      <div className="shop-pv6__stage">
        <PizzaStage halves={halves} activeSlot={empty < 0 ? null : empty} crust={crust} size={196}
          onSlot={(index) => { const option = chosen[index]; if (option && !disabled) onPick(main, option.id); }} />
      </div>
      <GroupHead id={main.id} title={ps.halvesTitle(step.title)} badge={`${chosen.length}/${Math.min(2, main.maxSelected)}`} ok={chosen.length > 0}
        hint={ps.halvesHint(main.options.length, included)} />
    </>;
  } else if (step.kind === "pizza1") {
    head = <>
      <div className="shop-pv6__stage">
        <PizzaStage halves={[half(chosen[0])]} activeSlot={chosen[0] ? null : 0} crust={crust} size={170} />
      </div>
      <GroupHead id={main.id} title={ps.flavorTitle} badge={`${chosen.length}/1`} ok={chosen.length > 0}
        hint={ps.flavorHint(main.options.length, included)} />
    </>;
  } else if (step.kind === "drink") {
    const soda = step.title === ps.soda;
    head = <GroupHead id={main.id} title={ps.drinkTitle(soda, required)} badge={required ? ps.required : ps.optional} ok={chosen.length > 0}
      hint={ps.drinkHint(included)} />;
  } else {
    head = <GroupHead id={main.id} title={step.title} badge={chosen.length ? ps.ready : required ? ps.required : ps.optional} ok={chosen.length > 0}
      hint={main.maxSelected !== 1 ? main.rule || main.description : main.description} />;
  }
  const kind: GroupKind = step.kind === "options" && /borda/iu.test(main.name) ? "crust" : step.kind;
  const photos = main.options.some((option) => option.imageUrl);
  const cards = step.kind === "halves" || step.kind === "pizza1" || (photos && (step.kind === "drink" || main.options.filter((option) => option.imageUrl).length >= main.options.length / 2));
  return (
    <>
      <fieldset className="shop-pv6__group" aria-labelledby={`${main.id}-head`} disabled={disabled}>
        {head}
        {cards ? (
          <OptionCards group={main} kind={kind} selection={selection} state={state} halves={step.kind === "halves"}
            zeroLabel={ps.included} priceLabel={priceLabel} onPick={onPick} />
        ) : (
          <OptionChips group={main} kind={kind} selection={selection} state={state} priceLabel={priceLabel} onPick={onPick} />
        )}
      </fieldset>
      {step.extra.map((group) => {
        const extraChosen = chosenIds(selection, group).length;
        const extraRequired = group.required || group.minSelected > 0;
        const none = group.options.find(isNoneOption);
        return (
          <fieldset key={group.id} className="shop-pv6__group" aria-labelledby={`${group.id}-head`} disabled={disabled}>
            <GroupHead id={group.id} title={pizzaSteps > 1 ? ps.crustOf(step.title) : ps.crust}
              badge={extraChosen ? ps.ready : extraRequired ? ps.required : ps.optional} ok={extraChosen > 0}
              hint={none && extraRequired ? ps.crustHint(cleanOptionName(none.name, "crust")) : null} />
            <OptionChips group={group} kind="crust" selection={selection} state={states.find((candidate) => candidate.group.id === group.id)}
              priceLabel={priceLabel} onPick={onPick} />
          </fieldset>
        );
      })}
    </>
  );
}

function GroupHead({ id, title, badge, ok, hint }: { id: string; title: string; badge: string; ok: boolean; hint?: string | null }) {
  return (
    <legend className="shop-pv6__head" id={`${id}-head`}>
      <span className="shop-pv6__headrow">
        <strong>{title}</strong>
        <span className={`shop-pv6__count${ok ? " is-ok" : ""}`}>{badge}</span>
      </span>
      {hint ? <small>{hint}</small> : null}
    </legend>
  );
}

type OptionListProps = {
  group: ModifierGroup;
  kind: GroupKind;
  selection: Selection;
  state: GroupState | undefined;
  priceLabel: (option: ModifierOption, zeroLabel: string) => string;
  onPick: PickFn;
};

/**
 * A entrada nativa de cada opção. Rádio para escolha única (tocar de novo
 * desmarca só no grupo opcional — o rádio não dispara `change` quando já está
 * marcado, por isso o `click`); caixa para múltipla.
 */
function OptionInput({ group, option, selected, off, onPick }: { group: ModifierGroup; option: ModifierOption; selected: boolean; off: boolean; onPick: PickFn }) {
  const single = group.maxSelected === 1;
  return (
    <input
      className="shop-pv6__input"
      type={single ? "radio" : "checkbox"}
      name={group.id}
      checked={selected}
      disabled={off}
      onChange={() => onPick(group, option.id)}
      onClick={single && selected ? () => onPick(group, option.id) : undefined}
    />
  );
}

function OptionChips({ group, kind, selection, state, priceLabel, onPick }: OptionListProps) {
  const options = orderedOptions(group);
  const spans = harmonySpans(options.length, 3);
  return (
    <div className="shop-pv6__chips">
      {options.map((option, index) => {
        const selected = (selection[option.id] ?? 0) > 0;
        const off = !option.available || (group.maxSelected !== 1 && Boolean(state?.full) && !selected);
        return (
          <label key={option.id} className={`shop-pv6__chip${selected ? " is-on" : ""}${off ? " is-off" : ""}`} style={{ gridColumn: `span ${spans[index]}` }}>
            <OptionInput group={group} option={option} selected={selected} off={off} onPick={onPick} />
            <b>{cleanOptionName(option.name, kind)}</b>
            <span>{priceLabel(option, ps.free)}</span>
          </label>
        );
      })}
    </div>
  );
}

function OptionCards({ group, kind, selection, state, halves, zeroLabel, priceLabel, onPick }: OptionListProps & { halves: boolean; zeroLabel: string }) {
  const options = orderedOptions(group);
  const spans = harmonySpans(options.length, 2);
  const order = chosenIds(selection, group);
  return (
    <div className="shop-pv6__cards">
      {options.map((option, index) => {
        const position = order.indexOf(option.id);
        const selected = position >= 0;
        // Metades: com as duas escolhidas, a terceira substitui a 2ª — nada trava.
        const off = !option.available || (!halves && group.maxSelected !== 1 && Boolean(state?.full) && !selected);
        const name = cleanOptionName(option.name, kind);
        return (
          <label key={option.id} className={`shop-pv6__card${selected ? " is-on" : ""}${off ? " is-off" : ""}`} style={{ gridColumn: `span ${spans[index]}` }}>
            <OptionInput group={group} option={option} selected={selected} off={off} onPick={onPick} />
            <span className="shop-pv6__art" style={{ ["--h" as string]: String(hueOf(option.name)) }} aria-hidden="true">
              {option.imageUrl ? (
                <img src={option.imageUrl} alt="" width={160} height={120} loading="lazy" decoding="async" referrerPolicy="no-referrer"
                  onError={(event) => { event.currentTarget.hidden = true; }} />
              ) : null}
              {isNoneOption(option) ? <Icon name="close" /> : <span>{initialsOf(name)}</span>}
            </span>
            <span className="shop-pv6__tag" aria-hidden="true">
              {halves ? (position === 0 ? ps.first : ps.second) : ps.chosen}
            </span>
            <b>{name}</b>
            {option.description ? <span className="shop-pv6__desc">{option.description}</span> : null}
            <span className="shop-pv6__price">{priceLabel(option, zeroLabel)}</span>
          </label>
        );
      })}
    </div>
  );
}
