/**
 * DINHEIRO NA TELA, na moeda e no formato da filial, com os digitos rolando.
 *
 *   <BigMoney cents={486250} />    // "R$" pequeno, "4.862" grande, ",50" menor, colados
 *   <SmallMoney cents={5654} />    // "R$" pequeno e "56,54" (celula de numero)
 *
 * Os dois herdam o tamanho da fonte de quem usa (`.ow-big`, `.ow-stat__value`).
 * O valor inteiro fica legivel para o leitor de tela em uma frase so.
 */
import { splitMoney } from "../../lib/owner-today-model";
import { useOwner } from "../use-owner";
import { Odometer } from "./Odometer";

export function BigMoney({ cents }: { cents: number }) {
  const { region } = useOwner();
  const parts = splitMoney(cents, region);
  return (
    <span className="ow-money ow-money--big">
      <span className="ow-money__cur" aria-hidden="true">
        {parts.currency}
      </span>
      <Odometer value={parts.integer} className="ow-money__int" silent />
      <span className="ow-money__frac" aria-hidden="true">
        {parts.fraction}
      </span>
      <span className="ow-sr">{parts.text}</span>
    </span>
  );
}

export function SmallMoney({ cents }: { cents: number }) {
  const { region } = useOwner();
  const parts = splitMoney(cents, region);
  return (
    <span className="ow-money ow-money--small">
      <small className="ow-money__cur" aria-hidden="true">
        {parts.currency}
      </small>
      <Odometer value={`${parts.integer}${parts.fraction}`} silent />
      <span className="ow-sr">{parts.text}</span>
    </span>
  );
}
