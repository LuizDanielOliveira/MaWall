import type { Category, KitchenStation, Product, StorefrontBanner, StorefrontBrand } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { productInBrand, storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { adviseImage, type ImageMeasurement } from "../../../../../lib/image-weight";
import { compareShowcase } from "../../../../../components/menu/menu.showcase";
import { addCalendarDays, branchDateKey, currentBranchDateKey, formatDate, formatTime } from "../../../../../ui/formatters";
import { MAX_TAG_LENGTH, MAX_TAGS } from "../../../model/product-payload";
import { NOME_MAX_IFOOD, type Pendencia } from "../../../model/completude";
import { storesOfCategory } from "../../../model/lojas";
import type { CasaBlocoId, CasaTexto } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";

/*
 * AS REGRAS DO PRODUTO ABERTO (conceito 4.3 e 5.2), sem React: a frase das
 * lojas da cabeca, "Mudou hoje, 19:41", a posicao real na loja, as etiquetas,
 * os avisos de nome por canal, a parte de cada pendencia, os banners que
 * apontam o produto, as pracas que o "Quem prepara" oferece, a qualidade da
 * foto e as linhas do pedido ao fotografo. Cada uma devolve dado ou a frase
 * pronta (`CasaTexto`, sempre uma chave escrita por extenso); quem desenha so
 * traduz. Nenhuma regra nova de negocio: as contas vem de `L/` e `CD/model`.
 * Comentario sem acento (catraca de i18n).
 */

/* ---------- as lojas do produto (linha 3 da cabeca) ---------- */

export type LojasDoProduto = {
  /** Os nomes das lojas onde o produto vende, na ordem do seletor (a principal primeiro). */
  nomes: readonly string[];
  /** O nome da categoria, ou null sem categoria. */
  categoria: string | null;
  /** A marca de cardapio proprio onde o produto mora (copia de marca separada), ou null. */
  propria: string | null;
  /** O nome da loja principal (para "Mudar aqui nao muda a Caserita"). */
  principal: string;
};

type Marca = Pick<StorefrontBrand, "id" | "name"> & { ownMenuAt?: string | null };

/**
 * Onde o produto vende: pela categoria (a principal, se nao foi tirada, e as
 * marcas ligadas); sem categoria, so na principal. A marca separada (com
 * cardapio proprio) e dita pelo nome.
 */
export function lojasDoProduto(
  produto: Pick<Product, "categoryId" | "category">,
  categorias: readonly Category[],
  marcas: readonly Marca[],
  nomeDaPrincipal: string,
): LojasDoProduto {
  const principal = marcas.find((marca) => marca.id === MAIN_STORE_ID)?.name ?? nomeDaPrincipal;
  const categoria = (produto.categoryId ? categorias.find((item) => item.id === produto.categoryId) : null) ?? produto.category ?? null;
  if (!categoria) return { nomes: [principal], categoria: null, propria: null, principal };
  const ids = storesOfCategory(categoria, marcas);
  const nomes = ids
    .map((id) => (id === MAIN_STORE_ID ? principal : (marcas.find((marca) => marca.id === id)?.name ?? "")))
    .filter(Boolean);
  const unica = ids.length === 1 ? marcas.find((marca) => marca.id === ids[0]) : undefined;
  const propria = unica && unica.id !== MAIN_STORE_ID && unica.ownMenuAt ? unica.name : null;
  return { nomes, categoria: categoria.name, propria, principal };
}

/* A frase de cada quantidade de lojas: a longa (com a categoria) e a curta do celular. */
const FRASE_LONGA = {
  2: "cardapio.casa.produto.cabeca.lojasDuas",
  3: "cardapio.casa.produto.cabeca.lojasTres",
} as const;
const FRASE_CURTA = {
  2: "cardapio.casa.produto.cabeca.curtaDuas",
  3: "cardapio.casa.produto.cabeca.curtaTres",
} as const;

/**
 * A frase da linha 3 da cabeca (conceito 4.3). `curta` e a do celular, sem a
 * categoria (cabe em 2 linhas a 360). `juntar` monta a lista no idioma da tela
 * ("na Caserita e na Dom Vitorio"). Nenhuma loja: nada.
 */
export function fraseDasLojas(lojas: LojasDoProduto, juntar: (itens: readonly string[]) => string, curta = false): CasaTexto | null {
  if (lojas.propria) return { key: "cardapio.casa.produto.cabeca.proprio", params: { loja: lojas.propria, principal: lojas.principal } };
  const [primeira] = lojas.nomes;
  if (!primeira) return null;
  if (!lojas.categoria) return { key: "cardapio.casa.produto.cabeca.semCategoriaNaLoja", params: { loja: primeira } };
  const quantas = lojas.nomes.length;
  if (quantas === 1) {
    return curta
      ? { key: "cardapio.casa.produto.cabeca.curtaUma", params: { loja: primeira } }
      : { key: "cardapio.casa.produto.cabeca.lojasUma", params: { loja: primeira, categoria: lojas.categoria } };
  }
  if (quantas > 3) {
    return curta
      ? { key: "cardapio.casa.produto.cabeca.curtaMuitas", params: { quantas } }
      : { key: "cardapio.casa.produto.cabeca.lojasMuitas", params: { quantas, categoria: lojas.categoria } };
  }
  const lista = juntar(lojas.nomes);
  const tamanho = quantas === 2 ? 2 : 3;
  return curta
    ? { key: FRASE_CURTA[tamanho], params: { lojas: lista } }
    : { key: FRASE_LONGA[tamanho], params: { lojas: lista, categoria: lojas.categoria } };
}

/* ---------- "Mudou hoje, 19:41" ---------- */

export type Relogio = {
  /** O dia da filial (AAAA-MM-DD) de um instante. */
  diaDe: (valor: string) => string;
  /** O dia da filial de agora. */
  hoje: () => string;
  /** Um dia antes (AAAA-MM-DD). */
  ontemDe: (dia: string) => string;
  hora: (valor: string) => string;
  data: (valor: string) => string;
};

/**
 * O relogio da filial, o que a cabeca usa de verdade: o dia e a hora no fuso
 * da filial (`configureFormatting`), nunca o do navegador nem o dia em UTC do
 * servidor. Mora aqui (e nao no gancho) para o teste prender o relogio de
 * producao: 22:30 de 29/11 em Sao Paulo e "Mudou ontem" no dia 30.
 */
export const RELOGIO_DA_FILIAL: Relogio = {
  diaDe: (valor) => branchDateKey(valor),
  hoje: () => currentBranchDateKey(),
  ontemDe: (dia) => addCalendarDays(dia, -1),
  hora: (valor) => formatTime(valor),
  data: (valor) => formatDate(valor),
};

/** Quando o produto mudou pela ultima vez, no calendario da filial. */
export function quandoMudou(atualizadoEm: string | null | undefined, relogio: Relogio): CasaTexto | null {
  if (!atualizadoEm || Number.isNaN(Date.parse(atualizadoEm))) return null;
  const dia = relogio.diaDe(atualizadoEm);
  const hoje = relogio.hoje();
  if (dia === hoje) return { key: "cardapio.casa.produto.cabeca.mudouHoje", params: { hora: relogio.hora(atualizadoEm) } };
  if (dia === relogio.ontemDe(hoje)) return { key: "cardapio.casa.produto.cabeca.mudouOntem", params: { hora: relogio.hora(atualizadoEm) } };
  return { key: "cardapio.casa.produto.cabeca.mudouEm", params: { data: relogio.data(atualizadoEm) } };
}

/* ---------- a posicao na loja ---------- */

export type PosicaoNaLoja = { tipo: "na-loja"; posicao: number; total: number; categoria: string } | { tipo: "fora"; categoria: string };

/**
 * A posicao real dentro da categoria (conceito 5.2, "Posicao: 3o de 12 em
 * Pizzas Tradicionais"): a ordem da vitrine (`compareShowcase`, a mesma do
 * servidor), entre os produtos da categoria que estao no cardapio. Fora do
 * cardapio, ou com a categoria desligada, ele nao aparece na loja. Sem
 * categoria: nada (o campo Categoria ja diz).
 */
export function posicaoNaLoja(
  produto: Pick<Product, "id" | "categoryId" | "isActive">,
  produtos: readonly Product[],
  categorias: readonly Category[],
): PosicaoNaLoja | null {
  const categoria = produto.categoryId ? categorias.find((item) => item.id === produto.categoryId) : undefined;
  if (!categoria) return null;
  if (!produto.isActive || !categoria.isActive) return { tipo: "fora", categoria: categoria.name };
  const daCategoria = produtos.filter((item) => item.categoryId === categoria.id && item.isActive).sort(compareShowcase);
  const indice = daCategoria.findIndex((item) => item.id === produto.id);
  if (indice < 0) return { tipo: "fora", categoria: categoria.name };
  return { tipo: "na-loja", posicao: indice + 1, total: daCategoria.length, categoria: categoria.name };
}

/* ---------- o nome e a descricao ---------- */

export const NOME_MIN = 2;
export const NOME_MAX = 120;
export const DESCRICAO_MAX = 500;
export const NOME_MAX_99 = 50;
export const DESCRICAO_MAX_99 = 300;

/** O erro do nome antes de gravar (o servidor pede de 2 a 120). */
export function erroDoNome(texto: string): CasaTexto | null {
  const limpo = texto.trim();
  if (!limpo) return { key: "cardapio.casa.produto.campo.nomeVazio" };
  if (limpo.length < NOME_MIN) return { key: "cardapio.casa.produto.campo.nomeCurto" };
  return null;
}

/** Os canais que leem o nome e a descricao deste produto (so os que a casa conhece). */
export type CanaisDoTexto = { ifood: boolean; noventaENove: boolean };

/**
 * O iFood que publica para a loja do produto (o mesmo teto que trava a
 * publicacao, `NOME_MAX_IFOOD`) e a 99Food ligada a ela. A loja da conexao e
 * gravada: nula e a principal (`storeOfSaved`). Sem a lista de conexoes
 * (perfil sem configuracoes), nenhum aviso de canal.
 */
export function canaisDoTexto(produto: Pick<Product, "category">, conexoes: readonly ConexaoDaCasa[]): CanaisDoTexto {
  const chega = (conexao: ConexaoDaCasa) => productInBrand(produto, storeOfSaved(conexao.loja));
  return {
    ifood: conexoes.some((conexao) => conexao.provedor === "ifood" && conexao.papel === "publica" && chega(conexao)),
    noventaENove: conexoes.some((conexao) => conexao.provedor === "99food" && conexao.papel !== "desconectada" && chega(conexao)),
  };
}

/** Os avisos do nome por canal, so quando passa (conceito 5.2). */
export function avisosDoNome(texto: string, canais: CanaisDoTexto): readonly CasaTexto[] {
  const letras = texto.trim().length;
  const avisos: CasaTexto[] = [];
  if (canais.ifood && letras > NOME_MAX_IFOOD) {
    avisos.push({ key: "cardapio.casa.produto.campo.nomeIfood", params: { letras, tirar: letras - NOME_MAX_IFOOD } });
  }
  if (canais.noventaENove && letras > NOME_MAX_99) avisos.push({ key: "cardapio.casa.produto.campo.nome99" });
  return avisos;
}

export function avisoDaDescricao(texto: string, canais: CanaisDoTexto): CasaTexto | null {
  return canais.noventaENove && texto.trim().length > DESCRICAO_MAX_99 ? { key: "cardapio.casa.produto.campo.descricao99" } : null;
}

/* ---------- etiquetas ---------- */

export type EtiquetaNova = { ok: true; etiquetas: string[]; posta: string } | { ok: false; motivo: "vazia" | "repetida" | "cheia" };

const igual = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Ate 3 etiquetas de 18 letras, sem repetir (a repetida e recusada sem olhar a caixa da letra). */
export function porEtiqueta(etiquetas: readonly string[], texto: string): EtiquetaNova {
  const limpa = texto.replace(/\s+/g, " ").trim().slice(0, MAX_TAG_LENGTH);
  if (!limpa) return { ok: false, motivo: "vazia" };
  if (etiquetas.some((etiqueta) => igual(etiqueta, limpa))) return { ok: false, motivo: "repetida" };
  if (etiquetas.length >= MAX_TAGS) return { ok: false, motivo: "cheia" };
  return { ok: true, etiquetas: [...etiquetas, limpa], posta: limpa };
}

export function tirarEtiqueta(etiquetas: readonly string[], etiqueta: string): string[] {
  return etiquetas.filter((item) => item !== etiqueta);
}

/* ---------- a parte de cada pendencia ---------- */

/*
 * Onde cada motivo da prontidao se conserta: o triangulo da parte que impede
 * vender. A foto nao e parte (mora na coluna da esquerda).
 */
const PARTE_DA_REGRA: Readonly<Record<string, CasaBlocoId>> = {
  "category-inactive": "nome",
  "no-price": "nome",
  "no-category": "nome",
  "ifood-name": "nome",
  "no-description": "nome",
  "no-station": "preparo",
  "station-inactive": "preparo",
  "station-default": "preparo",
  "no-prep-time": "preparo",
  "group-empty": "complementos",
  "group-short": "complementos",
  "flavor-no-price": "complementos",
  "no-cost": "custo",
  "no-recipe": "custo",
  "no-sku": "custo",
};

export function parteDaRegra(regra: string): CasaBlocoId | null {
  return PARTE_DA_REGRA[regra] ?? null;
}

/** As partes que impedem vender (o triangulo), pelos motivos do produto. */
export function partesQueImpedem(pendencias: readonly Pick<Pendencia, "nivel" | "regra">[]): ReadonlySet<CasaBlocoId> {
  const partes = new Set<CasaBlocoId>();
  for (const pendencia of pendencias) {
    const parte = pendencia.nivel === "naoVende" ? parteDaRegra(pendencia.regra) : null;
    if (parte) partes.add(parte);
  }
  return partes;
}

/** O `data-campo` do produto aberto para o conserto "campo" da prontidao (preco, foto, descricao...). */
export function campoDoConserto(campo: string, produtoId: string): string {
  return `produto.${campo}:${produtoId}`;
}

/* ---------- banners e "Peca tambem" (tirar do cardapio) ---------- */

/**
 * Os banners ativos que levam a este produto (quando ele sai do cardapio, o
 * banner fica sem destino na loja). So os da loja onde o produto aparece.
 */
export function bannersDoProduto(banners: readonly StorefrontBanner[], produto: Pick<Product, "id" | "category">): readonly string[] {
  return banners
    .filter(
      (banner) =>
        banner.active !== false &&
        banner.targetKind === "PRODUCT" &&
        banner.targetRef === produto.id &&
        productInBrand(produto, storeOfSaved(banner.brandId ?? null)),
    )
    .map((banner) => banner.title);
}

/** A frase a mais da pergunta de tirar do cardapio, ou null quando nada aponta o produto. */
export function fraseDosDestaques(banners: readonly string[], pecaTambem: boolean, juntar: (itens: readonly string[]) => string): CasaTexto | null {
  if (banners.length === 1) {
    return pecaTambem
      ? { key: "cardapio.casa.produto.rodape.emBannerEPecaTambem", params: { banner: banners[0] } }
      : { key: "cardapio.casa.produto.rodape.emBanner", params: { banner: banners[0] } };
  }
  if (banners.length > 1) {
    const lista = juntar(banners.map((titulo) => `'${titulo}'`));
    return pecaTambem
      ? { key: "cardapio.casa.produto.rodape.emBannersEPecaTambem", params: { banners: lista } }
      : { key: "cardapio.casa.produto.rodape.emBanners", params: { banners: lista } };
  }
  return pecaTambem ? { key: "cardapio.casa.produto.rodape.emPecaTambem" } : null;
}

/* ---------- as pracas do "Quem prepara" ---------- */

export type OpcaoDePraca = { id: string; nome: string; desligada: boolean };

/** As pracas ligadas e a do produto (mesmo desligada, que aparece com "(desligada)"), na ordem da filial. */
export function pracasDoProduto(produto: Pick<Product, "kitchenStationId">, pracas: readonly KitchenStation[]): readonly OpcaoDePraca[] {
  return [...pracas]
    .filter((praca) => praca.isActive || praca.id === produto.kitchenStationId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((praca) => ({ id: praca.id, nome: praca.name, desligada: !praca.isActive }));
}

/**
 * Ate 4 pracas cabem no segmentado (a palavra do segmentado nao quebra); com
 * mais, ou com nomes longos demais para a linha, o painel preso ao botao.
 */
export function pracasNoSegmentado(rotulos: readonly string[]): boolean {
  const letras = rotulos.reduce((soma, rotulo) => soma + rotulo.length, 0);
  return rotulos.length > 0 && rotulos.length <= 4 && letras <= 44;
}

/**
 * O que o "Quem prepara" mostra marcado: a praca propria, senao a padrao para
 * onde o produto vai (`fallbackStation`), que a ajuda diz "a padrao". Tocar
 * nela de novo nao grava nada (o produto continua seguindo a padrao).
 */
export function pracaMostrada(produto: Pick<Product, "kitchenStationId" | "fallbackStation">, opcoes: readonly OpcaoDePraca[]): string | null {
  if (produto.kitchenStationId) return produto.kitchenStationId;
  const padrao = produto.fallbackStation?.id ?? null;
  return padrao && opcoes.some((opcao) => opcao.id === padrao) ? padrao : (opcoes[0]?.id ?? null);
}

/** A ajuda do "Quem prepara" (conceito 5.2). */
export function ajudaDaPraca(produto: Pick<Product, "kitchenStationId" | "fallbackStation">, pracas: readonly KitchenStation[]): CasaTexto {
  if (!pracas.some((praca) => praca.isActive)) return { key: "cardapio.casa.produto.campo.pracaNenhuma" };
  if (!produto.kitchenStationId && produto.fallbackStation) {
    return { key: "cardapio.casa.produto.campo.pracaPadrao", params: { praca: produto.fallbackStation.name } };
  }
  if (!produto.kitchenStationId && produto.fallbackStation === null) return { key: "cardapio.casa.produto.campo.pracaNenhuma" };
  return { key: "cardapio.casa.produto.campo.pracaAjuda" };
}

/* ---------- a qualidade da foto ---------- */

/**
 * A linha de qualidade sob a foto (conceito 5.2, a regua da tela de antes:
 * a loja mostra ate 900 px; pesada acima de 1600 px ou 300 KB; crua acima de
 * 2500 px ou 1 MB). So quando nao esta bem, e nunca impede salvar. O peso so
 * entra quando o navegador deixa ler; sem ele, a crua diz o tamanho da loja.
 */
export function qualidadeDaFoto(medida: ImageMeasurement | null): CasaTexto | null {
  if (!medida || !(medida.width > 0)) return null;
  const conselho = adviseImage("product", medida);
  if (conselho.level === "ok") return null;
  if (conselho.level === "heavy") return { key: "cardapio.casa.produto.foto.qualidade.maior", params: { px: conselho.shownWidth } };
  return conselho.slow4gSeconds === null
    ? { key: "cardapio.casa.produto.foto.qualidade.cruaSemPeso", params: { px: conselho.shownWidth } }
    : { key: "cardapio.casa.produto.foto.qualidade.crua", params: { segundos: Math.max(1, Math.round(conselho.slow4gSeconds)) } };
}

/* ---------- o pedido ao fotografo ---------- */

export const PEDIDO_MAX = 200;

/** As linhas do pedido pronto; o que a pessoa nao escreveu fica `pendente` ("a combinar"). */
export function linhasDoPedido(nome: string, campos: { marca: string; capa: string; detalhe: string }, pendente: string): readonly CasaTexto[] {
  const ou = (texto: string) => texto.trim() || pendente;
  return [
    { key: "cardapio.casa.produto.foto.pedido.linha.prato", params: { nome: nome.trim() } },
    { key: "cardapio.casa.produto.foto.pedido.linha.fidelidade" },
    { key: "cardapio.casa.produto.foto.pedido.linha.enquadre" },
    { key: "cardapio.casa.produto.foto.pedido.linha.luz" },
    { key: "cardapio.casa.produto.foto.pedido.linha.evitar" },
    { key: "cardapio.casa.produto.foto.pedido.linha.marca", params: { texto: ou(campos.marca) } },
    { key: "cardapio.casa.produto.foto.pedido.linha.capa", params: { texto: ou(campos.capa) } },
    { key: "cardapio.casa.produto.foto.pedido.linha.detalhe", params: { texto: ou(campos.detalhe) } },
  ];
}
