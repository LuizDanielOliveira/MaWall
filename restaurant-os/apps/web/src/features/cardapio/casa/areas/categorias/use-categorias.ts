import { createContext, useCallback, useMemo, useState } from "react";
import type { Category, Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { storesBodyOf, type StoresBody } from "../../../model/categorias";
import type { CatalogItem, HistoryEntry } from "../../../model/historico";
import type { CasaGravacao } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { useGravacao } from "../../use-gravacao";
import {
  categoriasEmOrdem,
  ehSemMarca,
  entradaDepoisDe,
  itensDaOrdem,
  lojaDonaDaCopia,
  lojasDaCategoria,
  lojasDaPosicao,
  passoDaOrdem,
  patchesDoTopo,
  posicoesDasCategorias,
  produtosDaCategoria,
  vendendoNaCategoria,
} from "./ordem";

/*
 * AS CATEGORIAS DA LENTE E AS ACOES DE CATEGORIAS (conceito 4.6). O palco, o
 * celular e a linha aberta leem daqui a mesma lista e gravam pelas acoes da
 * casa (nada grava por fora):
 *   - ordem: `catalog.patchMany` com as trocas de `orderPatches` (subir,
 *     descer, "Por no topo"), um Desfazer so por gesto; a recusa de cada item
 *     mora na casa ("category:ID:lote") e o "Tentar de novo" reenvia so os
 *     itens recusados do gesto (o mesmo que a pergunta de saida faz);
 *   - chave, nome, texto e lojas: `catalog.patch` (otimista, com a recusa na
 *     chave "category:ID:campo" e o Desfazer da casa); desligar a loja que a
 *     lente mostra passa pela area (`useSaidaDaLente`), porque a linha sai da
 *     lista com o pedido no meio;
 *   - "Pausar os 6" e "Voltar os 6 a vender": o lote do servidor
 *     (`bulk.runServer`), com o Desfazer do lote.
 * Comentario sem acento (catraca de i18n).
 */

export type FatoDaCategoria = {
  categoria: Category;
  /** A posicao na lista da lente (0 e o topo). */
  indice: number;
  /** A posicao que o cliente ve ("01"); null quando a categoria nao aparece em loja nenhuma. */
  posicao: number | null;
  /** Os produtos no cardapio da categoria (todas as lojas: a categoria e uma so). */
  produtos: readonly Product[];
  /** Quantos vendem agora (a conta da pergunta de desligar). */
  vendendo: number;
  /** Os nomes das lojas em que aparece (so com marcas na conta). */
  lojas: readonly string[];
  semMarca: boolean;
  /** "Copia da Caserita": a marca dona da copia, ou null. */
  copiaDe: string | null;
};

export type ListaDeCategorias = {
  fatos: readonly FatoDaCategoria[];
  /** Ha marcas na conta (a lente ligada): as lojas e "Em quais marcas" aparecem. */
  comMarcas: boolean;
};

export function useListaDeCategorias(): ListaDeCategorias {
  const { data, pode } = useCasa();
  const { lens, allProducts, allCategories, categories, groupsById, stations } = data;
  const lojas = lens.brands;
  const comMarcas = lens.enabled && lojas.some((loja) => loja.id !== MAIN_STORE_ID);
  const ordenadas = useMemo(() => categoriasEmOrdem(categories), [categories]);
  /* A vitrine de cada loja ja recorta os produtos pela categoria da loja. */
  const posicoes = useMemo(
    () =>
      posicoesDasCategorias({
        produtos: allProducts,
        categorias: allCategories,
        gruposPorId: groupsById,
        pracas: stations,
        lojas: lojasDaPosicao(lens.activeBrandId, lojas),
      }),
    [lens.activeBrandId, allProducts, allCategories, groupsById, stations, lojas],
  );
  const fatos = useMemo(
    () =>
      ordenadas.map((categoria, indice): FatoDaCategoria => ({
        categoria,
        indice,
        posicao: posicoes.get(categoria.id) ?? null,
        produtos: produtosDaCategoria(allProducts, categoria.id),
        vendendo: vendendoNaCategoria(allProducts, categoria.id),
        lojas: comMarcas ? lojasDaCategoria(categoria, lojas) : [],
        semMarca: pode.marcas && ehSemMarca(categoria, comMarcas),
        copiaDe: pode.marcas && !lens.activeBrandId ? lojaDonaDaCopia(categoria, lojas) : null,
      })),
    [ordenadas, posicoes, allProducts, comMarcas, lojas, pode.marcas, lens.activeBrandId],
  );
  return { fatos, comMarcas };
}

type Rotulo = { key: string; params: Record<string, string | number> };

const HISTORICO = {
  ligou: "cardapio.casa.categorias.historico.ligou",
  desligou: "cardapio.casa.categorias.historico.desligou",
  nome: "cardapio.casa.categorias.historico.nome",
  texto: "cardapio.casa.categorias.historico.texto",
  marcas: "cardapio.casa.categorias.historico.marcas",
  subiu: "cardapio.casa.categorias.historico.subiu",
  desceu: "cardapio.casa.categorias.historico.desceu",
  topo: "cardapio.casa.categorias.historico.topo",
} as const;

/** O resultado de uma troca de ordem: null quando nem comecou (sem vez, sem permissao). */
export type SaidaDaOrdem = { ok: true } | { ok: false; motivo: string } | null;

/*
 * OS GESTOS DE ORDEM RECUSADOS. A recusa de cada categoria num lote de ordem
 * mora na casa ("category:ID:lote", `catalog.errorOf`), e a casa sabe
 * tenta-la de novo na pergunta de saida: reenvia so os itens que continuam
 * recusados, com o numero pedido no gesto. O "Tentar de novo" no lugar faz o
 * mesmo envio, e para isso o gesto (os itens pedidos e a frase do historico)
 * fica guardado aqui, fora dos componentes: a linha que remonta (sair e
 * voltar a area) e a vizinha que tambem falhou tentam o mesmo. Recontar a
 * troca a partir da ordem de agora (meio aplicada numa falha parcial)
 * moveria de novo, em vez de reenviar. So este arquivo grava lote de ordem
 * de categoria na casa, entao toda recusa "category:ID:lote" tem o gesto dela
 * aqui; o gesto de um item sai quando ele passa.
 */
type GestoDaOrdem = { itens: readonly CatalogItem[]; rotulo: Rotulo };
const gestosRecusados = new Map<string, GestoDaOrdem>();

function anotarGesto(itens: readonly CatalogItem[], falhos: readonly CatalogItem[], rotulo: Rotulo) {
  const recusados = new Set(falhos.map((item) => item.id));
  const gesto: GestoDaOrdem = { itens, rotulo };
  for (const item of itens) {
    if (recusados.has(item.id)) gestosRecusados.set(item.id, gesto);
    else gestosRecusados.delete(item.id);
  }
}

export function useAcoesDeCategorias() {
  const { catalog, data, bulk } = useCasa();
  const { allCategories, categories } = data;

  const alvo = useCallback((categoria: Category) => ({ entity: "category" as const, id: categoria.id, name: categoria.name }), []);

  const rotulo = useCallback((key: string, categoria: Category): Rotulo => ({ key, params: { name: categoria.name } }), []);

  /** Manda os itens de um gesto de ordem num lote de catalogo; guarda o gesto dos que o servidor recusou. */
  const mandarOrdem = useCallback(
    async (itens: readonly CatalogItem[], frase: Rotulo): Promise<SaidaDaOrdem> => {
      if (!itens.length) return { ok: true };
      const saida = await catalog.patchMany([...itens], frase);
      if (!saida) return null;
      anotarGesto(itens, saida.failed, frase);
      return saida.failed.length ? { ok: false, motivo: saida.reason ?? "" } : { ok: true };
    },
    [catalog],
  );

  /** Grava as trocas de ordem num lote de catalogo; a recusa volta com a frase do servidor. */
  const gravarOrdem = useCallback(
    (patches: ReturnType<typeof passoDaOrdem>, chave: string, categoria: Category): Promise<SaidaDaOrdem> =>
      mandarOrdem(itensDaOrdem(patches, allCategories), rotulo(chave, categoria)),
    [mandarOrdem, allCategories, rotulo],
  );

  const mover = useCallback(
    (categoria: Category, indice: number, passo: -1 | 1) =>
      gravarOrdem(passoDaOrdem(allCategories, categoriasEmOrdem(categories), indice, passo), passo < 0 ? HISTORICO.subiu : HISTORICO.desceu, categoria),
    [gravarOrdem, allCategories, categories],
  );

  const porNoTopo = useCallback(
    (categoria: Category, indice: number) => gravarOrdem(patchesDoTopo(allCategories, categoriasEmOrdem(categories), indice), HISTORICO.topo, categoria),
    [gravarOrdem, allCategories, categories],
  );

  /** A recusa da ordem desta categoria tem o que tentar de novo (o gesto que ela pediu). */
  const temTentativaDaOrdem = useCallback((categoriaId: string) => gestosRecusados.has(categoriaId), []);

  /** "Tentar de novo" da ordem: reenvia so os itens do gesto que continuam recusados (o mesmo que a pergunta de saida faz). */
  const tentarOrdem = useCallback(
    (categoriaId: string): Promise<SaidaDaOrdem> => {
      const gesto = gestosRecusados.get(categoriaId);
      if (!gesto) return Promise.resolve(null);
      const ainda = gesto.itens.filter((item) => catalog.errorOf(item.entity, item.id, "lote"));
      return ainda.length ? mandarOrdem(ainda, gesto.rotulo) : Promise.resolve(null);
    },
    [catalog, mandarOrdem],
  );

  const ligar = useCallback(
    (categoria: Category, ligada: boolean) =>
      catalog.patch(alvo(categoria), { isActive: categoria.isActive }, { isActive: ligada }, "active", rotulo(ligada ? HISTORICO.ligou : HISTORICO.desligou, categoria)),
    [catalog, alvo, rotulo],
  );

  const renomear = useCallback(
    (categoria: Category, nome: string) => catalog.patch(alvo(categoria), { name: categoria.name }, { name: nome }, "name", rotulo(HISTORICO.nome, categoria)),
    [catalog, alvo, rotulo],
  );

  const mudarTexto = useCallback(
    (categoria: Category, texto: string) =>
      catalog.patch(alvo(categoria), { publicNote: categoria.publicNote ?? null }, { publicNote: texto.trim() ? texto.trim() : null }, "publicNote", rotulo(HISTORICO.texto, categoria)),
    [catalog, alvo, rotulo],
  );

  const mudarLojas = useCallback(
    (categoria: Category, corpo: StoresBody) =>
      catalog.patch(alvo(categoria), { ...storesBodyOf(categoria) }, { ...corpo }, "stores", rotulo(HISTORICO.marcas, categoria)),
    [catalog, alvo, rotulo],
  );

  /** "Pausar os 6" ou "Voltar os 6 a vender": o lote do servidor, com o Desfazer do lote. */
  const pausarOuVoltar = useCallback((acao: "pause" | "resume", produtos: readonly Product[]) => bulk.runServer(acao, produtos), [bulk]);

  return {
    mover,
    porNoTopo,
    temTentativaDaOrdem,
    tentarOrdem,
    ligar,
    renomear,
    mudarTexto,
    mudarLojas,
    pausarOuVoltar,
    errorOf: catalog.errorOf,
    isPending: catalog.isPending,
  };
}

/* ---------- a saida da lente ("Em quais marcas" desliga a loja a vista) ---------- */

/** Os campos que a mudanca de lojas grava (a entrada do historico do Desfazer casa por eles). */
export const CAMPOS_DAS_LOJAS = ["brandIds", "mainStoreHidden"] as const;

/** O pedido de lojas que tira a categoria da lente: a loja desligada e a que a lente mostra. */
export type PedidoDaLente = { categoria: Category; corpo: StoresBody; loja: string };

/**
 * Quem grava a saida da lente (a area, que nao desmonta). Fora da area (um
 * teste que monta so a linha), null: a linha grava sozinha, como antes.
 */
export const ContextoDaSaidaDaLente = createContext<((pedido: PedidoDaLente) => void) | null>(null);

export type SaidaDaLente = {
  /** Grava o pedido pela area: a frase e a recusa ficam no topo da lista. */
  mudar: (pedido: PedidoDaLente) => void;
  /** O ultimo pedido, com o historico de antes dele (a entrada do Desfazer nasce depois). */
  pedido: (PedidoDaLente & { desde: number }) | null;
  /** O selo do pedido: gravando, salvo ou a recusa com a frase do servidor. */
  gravacao: CasaGravacao | null;
  /** Manda de novo o mesmo pedido. */
  tentar: () => void;
  /** A entrada deste pedido no historico (o Desfazer da frase), ou null. */
  entrada: HistoryEntry | null;
};

/**
 * A SAIDA DA LENTE. Com a lente numa loja, desligar essa mesma loja em "Em
 * quais marcas" tira a categoria da lista na hora (`catalog.patch` e
 * otimista): a linha aberta desmonta com o pedido no meio, e a frase "nao
 * aparece mais" (o caso em que ela mais importa) e a recusa morriam com ela.
 * Aqui o pedido mora na area (o palco ou o celular), que nao desmonta: a
 * frase com o Desfazer da entrada e a recusa com "Tentar de novo" ficam no
 * topo da lista, e o "Tentar de novo" da pergunta de saida e registrado pela
 * chave da falha ("catalogo:category:ID:stores") enquanto ela esta a vista.
 */
export function useSaidaDaLente(): SaidaDaLente {
  const { historico } = useCasa();
  const acoes = useAcoesDeCategorias();
  const [pedido, setPedido] = useState<(PedidoDaLente & { desde: number }) | null>(null);
  const id = pedido?.categoria.id ?? null;
  const { gravacao, gravar, tentar } = useGravacao(id ? acoes.errorOf("category", id, "stores") : null, id ? `catalogo:category:${id}:stores` : null);
  const desdeAgora = historico.entries[0]?.id ?? 0;
  const { mudarLojas, isPending } = acoes;
  const mudar = useCallback(
    (novo: PedidoDaLente) => {
      setPedido({ ...novo, desde: desdeAgora });
      void gravar(
        () => mudarLojas(novo.categoria, novo.corpo),
        () => !isPending(novo.categoria.id),
      );
    },
    [desdeAgora, gravar, mudarLojas, isPending],
  );
  const entrada = pedido && gravacao?.estado === "salvo" ? entradaDepoisDe(historico.entries, pedido.desde, pedido.categoria.id, CAMPOS_DAS_LOJAS) : null;
  return { mudar, pedido, gravacao, tentar, entrada };
}
