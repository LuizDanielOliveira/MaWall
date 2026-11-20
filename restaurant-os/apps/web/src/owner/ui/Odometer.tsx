/**
 * NUMERO QUE ROLA, digito por digito (o `odo()` do prototipo).
 *
 *   <Odometer value="4.862" />            // so os digitos rolam; "." fica parado
 *   <Odometer value={count(86)} className="ow-stat__num" />
 *   <Odometer value="4.862" silent />     // o texto falado vem de quem usa
 *
 * - Cada digito e uma coluna 0-9 que anda ate o valor; os da direita esperam um
 *   pouco mais (`--ow-k`), como no prototipo. Na primeira pintura rola do zero.
 * - A coluna e contada da DIREITA: quando o numero ganha uma casa (999 -> 1.000)
 *   as unidades nao trocam de coluna, so nasce uma nova a esquerda.
 * - Nunca pisca: o texto inteiro esta num `.ow-sr` para o leitor de tela e as
 *   colunas sao decorativas. Com `prefers-reduced-motion` o numero so troca.
 * - Altura de uma linha (`1em` com `line-height: 1`): herda a fonte de quem usa.
 */
import { useEffect, useState, type CSSProperties } from "react";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function Odometer({
  value,
  className,
  silent = false,
}: {
  value: string;
  className?: string;
  /** Quem usa ja da o texto ao leitor de tela (ex.: o valor com a moeda). */
  silent?: boolean;
}) {
  // Primeiro quadro em zero; no seguinte as colunas andam ate o valor.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setArmed(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const chars = Array.from(value);
  let digitFromRight = 0;
  const cells = chars
    .map((char, index) => ({ char, fromRight: chars.length - 1 - index }))
    .reverse()
    .map(({ char, fromRight }) => {
      if (!/\d/.test(char)) {
        return (
          <span key={`s${fromRight}`} className="ow-odo__sep">
            {char}
          </span>
        );
      }
      const k = digitFromRight++;
      const style = {
        "--ow-d": armed ? Number(char) : 0,
        "--ow-k": k,
      } as CSSProperties;
      return (
        <span key={`d${k}`} className="ow-odo__digit">
          <span className="ow-odo__col" style={style}>
            {DIGITS.map((digit) => (
              <span key={digit}>{digit}</span>
            ))}
          </span>
        </span>
      );
    })
    .reverse();

  return (
    <span className={className ? `ow-odo ${className}` : "ow-odo"}>
      <span className="ow-odo__cols" aria-hidden="true">
        {cells}
      </span>
      {silent ? null : <span className="ow-sr">{value}</span>}
    </span>
  );
}
