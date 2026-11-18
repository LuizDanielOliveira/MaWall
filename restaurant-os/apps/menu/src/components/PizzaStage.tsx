import type { CSSProperties } from 'react';
import { hueOf, initialsOf } from '../state/menu-view';
import { crustOf as crustOfName, type Crust } from '../state/pizza-builder';
import { tz } from '../strings-pizza';
import '../shop-pizza-v6.css';

/*
 * O DISCO DA PIZZA (Loja publica 2.0). Um prato com a foto de cada metade,
 * a metade da vez tracejada e pulsando, e o anel pintado pela borda. Usado no
 * montador (grupo B) e no configurador de combos (grupo C), por isso so recebe
 * dados prontos — quem decide a metade da vez e quem chama.
 *
 * Cada metade carrega `data-pz-slot` (cheia ou vazia): e o alvo do voo da foto
 * que sai da lista e pousa nela.
 */

export type PizzaStageProps = {
  halves: Array<{ name: string; imageUrl: string | null } | null>;
  /** Metade da vez (tracejada, pulsando). */
  activeSlot: number | null;
  crust: Crust;
  /** Diametro em px, padrao 132. */
  size?: number;
  compact?: boolean;
  onSlot?: (index: number) => void;
};

/** A borda do disco pelo nome da opcao ("Borda de Catupiry" -> catupiry). */
export function crustOf(optionName: string): PizzaStageProps['crust'] {
  return crustOfName(optionName);
}

function HalfArt({ half }: { half: { name: string; imageUrl: string | null } }) {
  return half.imageUrl
    ? <img src={half.imageUrl} alt="" decoding="async" />
    : <span className="shop-pz-disc__initials" style={{ ['--h' as string]: String(hueOf(half.name)) }}>{initialsOf(half.name)}</span>;
}

export function PizzaStage({ halves, activeSlot, crust, size = 132, compact = false, onSlot }: PizzaStageProps) {
  const two = halves.length > 1;
  const sideOf = (index: number) => (two ? (index ? 'r' : 'l') : 'full');
  const label = (index: number) => (two ? (index ? tz.stage.secondHalf : tz.stage.firstHalf) : tz.stage.yourFlavor);
  // Meia pizza tem ~60 px de largura: dentro do disco cabe so "1ª"/"2ª" (o nome inteiro fica no aria-label e na linha ao lado).
  const shortLabel = (index: number) => (two ? (index ? tz.stage.second : tz.stage.first) : tz.stage.yourFlavor);
  return <div className={`shop-pz-disc${compact ? ' is-compact' : ''}${halves.some(Boolean) ? ' is-ready' : ''}`} data-pz-stage="" data-crust={crust} data-halves={two ? 2 : 1} style={{ '--pz-size': `${size}px` } as CSSProperties}>
    {/* O anel remonta quando a borda muda: o "pulo" da borda e a entrada dele. */}
    <span key={crust} className="shop-pz-disc__ring" data-crust={crust} aria-hidden="true" />
    <span className="shop-pz-disc__base" aria-hidden="true" />
    {halves.map((half, index) => half
      ? <span key={`${index}:${half.name}`} className="shop-pz-disc__half" data-side={sideOf(index)} data-pz-slot={index} aria-hidden="true"><HalfArt half={half} /></span>
      : onSlot
        ? <button key={`${index}:empty`} type="button" className={`shop-pz-disc__empty shop-pz-disc__pick${activeSlot === index ? ' is-active' : ''}`} data-side={sideOf(index)} data-pz-slot={index} aria-label={tz.stage.chooseHalf(label(index))} onClick={() => onSlot(index)}><b aria-hidden="true">+</b><span aria-hidden="true">{shortLabel(index)}</span></button>
        : <span key={`${index}:empty`} className={`shop-pz-disc__empty${activeSlot === index ? ' is-active' : ''}`} data-side={sideOf(index)} data-pz-slot={index} aria-hidden="true"><b>+</b><span>{shortLabel(index)}</span></span>)}
    {two ? <span className="shop-pz-disc__cut" aria-hidden="true" /> : null}
    {activeSlot !== null && activeSlot < halves.length && !halves[activeSlot] ? <span className="shop-pz-disc__aim" data-side={sideOf(activeSlot)} aria-hidden="true" /> : null}
  </div>;
}
