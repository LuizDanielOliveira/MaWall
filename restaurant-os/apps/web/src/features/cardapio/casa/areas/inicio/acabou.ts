import type { Modifier, ModifierGroup, Product } from "../../../../../lib/api";
import { buildFlavorMatrix, isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { fold } from "../../../../novo-pedido/model/board-layout";
import type { ProductView } from "../../../hooks/use-cardapio-data";
import type { Pendencia } from "../../../model/completude";
import type { CatalogItem, HistoryEntry } from "../../../model/historico";
import { nomeCurto, nomeCurtoDaLista } from "../../coluna/alcance";
import { textoDaBusca as textoDeComparar } from "../../indice/grafias";

/*
 * "O QUE ACABOU?" EM CONTA PURA (conceito 4.1). O universo e o cardapio da
 * lente que vende: os produtos no cardapio, os sabores (as opcoes das listas
 * de sabores, juntas pelo nome como a grade de Sabores junta: `buildFlavorMatrix`)
 * e as opcoes dos outros grupos (juntas pelo nome, sem acento nem caixa). So
 * entram os grupos ligados que algum produto da lente no cardapio usa: o
 * grupo solto nao vende nada.
 *
 * A BUSCA ignora acento, caixa, pontuacao e espaco duplo e junta as grafias
 * de pizzaria da conceito (mussarela e mucarela, calabreza e calabresa,
 * catupiri e catupiry), pela regra da casa em indice/grafias.ts (a mesma da
 * busca do trilho), sem inventar outras: "calabrezza" continua
 * sem achar nada. Acha o produto pelo nome e pelo codigo, o sabor pelo nome e
 * pelo recheio, a opcao pelo nome. Cada palavra digitada tem de estar la.
 *
 * AS CONTAS DA CONCEITO: "ACHADOS - 5" conta os itens que o gesto mexe (o
 * produto vale 1; o sabor vale uma opcao por lista; a opcao, uma por grupo):
 * "calabresa" com o produto, o sabor em 3 listas e a borda da 5. "PAUSADOS
 * AGORA - 3" conta as linhas (Kuat, o sabor em 2 listas e a borda dao 3); o
 * heroi completo diz o mesmo numero ("3 estao pausados agora").
 *
 * O BLOQUEIO VENCE A PAUSA (T1, a mesma regra de Produtos em filtros.ts): o
 * produto que nao vende por bloqueio (o estado BLOCKED ou um motivo "nao
 * vende" da prontidao) nunca conta como pausado: nao entra em "PAUSADOS
 * AGORA", nem em "Voltar todos a vender", nem na frase do que voltou (a linha
 * dele diz "Nao vende", sem chave).
 *
 * O DESFAZER DO GESTO: a entrada que responde a um "Pausar os 5" ou a um
 * "Voltar todos a vender" e a MAIS ANTIGA depois da marca (`desde`) que casa
 * com os ids E com o que foi gravado (o lote de pausa ou de volta dos
 * produtos; o lote de catalogo com a frase do Inicio).
 * Funcoes puras.
 * Comentario sem acento (catraca de i18n).
 */

/**
 * O texto como a busca compara: sem acento, sem caixa, palavra por palavra
 * (um espaco entre elas) e as grafias de pizzaria juntas. A regra e a da casa
 * (indice/grafias.ts, a mesma da busca do trilho), nunca uma tabela daqui.
 */
export function grafia(texto: string | null | undefined): string {
  return textoDeComparar(texto ?? "");
}

/** As palavras da busca, ja na grafia de comparar. */
export function palavrasDaBusca(termo: string): string[] {
  return grafia(termo).split(" ").filter(Boolean);
}

/** Uma opcao num grupo (o sabor numa lista, a borda em Bordas). */
export type CelulaDoAcabou = { grupo: ModifierGroup; opcao: Modifier };

export type ItemDoAcabou =
  /** `bloqueado`: o produto nao vende por bloqueio (o bloqueio vence a pausa). */
  | { tipo: "produto"; chave: string; nome: string; produto: Product; bloqueado: boolean }
  | { tipo: "sabor"; chave: string; nome: string; recheio: string | null; foto: string | null; celulas: readonly CelulaDoAcabou[] }
  | { tipo: "opcao"; chave: string; nome: string; foto: string | null; celulas: readonly CelulaDoAcabou[] };

export type EntradaDoAcabou = {
  /** Os produtos da lente (`data.products`). */
  produtos: readonly Product[];
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  /** Os produtos que nao vendem por bloqueio (`produtosBloqueados`); sem isto, nenhum. */
  bloqueados?: ReadonlySet<string>;
};

/** O que a conta do bloqueio le: os motivos de cada produto (a prontidao) e o estado de venda (`data.views`). */
type FontesDoBloqueio = {
  porProduto: ReadonlyMap<string, readonly Pick<Pendencia, "nivel">[]>;
  views: ReadonlyMap<string, Pick<ProductView, "state">>;
};

/**
 * O produto nao vende por bloqueio: o estado de venda BLOCKED ou um motivo
 * "nao vende" da prontidao. E a conta de Produtos (`fatosDosProdutos`) e da
 * linha encurtada: o bloqueio vence a pausa.
 */
export function produtoBloqueado(id: string, fontes: FontesDoBloqueio): boolean {
  if ((fontes.porProduto.get(id) ?? []).some((pendencia) => pendencia.nivel === "naoVende")) return true;
  return fontes.views.get(id)?.state?.state === "BLOCKED";
}

/** Os produtos da lente que nao vendem por bloqueio (os do cardapio). */
export function produtosBloqueados(produtos: readonly Product[], fontes: FontesDoBloqueio): Set<string> {
  const bloqueados = new Set<string>();
  for (const produto of produtos) if (produto.isActive && produtoBloqueado(produto.id, fontes)) bloqueados.add(produto.id);
  return bloqueados;
}

const ORDEM_DO_TIPO: Readonly<Record<ItemDoAcabou["tipo"], number>> = { produto: 0, sabor: 1, opcao: 2 };
const comparador = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

function idDoVinculo(vinculo: NonNullable<Product["modifierGroups"]>[number]): string {
  return vinculo.modifierGroup?.id ?? vinculo.modifierGroupId;
}

/** Os grupos ligados que algum produto da lente no cardapio usa, ligados eles mesmos. */
export function gruposDaLente(entrada: EntradaDoAcabou): ModifierGroup[] {
  const ids = new Set<string>();
  for (const produto of entrada.produtos) {
    if (!produto.isActive) continue;
    for (const vinculo of produto.modifierGroups ?? []) ids.add(idDoVinculo(vinculo));
  }
  const grupos: ModifierGroup[] = [];
  for (const id of ids) {
    const grupo = entrada.gruposPorId.get(id);
    if (grupo && grupo.isActive) grupos.push(grupo);
  }
  return grupos;
}

function primeiro(valores: readonly (string | null | undefined)[]): string | null {
  for (const valor of valores) if (valor && valor.trim()) return valor;
  return null;
}

/** Todo o cardapio da lente que vende, uma entrada por linha: produtos, sabores e opcoes. */
export function itensDaLente(entrada: EntradaDoAcabou): ItemDoAcabou[] {
  const itens: ItemDoAcabou[] = [];
  for (const produto of entrada.produtos) {
    if (!produto.isActive) continue;
    itens.push({ tipo: "produto", chave: `p:${produto.id}`, nome: produto.name, produto, bloqueado: entrada.bloqueados?.has(produto.id) ?? false });
  }
  const grupos = gruposDaLente(entrada);
  const porId = new Map(grupos.map((grupo) => [grupo.id, grupo]));
  for (const linha of buildFlavorMatrix(grupos).rows) {
    const celulas: CelulaDoAcabou[] = [];
    for (const [grupoId, opcao] of Object.entries(linha.cells)) {
      const grupo = porId.get(grupoId);
      if (grupo) celulas.push({ grupo, opcao });
    }
    if (!celulas.length) continue;
    itens.push({
      tipo: "sabor",
      chave: `s:${linha.key}`,
      nome: linha.name,
      recheio: primeiro(celulas.map((celula) => celula.opcao.description)),
      foto: primeiro(celulas.map((celula) => celula.opcao.imageUrl)),
      celulas,
    });
  }
  const opcoes = new Map<string, { nome: string; celulas: CelulaDoAcabou[] }>();
  for (const grupo of grupos) {
    if (isFlavorGroup(grupo)) continue;
    for (const opcao of grupo.modifiers) {
      const chave = fold(opcao.name).replace(/\s+/g, " ").trim();
      if (!chave) continue;
      const junta = opcoes.get(chave) ?? { nome: opcao.name.replace(/\s+/g, " ").trim(), celulas: [] };
      junta.celulas.push({ grupo, opcao });
      opcoes.set(chave, junta);
    }
  }
  for (const [chave, junta] of opcoes) {
    itens.push({ tipo: "opcao", chave: `o:${chave}`, nome: junta.nome, foto: primeiro(junta.celulas.map((celula) => celula.opcao.imageUrl)), celulas: junta.celulas });
  }
  return itens;
}

/** O texto em que a busca procura: produto pelo nome e codigo, sabor pelo nome e recheio, opcao pelo nome. */
function textoDaBusca(item: ItemDoAcabou): string {
  if (item.tipo === "produto") return `${grafia(item.nome)} ${grafia(item.produto.sku)}`;
  if (item.tipo === "sabor") return `${grafia(item.nome)} ${grafia(item.recheio)}`;
  return grafia(item.nome);
}

/** Na ordem da tela: produtos, sabores e opcoes; o nome que comeca pela primeira palavra antes; depois o nome. */
function emOrdem(itens: readonly ItemDoAcabou[], primeiraPalavra: string | null): ItemDoAcabou[] {
  const comeca = (item: ItemDoAcabou) => (primeiraPalavra && grafia(item.nome).startsWith(primeiraPalavra) ? 0 : 1);
  return [...itens].sort(
    (a, b) => ORDEM_DO_TIPO[a.tipo] - ORDEM_DO_TIPO[b.tipo] || comeca(a) - comeca(b) || comparador.compare(a.nome, b.nome),
  );
}

/** Os achados de um termo (vazio sem palavra). */
export function achar(itens: readonly ItemDoAcabou[], termo: string): ItemDoAcabou[] {
  const palavras = palavrasDaBusca(termo);
  if (!palavras.length) return [];
  const achados = itens.filter((item) => {
    const texto = textoDaBusca(item);
    return palavras.every((palavra) => texto.includes(palavra));
  });
  return emOrdem(achados, palavras[0]);
}

/** O produto esta no cardapio e vendendo (a chave ligada). */
function produtoVendendo(produto: Product): boolean {
  return produto.isActive && produto.isAvailable;
}

/**
 * O item esta pausado agora: o produto com a chave desligada (e sem bloqueio:
 * o bloqueio vence a pausa), ou o sabor e a opcao pausados em algum grupo.
 */
export function itemPausado(item: ItemDoAcabou): boolean {
  if (item.tipo === "produto") return !item.bloqueado && item.produto.isActive && !item.produto.isAvailable;
  return item.celulas.some((celula) => !celula.opcao.isActive);
}

/** A chave do item ligada: o produto vendendo; o sabor e a opcao vendendo em todos os grupos. */
export function itemLigado(item: ItemDoAcabou): boolean {
  if (item.tipo === "produto") return produtoVendendo(item.produto);
  return item.celulas.every((celula) => celula.opcao.isActive);
}

/** Quantos itens a linha mexe: o produto vale 1; o sabor e a opcao, um por grupo. */
export function quantosDoItem(item: ItemDoAcabou): number {
  return item.tipo === "produto" ? 1 : item.celulas.length;
}

/** "ACHADOS - 5": a soma dos itens de cada linha achada. */
export function contaDosAchados(achados: readonly ItemDoAcabou[]): number {
  return achados.reduce((soma, item) => soma + quantosDoItem(item), 0);
}

/** Os pausados agora, na ordem da tela (produtos, sabores e opcoes, pelo nome). */
export function pausados(itens: readonly ItemDoAcabou[]): ItemDoAcabou[] {
  return emOrdem(itens.filter(itemPausado), null);
}

/** O que um gesto de varias linhas mexe: os produtos (lote) e as opcoes (lote de catalogo). */
export type AlvoDoGesto = { produtos: readonly Product[]; celulas: readonly CelulaDoAcabou[]; total: number };

/** O que "Pausar os 5" pausa: o que esta vendendo agora nas linhas dadas. */
export function aPausar(itens: readonly ItemDoAcabou[]): AlvoDoGesto {
  const produtos: Product[] = [];
  const celulas: CelulaDoAcabou[] = [];
  for (const item of itens) {
    if (item.tipo === "produto") {
      if (produtoVendendo(item.produto)) produtos.push(item.produto);
    } else {
      for (const celula of item.celulas) if (celula.opcao.isActive) celulas.push(celula);
    }
  }
  return { produtos, celulas, total: produtos.length + celulas.length };
}

/** O que "Voltar todos a vender" volta: o que esta pausado agora nas linhas dadas (o bloqueado nao volta a vender). */
export function aVoltar(itens: readonly ItemDoAcabou[]): AlvoDoGesto {
  const produtos: Product[] = [];
  const celulas: CelulaDoAcabou[] = [];
  for (const item of itens) {
    if (item.tipo === "produto") {
      if (itemPausado(item)) produtos.push(item.produto);
    } else {
      for (const celula of item.celulas) if (!celula.opcao.isActive) celulas.push(celula);
    }
  }
  return { produtos, celulas, total: produtos.length + celulas.length };
}

/** O item do lote de catalogo de uma opcao: o antes e o depois so da venda. */
export function itemDaCelula(celula: CelulaDoAcabou, ativo: boolean): CatalogItem {
  return {
    entity: "modifier",
    id: celula.opcao.id,
    groupId: celula.grupo.id,
    name: celula.opcao.name,
    before: { isActive: celula.opcao.isActive },
    after: { isActive: ativo },
  };
}

/** As linhas da lista de pausados desta visita: as pausadas agora mais as que ja estiveram (a chave nao some da mao). */
export function linhasDosPausados(itens: readonly ItemDoAcabou[], vistos: ReadonlySet<string>): ItemDoAcabou[] {
  return emOrdem(
    itens.filter((item) => itemPausado(item) || vistos.has(item.chave)),
    null,
  );
}

/** Os nomes curtos das listas de um sabor ("Pizza Tradicional Grande"), sem repetir, na ordem das celulas. */
export function nomesDasListas(item: Extract<ItemDoAcabou, { tipo: "sabor" }>, produtos: readonly Product[], gruposPorId: ReadonlyMap<string, ModifierGroup>): string[] {
  const nomes: string[] = [];
  for (const celula of item.celulas) {
    const nome = nomeCurtoDaLista(celula.grupo.id, produtos, gruposPorId) ?? celula.grupo.name;
    if (!nomes.includes(nome)) nomes.push(nome);
  }
  return nomes;
}

/** Os nomes dos grupos de uma opcao, sem repetir. */
export function nomesDosGrupos(item: Extract<ItemDoAcabou, { tipo: "opcao" }>): string[] {
  const nomes: string[] = [];
  for (const celula of item.celulas) if (!nomes.includes(celula.grupo.name)) nomes.push(celula.grupo.name);
  return nomes;
}

/**
 * Os nomes de uma frase de retorno no lugar ("Nao foi salvo: A e B."): cada
 * um curto (`nomeCurto`, a regra da casa para todo retorno no lugar), sem
 * repetir depois de encurtar (dois tamanhos da mesma pizza viram um nome so),
 * ate `ate` nomes e quantos sobram para o "e mais N".
 */
export function nomesDaFrase(nomes: readonly string[], ate = 2): { nomes: string[]; mais: number } {
  const curtos: string[] = [];
  for (const nome of nomes) {
    const curto = nomeCurto(nome);
    if (curto && !curtos.includes(curto)) curtos.push(curto);
  }
  return curtos.length > ate ? { nomes: curtos.slice(0, ate), mais: curtos.length - ate } : { nomes: curtos, mais: 0 };
}

/* ---------- o desfazer de um gesto de varias linhas ---------- */

/** O que a casa guarda de um "Pausar os 5" ou "Voltar todos a vender" para achar as entradas e dizer a frase. */
export type GestoDoAcabou = {
  acao: "pausar" | "voltar";
  /** O id da entrada mais nova do historico antes do gesto. */
  desde: number;
  /** Os produtos mandados ao lote. */
  produtos: readonly string[];
  /** As opcoes mandadas ao lote de catalogo. */
  opcoes: readonly string[];
  /** A chave da frase do lote de catalogo (so o Inicio a usa). */
  rotulo: string;
};

/**
 * As entradas do historico que respondem ao gesto: a mais antiga depois de
 * `desde` que casa com os produtos e com a acao do lote (pausa ou volta), e a
 * mais antiga que casa com as opcoes e com a frase do Inicio no catalogo.
 */
export function entradasDoGesto(entradas: readonly HistoryEntry[], gesto: GestoDoAcabou): HistoryEntry[] {
  const depois = entradas.filter((entrada) => entrada.id > gesto.desde).sort((a, b) => a.id - b.id);
  const acaoDoLote = gesto.acao === "pausar" ? "pause" : "resume";
  const produtos = new Set(gesto.produtos);
  const opcoes = new Set(gesto.opcoes);
  const doLote = produtos.size
    ? (depois.find(
        (entrada) =>
          entrada.kind === "bulk" &&
          entrada.bulk?.action === acaoDoLote &&
          entrada.bulk.items.length > 0 &&
          entrada.bulk.items.every((item) => produtos.has(item.productId)),
      ) ?? null)
    : null;
  const doCatalogo = opcoes.size
    ? (depois.find(
        (entrada) =>
          entrada.kind === "catalog" &&
          entrada.catalog?.label.key === gesto.rotulo &&
          entrada.catalog.items.length > 0 &&
          entrada.catalog.items.every((item) => item.entity === "modifier" && opcoes.has(item.id) && item.after.isActive === (gesto.acao === "voltar")),
      ) ?? null)
    : null;
  return [doLote, doCatalogo].filter((entrada): entrada is HistoryEntry => entrada !== null);
}
