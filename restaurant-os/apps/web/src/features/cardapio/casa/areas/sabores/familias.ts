import type { Category, ModifierGroup, Product } from "../../../../../lib/api";
import { flavorKey, isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { fold } from "../../../../novo-pedido/model/board-layout";
import { groupByCategory } from "../../../model/agrupar";
import { nomeCurto } from "../../coluna/alcance";

/*
 * AS LISTAS DE SABORES DE UMA LOJA E AS FAMILIAS (conceito 4.4 e 6.1).
 *
 * Um sabor e uma opcao de uma lista de sabores (`isFlavorGroup`: o grupo de
 * metades ou o grupo com "sabor" no nome; tamanho e borda nunca entram). As
 * listas de uma loja sao as que algum produto dela usa, na ordem em que a loja
 * mostra os produtos (categoria e posicao): a Caserita tem Grande, Pequena e
 * Calzone tradicionais, e as tres doces.
 *
 * FAMILIA = as listas cujos sabores mais se repetem: duas listas sao da mesma
 * familia quando metade ou mais dos nomes da menor (por `flavorKey`) estao na
 * outra. O nome da familia vem dos dados: a palavra que os produtos dela tem e
 * os das outras familias nao ("Tradicional | Doce" na Caserita), sem plural
 * nem acento na comparacao. O rotulo de cada lista ("GRANDE", nao
 * "TRADICIONAL GRANDE") e o nome do grupo sem a palavra "sabores", sem a
 * palavra da familia e sem os sinais; vazio, o nome curto do produto.
 *
 * A lista "a venda" tem ao menos um produto no cardapio e vendendo: a que nao
 * tem fica escondida ate "Mostrar" (o "So listas em uso" de antes).
 * Funcoes puras.
 * Comentario sem acento (catraca de i18n).
 */

export type ListaDeSabores = {
  id: string;
  grupo: ModifierGroup;
  /** Os produtos da loja que usam a lista, na ordem da loja. */
  produtos: readonly Product[];
  /** Algum produto que usa a lista esta no cardapio e vendendo. */
  aVenda: boolean;
};

export type FamiliaDeSabores = {
  /** O id da primeira lista (estavel enquanto ela existir). */
  id: string;
  nome: string;
  listas: readonly ListaDeSabores[];
};

/** O pedaco do produto que a conta das listas le. */
type ProdutoDaLista = Product;

/* Os sinais que separam partes do nome ("Grande salgada - sabores", "(grande)"). */
const SINAIS = new RegExp(`[-${String.fromCharCode(0x2013, 0x2014)}()/,:;|]+`, "g");
const PALAVRA_DE_SABOR = /\bsabor(es)?\b/gi;

/** A raiz de uma palavra para comparar: sem acento, sem caixa e sem o plural comum. */
export function raiz(palavra: string): string {
  const limpa = fold(palavra).replace(/[^a-z0-9]/g, "");
  if (limpa.length > 4 && limpa.endsWith("ais")) return `${limpa.slice(0, -3)}al`;
  if (limpa.length > 4 && limpa.endsWith("eis")) return `${limpa.slice(0, -3)}el`;
  if (limpa.length > 4 && limpa.endsWith("oes")) return `${limpa.slice(0, -3)}ao`;
  if (limpa.length > 3 && limpa.endsWith("s")) return limpa.slice(0, -1);
  return limpa;
}

function palavras(texto: string): string[] {
  return texto.replace(SINAIS, " ").split(/\s+/).filter(Boolean);
}

/** A palavra conta para dar nome: tem letra e mais de uma letra ("2" e "1a" nao nomeiam). */
function nomeia(palavra: string): boolean {
  const r = raiz(palavra);
  return r.length > 1 && /[a-z]/.test(r) && !/^\d/.test(r);
}

function capitular(texto: string): string {
  const limpo = texto.replace(/\s+/g, " ").trim();
  return limpo ? limpo.charAt(0).toLocaleUpperCase() + limpo.slice(1) : limpo;
}

function idDoVinculo(vinculo: NonNullable<Product["modifierGroups"]>[number]): string {
  return vinculo.modifierGroup?.id ?? vinculo.modifierGroupId;
}

/** O produto esta no cardapio e vendendo. */
export function produtoAVenda(produto: Pick<Product, "isActive" | "isAvailable">): boolean {
  return produto.isActive !== false && produto.isAvailable !== false;
}

/**
 * As listas de sabores da loja: as que os produtos dela usam, na ordem da
 * loja. `extras` entra no fim (a lista recem-criada, que ainda nao tem pizza,
 * ou a lista pedida pelo endereco).
 */
export function listasDaLoja(entrada: {
  produtos: readonly ProdutoDaLista[];
  categorias: readonly Category[];
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  extras?: readonly string[];
}): ListaDeSabores[] {
  const ordem = groupByCategory(entrada.produtos, entrada.categorias).flatMap((grupo) => grupo.products);
  const porId = new Map<string, { grupo: ModifierGroup; produtos: ProdutoDaLista[] }>();
  for (const produto of ordem) {
    for (const vinculo of produto.modifierGroups ?? []) {
      const grupo = entrada.gruposPorId.get(idDoVinculo(vinculo));
      if (!grupo || !isFlavorGroup(grupo)) continue;
      const lista = porId.get(grupo.id) ?? { grupo, produtos: [] };
      if (!lista.produtos.includes(produto)) lista.produtos.push(produto);
      porId.set(grupo.id, lista);
    }
  }
  for (const id of entrada.extras ?? []) {
    const grupo = entrada.gruposPorId.get(id);
    if (grupo && isFlavorGroup(grupo) && !porId.has(id)) porId.set(id, { grupo, produtos: [] });
  }
  return [...porId.values()].map(({ grupo, produtos }) => ({
    id: grupo.id,
    grupo,
    produtos,
    aVenda: grupo.isActive !== false && produtos.some(produtoAVenda),
  }));
}

/** Os grupos de sabores que nenhum produto da filial usa (a lista recem-criada). */
export function listasSemProduto(gruposPorId: ReadonlyMap<string, ModifierGroup>, todosOsProdutos: readonly Product[]): string[] {
  const usados = new Set<string>();
  for (const produto of todosOsProdutos) for (const vinculo of produto.modifierGroups ?? []) usados.add(idDoVinculo(vinculo));
  return [...gruposPorId.values()].filter((grupo) => isFlavorGroup(grupo) && !usados.has(grupo.id)).map((grupo) => grupo.id);
}

function chavesDe(grupo: ModifierGroup): Set<string> {
  return new Set(grupo.modifiers.map((opcao) => flavorKey(opcao.name)).filter(Boolean));
}

/** Duas listas sao da mesma familia: metade ou mais dos nomes da menor estao na outra. */
export function mesmaFamilia(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const menor = a.size <= b.size ? a : b;
  const maior = menor === a ? b : a;
  if (menor.size === 0) return false;
  let comuns = 0;
  for (const chave of menor) if (maior.has(chave)) comuns += 1;
  return comuns * 2 >= menor.size;
}

/** As palavras (raiz) dos nomes curtos dos produtos de cada familia, com a primeira forma escrita. */
function palavrasDosProdutos(listas: readonly ListaDeSabores[]): { contagem: Map<string, number>; forma: Map<string, string>; ordem: string[] } {
  const produtos = new Set<ProdutoDaLista>();
  for (const lista of listas) for (const produto of lista.produtos) produtos.add(produto);
  const contagem = new Map<string, number>();
  const forma = new Map<string, string>();
  const ordem: string[] = [];
  for (const produto of produtos) {
    const vistas = new Set<string>();
    for (const palavra of palavras(nomeCurto(produto.name))) {
      if (!nomeia(palavra)) continue;
      const r = raiz(palavra);
      if (vistas.has(r)) continue;
      vistas.add(r);
      contagem.set(r, (contagem.get(r) ?? 0) + 1);
      if (!forma.has(r)) {
        forma.set(r, palavra);
        ordem.push(r);
      }
    }
  }
  return { contagem, forma, ordem };
}

/**
 * O nome de cada familia: a palavra que mais produtos dela tem e que nenhum
 * produto das outras tem. Sem palavra assim, o rotulo da primeira lista.
 */
function nomesDasFamilias(grupos: readonly (readonly ListaDeSabores[])[]): (string | null)[] {
  const porFamilia = grupos.map(palavrasDosProdutos);
  return porFamilia.map((daqui, indice) => {
    const deFora = new Set<string>();
    porFamilia.forEach((outra, outro) => {
      if (outro !== indice) for (const r of outra.contagem.keys()) deFora.add(r);
    });
    let melhor: string | null = null;
    for (const r of daqui.ordem) {
      if (deFora.has(r)) continue;
      if (melhor === null || (daqui.contagem.get(r) ?? 0) > (daqui.contagem.get(melhor) ?? 0)) melhor = r;
    }
    return melhor ? capitular(daqui.forma.get(melhor) ?? melhor) : null;
  });
}

/**
 * O rotulo de cada lista dentro da familia: o nome do grupo sem a palavra
 * "sabores", sem a palavra da familia e sem os sinais; vazio, o nome curto do
 * produto sem a palavra da familia; vazio de novo, o nome do grupo. Dois
 * rotulos iguais na mesma familia voltam ao nome do grupo sem "sabores".
 */
export function rotulosDasListas(listas: readonly ListaDeSabores[], nomeDaFamilia: string | null): Map<string, string> {
  const daFamilia = new Set(nomeDaFamilia ? palavras(nomeDaFamilia).map(raiz) : []);
  const semFamilia = (texto: string) =>
    palavras(texto)
      .filter((palavra) => !daFamilia.has(raiz(palavra)))
      .join(" ");
  const semSabor = (texto: string) => texto.replace(PALAVRA_DE_SABOR, " ");
  const rotulos = new Map<string, string>();
  for (const lista of listas) {
    const doGrupo = semFamilia(semSabor(lista.grupo.name));
    const doProduto = lista.produtos[0] ? semFamilia(nomeCurto(lista.produtos[0].name)) : "";
    rotulos.set(lista.id, capitular(doGrupo || doProduto || lista.grupo.name));
  }
  const vistos = new Map<string, string[]>();
  for (const [id, rotulo] of rotulos) vistos.set(fold(rotulo), [...(vistos.get(fold(rotulo)) ?? []), id]);
  for (const ids of vistos.values()) {
    if (ids.length < 2) continue;
    for (const id of ids) {
      const lista = listas.find((item) => item.id === id);
      if (lista) rotulos.set(id, capitular(palavras(semSabor(lista.grupo.name)).join(" ") || lista.grupo.name));
    }
  }
  return rotulos;
}

/**
 * As familias das listas (na ordem da primeira lista de cada uma). A conta da
 * familia olha os nomes de todas as opcoes, a venda ou nao.
 */
export function familiasDe(listas: readonly ListaDeSabores[]): FamiliaDeSabores[] {
  const chaves = listas.map((lista) => chavesDe(lista.grupo));
  const pai = listas.map((_lista, indice) => indice);
  const achar = (i: number): number => {
    let atual = i;
    while (pai[atual] !== atual) {
      pai[atual] = pai[pai[atual]];
      atual = pai[atual];
    }
    return atual;
  };
  for (let a = 0; a < listas.length; a += 1) {
    for (let b = a + 1; b < listas.length; b += 1) {
      if (!mesmaFamilia(chaves[a], chaves[b])) continue;
      const ra = achar(a);
      const rb = achar(b);
      if (ra !== rb) pai[Math.max(ra, rb)] = Math.min(ra, rb);
    }
  }
  const grupos = new Map<number, ListaDeSabores[]>();
  listas.forEach((lista, indice) => {
    const raizDoGrupo = achar(indice);
    grupos.set(raizDoGrupo, [...(grupos.get(raizDoGrupo) ?? []), lista]);
  });
  const ordenadas = [...grupos.entries()].sort((a, b) => a[0] - b[0]).map(([, membros]) => membros);
  const nomes = nomesDasFamilias(ordenadas);
  return ordenadas.map((membros, indice) => {
    const rotulos = rotulosDasListas(membros, nomes[indice]);
    return { id: membros[0].id, nome: nomes[indice] ?? rotulos.get(membros[0].id) ?? membros[0].grupo.name, listas: membros };
  });
}

/** A familia que tem a lista (ou null). */
export function familiaDaLista(familias: readonly FamiliaDeSabores[], listaId: string | null): FamiliaDeSabores | null {
  if (!listaId) return null;
  return familias.find((familia) => familia.listas.some((lista) => lista.id === listaId)) ?? null;
}
