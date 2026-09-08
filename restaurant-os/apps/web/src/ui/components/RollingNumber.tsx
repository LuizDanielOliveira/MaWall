import { Fragment, useEffect, useRef, useState } from "react";
import "./rolling-number.css";

/*
 * NUMEROS VIVOS (Movimento Brasa). Um valor JA FORMATADO ("R$ 12.480,50",
 * "62%") vira colunas de caractere que rolam so quando mudam, alinhadas pela
 * DIREITA — assim as unidades ficam na mesma coluna quando o numero ganha um
 * digito (999 -> 1.000) e nao pulam de lugar.
 *
 * O texto acessivel e o valor inteiro, num span visualmente escondido; as
 * colunas sao decoracao (aria-hidden). Um re-render com o mesmo texto nao
 * anima nada; a primeira montagem tambem nao (o numero aparece pronto, sem
 * "desfile" de zero ate o valor). Movimento reduzido: rolling-number.css zera
 * a transicao.
 *
 * QUEBRA DE LINHA COMO TEXTO. O valor e dividido em palavras ("R$" e
 * "12.480,50"); cada palavra e um bloco inline que nao quebra, e entre as
 * palavras o espaco e um espaco de verdade — o navegador quebra a linha onde
 * quebraria o texto plano. Dinheiro nunca e cortado nem recebe reticencias
 * (decisao da varredura de 03/09/2026 na Visao geral).
 *
 * Nao e exportado pelo barril de ui/components para a folha dele nao entrar no
 * CSS do entry (panel-entry-css-contract): quem usa importa daqui.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

const DIGITS = "0123456789";

function isDigit(ch: string) {
  return DIGITS.includes(ch);
}

export function RollingNumber({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  const previous = useRef<string[] | null>(null);
  // Na primeira montagem cada coluna ja nasce no digito final; nas seguintes
  // nasce no digito anterior (alinhado pela direita) e rola ate o novo no
  // proximo quadro, para a transicao CSS ter um "de" e um "para".
  const [settled, setSettled] = useState(true);

  useEffect(() => {
    const chars = [...value];
    const before = previous.current;
    previous.current = chars;
    if (!before || before.join("") === chars.join("")) return;
    setSettled(false);
    const frame = window.requestAnimationFrame(() => setSettled(true));
    return () => window.cancelAnimationFrame(frame);
  }, [value]);

  const chars = [...value];
  const before = previous.current;
  const classes = ["ros-roll", className].filter(Boolean).join(" ");
  const words: { key: string; start: number; text: string }[] = [];
  let cursor = 0;
  for (const token of value.split(/(\s+)/)) {
    if (token.length > 0 && !/^\s+$/.test(token)) {
      words.push({ key: `w${words.length}`, start: cursor, text: token });
    }
    cursor += [...token].length;
  }

  return (
    <span className={classes}>
      <span className="ros-roll-sr">{value}</span>
      {words.map((word, wordIndex) => (
        <Fragment key={word.key}>
          {/* O espaco fica FORA da palavra. Dentro dela ele nao existia: a
              palavra e um `inline-flex`, e um item anonimo so de espaco em
              branco nao e gerado num container flex — "Caixa fechado" saia
              "Caixafechado" e "R$ 88,00" saia "R$88,00" na tela toda. Aqui
              fora, no contexto inline do `.ros-roll`, o espaco e um espaco
              e a linha quebra nele como quebraria em texto. */}
          {wordIndex > 0 ? " " : null}
          <span className="ros-roll-word" aria-hidden="true">
            {[...word.text].map((ch, offset) => {
              const index = word.start + offset;
              const fromRight = chars.length - index;
              const prior =
                before && !settled
                  ? before[before.length - fromRight]
                  : undefined;
              if (!isDigit(ch)) {
                return (
                  <span key={`c${fromRight}`} className="ros-roll-col">
                    <span className="ros-roll-stack">
                      <i>{ch}</i>
                    </span>
                  </span>
                );
              }
              const shown = prior !== undefined && isDigit(prior) ? prior : ch;
              return (
                <span key={`d${fromRight}`} className="ros-roll-col">
                  <span
                    className="ros-roll-stack"
                    style={{ transform: `translateY(-${Number(shown)}em)` }}
                  >
                    {[...DIGITS].map((digit) => (
                      <i key={digit}>{digit}</i>
                    ))}
                  </span>
                </span>
              );
            })}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
