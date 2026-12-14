import type { ModifierOption } from '../api';
import { hueOf, initialsOf } from '../state/menu-view';
import { tp } from '../strings-catalog';

export function OptionArt({ option, className = '' }: { option: ModifierOption; className?: string }) {
  return <span className={`shop-builder__art ${className}`} style={{ ['--h' as string]: String(hueOf(option.name)) }} aria-hidden="true">
    {option.imageUrl ? <img src={option.imageUrl} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} /> : null}<span>{initialsOf(option.name)}</span>
  </span>;
}
export function BuilderHalves({ options }: { options: ModifierOption[] }) {
  return <div className="shop-builder__plate" aria-hidden="true"><div className="shop-builder__plateinside">{[0, 1].map((index) => <div className="shop-builder__half" key={index}>{options[index] ? <OptionArt key={options[index].id} option={options[index]} /> : <span className="shop-builder__emptyhalf"><b>+</b>{index === 0 ? tp.builder.first : tp.builder.second}</span>}</div>)}</div></div>;
}
