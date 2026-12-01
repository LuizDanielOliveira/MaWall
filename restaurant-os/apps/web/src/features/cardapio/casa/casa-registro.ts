import type { ComponentType } from "react";
import { ChefHat, Home, ListPlus, Pizza, Plug, Rows3, UtensilsCrossed, type LucideIcon } from "lucide-react";
import type { Product } from "../../../lib/api";
import { retryableLazyComponent } from "../../../lib/retryable-lazy";
import type { CasaAreaId, CasaBlocoId, CasaObjeto, CasaPaginaId } from "./casa-contexto";
import type { CasaTom } from "./casa-pecas";

/*
 * O REGISTRO DA CASA (plano 2.4): os 7 destinos do trilho, as 4 paginas
 * longas e os 5 blocos do produto, cada um num pedaco que so baixa quando a
 * pessoa chega nele (`retryableLazyComponent`, que sabe tentar de novo). O
 * registro e escrito uma vez; os pacotes so trocam o conteudo dos arquivos
 * apontados (o nome e o `default` de cada um ficam). O valor de cada bloco na
 * lista "Partes deste produto" mora em casa-valores.ts: so a pagina do produto
 * o le, e ele baixa com ela (fora da abertura da casa).
 * Os rotulos e perguntas sao CHAVES de traducao, escritas por extenso.
 * Comentario sem acento (catraca de i18n).
 */

export type CasaAreaDef = {
  id: CasaAreaId;
  bloco: "inicio" | "vende" | "sai";
  icone: LucideIcon;
  /** Trocado por "muted" se cair a menos de 20 graus da cor da lente (trilho, P1). */
  tom: CasaTom;
  /** Chave `cardapio.casa.<area>.rotulo`. */
  rotulo: string;
  /** Chave `cardapio.casa.<area>.pergunta`. */
  pergunta: string;
  /** O objeto padrao da coluna. */
  objeto: CasaObjeto;
  /** A coluna nasce recolhida com conteiner ate 1239. */
  recolheNaMedia: boolean;
  /** O que a tecla "/" foca: a busca do destino ou "Buscar no cardapio". */
  barra: "area" | "trilho";
  Palco: ComponentType;
  /** A camada 2 do celular (janela ate 767). */
  Celular: ComponentType;
};

export type CasaPaginaDef = { id: CasaPaginaId; area: CasaAreaId; Pagina: ComponentType };

export type CasaBlocoDef = {
  id: CasaBlocoId;
  /** Chave `cardapio.casa.produto.bloco.<id>.olho`. */
  olho: string;
  /** Chave `cardapio.casa.produto.bloco.<id>.pergunta`. */
  pergunta: string;
  objeto: CasaObjeto;
  Bloco: ComponentType<{ produto: Product }>;
};

/* Os carregadores ficam a parte: o registro monta o componente com eles e a
   pre-carga (pouso do mouse em "Editar") chama o mesmo import. */
const carregarPaginaDoProduto = () => import("./areas/produto/PaginaDoProduto");
const carregarPaginaOrdem = () => import("./areas/categorias/PaginaOrdemDosProdutos");
const carregarPaginaConexao = () => import("./areas/canais/PaginaDaConexao");
const carregarPaginaTrazer = () => import("./areas/trazer/PaginaTrazerCardapio");
const carregarBlocoNome = () => import("./areas/produto/BlocoNomeEPreco");
const carregarBlocoComplementos = () => import("./areas/complementos/BlocoComplementosDoProduto");
const carregarBlocoPreparo = () => import("./areas/produto/BlocoPreparo");
const carregarBlocoCanais = () => import("./areas/canais/BlocoCanaisDoProduto");
const carregarBlocoCusto = () => import("./areas/custo/BlocoCustoENota");

const INICIO: CasaAreaDef = {
  id: "inicio",
  bloco: "inicio",
  icone: Home,
  tom: "brand",
  rotulo: "cardapio.casa.inicio.rotulo",
  pergunta: "cardapio.casa.inicio.pergunta",
  objeto: "loja",
  recolheNaMedia: false,
  barra: "area",
  Palco: retryableLazyComponent(() => import("./areas/inicio/PalcoInicio")),
  Celular: retryableLazyComponent(() => import("./areas/inicio/CelularInicio")),
};

const PRODUTOS: CasaAreaDef = {
  id: "produtos",
  bloco: "vende",
  icone: UtensilsCrossed,
  tom: "cat3",
  rotulo: "cardapio.casa.produtos.rotulo",
  pergunta: "cardapio.casa.produtos.pergunta",
  objeto: "loja",
  recolheNaMedia: true,
  barra: "area",
  Palco: retryableLazyComponent(() => import("./areas/produtos/PalcoProdutos")),
  Celular: retryableLazyComponent(() => import("./areas/produtos/CelularProdutos")),
};

const SABORES: CasaAreaDef = {
  id: "sabores",
  bloco: "vende",
  icone: Pizza,
  tom: "cat4",
  rotulo: "cardapio.casa.sabores.rotulo",
  pergunta: "cardapio.casa.sabores.pergunta",
  objeto: "loja",
  recolheNaMedia: true,
  barra: "area",
  Palco: retryableLazyComponent(() => import("./areas/sabores/PalcoSabores")),
  Celular: retryableLazyComponent(() => import("./areas/sabores/CelularSabores")),
};

const COMPLEMENTOS: CasaAreaDef = {
  id: "complementos",
  bloco: "vende",
  icone: ListPlus,
  tom: "cat5",
  rotulo: "cardapio.casa.complementos.rotulo",
  pergunta: "cardapio.casa.complementos.pergunta",
  objeto: "loja",
  recolheNaMedia: false,
  barra: "area",
  Palco: retryableLazyComponent(() => import("./areas/complementos/PalcoComplementos")),
  Celular: retryableLazyComponent(() => import("./areas/complementos/CelularComplementos")),
};

const CATEGORIAS: CasaAreaDef = {
  id: "categorias",
  bloco: "vende",
  icone: Rows3,
  tom: "cat6",
  rotulo: "cardapio.casa.categorias.rotulo",
  pergunta: "cardapio.casa.categorias.pergunta",
  objeto: "loja",
  recolheNaMedia: true,
  barra: "trilho",
  Palco: retryableLazyComponent(() => import("./areas/categorias/PalcoCategorias")),
  Celular: retryableLazyComponent(() => import("./areas/categorias/CelularCategorias")),
};

const PRODUCAO: CasaAreaDef = {
  id: "producao",
  bloco: "sai",
  icone: ChefHat,
  tom: "cat2",
  rotulo: "cardapio.casa.producao.rotulo",
  pergunta: "cardapio.casa.producao.pergunta",
  objeto: "cozinha",
  recolheNaMedia: true,
  barra: "trilho",
  Palco: retryableLazyComponent(() => import("./areas/producao/PalcoProducao")),
  Celular: retryableLazyComponent(() => import("./areas/producao/CelularProducao")),
};

const CANAIS: CasaAreaDef = {
  id: "canais",
  bloco: "sai",
  icone: Plug,
  tom: "muted",
  rotulo: "cardapio.casa.canais.rotulo",
  pergunta: "cardapio.casa.canais.pergunta",
  objeto: "canal",
  recolheNaMedia: false,
  barra: "trilho",
  Palco: retryableLazyComponent(() => import("./areas/canais/PalcoCanais")),
  Celular: retryableLazyComponent(() => import("./areas/canais/CelularCanais")),
};

/** Os destinos na ordem do trilho. */
export const AREAS: readonly CasaAreaDef[] = [INICIO, PRODUTOS, SABORES, COMPLEMENTOS, CATEGORIAS, PRODUCAO, CANAIS];

const AREA_POR_ID: Readonly<Record<CasaAreaId, CasaAreaDef>> = {
  inicio: INICIO,
  produtos: PRODUTOS,
  sabores: SABORES,
  complementos: COMPLEMENTOS,
  categorias: CATEGORIAS,
  producao: PRODUCAO,
  canais: CANAIS,
};

export function areaDe(id: CasaAreaId): CasaAreaDef {
  return AREA_POR_ID[id];
}

const PAGINA_DO_PRODUTO: CasaPaginaDef = {
  id: "produto",
  /* A pagina do produto abre de qualquer destino; esta e a origem padrao. */
  area: "produtos",
  Pagina: retryableLazyComponent(carregarPaginaDoProduto),
};
const PAGINA_ORDEM: CasaPaginaDef = { id: "ordem", area: "categorias", Pagina: retryableLazyComponent(carregarPaginaOrdem) };
const PAGINA_CONEXAO: CasaPaginaDef = { id: "conexao", area: "canais", Pagina: retryableLazyComponent(carregarPaginaConexao) };
const PAGINA_TRAZER: CasaPaginaDef = { id: "trazer", area: "produtos", Pagina: retryableLazyComponent(carregarPaginaTrazer) };

export const PAGINAS: readonly CasaPaginaDef[] = [PAGINA_DO_PRODUTO, PAGINA_ORDEM, PAGINA_CONEXAO, PAGINA_TRAZER];

const PAGINA_POR_ID: Readonly<Record<CasaPaginaId, CasaPaginaDef>> = {
  produto: PAGINA_DO_PRODUTO,
  ordem: PAGINA_ORDEM,
  conexao: PAGINA_CONEXAO,
  trazer: PAGINA_TRAZER,
};

export function paginaDe(id: CasaPaginaId): CasaPaginaDef {
  return PAGINA_POR_ID[id];
}

const BLOCO_NOME: CasaBlocoDef = {
  id: "nome",
  olho: "cardapio.casa.produto.bloco.nome.olho",
  pergunta: "cardapio.casa.produto.bloco.nome.pergunta",
  objeto: "loja",
  Bloco: retryableLazyComponent(carregarBlocoNome),
};

const BLOCO_COMPLEMENTOS: CasaBlocoDef = {
  id: "complementos",
  olho: "cardapio.casa.produto.bloco.complementos.olho",
  pergunta: "cardapio.casa.produto.bloco.complementos.pergunta",
  objeto: "loja",
  Bloco: retryableLazyComponent(carregarBlocoComplementos),
};

const BLOCO_PREPARO: CasaBlocoDef = {
  id: "preparo",
  olho: "cardapio.casa.produto.bloco.preparo.olho",
  pergunta: "cardapio.casa.produto.bloco.preparo.pergunta",
  objeto: "cozinha",
  Bloco: retryableLazyComponent(carregarBlocoPreparo),
};

const BLOCO_CANAIS: CasaBlocoDef = {
  id: "canais",
  olho: "cardapio.casa.produto.bloco.canais.olho",
  pergunta: "cardapio.casa.produto.bloco.canais.pergunta",
  objeto: "canal",
  Bloco: retryableLazyComponent(carregarBlocoCanais),
};

const BLOCO_CUSTO: CasaBlocoDef = {
  id: "custo",
  olho: "cardapio.casa.produto.bloco.custo.olho",
  pergunta: "cardapio.casa.produto.bloco.custo.pergunta",
  /* A Loja, com a linha "nao aparece para o cliente" (coluna, P2). */
  objeto: "loja",
  Bloco: retryableLazyComponent(carregarBlocoCusto),
};

/** Os blocos do produto, na ordem da pagina. */
export const BLOCOS_DO_PRODUTO: readonly CasaBlocoDef[] = [BLOCO_NOME, BLOCO_COMPLEMENTOS, BLOCO_PREPARO, BLOCO_CANAIS, BLOCO_CUSTO];

const BLOCO_POR_ID: Readonly<Record<CasaBlocoId, CasaBlocoDef>> = {
  nome: BLOCO_NOME,
  complementos: BLOCO_COMPLEMENTOS,
  preparo: BLOCO_PREPARO,
  canais: BLOCO_CANAIS,
  custo: BLOCO_CUSTO,
};

export function blocoDe(id: CasaBlocoId): CasaBlocoDef {
  return BLOCO_POR_ID[id];
}

/** A pre-carga de cada pagina e bloco: o mesmo import do registro, sem montar nada. */
export const PRE_CARGA: Readonly<Record<CasaPaginaId | CasaBlocoId, () => Promise<unknown>>> = {
  produto: carregarPaginaDoProduto,
  ordem: carregarPaginaOrdem,
  conexao: carregarPaginaConexao,
  trazer: carregarPaginaTrazer,
  nome: carregarBlocoNome,
  complementos: carregarBlocoComplementos,
  preparo: carregarBlocoPreparo,
  canais: carregarBlocoCanais,
  custo: carregarBlocoCusto,
};
