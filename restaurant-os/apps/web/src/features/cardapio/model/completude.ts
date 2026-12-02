import type { Category, KitchenStation, ModifierGroup, Product } from "../../../lib/api";
import { MAIN_STORE_ID } from "../../../lib/brand-lens";
import { productInBrand, storeOfSaved } from "../../../lib/brand-lens-scope";
import {
  effectiveCostOf,
  indexModifierGroups,
  resolveProductState,
  type ProductState,
} from "../../../lib/menu-product-state";
import { buildFlavorMatrix, isFlavorGroup } from "../../../components/menu/flavor-matrix";
import type { CasaAreaId, CasaLugar } from "../casa/casa-contexto";
import type { ConexaoDaCasa } from "../casa/casa-dados";
import type { ProductView } from "../hooks/use-cardapio-data";
import { contadoresDe } from "./contadores";
import { scopeProducts } from "./lojas";
import { fromPriceOf } from "./venda";

/*
 * O QUE FALTA PARA O PRODUTO ESTAR COMPLETO: preco (ou o preco que vem do
 * sabor), descricao e foto. A ordem e a da frase "Falta preco e foto".
 * Comentario sem acento (catraca de i18n).
 */

export type Missing = "price" | "description" | "photo";

export function missingOf(
  product: Pick<Product, "priceCents" | "description" | "imageUrl">,
  fromPrice: number | null,
): Missing[] {
  const missing: Missing[] = [];
  if (!(product.priceCents > 0) && !(fromPrice !== null && fromPrice > 0)) missing.push("price");
  if (!product.description?.trim()) missing.push("description");
  if (!product.imageUrl?.trim()) missing.push("photo");
  return missing;
}

/*
 * A PRONTIDAO DO CARDAPIO (conceito 4.1, "Uma conta so"): o anel e a fracao
 * "58/61" do Inicio, os contadores do trilho, as pilulas de Produtos, a 2a
 * linha de cada produto e as linhas de "O que falta" saem desta conta, e de
 * nenhuma outra.
 *
 * - Nao vende: os bloqueios de `lib/menu-product-state.js` (categoria
 *   desligada, filial sem praca ligada, praca desligada, grupo obrigatorio
 *   sem opcao), "sem preco" (produto que nao e montado) e "sem categoria
 *   dentro de uma marca".
 * - Vende, mas confira: as 3 atencoes (sem praca propria, grupo que pede mais
 *   do que tem, sem tempo de preparo) e o nome que trava a publicacao no
 *   iFood (so com conexao que publica para a loja do produto).
 * - Falta completar: sem foto, sem descricao e sabor com preco 0 numa lista
 *   que da o preco da pizza. "Sem custo" sobe para ca quando a filial usa
 *   custo; "sem ficha tecnica" so existe quando a filial tem insumos.
 * - Organizacao (so filtro, nunca linha de "O que falta"): sem codigo, sem
 *   custo e, fora das marcas, sem categoria.
 * - Pronto na loja = vende + foto + descricao. Pausado nao tira do pronto:
 *   pausa e decisao de quem opera. Bloqueio vence pausa: o pausado bloqueado
 *   conta como "nao vende" (a mesma regra do estado de venda).
 * - O 5o bloqueio, fora do cardapio (`isActive` falso), e decisao e nao
 *   pendencia: o produto fica fora da conta, como no "Tudo 61" da pagina de
 *   hoje (`summaryOf`), e a linha dele diz "Fora do cardapio" e "Por de volta".
 * Com mais de um motivo vale o primeiro, na ordem de `menu-product-state.js`
 * (a ordem de REGRAS abaixo). O estado de venda nunca e recalculado de outro
 * jeito: vem das vistas de `useCardapioData` ou, para quem nao tem vista, da
 * mesma `resolveProductState`.
 */

export type NivelDePendencia = "naoVende" | "confira" | "completar" | "organizacao";

export type Pendencia = {
  /*
   * Estavel: "p:<id>:sem-preco", "c:<id>:desligada", "e:<id>:desligada",
   * "e:*:nenhuma", "g:<id>:sem-opcao", "g:<id>:pede-mais",
   * "s:<grupo>:<opcao>:sem-preco", "p:<id>:nome-ifood"... (os que juntam a
   * filial inteira usam "*": "p:*:sem-custo").
   */
  id: string;
  nivel: NivelDePendencia;
  /** Id da regra de `lib/menu-product-state.js` ou da regra nova (REGRAS). */
  regra: string;
  alvo: { tipo: "produto" | "categoria" | "praca" | "grupo" | "sabor" | "filial"; id: string; grupo?: string };
  /** Os produtos afetados ("4 produtos", "14 produtos travam"). */
  produtos: readonly string[];
  conserto:
    | { tipo: "campo"; campo: string }
    | { tipo: "ligar"; entidade: "categoria" | "praca"; id: string }
    | { tipo: "ir"; destino: Partial<CasaLugar>; foco?: string };
  /**
   * A frase da linha em "O que falta" (`cardapio.casa.completude.texto.*`).
   * Quem tem alvo leva o nome dele em `params.nome` (o titulo da linha); a
   * que junta varios produtos tem o titulo em `tituloDaPendencia`.
   */
  texto: { key: string; params?: Record<string, string | number> };
};

export type Prontidao = {
  /** "58 de 61": vende + foto + descricao, sobre os produtos no cardapio da lente. */
  pronto: number;
  total: number;
  /** Nivel, regra e a ordem em que apareceram. */
  pendencias: readonly Pendencia[];
  /** Os motivos de cada produto da conta, na ordem de REGRAS (o primeiro e o que a linha diz). */
  porProduto: ReadonlyMap<string, readonly Pendencia[]>;
  contadores: Readonly<Record<CasaAreaId, { n: number; tom: "warn" } | { fracao: [number, number] } | null>>;
  /** Algum produto da filial com custo ou ficha tecnica. */
  usaCusto: boolean;
  /** A filial tem insumos (GET /ingredients?limit=1 com inventory.view). */
  temInsumos: boolean;
};

/**
 * A lente da conta. `marca` e o `activeBrandId` da lente global: `null` =
 * Todas as marcas; `MAIN_STORE_ID` = a loja principal; outro id = a marca.
 * `nome` e o nome da loja da lente, para "Nao vende na Dom Vitorio: sem categoria".
 */
export type LenteDaProntidao = { marca: string | null; nome: string };

export type EntradaDaProntidao = {
  /** TODOS os produtos da filial (`data.allProducts`): a conta recorta pela lente e acha os sem categoria da marca. */
  produtos: readonly Product[];
  categorias: readonly Category[];
  pracas: readonly KitchenStation[];
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  /** As vistas de `useCardapioData` (estado de venda e faltas); quem nao tem vista e resolvido aqui. */
  views?: ReadonlyMap<string, ProductView>;
  lente: LenteDaProntidao;
  conexoes: readonly ConexaoDaCasa[];
  temInsumos: boolean;
  /**
   * O contador de Canais: as conexoes com erro mais as alteracoes que foram ao
   * iFood e ficaram sem confirmacao (a casa soma em `entradaDaProntidao`,
   * casa-dados.ts). Zero, null ou ausente: o contador de Canais fica vazio.
   */
  problemasNosCanais?: number | null;
};

export const NIVEIS: readonly NivelDePendencia[] = ["naoVende", "confira", "completar", "organizacao"];

/**
 * A ordem dos motivos: a de `menu-product-state.js` (bloqueios, atencoes,
 * organizacao), com as regras novas logo depois das irmas. O teste da casa
 * confere esta ordem contra a que `resolveProductState` devolve (bloqueios e
 * atencoes de um mesmo produto): mudar a ordem la reprova aqui.
 */
export const REGRAS = [
  "category-inactive",
  "no-station",
  "station-inactive",
  "group-empty",
  "no-price",
  "no-category",
  "station-default",
  "group-short",
  "no-prep-time",
  "ifood-name",
  "no-image",
  "no-description",
  "flavor-no-price",
  "no-cost",
  "no-recipe",
  "no-sku",
] as const;

export type RegraDaProntidao = (typeof REGRAS)[number];

/**
 * Teto do nome no iFood. O servidor confere o mesmo numero antes de publicar
 * (`services/api/src/integrations/catalog-publication.ts`, PARTNER_NAME_MAX_CHARS).
 */
export const NOME_MAX_IFOOD = 100;

/** O campo que o conserto acende ("campo" em `Pendencia.conserto`). */
export const CAMPO = {
  preco: "preco",
  foto: "foto",
  descricao: "descricao",
  categoria: "categoria",
  tempo: "tempo",
  nome: "nome",
} as const;

const TEXTO = {
  semPreco: "cardapio.casa.completude.texto.semPreco",
  categoriaDesligada: "cardapio.casa.completude.texto.categoriaDesligada",
  nenhumaPraca: "cardapio.casa.completude.texto.nenhumaPraca",
  pracaDesligada: "cardapio.casa.completude.texto.pracaDesligada",
  grupoSemOpcao: "cardapio.casa.completude.texto.grupoSemOpcao",
  semCategoriaNaMarca: "cardapio.casa.completude.texto.semCategoriaNaMarca",
  semPracaPropria: "cardapio.casa.completude.texto.semPracaPropria",
  pedeMais: "cardapio.casa.completude.texto.pedeMais",
  semTempo: "cardapio.casa.completude.texto.semTempo",
  nomeIfood: "cardapio.casa.completude.texto.nomeIfood",
  semFoto: "cardapio.casa.completude.texto.semFoto",
  semDescricao: "cardapio.casa.completude.texto.semDescricao",
  saborSemPreco: "cardapio.casa.completude.texto.saborSemPreco",
  semCusto: "cardapio.casa.completude.texto.semCusto",
  semFicha: "cardapio.casa.completude.texto.semFicha",
  semCodigo: "cardapio.casa.completude.texto.semCodigo",
  semCategoria: "cardapio.casa.completude.texto.semCategoria",
} as const;

type ChaveDoTexto = (typeof TEXTO)[keyof typeof TEXTO];

/** A frase curta da 2a linha de Produtos e da cabeca do produto aberto (conceito 4.2 e 4.3). */
const LINHA: Readonly<Record<ChaveDoTexto, string>> = {
  [TEXTO.semPreco]: "cardapio.casa.completude.linha.semPreco",
  [TEXTO.categoriaDesligada]: "cardapio.casa.completude.linha.categoriaDesligada",
  [TEXTO.nenhumaPraca]: "cardapio.casa.completude.linha.nenhumaPraca",
  [TEXTO.pracaDesligada]: "cardapio.casa.completude.linha.pracaDesligada",
  [TEXTO.grupoSemOpcao]: "cardapio.casa.completude.linha.grupoSemOpcao",
  [TEXTO.semCategoriaNaMarca]: "cardapio.casa.completude.linha.semCategoriaNaMarca",
  [TEXTO.semPracaPropria]: "cardapio.casa.completude.linha.semPracaPropria",
  [TEXTO.pedeMais]: "cardapio.casa.completude.linha.pedeMais",
  [TEXTO.semTempo]: "cardapio.casa.completude.linha.semTempo",
  [TEXTO.nomeIfood]: "cardapio.casa.completude.linha.nomeIfood",
  [TEXTO.semFoto]: "cardapio.casa.completude.linha.semFoto",
  [TEXTO.semDescricao]: "cardapio.casa.completude.linha.semDescricao",
  [TEXTO.saborSemPreco]: "cardapio.casa.completude.linha.saborSemPreco",
  [TEXTO.semCusto]: "cardapio.casa.completude.linha.semCusto",
  [TEXTO.semFicha]: "cardapio.casa.completude.linha.semFicha",
  [TEXTO.semCodigo]: "cardapio.casa.completude.linha.semCodigo",
  [TEXTO.semCategoria]: "cardapio.casa.completude.linha.semCategoria",
};

const MAIS_MOTIVOS = "cardapio.casa.completude.linha.maisMotivos";

/** O titulo da linha que junta varios produtos ("12 produtos sem praca propria"). */
const TITULO: Readonly<Partial<Record<ChaveDoTexto, string>>> = {
  [TEXTO.semPracaPropria]: "cardapio.casa.completude.titulo.semPracaPropria",
  [TEXTO.semCusto]: "cardapio.casa.completude.titulo.semCusto",
  [TEXTO.semFicha]: "cardapio.casa.completude.titulo.semFicha",
  [TEXTO.semCodigo]: "cardapio.casa.completude.titulo.semCodigo",
  [TEXTO.semCategoria]: "cardapio.casa.completude.titulo.semCategoria",
};

const ROTULO = {
  ligar: "cardapio.casa.completude.conserto.ligar",
  ligarNaLinha: "cardapio.casa.completude.conserto.ligarNaLinha",
  ligarPraca: "cardapio.casa.completude.conserto.ligarPraca",
  ligarPracaNaLinha: "cardapio.casa.completude.conserto.ligarPracaNaLinha",
  verEmProducao: "cardapio.casa.completude.conserto.verEmProducao",
  producao: "cardapio.casa.completude.conserto.producao",
  verGrupo: "cardapio.casa.completude.conserto.verGrupo",
  porNumaCategoria: "cardapio.casa.completude.conserto.porNumaCategoria",
  porFoto: "cardapio.casa.completude.conserto.porFoto",
  escrever: "cardapio.casa.completude.conserto.escrever",
  encurtarEmTodoLugar: "cardapio.casa.completude.conserto.encurtarEmTodoLugar",
  verOs: "cardapio.casa.completude.conserto.verOs",
} as const;

type RotuloDoConserto = (typeof ROTULO)[keyof typeof ROTULO];

/*
 * O rotulo do conserto ao lado da frase: no Inicio ("O que falta") e na
 * linha de Produtos, que usa o "ir" com seta. `null` = o conserto e o proprio
 * campo no lugar (preco, tempo) ou nao aparece (organizacao). O nome do
 * iFood ainda nao tem nome por canal (conserto S2 do servidor): por isso
 * "Encurtar o nome em todo lugar", e nao "Encurtar".
 */
const CONSERTO: Readonly<
  Record<ChaveDoTexto, { inicio: RotuloDoConserto | null; linha: RotuloDoConserto | null; com: "nome" | "quantos" | null }>
> = {
  [TEXTO.semPreco]: { inicio: null, linha: null, com: null },
  [TEXTO.categoriaDesligada]: { inicio: ROTULO.ligar, linha: ROTULO.ligarNaLinha, com: null },
  [TEXTO.nenhumaPraca]: { inicio: ROTULO.verEmProducao, linha: ROTULO.producao, com: null },
  [TEXTO.pracaDesligada]: { inicio: ROTULO.ligarPraca, linha: ROTULO.ligarPracaNaLinha, com: "nome" },
  [TEXTO.grupoSemOpcao]: { inicio: ROTULO.verGrupo, linha: ROTULO.verGrupo, com: "nome" },
  [TEXTO.semCategoriaNaMarca]: { inicio: ROTULO.porNumaCategoria, linha: ROTULO.porNumaCategoria, com: null },
  [TEXTO.semPracaPropria]: { inicio: ROTULO.verEmProducao, linha: ROTULO.producao, com: null },
  [TEXTO.pedeMais]: { inicio: ROTULO.verGrupo, linha: ROTULO.verGrupo, com: "nome" },
  [TEXTO.semTempo]: { inicio: null, linha: null, com: null },
  [TEXTO.nomeIfood]: { inicio: ROTULO.encurtarEmTodoLugar, linha: ROTULO.encurtarEmTodoLugar, com: null },
  [TEXTO.semFoto]: { inicio: ROTULO.porFoto, linha: ROTULO.porFoto, com: null },
  [TEXTO.semDescricao]: { inicio: ROTULO.escrever, linha: ROTULO.escrever, com: null },
  [TEXTO.saborSemPreco]: { inicio: null, linha: null, com: null },
  [TEXTO.semCusto]: { inicio: ROTULO.verOs, linha: null, com: "quantos" },
  [TEXTO.semFicha]: { inicio: ROTULO.verOs, linha: null, com: "quantos" },
  [TEXTO.semCodigo]: { inicio: null, linha: null, com: null },
  [TEXTO.semCategoria]: { inicio: null, linha: null, com: null },
};

/** O micro-rotulo de cada nivel ("NAO VENDE", "VENDE, MAS CONFIRA"...; a caixa alta e da folha). */
export const ROTULO_DO_NIVEL: Readonly<Record<NivelDePendencia, string>> = {
  naoVende: "cardapio.casa.completude.nivel.naoVende",
  confira: "cardapio.casa.completude.nivel.confira",
  completar: "cardapio.casa.completude.nivel.completar",
  organizacao: "cardapio.casa.completude.nivel.organizacao",
};

export const PRONTIDAO_VAZIA: Prontidao = {
  pronto: 0,
  total: 0,
  pendencias: [],
  porProduto: new Map(),
  contadores: {
    inicio: null,
    produtos: null,
    sabores: null,
    complementos: null,
    categorias: null,
    producao: null,
    canais: null,
  },
  usaCusto: false,
  temInsumos: false,
};

type Texto = Pendencia["texto"];

/** Uma pendencia em obra: o texto so fecha no fim, quando se sabe quantos produtos ela pega. */
type Molde = Omit<Pendencia, "produtos" | "texto" | "regra"> & {
  regra: RegraDaProntidao;
  texto: (quantos: number) => Texto;
};

type Obra = { molde: Molde; produtos: string[]; vistos: Set<string>; ordem: number };

const NIVEL_RANK = new Map<string, number>(NIVEIS.map((nivel, indice): [string, number] => [nivel, indice]));
const REGRA_RANK = new Map<string, number>(REGRAS.map((regra, indice): [string, number] => [regra, indice]));

function compararMotivos(
  a: { nivel: string; regra: string; ordem?: number },
  b: { nivel: string; regra: string; ordem?: number },
): number {
  return (
    (NIVEL_RANK.get(a.nivel) ?? 99) - (NIVEL_RANK.get(b.nivel) ?? 99) ||
    (REGRA_RANK.get(a.regra) ?? 99) - (REGRA_RANK.get(b.regra) ?? 99) ||
    (a.ordem ?? 0) - (b.ordem ?? 0)
  );
}

function criarColetor() {
  const obras = new Map<string, Obra>();
  return {
    /** Junta o produto a pendencia `id` (criada pelo `molde` na primeira vez). */
    juntar(id: string, molde: () => Molde, produtoId?: string) {
      let obra = obras.get(id);
      if (!obra) {
        obra = { molde: molde(), produtos: [], vistos: new Set(), ordem: obras.size };
        obras.set(id, obra);
      }
      if (produtoId !== undefined && !obra.vistos.has(produtoId)) {
        obra.vistos.add(produtoId);
        obra.produtos.push(produtoId);
      }
    },
    fechar(): Pendencia[] {
      return [...obras.values()]
        .sort((a, b) =>
          compararMotivos(
            { nivel: a.molde.nivel, regra: a.molde.regra, ordem: a.ordem },
            { nivel: b.molde.nivel, regra: b.molde.regra, ordem: b.ordem },
          ),
        )
        .map(({ molde, produtos }) => {
          const { texto: frase, ...resto } = molde;
          return { ...resto, produtos, texto: frase(produtos.length) };
        });
    },
  };
}

function idDoGrupo(vinculo: { modifierGroupId?: string; modifierGroup?: { id: string } | null }): string {
  return vinculo.modifierGroup?.id ?? vinculo.modifierGroupId ?? "";
}

function obrigatorio(grupo: Pick<ModifierGroup, "isRequired" | "minSelected">): boolean {
  return grupo.isRequired || grupo.minSelected > 0;
}

/**
 * O produto montado tira o preco das escolhas: alem do grupo que da o preco
 * (`priceGroupOf`, que ja entra em `missingOf`), vale a lista de sabores
 * obrigatoria e ligada com algum sabor de preco. Um sabor sem preco numa
 * lista nao derruba a pizza para "nao vende": vira o "sem preco" do sabor.
 */
function temListaComPreco(produto: Product, gruposPorId: ReadonlyMap<string, ModifierGroup>): boolean {
  for (const vinculo of produto.modifierGroups ?? []) {
    const grupo = gruposPorId.get(idDoGrupo(vinculo));
    if (!grupo || !grupo.isActive || !isFlavorGroup(grupo) || !obrigatorio(grupo)) continue;
    if (grupo.modifiers.some((opcao) => opcao.priceCents > 0)) return true;
  }
  return false;
}

/**
 * O produto chega a alguma loja com conexao do iFood que publica? A loja da
 * conexao e GRAVADA (nula = a loja principal, nunca "Todas as marcas"): passa
 * por `storeOfSaved`, como o contrato da lente pede (`brand-lens-contract`).
 */
function publicaNoIfood(produto: Product, conexoes: readonly ConexaoDaCasa[]): boolean {
  return conexoes.some(
    (conexao) =>
      conexao.provedor === "ifood" && conexao.papel === "publica" && productInBrand(produto, storeOfSaved(conexao.loja)),
  );
}

type Vista = { estado: ProductState; falta: readonly Missing[] };

export function prontidao(entrada: EntradaDaProntidao): Prontidao {
  const { gruposPorId, lente } = entrada;
  const naMarca = lente.marca !== null && lente.marca !== MAIN_STORE_ID;

  /*
   * A conta e o cardapio da lente: os produtos no cardapio (ativos) que a
   * lente mostra e, dentro de uma marca, os sem categoria, que a marca perde
   * (o produto so entra numa marca pela categoria).
   */
  const universo = scopeProducts(entrada.produtos, lente.marca).filter((produto) => produto.isActive);
  if (naMarca) {
    const ja = new Set(universo.map((produto) => produto.id));
    for (const produto of entrada.produtos) {
      if (produto.isActive && !produto.categoryId && !ja.has(produto.id)) universo.push(produto);
    }
  }

  const indice = indexModifierGroups([...gruposPorId.values()]);
  const pracasPorId = new Map(entrada.pracas.map((praca) => [praca.id, praca]));
  const categoriasPorId = new Map(entrada.categorias.map((categoria) => [categoria.id, categoria]));
  const usaCusto = entrada.produtos.some((produto) => effectiveCostOf(produto) !== null || produto.costSource === "RECIPE");

  const vistaDe = (produto: Product): Vista => {
    const vista = entrada.views?.get(produto.id);
    if (vista?.state) return { estado: vista.state, falta: vista.missing };
    const praca = produto.kitchenStationId ? (pracasPorId.get(produto.kitchenStationId) ?? null) : null;
    return {
      estado: resolveProductState(produto, indice, praca),
      falta: missingOf(produto, fromPriceOf(produto, gruposPorId)),
    };
  };

  const nomeDoGrupo = (id: string, reserva: unknown) => gruposPorId.get(id)?.name ?? String(reserva ?? "");
  const coletor = criarColetor();
  const vistas = new Map<string, Vista>();

  for (const produto of universo) {
    const vista = vistaDe(produto);
    vistas.set(produto.id, vista);
    const nome = produto.name;
    const pid = produto.id;

    for (const motivo of vista.estado.issues) {
      if (motivo.id === "category-inactive") {
        const categoriaId = produto.category?.id ?? produto.categoryId ?? "";
        const nomeDaCategoria =
          categoriasPorId.get(categoriaId)?.name ?? produto.category?.name ?? String(motivo.params?.name ?? "");
        coletor.juntar(
          `c:${categoriaId}:desligada`,
          () => ({
            id: `c:${categoriaId}:desligada`,
            nivel: "naoVende",
            regra: "category-inactive",
            alvo: { tipo: "categoria", id: categoriaId },
            conserto: { tipo: "ligar", entidade: "categoria", id: categoriaId },
            texto: (quantos) => ({ key: TEXTO.categoriaDesligada, params: { count: quantos, nome: nomeDaCategoria } }),
          }),
          pid,
        );
      } else if (motivo.id === "no-station") {
        coletor.juntar(
          "e:*:nenhuma",
          () => ({
            id: "e:*:nenhuma",
            nivel: "naoVende",
            regra: "no-station",
            alvo: { tipo: "filial", id: "*" },
            conserto: { tipo: "ir", destino: { area: "producao" } },
            texto: () => ({ key: TEXTO.nenhumaPraca }),
          }),
          pid,
        );
      } else if (motivo.id === "station-inactive") {
        const pracaId = produto.kitchenStationId ?? "";
        const nomeDaPraca = pracasPorId.get(pracaId)?.name ?? String(motivo.params?.name ?? "");
        coletor.juntar(
          `e:${pracaId}:desligada`,
          () => ({
            id: `e:${pracaId}:desligada`,
            nivel: "naoVende",
            regra: "station-inactive",
            alvo: { tipo: "praca", id: pracaId },
            conserto: { tipo: "ligar", entidade: "praca", id: pracaId },
            texto: (quantos) => ({ key: TEXTO.pracaDesligada, params: { count: quantos, nome: nomeDaPraca } }),
          }),
          pid,
        );
      } else if (motivo.id.startsWith("group-empty:")) {
        const grupoId = motivo.id.slice("group-empty:".length);
        const nomeDoGrupoVazio = nomeDoGrupo(grupoId, motivo.params?.name);
        coletor.juntar(
          `g:${grupoId}:sem-opcao`,
          () => ({
            id: `g:${grupoId}:sem-opcao`,
            nivel: "naoVende",
            regra: "group-empty",
            alvo: { tipo: "grupo", id: grupoId },
            conserto: { tipo: "ir", destino: { area: "complementos", grupo: grupoId } },
            texto: (quantos) => ({ key: TEXTO.grupoSemOpcao, params: { count: quantos, nome: nomeDoGrupoVazio } }),
          }),
          pid,
        );
      } else if (motivo.id === "station-default") {
        const padraoId = produto.fallbackStation?.id ?? "";
        const nomeDaPadrao =
          pracasPorId.get(padraoId)?.name ?? produto.fallbackStation?.name ?? String(motivo.params?.name ?? "");
        coletor.juntar(
          `e:${padraoId}:sem-propria`,
          () => ({
            id: `e:${padraoId}:sem-propria`,
            nivel: "confira",
            regra: "station-default",
            alvo: { tipo: "praca", id: padraoId },
            conserto: { tipo: "ir", destino: { area: "producao" } },
            texto: (quantos) => ({ key: TEXTO.semPracaPropria, params: { count: quantos, praca: nomeDaPadrao } }),
          }),
          pid,
        );
      } else if (motivo.id.startsWith("group-short:")) {
        const grupoId = motivo.id.slice("group-short:".length);
        const nomeDoGrupoCurto = nomeDoGrupo(grupoId, motivo.params?.name);
        const minimo = Number(motivo.params?.min ?? 0);
        const disponiveis = Number(motivo.params?.available ?? 0);
        coletor.juntar(
          `g:${grupoId}:pede-mais`,
          () => ({
            id: `g:${grupoId}:pede-mais`,
            nivel: "confira",
            regra: "group-short",
            alvo: { tipo: "grupo", id: grupoId },
            conserto: { tipo: "ir", destino: { area: "complementos", grupo: grupoId } },
            texto: () => ({ key: TEXTO.pedeMais, params: { min: minimo, disponiveis, nome: nomeDoGrupoCurto } }),
          }),
          pid,
        );
      } else if (motivo.id === "no-prep-time") {
        coletor.juntar(
          `p:${pid}:sem-tempo`,
          () => ({
            id: `p:${pid}:sem-tempo`,
            nivel: "confira",
            regra: "no-prep-time",
            alvo: { tipo: "produto", id: pid },
            conserto: { tipo: "campo", campo: CAMPO.tempo },
            texto: () => ({ key: TEXTO.semTempo, params: { nome } }),
          }),
          pid,
        );
      } else if (motivo.id === "no-category") {
        if (naMarca) {
          coletor.juntar(
            `p:${pid}:sem-categoria`,
            () => ({
              id: `p:${pid}:sem-categoria`,
              nivel: "naoVende",
              regra: "no-category",
              alvo: { tipo: "produto", id: pid },
              conserto: { tipo: "campo", campo: CAMPO.categoria },
              texto: () => ({ key: TEXTO.semCategoriaNaMarca, params: { loja: lente.nome, nome } }),
            }),
            pid,
          );
        } else {
          coletor.juntar(
            "p:*:sem-categoria",
            () => ({
              id: "p:*:sem-categoria",
              nivel: "organizacao",
              regra: "no-category",
              alvo: { tipo: "filial", id: "*" },
              conserto: { tipo: "ir", destino: { area: "categorias" } },
              texto: (quantos) => ({ key: TEXTO.semCategoria, params: { count: quantos } }),
            }),
            pid,
          );
        }
      } else if (motivo.id === "no-cost") {
        coletor.juntar(
          "p:*:sem-custo",
          () => ({
            id: "p:*:sem-custo",
            nivel: usaCusto ? "completar" : "organizacao",
            regra: "no-cost",
            alvo: { tipo: "filial", id: "*" },
            conserto: { tipo: "ir", destino: { area: "produtos", filtro: "sem-custo" } },
            texto: () => ({ key: TEXTO.semCusto }),
          }),
          pid,
        );
      } else if (motivo.id === "no-sku") {
        coletor.juntar(
          "p:*:sem-codigo",
          () => ({
            id: "p:*:sem-codigo",
            nivel: "organizacao",
            regra: "no-sku",
            alvo: { tipo: "filial", id: "*" },
            conserto: { tipo: "ir", destino: { area: "produtos" } },
            texto: () => ({ key: TEXTO.semCodigo }),
          }),
          pid,
        );
      }
      // "inactive" nao chega aqui (fora do cardapio fica fora da conta) e
      // "no-image" vem de `missingOf` logo abaixo, a mesma falta da pagina de hoje.
    }

    if (vista.falta.includes("price") && !temListaComPreco(produto, gruposPorId)) {
      coletor.juntar(
        `p:${pid}:sem-preco`,
        () => ({
          id: `p:${pid}:sem-preco`,
          nivel: "naoVende",
          regra: "no-price",
          alvo: { tipo: "produto", id: pid },
          conserto: { tipo: "campo", campo: CAMPO.preco },
          texto: () => ({ key: TEXTO.semPreco, params: { nome } }),
        }),
        pid,
      );
    }

    if (produto.name.length > NOME_MAX_IFOOD && publicaNoIfood(produto, entrada.conexoes)) {
      const letras = produto.name.length;
      coletor.juntar(
        `p:${pid}:nome-ifood`,
        () => ({
          id: `p:${pid}:nome-ifood`,
          nivel: "confira",
          regra: "ifood-name",
          alvo: { tipo: "produto", id: pid },
          conserto: { tipo: "campo", campo: CAMPO.nome },
          texto: () => ({ key: TEXTO.nomeIfood, params: { letras, max: NOME_MAX_IFOOD, nome } }),
        }),
        pid,
      );
    }

    if (vista.falta.includes("photo")) {
      coletor.juntar(
        `p:${pid}:sem-foto`,
        () => ({
          id: `p:${pid}:sem-foto`,
          nivel: "completar",
          regra: "no-image",
          alvo: { tipo: "produto", id: pid },
          conserto: { tipo: "campo", campo: CAMPO.foto },
          texto: () => ({ key: TEXTO.semFoto, params: { nome } }),
        }),
        pid,
      );
    }

    if (vista.falta.includes("description")) {
      coletor.juntar(
        `p:${pid}:sem-descricao`,
        () => ({
          id: `p:${pid}:sem-descricao`,
          nivel: "completar",
          regra: "no-description",
          alvo: { tipo: "produto", id: pid },
          conserto: { tipo: "campo", campo: CAMPO.descricao },
          texto: () => ({ key: TEXTO.semDescricao, params: { nome } }),
        }),
        pid,
      );
    }

    // Servico (taxa, couvert) nao baixa estoque: nao pede ficha.
    if (entrada.temInsumos && produto.type !== "SERVICE" && produto.costSource !== "RECIPE") {
      coletor.juntar(
        "p:*:sem-ficha",
        () => ({
          id: "p:*:sem-ficha",
          nivel: "completar",
          regra: "no-recipe",
          alvo: { tipo: "filial", id: "*" },
          conserto: { tipo: "ir", destino: { area: "produtos", filtro: "sem-ficha" } },
          texto: (quantos) => ({ key: TEXTO.semFicha, params: { count: quantos } }),
        }),
        pid,
      );
    }
  }

  /*
   * SABOR SEM PRECO: so nas listas que dao o preco de alguma pizza da conta
   * (pizza de preco base zero ligada a lista). Na lista de um combo de preco
   * proprio, sabor a zero e "incluso no preco" (conceito 6.6), nao falta. As
   * celulas sao as da grade de Sabores (`buildFlavorMatrix`): a mesma opcao
   * que a grade mostra e a que se conserta.
   */
  const pizzasDaLista = new Map<string, string[]>();
  for (const produto of universo) {
    if (produto.priceCents > 0) continue;
    for (const vinculo of produto.modifierGroups ?? []) {
      const grupoId = idDoGrupo(vinculo);
      const grupo = gruposPorId.get(grupoId);
      if (!grupo || !grupo.isActive || !isFlavorGroup(grupo)) continue;
      const pizzas = pizzasDaLista.get(grupoId) ?? [];
      if (!pizzas.includes(produto.id)) pizzas.push(produto.id);
      pizzasDaLista.set(grupoId, pizzas);
    }
  }
  const listas = [...pizzasDaLista.keys()].flatMap((grupoId) => {
    const grupo = gruposPorId.get(grupoId);
    return grupo ? [grupo] : [];
  });
  for (const linha of buildFlavorMatrix(listas).rows) {
    for (const [grupoId, opcao] of Object.entries(linha.cells)) {
      if (opcao.priceCents > 0) continue;
      const lista = gruposPorId.get(grupoId)?.name ?? "";
      for (const pizza of pizzasDaLista.get(grupoId) ?? []) {
        coletor.juntar(
          `s:${grupoId}:${opcao.id}:sem-preco`,
          () => ({
            id: `s:${grupoId}:${opcao.id}:sem-preco`,
            nivel: "completar",
            regra: "flavor-no-price",
            alvo: { tipo: "sabor", id: opcao.id, grupo: grupoId },
            conserto: { tipo: "campo", campo: CAMPO.preco },
            texto: () => ({ key: TEXTO.saborSemPreco, params: { lista, nome: linha.name } }),
          }),
          pizza,
        );
      }
    }
  }

  const pendencias = coletor.fechar();

  // Ja em ordem (nivel, regra): cada produto recebe os motivos na ordem em que a linha os diz.
  const porProduto = new Map<string, Pendencia[]>(universo.map((produto): [string, Pendencia[]] => [produto.id, []]));
  for (const pendencia of pendencias) {
    for (const produtoId of pendencia.produtos) porProduto.get(produtoId)?.push(pendencia);
  }

  let pronto = 0;
  for (const produto of universo) {
    const vende = !(porProduto.get(produto.id) ?? []).some((pendencia) => pendencia.nivel === "naoVende");
    const falta = vistas.get(produto.id)?.falta ?? [];
    if (vende && !falta.includes("photo") && !falta.includes("description")) pronto += 1;
  }

  const base = { pronto, total: universo.length, pendencias };
  return {
    ...base,
    porProduto,
    contadores: contadoresDe(base, { canais: entrada.problemasNosCanais ?? null }),
    usaCusto,
    temInsumos: entrada.temInsumos,
  };
}

/** Os motivos que impedem o produto de vender, na ordem de `menu-product-state.js`. */
export function motivosQueImpedem(conta: Pick<Prontidao, "porProduto">, produtoId: string): readonly Pendencia[] {
  return (conta.porProduto.get(produtoId) ?? []).filter((pendencia) => pendencia.nivel === "naoVende");
}

/** "Com mais de um motivo, vale o primeiro": o que a linha e a cabeca do produto dizem. */
export function primeiroMotivo(conta: Pick<Prontidao, "porProduto">, produtoId: string): Pendencia | null {
  return motivosQueImpedem(conta, produtoId)[0] ?? null;
}

/** "e mais 2 motivos" (a cabeca do produto aberto), so quando ha mais de um. */
export function maisMotivos(
  conta: Pick<Prontidao, "porProduto">,
  produtoId: string,
): { key: string; params: { count: number } } | null {
  const outros = motivosQueImpedem(conta, produtoId).length - 1;
  return outros > 0 ? { key: MAIS_MOTIVOS, params: { count: outros } } : null;
}

function textoDe(pendencia: Pendencia): ChaveDoTexto | null {
  const chave = pendencia.texto.key;
  return Object.prototype.hasOwnProperty.call(LINHA, chave) ? (chave as ChaveDoTexto) : null;
}

function comoTexto(valor: string | number | undefined): string {
  return valor === undefined ? "" : String(valor);
}

/**
 * A frase curta da pendencia na 2a linha de Produtos ("Nao vende: a
 * categoria Bebidas esta desligada"; "Falta: descricao").
 */
export function linhaDaPendencia(pendencia: Pendencia): Texto | null {
  const chave = textoDe(pendencia);
  if (!chave) return null;
  const params = pendencia.texto.params ?? {};
  return {
    key: LINHA[chave],
    params: { nome: comoTexto(params.nome), loja: comoTexto(params.loja), praca: comoTexto(params.praca) },
  };
}

/** O titulo da linha que junta varios produtos ("23 produtos sem custo"); `null` quando o titulo e o nome do alvo. */
export function tituloDaPendencia(pendencia: Pendencia): { key: string; params: { count: number } } | null {
  const chave = textoDe(pendencia);
  const titulo = chave ? TITULO[chave] : undefined;
  return titulo ? { key: titulo, params: { count: pendencia.produtos.length } } : null;
}

/** O rotulo do conserto ("Ligar", "Ver Bordas >", "Ver os 23 >"); `null` quando o conserto e o campo no lugar. */
export function rotuloDoConserto(pendencia: Pendencia, onde: "inicio" | "linha"): Texto | null {
  const chave = textoDe(pendencia);
  if (!chave) return null;
  const conserto = CONSERTO[chave];
  const rotulo = onde === "inicio" ? conserto.inicio : conserto.linha;
  if (!rotulo) return null;
  if (conserto.com === "nome") return { key: rotulo, params: { nome: comoTexto(pendencia.texto.params?.nome) } };
  if (conserto.com === "quantos") return { key: rotulo, params: { count: pendencia.produtos.length } };
  return { key: rotulo };
}
