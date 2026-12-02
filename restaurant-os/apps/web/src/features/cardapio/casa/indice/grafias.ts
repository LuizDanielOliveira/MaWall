import { fold } from "../../../novo-pedido/model/board-layout";

/*
 * AS GRAFIAS DE PIZZARIA (conceito 4.1 e 4.10): a palavra como as buscas do
 * Cardapio comparam. Sem acento e sem caixa (`fold`, o mesmo do Novo pedido),
 * e as grafias que viram uma so dos dois lados: mussarela e mucarela,
 * calabreza e calabresa, catupiri e catupiry; o "z" entre vogais e o "s" de
 * sempre ("portugueza"), e "calabrezza" continua outra palavra (nada achado).
 * Uma regra so: a busca do trilho (busca.ts) e o "O que acabou?" do Inicio
 * leem daqui. Puro e pequeno de proposito (so o `fold`): quem importa nao
 * puxa o resto da busca.
 * Comentario sem acento (catraca de i18n).
 */

/* As grafias de pizzaria que viram uma so (a palavra ja sem acento e sem caixa). */
const GRAFIAS: Readonly<Record<string, string>> = {
  mucarela: "mussarela",
  muzarela: "mussarela",
  muzzarela: "mussarela",
  mozarela: "mussarela",
  mozzarela: "mussarela",
  mozzarella: "mussarela",
  catupiri: "catupiry",
  calabreza: "calabresa",
};

/** A palavra como a busca compara: dobrada, com a grafia de pizzaria e o "z" entre vogais como "s". */
export function palavraDaBusca(palavra: string): string {
  const dobrada = fold(palavra);
  return (GRAFIAS[dobrada] ?? dobrada).replace(/([aeiou])z(?=[aeiou]|$)/g, "$1s");
}

/** O texto como a busca procura dentro: palavra por palavra, separadas por um espaco. */
export function textoDaBusca(texto: string): string {
  return fold(texto)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(palavraDaBusca)
    .join(" ");
}
