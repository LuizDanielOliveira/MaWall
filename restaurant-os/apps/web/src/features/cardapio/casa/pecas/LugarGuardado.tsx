import { Skeleton } from "../../../../ui/components/Skeleton";
import "./pecas.css";

/*
 * O LUGAR GUARDADO (conceito 4.11, primeira leitura): o tamanho certo do que
 * vai chegar, sem giro: linhas de 72 (a linha da casa), cartoes do tamanho do
 * cartao do kit, ladrilhos do modo Fotos. Usa o `Skeleton` da casa
 * (implementacao unica, por contrato). Nunca dentro dos filhos de
 * `RemoteDataBoundary`, que ja diz que esta carregando: este e o lugar
 * guardado de um pedaco sob demanda ou de uma leitura propria da area.
 * O ladrilho (regua unica 4.5) nao tem altura fixa: cada peca e a caixa do
 * ladrilho (o container `cda-lad`), com a foto 4:3 e o pe de 112 (164 quando
 * a mesma consulta do ladrilho empilha o pe), na grade de 4, 3 ou 2 colunas
 * pela largura, vao 16 (as colunas da grade de fotos). Quem desenha a caixa e
 * a folha (`cdk-guardado__caixa`); o Skeleton so a preenche. Raio 12 em todas
 * as formas, por token.
 * Comentario sem acento (catraca de i18n).
 */

export type FormaGuardada = "linhas" | "cartoes" | "grade";

const QUANTOS: Readonly<Record<FormaGuardada, number>> = { linhas: 6, cartoes: 3, grade: 8 };
const ALTURA: Readonly<Record<Exclude<FormaGuardada, "grade">, string>> = { linhas: "4.5rem", cartoes: "9rem" };
const RAIO: Readonly<Record<FormaGuardada, string>> = { linhas: "var(--ros-radius-sm)", cartoes: "var(--ros-radius-sm)", grade: "var(--ros-radius-sm)" };

export type LugarGuardadoProps = {
  forma: FormaGuardada;
  quantos?: number;
};

export function LugarGuardado({ forma, quantos }: LugarGuardadoProps) {
  const total = Math.max(1, Math.floor(quantos ?? QUANTOS[forma]));
  const pecas = Array.from({ length: total }, (_vazio, indice) => indice);
  if (forma === "grade") {
    /* A moldura e o container das colunas (a grade nao pode consultar a propria largura). */
    return (
      <div className="cdk-guardado-moldura" aria-hidden="true">
        <div className="cdk-guardado cdk-guardado--grade">
          {pecas.map((indice) => (
            <div key={indice} className="cdk-guardado__ladrilho">
              <div className="cdk-guardado__caixa">
                <Skeleton className="cdk-guardado__peca" height="100%" radius={RAIO.grade} />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  const altura = ALTURA[forma];
  const raio = RAIO[forma];
  return (
    <div className={`cdk-guardado cdk-guardado--${forma}`} aria-hidden="true">
      {pecas.map((indice) => (
        <Skeleton key={indice} className="cdk-guardado__peca" height={altura} radius={raio} />
      ))}
    </div>
  );
}
