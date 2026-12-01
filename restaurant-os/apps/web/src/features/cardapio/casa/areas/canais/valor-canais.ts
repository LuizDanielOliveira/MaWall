import type { Product } from "../../../../../lib/api";
import { productInBrand, storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { formatMoney } from "../../../model/dinheiro";
import type { CasaContexto, CasaTexto } from "../../casa-contexto";

/*
 * O valor da parte "Canais" na lista "Partes deste produto" (conceito 4.3:
 * "iFood igual a loja"). Puro e pequeno: mora no pedaco principal (a lista de
 * partes aparece antes de o bloco baixar), por isso so importa o que o pedaco
 * principal ja tem.
 *   - sem acesso as conexoes (a lista pede settings.manage): nada;
 *   - nenhum canal recebe o produto: "nenhum canal";
 *   - o iFood que recebe, com a 99Food quando ela tambem recebe; com o preco do
 *     iFood conhecido, "igual a loja" ou o preco proprio de la.
 * O preco do canal nao mora no contexto: quem le a lista de precos de uma
 * conexao (os ganchos de Canais, `lembrarPrecosDoCanal`) deixa aqui o que leu,
 * e quem desenha a lista de partes pode assinar a mudanca
 * (`assinarPrecosConhecidos`). Sem o preco lido, o valor diz so quem recebe:
 * nunca afirma "igual a loja" sem ter lido.
 * Comentario sem acento (catraca de i18n).
 */

type PrecoConhecido = number | null;

const conhecidos = new Map<string, ReadonlyMap<string, PrecoConhecido>>();
const ouvintes = new Set<() => void>();
let versao = 0;

/** Guarda o preco de cada produto numa conexao (null: vai com o preco da loja). */
export function lembrarPrecosDoCanal(publicId: string, linhas: readonly { productId: string; channelPriceCents: number | null }[]): void {
  conhecidos.set(publicId, new Map(linhas.map((linha) => [linha.productId, linha.channelPriceCents])));
  versao += 1;
  for (const ouvir of ouvintes) ouvir();
}

/** Para `useSyncExternalStore`: avisa quando algum preco de canal foi lido de novo. */
export function assinarPrecosConhecidos(ouvir: () => void): () => void {
  ouvintes.add(ouvir);
  return () => {
    ouvintes.delete(ouvir);
  };
}

export function versaoDosPrecosConhecidos(): number {
  return versao;
}

const VALOR = {
  nenhum: "cardapio.casa.canais.valor.nenhum",
  so99: "cardapio.casa.canais.valor.so99",
  ifood: "cardapio.casa.canais.valor.ifood",
  ifoodE99: "cardapio.casa.canais.valor.ifoodE99",
  igual: "cardapio.casa.canais.valor.igual",
  igualE99: "cardapio.casa.canais.valor.igualE99",
  proprio: "cardapio.casa.canais.valor.proprio",
  proprioE99: "cardapio.casa.canais.valor.proprioE99",
} as const;

export function valorCanais(produto: Product, ctx: CasaContexto): CasaTexto | null {
  if (!ctx.pode.editarConfig) return null;
  const recebem = ctx.conexoes.filter(
    (conexao) =>
      (conexao.provedor === "ifood" || conexao.provedor === "99food") &&
      conexao.papel !== "desconectada" &&
      productInBrand(produto, storeOfSaved(conexao.loja)),
  );
  if (!recebem.length) return { key: VALOR.nenhum };
  const ifood = recebem.find((conexao) => conexao.provedor === "ifood" && conexao.papel === "publica") ?? recebem.find((conexao) => conexao.provedor === "ifood");
  const noventa = recebem.some((conexao) => conexao.provedor === "99food");
  if (!ifood) return { key: VALOR.so99 };
  const preco = conhecidos.get(ifood.publicId)?.get(produto.id);
  if (preco === undefined) return { key: noventa ? VALOR.ifoodE99 : VALOR.ifood };
  if (preco === null) return { key: noventa ? VALOR.igualE99 : VALOR.igual };
  return { key: noventa ? VALOR.proprioE99 : VALOR.proprio, params: { preco: formatMoney(preco) } };
}
