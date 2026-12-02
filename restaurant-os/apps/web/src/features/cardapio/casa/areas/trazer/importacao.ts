import { IMPORT_LIMITS, importNameKey, parseImportPrice, validateImportRow, type ImportRow } from "../../../../../lib/marketing-import.js";
import type { ImportAttempt } from "../../../../../lib/marketing-import-journal.js";

/*
 * AS CONTAS DO "TRAZER CARDAPIO" (conceito 4.2), sem React. A logica e a do
 * importador de hoje (`lib/marketing-import.js`: ler o texto, conferir cada
 * item, montar o produto desligado; `-journal.js`: os recibos da sessao):
 * aqui so o que a pagina da casa decide por cima dela.
 *   - O nome que ja existe e recusado tambem entre os desligados e os que os
 *     recibos desta sessao ja mandaram (o mesmo produto nunca nasce duas
 *     vezes).
 *   - A categoria e escolhida entre as do cardapio; a que veio escrita e nao
 *     existe e recusada no item (a importacao nunca cria categoria).
 *   - Numa marca, a categoria de mesmo nome da marca vence a de outra loja.
 *   - So segue para cadastrar com 1 a 30 marcados, todos conferidos e sem
 *     erro, a moeda em reais e os recibos lidos.
 * Comentario sem acento (catraca de i18n).
 */

export type CategoriaDoImportador = { id: string; name: string };

/** Os nomes que um item novo nao pode repetir: o cardapio inteiro (desligados inclusos) e os recibos. */
export function nomesConhecidos(produtos: readonly { name: string }[], recibos: readonly ImportAttempt[]): { name: string }[] {
  return [...produtos.map((produto) => ({ name: produto.name })), ...recibos.map((recibo) => ({ name: recibo.payload.name }))];
}

/** A categoria escrita no item, se existe no cardapio (pelo nome, sem acento nem caixa). */
export function categoriaDoItem(item: ImportRow, categorias: readonly CategoriaDoImportador[]): CategoriaDoImportador | null {
  const chave = importNameKey(item.category);
  if (!chave) return null;
  return categorias.find((categoria) => importNameKey(categoria.name) === chave) ?? null;
}

/**
 * O que impede um item de ser cadastrado, nas frases do importador: as dele
 * (`validateImportRow`) e a categoria que nao existe ("Escolha uma categoria
 * existente ou deixe sem categoria").
 */
export function errosDoItem(
  item: ImportRow,
  conhecidos: readonly { name: string }[],
  itens: readonly ImportRow[],
  categorias: readonly CategoriaDoImportador[],
  categoriaQueNaoExiste: string,
): string[] {
  const erros = validateImportRow(item, conhecidos, itens);
  if (item.category.trim() && !categoriaDoItem(item, categorias)) erros.push(categoriaQueNaoExiste);
  return erros;
}

/**
 * As categorias na ordem em que o importador procura pelo nome: as da loja
 * da lente primeiro (numa marca, "Bebidas" e a da marca), depois as outras.
 */
export function categoriasNaOrdem(daLente: readonly CategoriaDoImportador[], todas: readonly CategoriaDoImportador[]): CategoriaDoImportador[] {
  const vistas = new Set(daLente.map((categoria) => categoria.id));
  return [...daLente, ...todas.filter((categoria) => !vistas.has(categoria.id))];
}

export type Prontidao = {
  marcados: ImportRow[];
  /** Os marcados que ainda nao foram conferidos com o original (sem erro). */
  semConferir: number;
  /** Os marcados com erro. */
  comErro: number;
  /** Mais de 30 marcados. */
  demais: boolean;
  pronto: boolean;
};

/** Se da para seguir e cadastrar, e o que falta (a frase que a pagina diz). */
export function prontidaoDaImportacao(
  itens: readonly ImportRow[],
  erroDe: (item: ImportRow) => readonly string[],
  condicoes: { moedaEmReais: boolean; recibosLidos: boolean; podeCriar: boolean; ocupado: boolean },
): Prontidao {
  const marcados = itens.filter((item) => item.selected);
  const comErro = marcados.filter((item) => erroDe(item).length > 0).length;
  const semConferir = marcados.filter((item) => !item.reviewed && erroDe(item).length === 0).length;
  const demais = marcados.length > IMPORT_LIMITS.batch;
  const pronto =
    condicoes.moedaEmReais &&
    condicoes.recibosLidos &&
    condicoes.podeCriar &&
    !condicoes.ocupado &&
    marcados.length > 0 &&
    !demais &&
    comErro === 0 &&
    semConferir === 0;
  return { marcados, semConferir, comErro, demais, pronto };
}

/**
 * Mudar o nome, o preco, a categoria ou a descricao desmarca o "Conferi com o
 * original" (o que foi conferido mudou); marcar e conferir nao.
 */
export function mudarItem(item: ImportRow, mudanca: Partial<ImportRow>): ImportRow {
  const mudouConteudo = Object.keys(mudanca).some((chave) => chave !== "reviewed" && chave !== "selected");
  return { ...item, ...mudanca, ...(mudouConteudo ? { reviewed: false } : {}) };
}

/**
 * O que a pessoa trouxe e ainda nao cadastrou e rascunho: sair pergunta. Depois
 * de um cadastro que deu certo, so o que continua marcado: os desmarcados (o
 * que ja existe, a categoria que nao ha) a pessoa deixou de fora, e "Conferir
 * em Produtos" segue sem perguntar. Mexer de novo num item, no texto ou num
 * arquivo novo zera o resultado (`feitos`) e o rascunho volta. Enquanto o
 * cadastro pedido daqui corre (`cadastrando`), nada e rascunho: o que ele manda
 * esta sendo salvo, e a saida espera por ele (conceito 4.11) em vez de
 * perguntar "Descartar"; quando ele acaba, a regra de depois do cadastro vale.
 */
export function temRascunhoDoImportador(estado: {
  sessaoMudou: boolean;
  cadastrando: boolean;
  feitos: number | null;
  itens: readonly ImportRow[];
  fonte: string;
}): boolean {
  if (estado.sessaoMudou || estado.cadastrando) return false;
  if (estado.feitos) return estado.itens.some((item) => item.selected);
  return estado.itens.length > 0 || estado.fonte.trim().length > 0;
}

/** O preco do item lido como o importador le (centavos), ou null. */
export function precoDoItem(item: ImportRow): number | null {
  return parseImportPrice(item.price);
}

/** O numero do item com dois digitos ("01"), a posicao que a lista mostra. */
export function numeroDoItem(indice: number): string {
  return String(indice + 1).padStart(2, "0");
}

/** O recibo ainda incerto cujo prazo de repeticao segura acabou (confira em Produtos antes de mandar de novo). */
export function reciboVencido(recibo: ImportAttempt, podeRepetir: (recibo: ImportAttempt) => boolean): boolean {
  return recibo.status === "uncertain" && !podeRepetir(recibo);
}
