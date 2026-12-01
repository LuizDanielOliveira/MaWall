import "./pecas.css";

/*
 * SEM FOTO, UM DESENHO SO (conceito 4.0): a inicial do nome sobre a superficie
 * suave, dentro da moldura tracejada de 1,5 (tracejado quer dizer "falta, e
 * voce pode por aqui"). A inicial e desenho, nao texto: Space Grotesk 700
 * apagado, e mora num pseudo-elemento (`data-inicial`): nenhuma regua de
 * letra a conta como texto. O disco colorido de iniciais e da loja e fica so
 * dentro do celular.
 * O tamanho da inicial vem da tabela INICIAL, POR NUMERO (regua unica 2.3): o
 * mesmo numero que a chamada passa em `tamanho`. O tipo so aceita os numeros
 * da tabela (onda 3): nenhuma caixa fica sem a sua inicial.
 * Comentario sem acento (catraca de i18n).
 */

/** A inicial (px de desenho) de cada caixa da regua: lista 56, miniatura 44, ladrilho 168, foto grande 270, faixa 120. */
const INICIAL: Readonly<Record<SemFotoProps["tamanho"], number>> = { 56: 16, 44: 14, 168: 48, 270: 80, 120: 36 };

export type SemFotoProps = {
  nome: string;
  /** A altura da caixa, em pixels de desenho (56, 44, 168, 270, 120): decide o tamanho da inicial. */
  tamanho: 56 | 44 | 168 | 270 | 120;
  /** Enche a caixa de quem a contem (o ladrilho, a foto de 360 x 270) em vez do quadrado. */
  encher?: boolean;
};

export function SemFoto({ nome, tamanho, encher = false }: SemFotoProps) {
  const inicial = (Array.from(nome.trim())[0] ?? "").toLocaleUpperCase();
  const lado = `${tamanho / 16}rem`;
  const desenho = INICIAL[tamanho];
  const letra = `${desenho / 16}rem`;
  return (
    <span
      className={encher ? "cdk-nophoto cdk-nophoto--enche" : "cdk-nophoto"}
      aria-hidden="true"
      data-inicial={inicial}
      style={encher ? { fontSize: letra } : { inlineSize: lado, blockSize: lado, fontSize: letra }}
    />
  );
}
