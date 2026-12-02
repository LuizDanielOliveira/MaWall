import { useId } from "react";
import { Search } from "lucide-react";
import "./pecas.css";

/*
 * A BUSCA DO DESTINO (conceito 3.1 e 4.2): campo de 44 com a lupa de 16, o
 * texto de 16 (o iPhone nao aproxima) e a tecla "/" desenhada ao lado (some
 * com conteiner ate 1239). Leva `data-barra="area"`: e o campo que a tecla
 * "/" foca nos destinos com busca propria (Produtos, Sabores, Complementos e
 * o "O que acabou?" do Inicio). Um anel so no foco: a caixa desenha a borda
 * da marca e o campo de dentro nao desenha o dele.
 * Comentario sem acento (catraca de i18n).
 */

export type BuscaDoDestinoProps = {
  valor: string;
  aoMudar: (valor: string) => void;
  /** O exemplo dentro do campo (ja traduzido). */
  marcador: string;
  /** O nome acessivel do campo (ja traduzido). */
  rotulo: string;
  /** A tecla desenhada ao lado ("/"). */
  atalho?: string;
  /** Enter no campo (abrir o primeiro resultado, por exemplo). */
  aoConfirmar?: () => void;
};

export function BuscaDoDestino({ valor, aoMudar, marcador, rotulo, atalho, aoConfirmar }: BuscaDoDestinoProps) {
  const id = useId();
  return (
    <label className="cdk-search" htmlFor={id}>
      <Search className="cdk-search__lupa" size={16} aria-hidden="true" />
      <input
        id={id}
        className="cdk-search__campo"
        type="search"
        value={valor}
        placeholder={marcador}
        aria-label={rotulo}
        data-barra="area"
        autoComplete="off"
        spellCheck={false}
        onChange={(evento) => aoMudar(evento.target.value)}
        onKeyDown={(evento) => {
          if (evento.key === "Enter" && aoConfirmar) {
            evento.preventDefault();
            aoConfirmar();
          } else if (evento.key === "Escape" && valor) {
            evento.preventDefault();
            evento.stopPropagation();
            aoMudar("");
          }
        }}
      />
      {atalho && !valor ? (
        <kbd className="cdk-kbd cdk-search__tecla" aria-hidden="true">
          {atalho}
        </kbd>
      ) : null}
    </label>
  );
}
