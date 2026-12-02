import type { Category, KitchenStation, ModifierGroup, Product, ProductType } from "../../../../../lib/api";
import { productInBrand, storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { indexModifierGroups, marginPercentOf, resolveProductState, type ProductState } from "../../../../../lib/menu-product-state";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { precoNaLoja } from "../../../model/a-partir-de";
import { compareShowcase, sortCategories } from "../../../model/agrupar";
import type { NivelDePendencia, Pendencia } from "../../../model/completude";
import { normalizeText } from "../../../model/filtros";
import { priceGroupOf } from "../../../model/venda";
import type { CasaFiltro, CasaOrdem } from "../../casa-contexto";
import { letrasDoNome } from "../../coluna/ficha";
import { SEM_CATEGORIA as SEM_CATEGORIA_NA_LOJA, montarVitrine } from "../../espelho/espelho-vitrine";

/*
 * AS CONTAS DA LISTA DE PRODUTOS (conceito 4.2), puras: o que cada produto e
 * (vende, pausado, nao vende, fora do cardapio, o que falta), as quatro
 * pilulas, os filtros de "Filtrar e ordenar", a busca (nome, codigo e sabor),
 * as oito ordens, as folhas (por categoria ou por praca), a posicao que o
 * cliente ve ("01") e o impacto do lote.
 *
 * Nenhuma regra nova: o estado de venda e o de `lib/menu-product-state.js`
 * (as vistas de `useCardapioData`); o que falta e a conta de prontidao
 * (`model/completude.ts`, a mesma do anel do Inicio e do contador do trilho);
 * o preco da loja e o "a partir de" do espelho (`model/a-partir-de.ts`); a
 * posicao e a da vitrine montada com as regras do servidor da loja.
 *   - "Tudo": o que esta no cardapio da lente (o total da prontidao).
 *   - "Pausados": pausado pela chave e sem bloqueio (bloqueio vence pausa: o
 *     pausado bloqueado conta como "nao vende", como o estado de venda diz).
 *   - "Falta completar": quem tem motivo em "O que falta" (nao vende, vende
 *     mas confira, falta completar); organizacao nunca entra.
 *   - "Fora do cardapio": `isActive` falso.
 * Comentario sem acento (catraca de i18n).
 */

export type VendaDoProduto = "vendendo" | "pausado" | "naoVende";

export type PilulaDeProdutos = "tudo" | "pausados" | "falta" | "fora";

export const PILULAS: readonly PilulaDeProdutos[] = ["tudo", "pausados", "falta", "fora"];

/**
 * O rascunho da casa com o produto que a lista abriu por ultimo: a volta do
 * produto rola ate a linha dele e a marca no celular, com ou sem mudanca (o
 * realce da casa so chega quando algo mudou).
 */
export const RASCUNHO_DO_ABERTO = "produtos.aberto";

/**
 * A chegada que abre a linha de criacao com o foco no nome (o "Criar o
 * primeiro produto" do Inicio vazio). E tambem o `data-campo` do nome da
 * linha: o foco da chegada (`chegada.foco`) acha o campo pela casa.
 */
export const FOCO_DA_CRIACAO = "produtos.criar";

/** O que a lista sabe de cada produto, calculado uma vez por leitura. */
export type FatoDoProduto = {
  produto: Product;
  /** No cardapio (`isActive`). */
  noCardapio: boolean;
  /** O estado de venda; null fora do cardapio. */
  venda: VendaDoProduto | null;
  /** Os motivos da prontidao, na ordem dela (o primeiro que impede vender vem antes). */
  pendencias: readonly Pendencia[];
  /** Algum motivo de "O que falta" (nao vende, confira ou falta completar). */
  falta: boolean;
  temFoto: boolean;
  temEscolhas: boolean;
  /**
   * O nome passa do que o canal mostra (iFood 100; 99Food 50, quando a 99Food
   * recebe o cardapio da lente), contado por letra e sem o espaco das pontas
   * (`letrasDoNome`): a conta do cartao "Nomes que nao cabem" de Canais.
   */
  nomeLongo: boolean;
  /** O numero do cartao da loja (o preco, ou o "a partir de" do produto montado). */
  preco: number;
  /** O preco vem das escolhas: a linha mostra "a partir de" e abre Sabores. */
  montado: boolean;
  /** Margem sobre o preco; null sem custo (nunca 100% por falta de dado). */
  margem: number | null;
  criadoEm: number;
};

const NIVEIS_DO_QUE_FALTA: ReadonlySet<NivelDePendencia> = new Set(["naoVende", "confira", "completar"]);

export type EntradaDosFatos = {
  produtos: readonly Product[];
  /** As vistas de `useCardapioData` (o estado de venda de `menu-product-state.js`). */
  views: ReadonlyMap<string, { state?: ProductState }>;
  /** `prontidao().porProduto`. */
  porProduto: ReadonlyMap<string, readonly Pendencia[]>;
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  pracas: readonly KitchenStation[];
  /** O limite de letras da lente: `limiteDaLente(...)` (coluna/ficha.ts), o mesmo do cartao de Canais. */
  limiteDoNome: number;
};

/**
 * O fato de cada produto. Quem nao tem vista (o produto sem categoria que a
 * marca perde, que a lista da lente nao traz) e resolvido aqui pela mesma
 * `resolveProductState`.
 */
export function fatosDosProdutos(entrada: EntradaDosFatos): Map<string, FatoDoProduto> {
  const indice = indexModifierGroups([...entrada.gruposPorId.values()]);
  const pracasPorId = new Map(entrada.pracas.map((praca) => [praca.id, praca]));
  const saida = new Map<string, FatoDoProduto>();
  for (const produto of entrada.produtos) {
    const pendencias = entrada.porProduto.get(produto.id) ?? [];
    const estado =
      entrada.views.get(produto.id)?.state ??
      resolveProductState(produto, indice, produto.kitchenStationId ? (pracasPorId.get(produto.kitchenStationId) ?? null) : null);
    const naoVende = estado.state === "BLOCKED" || pendencias.some((pendencia) => pendencia.nivel === "naoVende");
    const venda: VendaDoProduto | null = !produto.isActive ? null : naoVende ? "naoVende" : estado.state === "PAUSED" ? "pausado" : "vendendo";
    const loja = precoNaLoja(produto, entrada.gruposPorId);
    const criado = Date.parse(produto.createdAt);
    saida.set(produto.id, {
      produto,
      noCardapio: produto.isActive,
      venda,
      pendencias,
      falta: produto.isActive && pendencias.some((pendencia) => NIVEIS_DO_QUE_FALTA.has(pendencia.nivel)),
      temFoto: Boolean(produto.imageUrl?.trim()),
      temEscolhas: (produto.modifierGroups ?? []).length > 0,
      nomeLongo: letrasDoNome(produto.name) > entrada.limiteDoNome,
      preco: loja.vemDasEscolhas ? loja.centavos : produto.priceCents,
      montado: loja.vemDasEscolhas,
      margem: marginPercentOf(produto),
      criadoEm: Number.isFinite(criado) ? criado : 0,
    });
  }
  return saida;
}

/* ---------- as pilulas ---------- */

/** A pilula que o endereco pede (`?filtro=`): "nome-longo", "sem-ficha" e "sem-custo" sao filtros do painel, a pilula fica em "Tudo". */
export function pilulaDoFiltro(filtro: CasaFiltro | null): PilulaDeProdutos {
  if (filtro === "pausados" || filtro === "falta" || filtro === "fora") return filtro;
  return "tudo";
}

/** O `?filtro=` de uma pilula. */
export function filtroDaPilula(pilula: PilulaDeProdutos): CasaFiltro | null {
  return pilula === "tudo" ? null : pilula;
}

export function passaNaPilula(fato: FatoDoProduto, pilula: PilulaDeProdutos): boolean {
  if (pilula === "fora") return !fato.noCardapio;
  if (!fato.noCardapio) return false;
  if (pilula === "pausados") return fato.venda === "pausado";
  if (pilula === "falta") return fato.falta;
  return true;
}

export function contagemDasPilulas(fatos: Iterable<FatoDoProduto>): Record<PilulaDeProdutos, number> {
  const saida: Record<PilulaDeProdutos, number> = { tudo: 0, pausados: 0, falta: 0, fora: 0 };
  for (const fato of fatos) for (const pilula of PILULAS) if (passaNaPilula(fato, pilula)) saida[pilula] += 1;
  return saida;
}

/* ---------- os filtros de "Filtrar e ordenar" ---------- */

/** "Sem praca propria" e "Sem categoria" nos filtros. */
export const SEM_PRACA = "__sem-praca";
export const SEM_CATEGORIA = "__sem-categoria";

export type FaltaDoFiltro = "naoVende" | "confira" | "completar" | "semCusto" | "semFicha" | "semCodigo";

export type FiltrosDoPainel = {
  venda: VendaDoProduto | null;
  falta: FaltaDoFiltro | null;
  foto: "com" | "sem" | null;
  tipo: ProductType | null;
  /** Id da praca ou `SEM_PRACA`. */
  praca: string | null;
  /** Id da categoria ou `SEM_CATEGORIA`. */
  categoria: string | null;
  escolhas: "com" | "sem" | null;
  nomeLongo: boolean;
  /** Id da marca (so em "Todas as marcas"). */
  marca: string | null;
};

export const SEM_FILTROS: FiltrosDoPainel = {
  venda: null,
  falta: null,
  foto: null,
  tipo: null,
  praca: null,
  categoria: null,
  escolhas: null,
  nomeLongo: false,
  marca: null,
};

/** Os filtros ligados, na ordem do painel (os botoes da linha dos filtros e o "Filtrar e ordenar - 2"). */
export const ORDEM_DOS_FILTROS = ["venda", "falta", "foto", "tipo", "praca", "categoria", "escolhas", "nomeLongo", "marca"] as const;

export type FiltroLigado = (typeof ORDEM_DOS_FILTROS)[number];

export function filtrosLigados(filtros: FiltrosDoPainel): FiltroLigado[] {
  return ORDEM_DOS_FILTROS.filter((chave) => (chave === "nomeLongo" ? filtros.nomeLongo : filtros[chave] !== null));
}

/**
 * O filtro do painel que o endereco liga: `?filtro=nome-longo` (o cartao
 * "Nomes que nao cabem" de Canais) liga o "nome longo"; `?filtro=sem-ficha` e
 * `?filtro=sem-custo` (o "Ver os 23" do "O que falta") ligam o "O que falta"
 * nessa falta. As pilulas ("pausados", "falta", "fora") nao sao do painel:
 * null. Quem desliga esse filtro no painel tira o `?filtro=` tambem.
 */
export function filtroDoEndereco(filtro: CasaFiltro | null): FiltroLigado | null {
  if (filtro === "nome-longo") return "nomeLongo";
  if (filtro === "sem-ficha" || filtro === "sem-custo") return "falta";
  return null;
}

/** O painel com o filtro que chega pelo endereco (`filtroDoEndereco`): o endereco vence o que o painel tinha. */
export function painelComOEndereco(filtros: FiltrosDoPainel, filtro: CasaFiltro | null): FiltrosDoPainel {
  if (filtro === "nome-longo") return filtros.nomeLongo ? filtros : { ...filtros, nomeLongo: true };
  if (filtro === "sem-ficha") return filtros.falta === "semFicha" ? filtros : { ...filtros, falta: "semFicha" };
  if (filtro === "sem-custo") return filtros.falta === "semCusto" ? filtros : { ...filtros, falta: "semCusto" };
  return filtros;
}

/** Quantos filtros estao ligados (o "Filtrar e ordenar - 2", o mesmo numero de botoes da linha dos filtros). */
export function quantosLigados(filtros: FiltrosDoPainel, filtro: CasaFiltro | null): number {
  return filtrosLigados(painelComOEndereco(filtros, filtro)).length;
}

/** Tira um filtro (o botao "Bar x" da linha dos filtros). */
export function semOFiltro(filtros: FiltrosDoPainel, chave: FiltroLigado): FiltrosDoPainel {
  return chave === "nomeLongo" ? { ...filtros, nomeLongo: false } : { ...filtros, [chave]: null };
}

function passaNaFalta(fato: FatoDoProduto, falta: FaltaDoFiltro): boolean {
  if (falta === "semCusto") return fato.pendencias.some((pendencia) => pendencia.regra === "no-cost");
  if (falta === "semFicha") return fato.pendencias.some((pendencia) => pendencia.regra === "no-recipe");
  if (falta === "semCodigo") return fato.pendencias.some((pendencia) => pendencia.regra === "no-sku");
  return fato.pendencias.some((pendencia) => pendencia.nivel === falta);
}

export function passaNoPainel(fato: FatoDoProduto, filtros: FiltrosDoPainel): boolean {
  const { produto } = fato;
  if (filtros.venda && fato.venda !== filtros.venda) return false;
  if (filtros.falta && !passaNaFalta(fato, filtros.falta)) return false;
  if (filtros.foto && fato.temFoto !== (filtros.foto === "com")) return false;
  if (filtros.tipo && produto.type !== filtros.tipo) return false;
  if (filtros.praca) {
    const propria = produto.kitchenStationId ?? null;
    if (filtros.praca === SEM_PRACA ? propria !== null : propria !== filtros.praca) return false;
  }
  if (filtros.categoria) {
    const categoria = produto.categoryId ?? null;
    if (filtros.categoria === SEM_CATEGORIA ? categoria !== null : categoria !== filtros.categoria) return false;
  }
  if (filtros.escolhas && fato.temEscolhas !== (filtros.escolhas === "com")) return false;
  if (filtros.nomeLongo && !fato.nomeLongo) return false;
  /* A marca escolhida e uma loja concreta (nunca "Todas"): passa por
     `storeOfSaved`, como manda a catraca da lente. */
  if (filtros.marca && !productInBrand(produto, storeOfSaved(filtros.marca))) return false;
  return true;
}

/** As lojas (nomes) onde o produto vende, entre as lojas dadas (a 2a linha em "Todas as marcas"). */
export function lojasDoProduto(produto: Product, lojas: readonly { id: string; name: string }[]): string[] {
  return lojas.filter((loja) => productInBrand(produto, storeOfSaved(loja.id))).map((loja) => loja.name);
}

/* ---------- a busca ---------- */

export type AchadoDaBusca = {
  /** Achou pelo nome ou pelo codigo. */
  direto: boolean;
  /** O primeiro sabor (opcao de lista de sabores do produto) que achou, quando foi so pelo sabor. */
  sabor: string | null;
  /** Quantos sabores do produto acharam. */
  sabores: number;
};

const idDoGrupo = (vinculo: { modifierGroupId?: string; modifierGroup?: { id: string } | null }): string =>
  vinculo.modifierGroup?.id ?? vinculo.modifierGroupId ?? "";

/**
 * A busca de Produtos: nome e codigo, sem acento nem caixa; e o sabor: uma
 * pizza aparece quando uma lista de sabores dela tem o termo ("tem o sabor
 * Calabresa" na 2a linha). `termo` ja dobrado (`normalizeText`).
 */
export function buscarNoProduto(produto: Product, termo: string, gruposPorId: ReadonlyMap<string, ModifierGroup>): AchadoDaBusca | null {
  if (!termo) return { direto: true, sabor: null, sabores: 0 };
  if (normalizeText(produto.name).includes(termo) || normalizeText(produto.sku ?? "").includes(termo)) {
    return { direto: true, sabor: null, sabores: 0 };
  }
  const achados: string[] = [];
  for (const vinculo of produto.modifierGroups ?? []) {
    const grupo = gruposPorId.get(idDoGrupo(vinculo));
    if (!grupo || !isFlavorGroup(grupo)) continue;
    for (const opcao of grupo.modifiers) {
      if (normalizeText(opcao.name).includes(termo) && !achados.includes(opcao.name)) achados.push(opcao.name);
    }
  }
  return achados.length ? { direto: false, sabor: achados[0], sabores: achados.length } : null;
}

export type TambemEm = { listas: number; grupos: readonly string[] };

/**
 * "Calabresa tambem e sabor em 3 listas e opcao em Bordas": as listas de
 * sabores e os outros grupos dos produtos da lente com uma opcao que tem o
 * termo. Null quando nao ha nenhum.
 */
export function tambemEm(termo: string, produtos: readonly Product[], gruposPorId: ReadonlyMap<string, ModifierGroup>): TambemEm | null {
  if (!termo) return null;
  const ligados = new Set<string>();
  for (const produto of produtos) for (const vinculo of produto.modifierGroups ?? []) ligados.add(idDoGrupo(vinculo));
  let listas = 0;
  const grupos: string[] = [];
  for (const id of ligados) {
    const grupo = gruposPorId.get(id);
    if (!grupo || !grupo.modifiers.some((opcao) => normalizeText(opcao.name).includes(termo))) continue;
    if (isFlavorGroup(grupo)) listas += 1;
    else if (!grupos.includes(grupo.name)) grupos.push(grupo.name);
  }
  return listas || grupos.length ? { listas, grupos } : null;
}

/* ---------- as ordens ---------- */

const RANK_DO_NIVEL: Readonly<Record<NivelDePendencia, number>> = { naoVende: 0, confira: 1, completar: 2, organizacao: 3 };

function rankDoQueFalta(fato: FatoDoProduto): number {
  let melhor = 3;
  for (const pendencia of fato.pendencias) melhor = Math.min(melhor, RANK_DO_NIVEL[pendencia.nivel]);
  return melhor;
}

/* Sem margem vai para o fim nas duas ordens de margem (como a tela de antes). */
function porMargem(a: number | null, b: number | null, sentido: 1 | -1): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * sentido;
}

/**
 * As oito ordens de "Filtrar e ordenar". Dentro de cada folha (a lista mora em
 * folhas por categoria): "Como na loja" e a ordem da vitrine (sortOrder e o
 * nome por code unit, como o banco); as outras desempatam por ela.
 */
export function compararPelaOrdem(ordem: CasaOrdem, idioma: string): (a: FatoDoProduto, b: FatoDoProduto) => number {
  const loja = (a: FatoDoProduto, b: FatoDoProduto) => compareShowcase(a.produto, b.produto);
  switch (ordem) {
    case "falta":
      return (a, b) => rankDoQueFalta(a) - rankDoQueFalta(b) || loja(a, b);
    case "nome":
      return (a, b) => a.produto.name.localeCompare(b.produto.name, idioma, { sensitivity: "base", numeric: true }) || loja(a, b);
    case "maior-preco":
      return (a, b) => b.preco - a.preco || loja(a, b);
    case "menor-preco":
      return (a, b) => a.preco - b.preco || loja(a, b);
    case "maior-margem":
      return (a, b) => porMargem(a.margem, b.margem, -1) || loja(a, b);
    case "menor-margem":
      return (a, b) => porMargem(a.margem, b.margem, 1) || loja(a, b);
    case "novos":
      return (a, b) => b.criadoEm - a.criadoEm || loja(a, b);
    default:
      return loja;
  }
}

/* ---------- as folhas ---------- */

export type FolhaDaLista = {
  /** Id da categoria (ou `SEM_CATEGORIA`) ou da praca (ou `SEM_PRACA`). */
  id: string;
  tipo: "categoria" | "praca";
  categoria: Category | null;
  praca: KitchenStation | null;
  /** Os produtos que passaram nos filtros, na ordem pedida. */
  fatos: FatoDoProduto[];
  /** Os produtos da folha no cardapio, sem filtro nem busca (o "12" da cabeca, o "Selecionar os 12"). */
  total: number;
};

/** A praca do produto: a propria, ou a padrao para onde ele vai (null: sem praca nenhuma). */
export function pracaDoProduto(produto: Product): string | null {
  return produto.kitchenStationId ?? produto.fallbackStation?.id ?? null;
}

/**
 * As folhas da lista. Por categoria (a ordem das categorias e a da loja,
 * `sortOrder` e o nome): sem filtro nem busca, a categoria vazia tambem
 * aparece (e nela que se cria o primeiro produto); "Sem categoria" vai no
 * fim, so quando existe. Por praca: as pracas na ordem delas e, no fim, "Sem
 * praca propria" (so quando existe).
 */
export function folhasDaLista(entrada: {
  /** Os fatos que passaram nos filtros e na busca. */
  visiveis: readonly FatoDoProduto[];
  /** Todos os fatos da lente (para o total de cada folha). */
  todos: readonly FatoDoProduto[];
  categorias: readonly Category[];
  pracas: readonly KitchenStation[];
  agrupar: "praca" | null;
  /** Ha filtro, pilula ou busca: folha vazia nao aparece. */
  filtrando: boolean;
  comparar: (a: FatoDoProduto, b: FatoDoProduto) => number;
}): FolhaDaLista[] {
  const { visiveis, todos, filtrando, comparar } = entrada;
  const ordenar = (lista: FatoDoProduto[]) => lista.sort(comparar);
  if (entrada.agrupar === "praca") {
    const pracas = [...entrada.pracas].sort((a, b) => a.sortOrder - b.sortOrder || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const conhecidas = new Set(pracas.map((praca) => praca.id));
    const chave = (fato: FatoDoProduto) => {
      const propria = fato.produto.kitchenStationId;
      return propria && conhecidas.has(propria) ? propria : SEM_PRACA;
    };
    const folhas: FolhaDaLista[] = pracas.map((praca) => ({
      id: praca.id,
      tipo: "praca",
      categoria: null,
      praca,
      fatos: ordenar(visiveis.filter((fato) => chave(fato) === praca.id)),
      total: todos.filter((fato) => fato.noCardapio && chave(fato) === praca.id).length,
    }));
    folhas.push({
      id: SEM_PRACA,
      tipo: "praca",
      categoria: null,
      praca: null,
      fatos: ordenar(visiveis.filter((fato) => chave(fato) === SEM_PRACA)),
      total: todos.filter((fato) => fato.noCardapio && chave(fato) === SEM_PRACA).length,
    });
    return folhas.filter((folha) => folha.fatos.length || (!filtrando && folha.praca !== null));
  }
  const categorias = sortCategories(entrada.categorias);
  const conhecidas = new Set(categorias.map((categoria) => categoria.id));
  const chave = (fato: FatoDoProduto) => {
    const id = fato.produto.categoryId;
    return id && conhecidas.has(id) ? id : SEM_CATEGORIA;
  };
  const folhas: FolhaDaLista[] = categorias.map((categoria) => ({
    id: categoria.id,
    tipo: "categoria",
    categoria,
    praca: null,
    fatos: ordenar(visiveis.filter((fato) => chave(fato) === categoria.id)),
    total: todos.filter((fato) => fato.noCardapio && chave(fato) === categoria.id).length,
  }));
  folhas.push({
    id: SEM_CATEGORIA,
    tipo: "categoria",
    categoria: null,
    praca: null,
    fatos: ordenar(visiveis.filter((fato) => chave(fato) === SEM_CATEGORIA)),
    total: todos.filter((fato) => fato.noCardapio && chave(fato) === SEM_CATEGORIA).length,
  });
  return folhas.filter((folha) => folha.fatos.length || (!filtrando && folha.categoria !== null));
}

/* ---------- a posicao que o cliente ve ---------- */

/**
 * A posicao de cada categoria na loja ("01"), a da vitrine montada com as
 * regras do servidor da loja (`montarVitrine`: so as ativas da loja com
 * produto, destaque primeiro). `lojas` sao as lojas a olhar, na ordem (a
 * principal e `null`); a categoria fica com a posicao da primeira loja em que
 * aparece. "Sem categoria" (a secao "Outros" da loja principal) leva a chave
 * `SEM_CATEGORIA`. Categoria fora da loja (desligada, vazia, de outra marca)
 * nao tem posicao.
 */
export function posicoesNaLoja(entrada: {
  produtos: readonly Product[];
  categorias: readonly Category[];
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  pracas: readonly KitchenStation[];
  lojas: readonly (string | null)[];
}): Map<string, number> {
  const saida = new Map<string, number>();
  for (const marca of entrada.lojas) {
    const vitrine = montarVitrine({
      produtos: entrada.produtos,
      categorias: entrada.categorias,
      gruposPorId: entrada.gruposPorId,
      pracas: entrada.pracas,
      marca,
      nomes: { outros: "", unica: "" },
      agora: 0,
    });
    vitrine.categorias.forEach((categoria, indice) => {
      const id = categoria.id === SEM_CATEGORIA_NA_LOJA ? SEM_CATEGORIA : categoria.id;
      if (!saida.has(id)) saida.set(id, indice + 1);
    });
  }
  return saida;
}

/** "01", "02"... (a posicao em dois digitos, como a numeracao editorial). */
export function posicaoEscrita(posicao: number): string {
  return String(posicao).padStart(2, "0");
}

/* ---------- o lote ---------- */

export type ImpactoDoLote = {
  quantos: number;
  /** Os nomes das pracas para onde os marcados vao, na ordem das pracas. */
  pracas: readonly string[];
  /** Quantos continuam sem vender depois de qualquer acao de venda. */
  travados: number;
  /** O motivo comum dos travados (o primeiro de cada um), quando e um so. */
  motivo: Pendencia | null;
};

/** O impacto antes do gesto (conceito 4.2): "8 produtos - Cozinha e Bar - 1 continua sem vender: ...". */
export function impactoDoLote(marcados: readonly FatoDoProduto[], pracas: readonly KitchenStation[]): ImpactoDoLote {
  const ordem = [...pracas].sort((a, b) => a.sortOrder - b.sortOrder);
  const usadas = new Set(marcados.map((fato) => pracaDoProduto(fato.produto)).filter((id): id is string => id !== null));
  const travados = marcados.filter((fato) => fato.venda === "naoVende");
  const motivos = travados.map((fato) => fato.pendencias.find((pendencia) => pendencia.nivel === "naoVende") ?? null);
  const primeiro = motivos[0] ?? null;
  const comum = primeiro && motivos.every((motivo) => motivo?.id === primeiro.id) ? primeiro : null;
  return {
    quantos: marcados.length,
    pracas: ordem.filter((praca) => usadas.has(praca.id)).map((praca) => praca.name),
    travados: travados.length,
    motivo: comum,
  };
}

/** Os criados no mesmo dia de `agora` (a chegada da importacao: "Selecionar os 37 criados hoje"). */
export function criadosNoDia(fatos: readonly FatoDoProduto[], agora: Date): FatoDoProduto[] {
  const inicio = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate()).getTime();
  const fim = inicio + 24 * 60 * 60 * 1000;
  return fatos.filter((fato) => fato.criadoEm >= inicio && fato.criadoEm < fim);
}

/** O dado da busca: o termo dobrado (sem acento, minusculas, espaco unico). */
export function termoDaBusca(texto: string): string {
  return normalizeText(texto);
}

/* ---------- a pizza e as lojas da categoria ---------- */

/**
 * A lista de sabores do produto montado: a que da o preco (`priceGroupOf`, a
 * de metades primeiro) ou, sem ela, a primeira lista de sabores ligada. O "a
 * partir de" da linha e o "Criar como sabor" abrem Sabores nela.
 */
export function listaDeSaboresDoProduto(produto: Product, gruposPorId: ReadonlyMap<string, ModifierGroup>): string | null {
  const doPreco = priceGroupOf(produto, gruposPorId);
  if (doPreco) return doPreco.id;
  const vinculos = [...(produto.modifierGroups ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  for (const vinculo of vinculos) {
    const grupo = gruposPorId.get(idDoGrupo(vinculo));
    if (grupo && isFlavorGroup(grupo)) return grupo.id;
  }
  return null;
}

/** A categoria tem pizza montada (meio a meio ou preco que vem dos sabores): pizza nova costuma ser sabor. */
export function listaDaPizzaNaCategoria(
  categoriaId: string | null,
  produtos: readonly Product[],
  gruposPorId: ReadonlyMap<string, ModifierGroup>,
): string | null {
  if (!categoriaId) return null;
  for (const produto of produtos) {
    if (produto.categoryId !== categoriaId || !produto.isActive) continue;
    const lista = listaDeSaboresDoProduto(produto, gruposPorId);
    if (lista && (produto.builderKind === "HALF_AND_HALF" || priceGroupOf(produto, gruposPorId))) return lista;
  }
  return null;
}

type LojaDaLente = { id: string; name: string; ownMenuAt?: string | null };

/**
 * "Copia da Caserita" (o G1 de antes): a categoria tirada da loja principal e
 * ligada a uma marca com cardapio proprio e a copia dessa marca. So em "Todas
 * as marcas" (dentro de uma marca, a lente ja diz qual).
 */
export function lojaDonaDaCategoria(categoria: Pick<Category, "mainStoreHidden" | "brands">, lojas: readonly LojaDaLente[]): string | null {
  if (!categoria.mainStoreHidden) return null;
  const dona = lojas.find((loja) => loja.ownMenuAt && (categoria.brands ?? []).some((ligacao) => ligacao.brandId === loja.id));
  return dona?.name ?? null;
}

/** "Sem marca": com marcas na conta, a categoria que nao esta em nenhuma (so vende na loja principal). */
export function categoriaSemMarca(categoria: Pick<Category, "brands">, temMarcas: boolean): boolean {
  return temMarcas && !(categoria.brands ?? []).length;
}
