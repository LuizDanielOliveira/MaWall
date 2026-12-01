import { ChevronRight, TriangleAlert } from "lucide-react";
import "./pecas.css";

/*
 * AS PARTES DESTE PRODUTO (conceito 4.3): uma linha de 44 por parte, com o
 * nome (14,5/650), o valor de agora a direita (13,5/400 suave, quebra se
 * precisar: "R$ 60,90 - Pizzas Tradicionais", "falta descricao") e a seta de
 * 16. A parte a vista leva a barra de 4 px dourada (uma das barras de lugar)
 * e `aria-current="true"`, e a lista acompanha a rolagem; a que impede vender
 * leva o triangulo; a que tem rascunho diz "nao salvo". Tocar rola ate o
 * bloco e poe o foco no primeiro campo (quem chama decide).
 * Comentario sem acento (catraca de i18n).
 */

export type ParteDoProduto = {
  id: string;
  nome: string;
  valor?: string | null;
  estado?: "normal" | "naoVende" | "rascunho";
};

export type PartesDoProdutoProps = {
  itens: readonly ParteDoProduto[];
  atual: string | null;
  aoIr: (id: string) => void;
  /** O nome da lista para o leitor de tela (ja traduzido). */
  rotulo: string;
  /** "nao salvo" (ja traduzido). */
  naoSalvo: string;
};

export function PartesDoProduto({ itens, atual, aoIr, rotulo, naoSalvo }: PartesDoProdutoProps) {
  return (
    <nav className="cdk-parts" aria-label={rotulo}>
      <ul className="cdk-parts__lista">
        {itens.map((item) => {
          const aVista = item.id === atual;
          const classes = ["cdk-parts__item", aVista ? "is-on" : "", item.estado === "naoVende" ? "is-blocked" : ""].filter(Boolean).join(" ");
          return (
            <li key={item.id} className="cdk-parts__linha">
              <button type="button" className={classes} aria-current={aVista ? "true" : undefined} onClick={() => aoIr(item.id)}>
                {item.estado === "naoVende" ? <TriangleAlert className="cdk-parts__aviso" size={16} aria-hidden="true" /> : null}
                <span className="cdk-parts__nome">{item.nome}</span>
                {item.estado === "rascunho" ? (
                  <span className="cdk-parts__rascunho">{naoSalvo}</span>
                ) : item.valor ? (
                  <span className="cdk-parts__valor">{item.valor}</span>
                ) : null}
                <ChevronRight className="cdk-parts__seta" size={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
