import { MAX_PUBLIC_ORDER_CENTS, checkedScaleCentsByBps } from "@restaurant-os/money-core";
import type { Category, KitchenStation, ModifierGroup, Product } from "../../../../lib/api";
import type { EspelhoCategoria, EspelhoGrupo, EspelhoProduto, EspelhoSabor, EspelhoTrilho } from "./espelho-tipos";

/*
 * A VITRINE DO ESPELHO: o cardapio publico montado no painel com as MESMAS
 * regras do servidor (services/api/src/public-store/public-menu.service.ts,
 * `build` e `priceFromCentsOf`; orders/builder-pricing.ts,
 * `builderConfiguration`). O celular do Cardapio mostra o que o cliente ve,
 * e nao uma leitura parecida:
 *   - categorias: so as ativas da loja (marca = ligadas a ela; principal =
 *     as que nao foram tiradas), destaque primeiro, depois ordem e nome;
 *   - produtos: so os ativos, por ordem e nome; sem categoria vao para uma
 *     secao no fim (so na loja principal);
 *   - grupos: na ordem do vinculo, sem os grupos desligados; opcoes na ordem
 *     delas, desligada = esgotada (aparece, nao some);
 *   - "a partir de": base + o minimo obrigatorio mais barato (com o montador
 *     do meio a meio quando o produto e HALF_AND_HALF);
 *   - riscado: so quando o preco de antes passa o preco do cartao;
 *   - esgotado: pausado, grupo obrigatorio sem opcao, praca desligada, ou
 *     montador invalido.
 * O selo "mais pedido" vem das vendas da semana, que o painel nao le aqui:
 * o espelho mostra so o que o cadastro decide.
 * Comentario sem acento (catraca de i18n).
 */

type Papel = "STANDARD" | "SIZE" | "HALVES";
const PAPEIS: readonly string[] = ["STANDARD", "SIZE", "HALVES"];

type GrupoDoMontador = {
  id: string;
  builderRole?: string | null;
  pricingMode?: string | null;
  minSelected: number;
  maxSelected: number;
  isRequired: boolean;
  isActive: boolean;
};

/** Espelho de `builderGroupProblem`: o grupo serve ao montador? */
function grupoComProblema(grupo: GrupoDoMontador): boolean {
  const papel = grupo.builderRole ?? "STANDARD";
  if (!PAPEIS.includes(papel)) return true;
  if (papel === "STANDARD") return false;
  if (papel === "SIZE") {
    return !(grupo.pricingMode === "ADDITIVE" && grupo.isRequired && grupo.minSelected === 1 && grupo.maxSelected === 1);
  }
  return !(grupo.pricingMode === "MAX_OF_SELECTED" && grupo.isRequired && grupo.minSelected === 1 && grupo.maxSelected === 2);
}

export type Montador<T> = { kind: "legacy" } | { kind: "explicit"; halves: T; size: T | null } | { kind: "invalid" };

/** Espelho de `builderConfiguration`: so HALF_AND_HALF explicito liga o montador. */
export function montadorDe<T extends GrupoDoMontador>(tipo: string | null | undefined, grupos: readonly T[]): Montador<T> {
  if (tipo !== "HALF_AND_HALF") return { kind: "legacy" };
  if (grupos.every((grupo) => !grupo.builderRole || grupo.builderRole === "STANDARD")) return { kind: "legacy" };
  const ativos = grupos.filter((grupo) => grupo.isActive);
  if (ativos.some(grupoComProblema)) return { kind: "invalid" };
  const metades = ativos.filter((grupo) => grupo.builderRole === "HALVES");
  const tamanhos = ativos.filter((grupo) => grupo.builderRole === "SIZE");
  if (metades.length !== 1 || tamanhos.length > 1) return { kind: "invalid" };
  return { kind: "explicit", halves: metades[0], size: tamanhos[0] ?? null };
}

const comoMontador = (grupo: EspelhoGrupo): GrupoDoMontador & { id: string } => ({
  id: grupo.id,
  builderRole: grupo.papel,
  pricingMode: grupo.cobranca ?? "ADDITIVE",
  minSelected: grupo.min,
  maxSelected: grupo.max,
  isRequired: grupo.obrigatorio,
  isActive: true,
});

/**
 * Espelho de `priceFromCentsOf`: o "a partir de" do cartao. `NaN` quando o
 * montador e invalido ou nao tem combinacao disponivel (a loja entao mostra o
 * preco-base e o produto sai esgotado).
 */
export function aPartirDeCents(baseCents: number, grupos: readonly EspelhoGrupo[], tipo?: string | null): number {
  let piso = baseCents;
  const montador = montadorDe(tipo, grupos.map(comoMontador));
  if (montador.kind === "invalid") return Number.NaN;
  const ids = new Set<string>();
  if (montador.kind === "explicit") {
    const metades = grupos.find((grupo) => grupo.id === montador.halves.id);
    const tamanho = montador.size ? grupos.find((grupo) => grupo.id === montador.size?.id) : null;
    ids.add(montador.halves.id);
    if (montador.size) ids.add(montador.size.id);
    const sabores = (metades?.opcoes ?? []).filter((opcao) => opcao.ativa);
    const tamanhos = tamanho ? tamanho.opcoes.filter((opcao) => opcao.ativa) : [{ precoCents: 0, bps: 10000 }];
    if (!sabores.length || !tamanhos.length) return Number.NaN;
    const saborMaisBarato = Math.min(...sabores.map((opcao) => opcao.precoCents));
    try {
      piso += Math.min(...tamanhos.map((opcao) => opcao.precoCents + checkedScaleCentsByBps(saborMaisBarato, opcao.bps ?? 10000)));
    } catch {
      return Number.NaN;
    }
  }
  for (const grupo of grupos) {
    if (ids.has(grupo.id)) continue;
    const unidades = grupo.obrigatorio ? Math.max(1, grupo.min) : 0;
    if (unidades === 0) continue;
    let maisBarata: number | null = null;
    for (const opcao of grupo.opcoes) {
      if (!opcao.ativa) continue;
      if (maisBarata === null || opcao.precoCents < maisBarata) maisBarata = opcao.precoCents;
    }
    if (maisBarata === null) continue;
    piso += grupo.cobranca === "MAX_OF_SELECTED" ? maisBarata : unidades * maisBarata;
  }
  if (montador.kind === "explicit" && (!Number.isSafeInteger(piso) || piso > MAX_PUBLIC_ORDER_CENTS)) return Number.NaN;
  return piso;
}

/** Espelho de `publicCompareAtCents`: o riscado so existe acima do preco do cartao. */
export function antesNaLoja(antesCents: number | null | undefined, precoDoCartaoCents: number): number | null {
  if (typeof antesCents !== "number" || !Number.isSafeInteger(antesCents) || antesCents > MAX_PUBLIC_ORDER_CENTS) return null;
  return antesCents > precoDoCartaoCents ? antesCents : null;
}

/**
 * A ordem da loja para categorias e produtos: o numero e, no empate, o nome.
 * O desempate pelo nome usa o idioma do navegador (sem local fixo no codigo,
 * como manda o contrato de regionalizacao). A previa da ordem (a coluna)
 * compara com ela para saber se o rascunho muda a vitrine.
 */
export const porOrdemENome = (a: { sortOrder: number; name: string }, b: { sortOrder: number; name: string }) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/** Os grupos do produto como a loja os entrega: ordem do vinculo, sem os desligados. */
export function gruposNaLoja(produto: Pick<Product, "modifierGroups">, gruposPorId: ReadonlyMap<string, ModifierGroup>): EspelhoGrupo[] {
  const vinculos = (produto.modifierGroups ?? []).map((vinculo, indice) => ({ vinculo, indice }));
  vinculos.sort((a, b) => (a.vinculo.sortOrder ?? 0) - (b.vinculo.sortOrder ?? 0) || a.indice - b.indice);
  const saida: EspelhoGrupo[] = [];
  for (const { vinculo } of vinculos) {
    const grupo = gruposPorId.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId) ?? vinculo.modifierGroup;
    if (!grupo || grupo.isActive === false) continue;
    const opcoes = (grupo.modifiers ?? []).map((opcao, indice) => ({ opcao, indice }));
    opcoes.sort((a, b) => (a.opcao.sortOrder ?? 0) - (b.opcao.sortOrder ?? 0) || a.indice - b.indice);
    const papel = (PAPEIS.includes(grupo.builderRole ?? "STANDARD") ? (grupo.builderRole ?? "STANDARD") : "STANDARD") as Papel;
    saida.push({
      id: grupo.id,
      nome: grupo.name,
      descricao: grupo.description,
      papel,
      cobranca: grupo.pricingMode === "MAX_OF_SELECTED" ? "MAX_OF_SELECTED" : "ADDITIVE",
      obrigatorio: grupo.isRequired || grupo.minSelected > 0,
      min: grupo.minSelected,
      max: grupo.maxSelected,
      opcoes: opcoes.map(({ opcao }) => ({
        id: opcao.id,
        nome: opcao.name,
        descricao: opcao.description?.trim() || null,
        fotoUrl: opcao.imageUrl ?? null,
        precoCents: opcao.priceCents,
        bps: opcao.priceMultiplierBps ?? 10000,
        ativa: opcao.isActive,
      })),
    });
  }
  return saida;
}

/** A praca trava a venda? Espelho de `stationSaleBlocker` com a leitura do cardapio publico. */
function pracaTrava(produto: Pick<Product, "type" | "kitchenStationId" | "kitchenStation">, pracas: ReadonlyMap<string, KitchenStation>, filialTemPracaAtiva: boolean): boolean {
  const propria = produto.kitchenStationId ? (pracas.get(produto.kitchenStationId) ?? produto.kitchenStation ?? null) : null;
  if (propria && propria.isActive === false) return true;
  return produto.type !== "SERVICE" && !produto.kitchenStationId && !filialTemPracaAtiva;
}

/** Espelho de `isNewProduct`. */
export function ehNovo(criadoEm: string | undefined, agora: number, dias: number): boolean {
  if (!criadoEm || !Number.isFinite(dias) || dias <= 0) return false;
  const quando = Date.parse(criadoEm);
  return Number.isFinite(quando) && agora - quando < dias * 86_400_000;
}

export const SEM_CATEGORIA = "__sem_categoria__";

/** Espelho de `normalize` da loja (busca e comparacao de sabores). */
export function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** Espelho de `flavorGroupOf`: o grupo dos sabores de uma pizza. */
function grupoDosSabores(produto: EspelhoProduto, grupos: readonly EspelhoGrupo[]): EspelhoGrupo | null {
  const metades = grupos.find((grupo) => grupo.papel === "HALVES");
  if (metades) return metades;
  return produto.montador ? (grupos.find((grupo) => grupo.papel !== "SIZE" && grupo.opcoes.length > 0) ?? null) : null;
}

function mesmosSabores(a: EspelhoGrupo, b: EspelhoGrupo): boolean {
  const nomes = new Set(a.opcoes.map((opcao) => normalizar(opcao.nome)));
  const comuns = b.opcoes.filter((opcao) => nomes.has(normalizar(opcao.nome))).length;
  return comuns > 0 && comuns * 2 >= Math.min(a.opcoes.length, b.opcoes.length);
}

/**
 * Espelho de `pizzaRailsOf`: as pizzas montaveis da secao (a de duas metades
 * primeiro) com o par broto (outro produto com "broto" no nome e os mesmos
 * sabores). Os dois saem da grade de cartoes e viram o trilho.
 */
export function trilhosDaSecao(produtos: readonly EspelhoProduto[], gruposDe: (id: string) => readonly EspelhoGrupo[]): EspelhoTrilho[] {
  const metadesDe = (produto: EspelhoProduto) => ((grupoDosSabores(produto, gruposDe(produto.id))?.max ?? 0) >= 2 ? 1 : 0);
  const montadores = produtos
    .filter((produto) => produto.montador && grupoDosSabores(produto, gruposDe(produto.id)))
    .slice()
    .sort((a, b) => metadesDe(b) - metadesDe(a));
  const usados = new Set<string>();
  const trilhos: EspelhoTrilho[] = [];
  for (const montador of montadores) {
    if (usados.has(montador.id)) continue;
    const grupos = gruposDe(montador.id);
    const grupo = grupoDosSabores(montador, grupos);
    if (!grupo) continue;
    const broto =
      produtos.find((produto) => {
        if (produto.id === montador.id || usados.has(produto.id) || !/broto/.test(normalizar(produto.nome))) return false;
        const outro = grupoDosSabores(produto, gruposDe(produto.id)) ?? gruposDe(produto.id)[0];
        return Boolean(outro && mesmosSabores(grupo, outro));
      }) ?? null;
    usados.add(montador.id);
    if (broto) usados.add(broto.id);
    const grupoBroto = broto ? (grupoDosSabores(broto, gruposDe(broto.id)) ?? gruposDe(broto.id)[0] ?? null) : null;
    const tamanho = grupos.find((candidato) => candidato.papel === "SIZE");
    let menor: { precoCents: number; bps?: number } | null = null;
    for (const opcao of tamanho?.opcoes ?? []) if (!menor || (opcao.bps ?? 10000) < (menor.bps ?? 10000)) menor = opcao;
    const sabores: EspelhoSabor[] = grupo.opcoes.map((opcao) => {
      const pequena = grupoBroto?.opcoes.find((candidata) => normalizar(candidata.nome) === normalizar(opcao.nome));
      let aPartir: number;
      if (broto && pequena) aPartir = broto.precoCents + pequena.precoCents;
      else {
        let escalado = opcao.precoCents;
        try {
          escalado = checkedScaleCentsByBps(opcao.precoCents, menor?.bps ?? 10000);
        } catch {
          escalado = opcao.precoCents;
        }
        aPartir = montador.precoCents + (menor?.precoCents ?? 0) + escalado;
      }
      return { opcaoId: opcao.id, nome: opcao.nome, fotoUrl: opcao.fotoUrl, aPartirDeCents: aPartir, aVenda: montador.vendendo && opcao.ativa };
    });
    trilhos.push({ montadorId: montador.id, grupoId: grupo.id, brotoId: broto?.id ?? null, sabores, metades: grupo.max >= 2, montadorAVenda: montador.vendendo });
  }
  return trilhos;
}

export type Vitrine = {
  categorias: EspelhoCategoria[];
  produtos: EspelhoProduto[];
  /** Grupos de cada produto, prontos para a pagina do produto. */
  grupos: ReadonlyMap<string, EspelhoGrupo[]>;
  /** Trilhos de sabores por secao (so os que tem sabor a venda). */
  trilhos: ReadonlyMap<string, EspelhoTrilho[]>;
};

/**
 * Monta a loja que o espelho mostra. `marca` = id da marca (loja da marca) ou
 * `null` (loja principal da filial). `nomes` sao os nomes da secao sintetica
 * dos produtos sem categoria, como o servidor escreve ("Outros" quando ha
 * outras secoes, "Cardapio" quando ela e a unica).
 */
export function montarVitrine(entrada: {
  produtos: readonly Product[];
  categorias: readonly Category[];
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  pracas: readonly KitchenStation[];
  marca: string | null;
  nomes: { outros: string; unica: string };
  agora: number;
  diasDeNovo?: number;
}): Vitrine {
  const { marca } = entrada;
  const categorias = entrada.categorias
    .filter((categoria) => categoria.isActive)
    .filter((categoria) => (marca ? (categoria.brands ?? []).some((ligacao) => ligacao.brandId === marca) : !categoria.mainStoreHidden))
    .slice()
    .sort((a, b) => Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured)) || porOrdemENome(a, b));
  const visiveis = new Set(categorias.map((categoria) => categoria.id));
  const pracas = new Map(entrada.pracas.map((praca) => [praca.id, praca]));
  const filialTemPracaAtiva = entrada.pracas.some((praca) => praca.isActive);

  const ativos = entrada.produtos
    .filter((produto) => produto.isActive)
    .filter((produto) => (marca ? Boolean(produto.categoryId && visiveis.has(produto.categoryId)) : true))
    .slice()
    .sort(porOrdemENome);

  const grupos = new Map<string, EspelhoGrupo[]>();
  const montados: EspelhoProduto[] = [];
  for (const produto of ativos) {
    const deste = gruposNaLoja(produto, entrada.gruposPorId);
    grupos.set(produto.id, deste);
    const piso = aPartirDeCents(produto.priceCents, deste, produto.builderKind);
    const todos = (produto.modifierGroups ?? []).flatMap((vinculo) => {
      const grupo = entrada.gruposPorId.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId) ?? vinculo.modifierGroup;
      return grupo ? [{ ...grupo, isActive: grupo.isActive !== false }] : [];
    });
    const montador = montadorDe(produto.builderKind, todos);
    const semEscolha = deste.some((grupo) => grupo.obrigatorio && !grupo.opcoes.some((opcao) => opcao.ativa));
    const precoDoCartao = Number.isFinite(piso) ? piso : produto.priceCents;
    montados.push({
      id: produto.id,
      nome: produto.name,
      descricao: produto.description,
      fotoUrl: produto.imageUrl,
      precoCents: produto.priceCents,
      aPartirDeCents: precoDoCartao,
      antesCents: antesNaLoja(produto.compareAtCents, precoDoCartao),
      vendendo:
        produto.isAvailable && !semEscolha && !pracaTrava(produto, pracas, filialTemPracaAtiva) && Number.isFinite(piso) && montador.kind !== "invalid",
      etiquetas: produto.tags ?? [],
      categoriaId: produto.categoryId ?? SEM_CATEGORIA,
      novo: ehNovo(produto.createdAt, entrada.agora, entrada.diasDeNovo ?? 14),
      montador: produto.builderKind === "HALF_AND_HALF",
    });
  }

  /* Secoes como o servidor: as categorias visiveis com produto, e no fim os
     sem categoria. Produto de categoria escondida nao aparece. */
  const naVitrine = montados.filter((produto) => produto.categoriaId === SEM_CATEGORIA || visiveis.has(produto.categoriaId ?? ""));
  const comItens = categorias.filter((categoria) => naVitrine.some((produto) => produto.categoriaId === categoria.id));
  const saida: EspelhoCategoria[] = comItens.map((categoria) => ({
    id: categoria.id,
    nome: categoria.name,
    nota: categoria.publicNote ?? null,
    destaque: Boolean(categoria.isFeatured),
    naLoja: true,
  }));
  if (naVitrine.some((produto) => produto.categoriaId === SEM_CATEGORIA)) {
    saida.push({ id: SEM_CATEGORIA, nome: saida.length ? entrada.nomes.outros : entrada.nomes.unica, nota: null, destaque: false, naLoja: true });
  }

  /* O selo "Novo" so quando e noticia: com metade ou mais da vitrine nova,
     nenhum cartao leva o selo (`newBadgeAllowed` da loja). */
  const novos = naVitrine.filter((produto) => produto.novo).length;
  const permitido = novos * 2 < naVitrine.length;
  for (const produto of naVitrine) produto.novo = permitido && produto.novo;

  /* Na ordem em que o cliente rola: secao por secao. */
  const emOrdem = saida.flatMap((secao) => naVitrine.filter((produto) => produto.categoriaId === secao.id));

  /* O trilho de sabores de cada secao com pizza montavel (so com sabor a
     venda; sem nenhum, os produtos voltam a ser cartoes). */
  const trilhos = new Map<string, EspelhoTrilho[]>();
  for (const secao of saida) {
    const daSecao = emOrdem.filter((produto) => produto.categoriaId === secao.id);
    const achados = trilhosDaSecao(daSecao, (id) => grupos.get(id) ?? []).filter((trilho) => trilho.sabores.some((sabor) => sabor.aVenda));
    if (achados.length) trilhos.set(secao.id, achados);
  }
  return { categorias: saida, produtos: emOrdem, grupos, trilhos };
}
