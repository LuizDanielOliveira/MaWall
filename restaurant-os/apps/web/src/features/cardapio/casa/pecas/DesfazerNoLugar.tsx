import { useState } from "react";
import { canUndo, type HistoryEntry } from "../../model/historico";
import { useCasa } from "../casa-contexto";
import { estiloDoPavio, usePavio, useSegundosDoPavio } from "../movimento/pavio";
import { semMovimento } from "../movimento/voo";
import "./pecas.css";

/*
 * O DESFAZER NO LUGAR (conceito 4.0): "Salvo as 19:41 - Desfazer" no proprio
 * campo ou na linha que gravou. O Desfazer arma 300 ms depois da acao (a
 * guarda do polegar: nunca no pixel do botao que agiu; antes disso ele esta
 * `aria-disabled` e o toque nao faz nada) e vive 5 s, com o pavio de 3 px
 * correndo; depois some e fica "Salvo as 19:41". Sem movimento, o pavio vira
 * o texto "Desfazer (5s)". Desfaz pela casa (`historico.desfazer`), que rele
 * o servidor antes; recusado, a frase fica no lugar do Desfazer.
 * Os 5 s contam da GRAVACAO (`entrada.at`), nao da montagem: a linha que
 * remonta mostra so o que resta, e a gravacao de minutos atras nao ganha um
 * Desfazer novo.
 * Comentario sem acento (catraca de i18n).
 */

/** O fio do pavio: o estilo e lido quando o fio aparece, com o atraso que desconta o tempo ja passado. */
function FioDoPavio({ desde }: { desde: number }) {
  const [estilo] = useState(() => estiloDoPavio(desde));
  return <span className="cdk-undo__fuse cdk-pavio" style={estilo} aria-hidden="true" />;
}

export type TextosDoDesfazer = {
  /** "Salvo as {hora}". */
  salvoAs: (hora: string) => string;
  desfazer: string;
  /** "Desfazer ({segundos}s)", o pavio escrito. */
  desfazerEm: (segundos: number) => string;
  /** O separador entre o selo e o Desfazer ("-"). */
  separador?: string;
  /** "Nao deu para desfazer: Kuat 2 litros mudou depois. Confira e mude de novo." */
  recusado?: string;
};

export type DesfazerNoLugarProps = {
  entrada: HistoryEntry;
  /** A hora ja formatada ("19:41"). */
  hora: string;
  textos: TextosDoDesfazer;
};

export function DesfazerNoLugar({ entrada, hora, textos }: DesfazerNoLugarProps) {
  const { historico } = useCasa();
  const { armado, vivo } = usePavio(entrada.id, entrada.at);
  const segundos = useSegundosDoPavio(entrada.id, vivo, entrada.at);
  const escrito = semMovimento();
  const recusado = entrada.status === "refused" && textos.recusado;
  const mostra = vivo && canUndo(entrada) && !recusado;
  return (
    <span className="cdk-undo" role="status">
      <span className="cdk-undo__quando">{textos.salvoAs(hora)}</span>
      {mostra ? (
        <>
          {textos.separador ? (
            <span className="cdk-undo__ponto" aria-hidden="true">
              {textos.separador}
            </span>
          ) : null}
          <button
            type="button"
            className="cdk-undo__botao"
            aria-disabled={armado ? undefined : true}
            onClick={() => {
              if (armado) historico.desfazer(entrada);
            }}
          >
            {escrito ? textos.desfazerEm(segundos) : textos.desfazer}
            {escrito ? null : <FioDoPavio key={entrada.id} desde={entrada.at} />}
          </button>
        </>
      ) : null}
      {recusado ? <span className="cdk-undo__recusado">{recusado}</span> : null}
    </span>
  );
}
