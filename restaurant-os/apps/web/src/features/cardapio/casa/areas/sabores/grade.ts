import type { Modifier, ModifierGroup, Product } from "../../../../../lib/api";
import { buildFlavorMatrix, filterFlavorRows, flavorKey, type FlavorRow } from "../../../../../components/menu/flavor-matrix";
import { commonPrefix, fold } from "../../../../novo-pedido/model/board-layout";
import { joinList } from "../../../model/texto";
import { nomeCurto } from "../../coluna/alcance";
import { produtoAVenda, raiz, type FamiliaDeSabores, type ListaDeSabores } from "./familias";

/*
 * A GRADE DE SABORES (conceito 4.4, lacuna 3): uma linha por sabor, uma
 * coluna por lista da familia, e cada celula e a opcao REAL daquela lista
 * (`buildFlavorMatrix`, o modelo de antes: nada novo e gravado). Aqui so o que
 * a tela le da grade:
 *   - as colunas na ordem da loja, com o rotulo curto;
 *   - a busca por nome (`filterFlavorRows`) e tambem pelo recheio;
 *   - a venda de cada linha: "Vendendo", "Pausado" ou "Em 2 de 3";
 *   - a contagem da familia ("75 sabores - 2 pausados");
 *   - o recheio e a foto que a linha mostra (a da primeira lista, como o
 *     trilho de sabores da loja);
 *   - o sabor que ja existe ("Calabresa ja existe em 3 listas");
 *   - a pizza da lista (o produto que cobra por ela) e o genero do rotulo
 *     ("So na Grande", "So no Calzone").
 * Funcoes puras.
 * Comentario sem acento (catraca de i18n).
 */

export type ColunaDaGrade = ListaDeSabores & {
  /** "Grande", "Pequena", "Calzone". */
  rotulo: string;
  /** O artigo do rotulo na frase ("So na Grande", "So no Calzone"). */
  genero: "a" | "o";
};

export type LinhaDaGrade = FlavorRow;

export type VendaDaLinha = { estado: "vendendo" | "pausado" | "parcial"; vendendo: number; listas: number };

/**
 * O artigo do rotulo: feminino quando o rotulo termina em "a" ou quando o
 * produto da lista e uma pizza ("a Grande", "a Pequena"); masculino no resto
 * ("o Calzone", "o Broto"). O dado nao tem genero: a regra cobre o cardapio
 * de pizzaria, onde o nome do tamanho qualifica "pizza".
 */
export function generoDoRotulo(rotulo: string, produto: Pick<Product, "name"> | null): "a" | "o" {
  const r = fold(rotulo).trim();
  if (/^(broto|mini|calzone)$/.test(r)) return "o";
  if (/a$/.test(r) || /^(grande|gigante)$/.test(r)) return "a";
  const nome = produto ? fold(nomeCurto(produto.name)) : "";
  return nome.startsWith("pizza") ? "a" : "o";
}

/** As colunas da familia, com o rotulo e o genero. */
export function colunasDaFamilia(familia: FamiliaDeSabores, rotulos: ReadonlyMap<string, string>, visiveis?: ReadonlySet<string>): ColunaDaGrade[] {
  return familia.listas
    .filter((lista) => !visiveis || visiveis.has(lista.id))
    .map((lista) => {
      const rotulo = rotulos.get(lista.id) ?? lista.grupo.name;
      return { ...lista, rotulo, genero: generoDoRotulo(rotulo, lista.produtos[0] ?? null) };
    });
}

/** As linhas da grade das colunas (sempre `buildFlavorMatrix`, na ordem do nome). */
export function linhasDaGrade(colunas: readonly ColunaDaGrade[]): LinhaDaGrade[] {
  return buildFlavorMatrix(colunas.map((coluna) => coluna.grupo)).rows;
}

/** O recheio que a linha mostra: a descricao da primeira lista que tem uma. */
export function recheioDaLinha(linha: LinhaDaGrade, colunas: readonly ColunaDaGrade[]): string | null {
  for (const coluna of colunas) {
    const texto = linha.cells[coluna.id]?.description?.trim();
    if (texto) return texto;
  }
  return null;
}

/** A celula que da a foto da linha: a da primeira lista que tem o sabor (a da pizza principal). */
export function celulaDaFoto(linha: LinhaDaGrade, colunas: readonly ColunaDaGrade[]): { coluna: ColunaDaGrade; opcao: Modifier } | null {
  for (const coluna of colunas) {
    const opcao = linha.cells[coluna.id];
    if (opcao) return { coluna, opcao };
  }
  return null;
}

/**
 * A identidade da linha que nao muda com o nome: o id da opcao da primeira
 * lista que tem o sabor. A chave da grade (`linha.key`) sai do nome, entao
 * renomear o sabor mudaria a chave; com o id, a linha aberta continua a mesma
 * montagem (o selo "Salvo as 19:41 - Desfazer" e o rascunho ficam) e so muda
 * de lugar na ordem do nome.
 */
export function idDaLinha(linha: LinhaDaGrade, colunas: readonly ColunaDaGrade[]): string {
  return celulaDaFoto(linha, colunas)?.opcao.id ?? linha.key;
}

/** A linha tem a opcao (a linha aberta e guardada pelo id de uma opcao dela). */
export function linhaTemAOpcao(linha: LinhaDaGrade, opcao: string | null): boolean {
  if (!opcao) return false;
  return Object.values(linha.cells).some((item) => item.id === opcao);
}

/**
 * A busca da grade: o nome do sabor (a chave sem acento nem "1/2", como a
 * grade de antes) e o recheio, sem acento. Varias palavras: todas precisam
 * estar no recheio.
 */
export function buscarNaGrade(linhas: readonly LinhaDaGrade[], colunas: readonly ColunaDaGrade[], busca: string): LinhaDaGrade[] {
  const termo = busca.trim();
  if (!termo) return [...linhas];
  const porNome = new Set(filterFlavorRows([...linhas], termo).map((linha) => linha.key));
  const palavrasDoTermo = fold(termo).split(/\s+/).filter(Boolean);
  return linhas.filter((linha) => {
    if (porNome.has(linha.key)) return true;
    const recheio = fold(recheioDaLinha(linha, colunas) ?? "");
    return Boolean(recheio) && palavrasDoTermo.every((palavra) => recheio.includes(palavra));
  });
}

/** A venda da linha nas listas da familia em que o sabor esta. */
export function vendaDaLinha(linha: LinhaDaGrade, colunas: readonly ColunaDaGrade[]): VendaDaLinha {
  let listas = 0;
  let vendendo = 0;
  for (const coluna of colunas) {
    const opcao = linha.cells[coluna.id];
    if (!opcao) continue;
    listas += 1;
    if (opcao.isActive) vendendo += 1;
  }
  const estado = vendendo === listas ? "vendendo" : vendendo === 0 ? "pausado" : "parcial";
  return { estado, vendendo, listas };
}

/** "75 sabores - 2 pausados": os sabores da familia e os que nao vendem em alguma lista. */
export function contagemDaFamilia(linhas: readonly LinhaDaGrade[], colunas: readonly ColunaDaGrade[]): { sabores: number; pausados: number } {
  let pausados = 0;
  for (const linha of linhas) if (vendaDaLinha(linha, colunas).estado !== "vendendo") pausados += 1;
  return { sabores: linhas.length, pausados };
}

/** As listas (de todas as dadas) em que um sabor com este nome ja existe. */
export function listasComOSabor(nome: string, colunas: readonly ColunaDaGrade[]): ColunaDaGrade[] {
  const chave = flavorKey(nome);
  if (!chave) return [];
  return colunas.filter((coluna) => coluna.grupo.modifiers.some((opcao) => flavorKey(opcao.name) === chave));
}

/** A linha da grade de um sabor pelo nome (para "Ir ate ela"). */
export function linhaDoSabor(nome: string, linhas: readonly LinhaDaGrade[]): LinhaDaGrade | null {
  const chave = flavorKey(nome);
  return linhas.find((linha) => linha.key === chave) ?? null;
}

/** A pizza que cobra pela lista: o primeiro produto que a usa e esta a venda, senao o primeiro. */
export function pizzaDaLista(coluna: Pick<ListaDeSabores, "produtos">): Product | null {
  return coluna.produtos.find(produtoAVenda) ?? coluna.produtos[0] ?? null;
}

/** As pizzas montadas da loja (meio a meio), com o nome curto sem o comeco comum ("Tradicional Grande"). */
export function pizzasMeioAMeio(produtos: readonly Product[]): { produto: Product; nome: string }[] {
  const montadas = produtos.filter((produto) => produto.builderKind === "HALF_AND_HALF" && produto.isActive !== false);
  const nomes = montadas.map((produto) => nomeCurto(produto.name));
  const comum = commonPrefix(nomes);
  const corte = comum ? comum.split(" ").length : 0;
  return montadas.map((produto, indice) => ({ produto, nome: nomes[indice].split(" ").slice(corte).join(" ") || nomes[indice] }));
}

/* Quantas letras os nomes das pizzas a vista podem somar em "Vende meio a meio em": a frase cabe em 2 linhas no cartao de 300. */
const LETRAS_DAS_PIZZAS = 40;

/**
 * As pizzas que a frase "Vende meio a meio em" escreve pelo nome (no maximo
 * duas, e a segunda so se cabe com a primeira) e quantas ficam no "e mais 3".
 * O painel do "Mudar" lista todas.
 */
export function pizzasAVista(nomes: readonly string[]): { aVista: string[]; resto: number } {
  const aVista: string[] = [];
  let letras = 0;
  for (const nome of nomes) {
    if (aVista.length >= 2 || (aVista.length && letras + nome.length > LETRAS_DAS_PIZZAS)) break;
    aVista.push(nome);
    letras += nome.length;
  }
  return { aVista, resto: nomes.length - aVista.length };
}

/**
 * Os sabores de um lote (as celulas que ele gravou, uma por lista): um nome
 * por sabor, pela chave do nome, na ordem em que chegam. "Pausar os 5" numa
 * familia de 3 listas grava 15 celulas e pausa 5 sabores: a frase conta os 5.
 */
export function saboresDoLote(itens: readonly { name: string }[]): string[] {
  const porChave = new Map<string, string>();
  for (const item of itens) {
    const chave = flavorKey(item.name);
    if (!porChave.has(chave)) porChave.set(chave, item.name);
  }
  return [...porChave.values()];
}

/** O tradutor que as frases puras usam (o `t` do react-i18next, ou o do teste). */
export type TradutorDaGrade = (chave: string, params?: Record<string, string | number>) => string;

/**
 * Os sabores pelo nome, no rotulo do historico: "Abobrinha e Atum II", ou
 * "Abobrinha, Atum II e mais 3" (o historico diz quais sabores, nunca quantas
 * celulas o lote gravou).
 */
export function nomesDoLote(nomes: readonly string[], t: TradutorDaGrade, idioma: string): string {
  if (nomes.length <= 2) return joinList(idioma, nomes);
  return t("cardapio.casa.sabores.historico.nomesEMais", {
    nomes: t("cardapio.casa.sabores.historico.doisNomes", { a: nomes[0], b: nomes[1] }),
    count: nomes.length - 2,
  });
}

/** O grupo de tamanho ativo de uma pizza (o que tem multiplicador), ou null. */
export function grupoDeTamanho(produto: Pick<Product, "modifierGroups"> | null, gruposPorId: ReadonlyMap<string, ModifierGroup>): ModifierGroup | null {
  if (!produto) return null;
  for (const vinculo of produto.modifierGroups ?? []) {
    const grupo = gruposPorId.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId);
    if (grupo && grupo.isActive !== false && grupo.builderRole === "SIZE") return grupo;
  }
  return null;
}

/** As opcoes de um grupo na ordem da loja (`sortOrder`, depois a ordem que veio). */
export function opcoesEmOrdem(grupo: Pick<ModifierGroup, "modifiers">): Modifier[] {
  return grupo.modifiers
    .map((opcao, indice) => ({ opcao, indice }))
    .sort((a, b) => (a.opcao.sortOrder ?? 0) - (b.opcao.sortOrder ?? 0) || a.indice - b.indice)
    .map(({ opcao }) => opcao);
}

/** O grupo de borda da pizza: o comum que tem "borda" ou "massa" no nome. */
export function grupoDeBorda(produto: Pick<Product, "modifierGroups"> | null, gruposPorId: ReadonlyMap<string, ModifierGroup>): ModifierGroup | null {
  if (!produto) return null;
  for (const vinculo of produto.modifierGroups ?? []) {
    const grupo = gruposPorId.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId);
    if (!grupo || (grupo.builderRole ?? "STANDARD") !== "STANDARD") continue;
    if (fold(grupo.name).split(/\W+/).some((palavra) => raiz(palavra) === "borda" || raiz(palavra) === "massa")) return grupo;
  }
  return null;
}

/** A faixa de precos da borda: quantas opcoes a venda, a mais barata e a mais cara. */
export function faixaDaBorda(grupo: ModifierGroup): { opcoes: number; menor: number; maior: number } | null {
  const ativas = grupo.modifiers.filter((opcao) => opcao.isActive);
  if (!ativas.length) return null;
  const precos = ativas.map((opcao) => opcao.priceCents);
  return { opcoes: ativas.length, menor: Math.min(...precos), maior: Math.max(...precos) };
}
