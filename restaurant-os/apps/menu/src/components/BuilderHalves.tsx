import type { ModifierOption } from '../api';
import { hueOf, initialsOf } from '../state/menu-view';
import { PizzaStage } from './PizzaStage';

export function OptionArt({ option, className = '' }: { option: ModifierOption; className?: string }) {
  return <span className={`shop-builder__art ${className}`} style={{ ['--h' as string]: String(hueOf(option.name)) }} aria-hidden="true">
    {option.imageUrl ? <img src={option.imageUrl} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} /> : null}<span>{initialsOf(option.name)}</span>
  </span>;
}

/** O prato de duas metades de antes, agora desenhado pelo disco da Loja 2.0. */
export function BuilderHalves({ options }: { options: ModifierOption[] }) {
  return <PizzaStage halves={[0, 1].map((index) => options[index] ? { name: options[index].name, imageUrl: options[index].imageUrl ?? null } : null)} activeSlot={options.length < 2 ? options.length : null} crust="none" />;
}
