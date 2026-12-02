import { useState } from "react";
import { partesDaTroca } from "./partes-da-troca";
import "./sabores.css";

/*
 * O VALOR QUE TROCA SO O QUE MUDOU (cena 6 da conceito 11: "O cliente paga"
 * troca so o digito que mudou; e a tabela de tempos: o digito de dinheiro que
 * troca nao e o `RollingNumber`, que rola a pilha de 0 a 9 e passa pelos
 * valores do meio). O valor ja formatado se parte em tres pedacos, contra o
 * valor de antes: o comeco igual e o fim igual ficam parados; o trecho do
 * meio, o que mudou, entra de 4 px de baixo com a opacidade, num elemento so
 * ("R$ 84,90" -> "R$ 66,90": so o "66" entra). Um elemento por troca: com a
 * metade do disco, a cena tem 2 elementos com transform, por maior que seja a
 * mudanca ("R$ 9,90" -> "R$ 148,70"); um digito por elemento passava do teto
 * de 3 da casa assim que 3 digitos mudavam.
 * O texto e o valor inteiro, na ordem (o leitor de tela le "R$ 66,90"). Na
 * primeira montagem nada entra (o silencio da conceito 11). Movimento reduzido
 * e modo leve: troca seca (sabores.css).
 * Comentario sem acento (catraca de i18n).
 */

type Troca = { valor: string; antes: string | null; vez: number };

export function ValorQueTroca({ valor, className }: { valor: string; className?: string }) {
  const [guardada, setGuardada] = useState<Troca>({ valor, antes: null, vez: 0 });
  /* O valor mudou: guarda o de antes e conta mais uma troca (a chave do trecho que entra). */
  let troca = guardada;
  if (guardada.valor !== valor) {
    troca = { valor, antes: guardada.valor, vez: guardada.vez + 1 };
    setGuardada(troca);
  }
  const partes = troca.antes === null ? null : partesDaTroca(troca.antes, valor);
  return (
    <span className={className}>
      {partes && partes.meio ? (
        <>
          {partes.comeco}
          <span key={troca.vez} className="cda-sab-troca">
            {partes.meio}
          </span>
          {partes.fim}
        </>
      ) : (
        valor
      )}
    </span>
  );
}
