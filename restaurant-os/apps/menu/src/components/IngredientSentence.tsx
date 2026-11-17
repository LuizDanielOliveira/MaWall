import { Fragment } from 'react';
import { ingredientsOf as parseIngredients, sentenceParts } from '../state/pizza-builder';
import { tz } from '../strings-pizza';

/*
 * INGREDIENTES SAO UMA FRASE (regra do dono, 17/11/2026), nunca cartoes:
 * "Molho de tomate, presunto, muçarela, ovo e azeitonas." Com `onToggle`,
 * cada ingrediente e um botao: tocar risca (e o "sem x" vai para a cozinha
 * pela nota do item); sem `onToggle`, a frase e so leitura.
 */

export function ingredientsOf(text: string): string[] {
  return parseIngredients(text);
}

export function IngredientSentence({ text, removed = [], onToggle }: {
  text: string;
  removed?: number[];
  onToggle?: (index: number) => void;
}) {
  const parts = sentenceParts(parseIngredients(text));
  return <p className={`shop-pz-ingtx${onToggle ? ' is-editable' : ''}`} hidden={!parts.length}>
    {parts.map((part, index) => {
      const off = removed.includes(index);
      return <Fragment key={index}>{onToggle
        ? <button type="button" className={`shop-pz-iw${off ? ' is-off' : ''}`} aria-pressed={off} aria-label={tz.flavor.without(part.text.toLowerCase())} onClick={() => onToggle(index)}>{part.text}</button>
        : part.text}{part.sep}</Fragment>;
    })}
  </p>;
}
