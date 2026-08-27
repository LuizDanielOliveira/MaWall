import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '../state/motion';

/**
 * O TICKER DE PREÇO — o número que muda dígito a dígito, não de uma vez.
 *
 * Um total que TROCA seco ("R$ 24,00" vira "R$ 32,00" num quadro) é fácil de
 * não ver — e o total é exatamente o número que o cliente não pode deixar de
 * ver mudar. Aqui cada caractere vive numa coluna de 1ch com `overflow:
 * hidden`; quando o valor muda, SÓ as colunas cujo dígito mudou animam: o
 * dígito velho sobe para fora e o novo entra por baixo. As colunas iguais nem
 * se mexem — é isso que faz a mudança se ler como "o preço andou" e não como
 * "a tela piscou".
 *
 * MECÂNICA:
 *   - o alinhamento é PELO FIM da string ("R$ 4,00" → "R$ 12,00" mantém os
 *     centavos parados e anima só o que cresceu à esquerda), porque num preço
 *     as colunas que têm identidade são as da direita;
 *   - as chaves do React também contam a partir do fim, para o DOM das colunas
 *     que não mudaram ser REUSADO — sem isso todo render recriaria os nós e o
 *     WAAPI não teria o que animar;
 *   - `1ch` funciona porque todo papel `.shop-price` usa dígito tabular: cada
 *     algarismo tem exatamente a largura do "0", que é o que `ch` mede.
 *
 * MOVIMENTO: WAAPI com duração e curva lidas DOS TOKENS na hora (entrada com
 * `--store-ease-enter`, saída com `--store-ease-exit` — sair e entrar são leis
 * distintas, como em toda a loja) e só transform/opacity. Movimento reduzido =
 * troca seca: o valor novo já está no DOM quando o efeito decide não animar.
 *
 * ACESSIBILIDADE: as colunas são `aria-hidden` — leitor de tela lendo
 * "R, $, 1, 2" caractere a caractere seria ruído — e o valor inteiro viaja ao
 * lado num `.shop-sr`, que é o que compõe o nome acessível do botão (e o que
 * uma região `aria-live` anuncia).
 */
export function PriceTicker({ value }: { value: string }) {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const previousRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = value;
    const root = rootRef.current;
    // Primeira pintura não anima: não existe "valor velho" para sair.
    if (!root || previous === null || previous === value) return;
    if (prefersReducedMotion()) return;
    if (typeof root.animate !== 'function') return;
    const styles = getComputedStyle(root);
    const duration = Number.parseFloat(
      styles.getPropertyValue('--store-dur-standard'),
    );
    const enter = styles.getPropertyValue('--store-ease-enter').trim();
    const exit = styles.getPropertyValue('--store-ease-exit').trim();
    // Sem token legível não há número inventado: o valor apenas troca.
    if (!Number.isFinite(duration) || duration <= 0 || !enter || !exit) return;

    const cells = root.querySelectorAll<HTMLElement>('[data-ticker-cell]');
    // Alinhado pelo FIM: o caractere velho da coluna `i` é o que ocupava a
    // mesma distância até o final da string anterior.
    const shift = previous.length - value.length;
    cells.forEach((cell, index) => {
      const oldChar = previous[index + shift];
      const nextChar = value[index];
      if (oldChar === nextChar) return;
      const glyph = cell.firstElementChild;
      if (!(glyph instanceof HTMLElement)) return;
      // O dígito NOVO entra por baixo…
      glyph.animate(
        [{ transform: 'translateY(100%)' }, { transform: 'translateY(0%)' }],
        { duration, easing: enter },
      );
      // …enquanto o VELHO sobe para fora da coluna. Ele já não existe no DOM
      // do React (o render trocou o texto), então sai como um fantasma
      // absoluto que se remove ao terminar.
      if (oldChar !== undefined) {
        const ghost = document.createElement('span');
        ghost.className = 'shop-ticker__ghost';
        ghost.textContent = oldChar;
        ghost.setAttribute('aria-hidden', 'true');
        cell.appendChild(ghost);
        const leave = ghost.animate(
          [
            { transform: 'translateY(0%)', opacity: 1 },
            { transform: 'translateY(-100%)', opacity: 0 },
          ],
          { duration, easing: exit, fill: 'forwards' },
        );
        const gone = () => ghost.remove();
        leave.addEventListener('finish', gone);
        leave.addEventListener('cancel', gone);
      }
    });
  }, [value]);

  return (
    <>
      <span className="shop-ticker" aria-hidden="true" ref={rootRef}>
        {[...value].map((char, index, all) => (
          <span
            // Chave contada DO FIM: quando "R$ 9,00" vira "R$ 12,00", os
            // centavos mantêm a chave (e o nó) e só a esquerda ganha colunas.
            key={all.length - index}
            data-ticker-cell=""
            className={
              /[0-9]/.test(char)
                ? 'shop-ticker__cell is-digit'
                : 'shop-ticker__cell'
            }
          >
            <span className="shop-ticker__glyph">{char}</span>
          </span>
        ))}
      </span>
      <span className="shop-sr">{value}</span>
    </>
  );
}
