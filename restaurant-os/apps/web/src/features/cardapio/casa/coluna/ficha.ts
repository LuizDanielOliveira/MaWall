import type { ChannelPriceRow, Product } from "../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import { productInBrand, storeOfSaved } from "../../../../lib/brand-lens-scope";
import { NOME_MAX_IFOOD } from "../../model/completude";
import type { CasaTexto } from "../casa-contexto";
import type { ConexaoDaCasa } from "../casa-dados";
import type { ProvedorDoCanal } from "./objeto-da-coluna";

/*
 * A FICHA DO CANAL, EM CONTA PURA (conceito 4.9: "Como chega no iFood"). Mostra
 * o efeito, nao a regra: um bloco por conexao que vende o produto, com o nome
 * como chega (a 99Food corta na letra 50), a foto (a 99Food nao leva) e o
 * preco com a origem ("igual a loja" ou "preco proprio"). As regras sem
 * desenho vao no pe, uma por linha. O preco do canal vem da consulta de
 * Canais (`usePrecosDoCanal`), uma por conexao.
 * Moram aqui tambem as regras unicas que Canais e Produtos leem sem um puxar
 * o pedaco do outro: as letras do nome, a loja da lente, a 99Food que recebe,
 * o limite do nome e os produtos da lente.
 * Comentario sem acento (catraca de i18n).
 */

/** A 99Food guarda as primeiras 50 letras do nome; o resto se perde. */
export const NOME_MAX_99FOOD = 50;

/**
 * As letras do nome como o canal conta: letra de verdade (o acento composto
 * e uma so), sem o espaco das pontas. A mesma conta no cartao "Nomes que nao
 * cabem", nas letras do bloco do produto, na pagina da 99Food e no filtro
 * "Nome longo para canal" de Produtos.
 */
export function letrasDoNome(nome: string): number {
  return Array.from(nome.trim()).length;
}

/**
 * A conexao e da loja da lente? Numa loja, so as dela (a conexao sem marca e
 * da loja principal, `storeOfSaved`); em "Todas as marcas" ou sem marcas,
 * todas. A regra unica de loja da lente: as conexoes que Canais mostra
 * (`conexoesDaLente`, areas/canais/conexoes.ts) e o limite do nome
 * (`limiteDaLente`) leem daqui.
 */
export function daLojaDaLente(conexao: Pick<ConexaoDaCasa, "loja">, lente: { id: string | null; todas: boolean }, marcasLigadas: boolean): boolean {
  return !marcasLigadas || lente.todas || storeOfSaved(conexao.loja) === (lente.id ?? MAIN_STORE_ID);
}

/**
 * A 99Food que recebe o cardapio agora (a desconectada nao corta nada; com
 * erro ainda recebe). A regra unica: o limite do nome (`limiteDaLente`) e as
 * letras do bloco Canais do produto aberto leem daqui.
 */
export function recebeNa99Food(conexao: Pick<ConexaoDaCasa, "provedor" | "papel">): boolean {
  return conexao.provedor === "99food" && conexao.papel !== "desconectada";
}

/**
 * O limite do nome na lente, a regra unica do cartao "Nomes que nao cabem"
 * (Canais) e do filtro "Nome longo para canal" (Produtos): o "Ver os 2" leva
 * de um ao outro e os dois numeros tem de bater. A 99Food que recebe o
 * cardapio (`recebeNa99Food`) da loja da lente (`daLojaDaLente`) corta na 50;
 * sem ela, vale o teto do iFood (100). Recebe o que o contexto da casa tem:
 * `conexoes`, `lojaDaLente` e `data.lens.enabled`. Mora na ficha, que Canais e
 * Produtos ja carregam: a conta e uma so sem um lado puxar o pedaco do outro.
 */
export function limiteDaLente(
  conexoes: readonly Pick<ConexaoDaCasa, "loja" | "provedor" | "papel">[],
  lente: { id: string | null; todas: boolean },
  marcasLigadas: boolean,
): number {
  const corta = conexoes.some((conexao) => recebeNa99Food(conexao) && daLojaDaLente(conexao, lente, marcasLigadas));
  return corta ? NOME_MAX_99FOOD : NOME_MAX_IFOOD;
}

/**
 * Os produtos da lente (o mesmo universo da prontidao): os da loja da lente e,
 * numa marca, os do cardapio sem categoria, que a marca perde (so entram nela
 * pela categoria) e a lista dela mostra. A regra unica da lista de Produtos
 * (`useListaDeProdutos`) e do cartao "Nomes que nao cabem" de Canais: o "Ver
 * os 2" promete o que a lista mostra. Recebe so as tres coisas que le: o
 * `data` da casa nasce de novo a cada desenho, e a lista memorizada por ele
 * nasceria de novo junto (o laco da previa do lote no celular).
 */
export function produtosDaLente(entrada: { produtos: readonly Product[]; todos: readonly Product[]; marca: string | null }): Product[] {
  const { produtos, todos, marca } = entrada;
  const naMarca = marca !== null && marca !== MAIN_STORE_ID;
  if (!naMarca) return [...produtos];
  const ja = new Set(produtos.map((produto) => produto.id));
  return [...produtos, ...todos.filter((produto) => produto.isActive && !produto.categoryId && !ja.has(produto.id))];
}

export type ConexaoDaFicha = Pick<ConexaoDaCasa, "publicId" | "provedor" | "papel" | "loja" | "nome">;

export type BlocoDaFicha = {
  conexao: ConexaoDaFicha;
  provedor: ProvedorDoCanal;
  /** O nome como chega: o que fica e o que o canal perde (vazio quando cabe). */
  nome: { fica: string; perde: string };
  foto: { tipo: "foto"; url: string } | { tipo: "semFoto" } | { tipo: "naoLeva" };
};

/** O nome partido na letra de corte (por letra de verdade, sem quebrar acento composto). */
export function nomeNoCanal(nome: string, provedor: ProvedorDoCanal): { fica: string; perde: string } {
  if (provedor !== "99food") return { fica: nome, perde: "" };
  const letras = Array.from(nome);
  if (letras.length <= NOME_MAX_99FOOD) return { fica: nome, perde: "" };
  return { fica: letras.slice(0, NOME_MAX_99FOOD).join(""), perde: letras.slice(NOME_MAX_99FOOD).join("") };
}

type ProdutoDaFicha = Pick<Product, "id" | "name" | "imageUrl"> & Partial<Pick<Product, "category">>;

/**
 * As conexoes que vendem o produto (a loja delas tem o produto e a conexao
 * nao esta desconectada), com o canal escolhido primeiro e o resto pelo nome.
 */
export function blocosDaFicha(produto: ProdutoDaFicha, conexoes: readonly ConexaoDaFicha[], primeiro: ProvedorDoCanal): BlocoDaFicha[] {
  const foto = typeof produto.imageUrl === "string" && produto.imageUrl.trim() ? produto.imageUrl.trim() : null;
  return conexoes
    .filter(
      (conexao): conexao is ConexaoDaFicha & { provedor: ProvedorDoCanal } =>
        (conexao.provedor === "ifood" || conexao.provedor === "99food") &&
        conexao.papel !== "desconectada" &&
        productInBrand(produto, storeOfSaved(conexao.loja)),
    )
    .map((conexao, indice) => ({ conexao, indice }))
    .sort(
      (a, b) =>
        Number(b.conexao.provedor === primeiro) - Number(a.conexao.provedor === primeiro) ||
        a.conexao.nome.localeCompare(b.conexao.nome) ||
        a.indice - b.indice,
    )
    .map(({ conexao }) => ({
      conexao,
      provedor: conexao.provedor,
      nome: nomeNoCanal(produto.name, conexao.provedor),
      foto: conexao.provedor === "99food" ? { tipo: "naoLeva" as const } : foto ? { tipo: "foto" as const, url: foto } : { tipo: "semFoto" as const },
    }));
}

/**
 * O preco no canal com a origem: o preco proprio quando o canal tem um
 * (`channelPriceCents`, zero inclusive: zero e preco decidido), senao o da
 * loja. Sem a linha do canal (sem permissao, ainda lendo), so o da loja, sem
 * dizer a origem.
 */
export function precoNoCanal(
  linha: Pick<ChannelPriceRow, "channelPriceCents"> | undefined,
  daLoja: number,
): { centavos: number; origem: "loja" | "proprio" | null } {
  if (!linha) return { centavos: daLoja, origem: null };
  if (typeof linha.channelPriceCents === "number") return { centavos: linha.channelPriceCents, origem: "proprio" };
  return { centavos: daLoja, origem: "loja" };
}

const REGRA = {
  pausa: "cardapio.casa.coluna.ficha.regra.pausa",
  pausaPeloApp: "cardapio.casa.coluna.ficha.regra.pausaPeloApp",
  meioAMeio: "cardapio.casa.coluna.ficha.regra.meioAMeio",
  publicar: "cardapio.casa.coluna.ficha.regra.publicar",
} as const;

/**
 * As regras do pe, uma por linha: a pausa (vai sozinha onde a conexao
 * publica; pelo app onde so recebe pedidos), o meio a meio da 99Food e o que
 * so vai quando se publica.
 */
export function regrasDaFicha(blocos: readonly BlocoDaFicha[]): CasaTexto[] {
  const regras: CasaTexto[] = [];
  const ifood = blocos.filter((bloco) => bloco.provedor === "ifood");
  if (ifood.some((bloco) => bloco.conexao.papel === "publica")) regras.push({ key: REGRA.pausa });
  else if (ifood.length) regras.push({ key: REGRA.pausaPeloApp });
  if (blocos.some((bloco) => bloco.provedor === "99food")) regras.push({ key: REGRA.meioAMeio });
  if (blocos.length) regras.push({ key: REGRA.publicar });
  return regras;
}
