import { useCountUp } from "../hooks/use-count-up";
import { formatMoney } from "../model/dinheiro";

/*
 * Valor em dinheiro que rola do anterior ate o novo (conta da Pizza). O
 * primeiro quadro ja mostra o valor certo; o leitor de tela le so o final.
 * Comentario sem acento (catraca de i18n).
 */

/** O tempo da rolagem: o mesmo de --ros-duration-context. */
const ROLL_MS = 360;

export function RollingMoney({ cents }: { cents: number }) {
  const shown = useCountUp(cents, ROLL_MS);
  return (
    <>
      <span aria-hidden="true">{formatMoney(shown)}</span>
      <span className="sr-only">{formatMoney(cents)}</span>
    </>
  );
}
