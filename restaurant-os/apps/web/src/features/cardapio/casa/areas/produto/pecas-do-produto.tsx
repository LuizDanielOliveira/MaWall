import type { ReactNode } from "react";
import { CircleAlert, RefreshCw } from "lucide-react";
import type { HistoryEntry } from "../../../model/historico";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { useTextosDoDesfazer } from "../../use-gravacao";

/*
 * AS PECAS PEQUENAS DO PRODUTO ABERTO, que os blocos e a coluna da foto usam
 * do mesmo jeito: o campo em leitura (perfil sem permissao de mudar: o campo
 * vira texto, nenhum controle de edicao), a linha de erro do campo (a recusa
 * antes de gravar: nome curto, preco de antes menor, etiqueta repetida), a
 * linha da gravacao que nao passou (a galeria e o video: "Nao foi salvo -
 * Tentar de novo") e o Desfazer no lugar do selo ("Salvo as 19:41 -
 * Desfazer"). A letra e a cor sao as do kit de campos (cdf-): o mesmo
 * rotulo, o mesmo erro, o mesmo "Tentar de novo" de 44.
 * Comentario sem acento (catraca de i18n).
 */

/** O campo como texto (so leitura): o rotulo do kit e o valor de agora. */
export function CampoLido({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="cda-ed-lido">
      <span className="cdf-field__label">{rotulo}</span>
      <span className="cda-ed-lido__valor">{children}</span>
    </div>
  );
}

/** A recusa do campo antes de gravar, com o alerta para o leitor de tela, em ate 2 linhas. */
export function LinhaDeErro({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return (
    <p className="cdf-field__error cda-ed-erro" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{texto}</span>
    </p>
  );
}

/**
 * A gravacao que nao passou, no lugar (conceito 4.11): a frase do servidor ou
 * "Nao foi salvo", e "Tentar de novo" quando ha o que refazer. `tentar` e o
 * rotulo ja traduzido.
 */
export function LinhaDaRecusa({ texto, tentar, aoTentar }: { texto: string | null; tentar: string; aoTentar: (() => unknown) | null }) {
  if (!texto) return null;
  return (
    <p className="cdf-field__error cda-ed-erro cda-ed-recusa" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{texto}</span>
      {aoTentar ? (
        <button type="button" className="cdf-field__retry" onClick={() => void aoTentar()}>
          <RefreshCw size={16} aria-hidden="true" />
          {tentar}
        </button>
      ) : null}
    </p>
  );
}

/**
 * "Salvo as 19:41 - Desfazer" com a frase de quem mudou para a recusa. A
 * recusa e retorno no lugar: diz o nome curto (`nomeCurto`, regua unica 11).
 */
export function DesfazerDaEntrada({ nome, entrada, hora }: { nome: string; entrada: HistoryEntry; hora: string }) {
  const textos = useTextosDoDesfazer(nome);
  return <DesfazerNoLugar entrada={entrada} hora={hora} textos={textos} />;
}
