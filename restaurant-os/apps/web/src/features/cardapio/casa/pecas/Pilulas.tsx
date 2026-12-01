import "./pecas.css";

/*
 * AS PILULAS DE FILTRO (conceito 4.2): "Tudo 61", "Pausados 3", "Falta
 * completar 3"... de 44, Hanken 13/700 com a contagem em mono 12. A escolhida
 * fica em tinta invertida, como as pilulas de Vender (nunca dourada: estado
 * nao e dourado). Escolhe uma por vez (`aria-pressed`).
 * Comentario sem acento (catraca de i18n).
 */

export type Pilula = { id: string; rotulo: string; contagem?: number };

export type PilulasProps = {
  itens: readonly Pilula[];
  ativo: string;
  aoEscolher: (id: string) => void;
  /** O nome do grupo para o leitor de tela (ja traduzido). */
  rotulo: string;
};

export function Pilulas({ itens, ativo, aoEscolher, rotulo }: PilulasProps) {
  return (
    <div className="cdk-pills" role="group" aria-label={rotulo}>
      {itens.map((item) => (
        <button
          key={item.id}
          type="button"
          className={item.id === ativo ? "cdk-pills__item is-on" : "cdk-pills__item"}
          aria-pressed={item.id === ativo}
          onClick={() => aoEscolher(item.id)}
        >
          <span className="cdk-pills__rotulo">{item.rotulo}</span>
          {typeof item.contagem === "number" ? <span className="cdk-pills__conta">{item.contagem}</span> : null}
        </button>
      ))}
    </div>
  );
}
