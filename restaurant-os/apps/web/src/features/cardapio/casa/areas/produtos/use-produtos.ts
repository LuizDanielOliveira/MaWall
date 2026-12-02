import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type ChannelPriceList, type Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { productInBrand, storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { useCasa, type CasaChegada, type CasaContexto } from "../../casa-contexto";
import { limiteDaLente, produtosDaLente } from "../../coluna/ficha";
import {
  compararPelaOrdem,
  contagemDasPilulas,
  fatosDosProdutos,
  filtrosLigados,
  folhasDaLista,
  lojasDoProduto,
  painelComOEndereco,
  passaNaPilula,
  passaNoPainel,
  pilulaDoFiltro,
  posicoesNaLoja,
  SEM_CATEGORIA,
  SEM_FILTROS,
  SEM_PRACA,
  tambemEm,
  termoDaBusca,
  buscarNoProduto,
  type AchadoDaBusca,
  type FatoDoProduto,
  type FiltroLigado,
  type FiltrosDoPainel,
  type FolhaDaLista,
  type PilulaDeProdutos,
  type TambemEm,
} from "./filtros";
import type { PrecoNoCanal } from "./segunda-linha";
import {
  ROTULO_DA_FALTA,
  ROTULO_DA_FOTO,
  ROTULO_DA_VENDA,
  ROTULO_DAS_ESCOLHAS,
  ROTULO_DO_TIPO,
  SERIE_DA_PILULA,
  TITULO_DO_FILTRO,
} from "./textos";

/*
 * A LISTA DE PRODUTOS DA TELA (o palco e o celular usam a mesma): o recorte da
 * lente, o fato de cada produto, as pilulas, os filtros, a busca, a ordem, as
 * folhas e a posicao que o cliente ve. Tudo sai do dado da casa (`useCasa`)
 * e das contas puras de `filtros.ts`; aqui so se junta e se guarda.
 *
 * O PRECO PROPRIO DO iFOOD da lente (a 2a linha diz "iFood R$ 69,90" quando
 * difere) vem da mesma consulta da ficha do canal (["channel-prices",
 * publicId], com product.view e settings.view): a conexao do iFood da loja da
 * lente, ou, em "Todas as marcas", a de cada loja (a frase leva a loja).
 * Comentario sem acento (catraca de i18n).
 */

export type ListaDeProdutos = {
  /** Os produtos da lente: o recorte da lente e, numa marca, os sem categoria que ela perde. */
  produtos: readonly Product[];
  fatos: ReadonlyMap<string, FatoDoProduto>;
  todos: readonly FatoDoProduto[];
  pilula: PilulaDeProdutos;
  contagem: Record<PilulaDeProdutos, number>;
  /** Os que passaram em tudo (pilula, painel, busca), em nenhuma ordem em especial. */
  visiveis: readonly FatoDoProduto[];
  folhas: readonly FolhaDaLista[];
  /** O total da pilula escolhida, sem painel nem busca ("Mostrando 8 de 61"). */
  totalDaPilula: number;
  filtrando: boolean;
  termo: string;
  achados: ReadonlyMap<string, AchadoDaBusca>;
  tambem: TambemEm | null;
  posicoes: ReadonlyMap<string, number>;
  /** As lojas onde o produto vende (so em "Todas as marcas"; vazio fora dela). */
  lojasDe: (produto: Product) => readonly string[];
  /** Os precos proprios do iFood que diferem do preco da loja. */
  precosNoCanal: (produto: Product) => readonly PrecoNoCanal[];
  /** A lente mostra mais de uma loja (e faz sentido o filtro de marca). */
  todasAsMarcas: boolean;
};

/* ---------- a busca e os filtros, guardados na casa ---------- */

/* O rascunho da casa (`campos`) vive enquanto a casa vive: abrir o produto
   desmonta o palco, e a volta encontra a busca e o "Filtrar e ordenar" como
   estavam. A troca de marca limpa (a casa limpa os rascunhos; o efeito abaixo
   zera a tela montada). */
const RASCUNHO_DA_BUSCA = "produtos.busca";
const RASCUNHO_DO_PAINEL = "produtos.painel";

const CHAVES_DE_TEXTO = ["venda", "falta", "foto", "tipo", "praca", "categoria", "escolhas", "marca"] as const;

/** O painel guardado em texto (o rascunho da casa guarda texto); o que nao for de filtro fica de fora. */
function lerPainel(texto: string | undefined): FiltrosDoPainel {
  if (!texto) return SEM_FILTROS;
  try {
    const lido: unknown = JSON.parse(texto);
    if (!lido || typeof lido !== "object") return SEM_FILTROS;
    const registro = lido as Record<string, unknown>;
    const painel: Record<string, unknown> = { ...SEM_FILTROS };
    for (const chave of CHAVES_DE_TEXTO) if (typeof registro[chave] === "string") painel[chave] = registro[chave];
    painel.nomeLongo = registro.nomeLongo === true;
    return painel as FiltrosDoPainel;
  } catch {
    return SEM_FILTROS;
  }
}

export type BuscaEPainel = {
  busca: string;
  setBusca: (texto: string) => void;
  painel: FiltrosDoPainel;
  setPainel: (filtros: FiltrosDoPainel) => void;
};

/** A busca e o painel "Filtrar e ordenar" da tela, guardados na casa enquanto ela vive. */
export function useBuscaEPainel(): BuscaEPainel {
  const { campos, data } = useCasa();
  const [busca, setBuscaCrua] = useState(() => campos.lerRascunho(RASCUNHO_DA_BUSCA) ?? "");
  const [painel, setPainelCru] = useState<FiltrosDoPainel>(() => lerPainel(campos.lerRascunho(RASCUNHO_DO_PAINEL)));
  const setBusca = useCallback(
    (texto: string) => {
      setBuscaCrua(texto);
      campos.guardarRascunho(RASCUNHO_DA_BUSCA, texto || undefined);
    },
    [campos],
  );
  const setPainel = useCallback(
    (filtros: FiltrosDoPainel) => {
      setPainelCru(filtros);
      campos.guardarRascunho(RASCUNHO_DO_PAINEL, filtrosLigados(filtros).length ? JSON.stringify(filtros) : undefined);
    },
    [campos],
  );
  /* Troca de marca com a lista a vista: filtro e busca zeram (a casa ja limpou o rascunho). */
  const marca = data.lens.activeBrandId;
  const marcaAntes = useRef(marca);
  useEffect(() => {
    if (marcaAntes.current === marca) return;
    marcaAntes.current = marca;
    setBuscaCrua("");
    setPainelCru(SEM_FILTROS);
  }, [marca]);
  return { busca, setBusca, painel, setPainel };
}

/* ---------- a serie do "Proximo (4 de 12)" ---------- */

type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;

/** O nome de um filtro ligado, como o botao da linha dos filtros diz ("Bar", "Sem foto"). */
export function rotuloDoFiltro(
  chave: FiltroLigado,
  filtros: FiltrosDoPainel,
  data: Pick<CasaContexto["data"], "stations" | "allCategories" | "lens">,
  t: Traduzir,
): string {
  switch (chave) {
    case "venda":
      return filtros.venda ? t(ROTULO_DA_VENDA[filtros.venda]) : "";
    case "falta":
      return filtros.falta ? t(ROTULO_DA_FALTA[filtros.falta]) : "";
    case "foto":
      return filtros.foto ? t(ROTULO_DA_FOTO[filtros.foto]) : "";
    case "tipo":
      return filtros.tipo ? t(ROTULO_DO_TIPO[filtros.tipo]) : "";
    case "praca":
      return filtros.praca === SEM_PRACA
        ? t("cardapio.casa.produtos.praca.sem")
        : (data.stations.find((praca) => praca.id === filtros.praca)?.name ?? "");
    case "categoria":
      return filtros.categoria === SEM_CATEGORIA
        ? t("cardapio.casa.produtos.categoria.sem")
        : (data.allCategories.find((categoria) => categoria.id === filtros.categoria)?.name ?? "");
    case "escolhas":
      return filtros.escolhas ? t(ROTULO_DAS_ESCOLHAS[filtros.escolhas]) : "";
    case "nomeLongo":
      return t(TITULO_DO_FILTRO.nomeLongo);
    default:
      return data.lens.brands.find((marca) => marca.id === filtros.marca)?.name ?? "";
  }
}

export type SerieDaLista = NonNullable<CasaChegada["serie"]>;

/**
 * A serie de quem abre um produto da lista (conceito 4.3, rodape; 5.1): sem
 * filtro nem busca, a categoria (ou a praca) da folha; com filtro ou busca, a
 * lista inteira de onde a pessoa veio, na ordem da tela, com o nome do que
 * filtra ("Proximo sem foto (2 de 4): Calzone").
 */
export function serieDaFolha(folha: FolhaDaLista, lista: ListaDeProdutos, nomeDoFiltro: string | null): SerieDaLista {
  if (!lista.filtrando) {
    return { ids: folha.fatos.map((fato) => fato.produto.id), tipo: "categoria", nome: folha.categoria?.name ?? folha.praca?.name };
  }
  return {
    ids: lista.folhas.flatMap((item) => item.fatos.map((fato) => fato.produto.id)),
    tipo: lista.termo ? "busca" : "filtro",
    nome: nomeDoFiltro ?? undefined,
  };
}

/**
 * O nome da serie com filtro ou busca: a busca ("com kuat"); uma pilula ou um
 * filtro so ("pausado", "sem foto", "em Bebidas"); mais de um, "do filtro".
 * Sem filtro nem busca, null (a serie e a categoria).
 */
export function useNomeDaSerie(lista: ListaDeProdutos, painel: FiltrosDoPainel, busca: string): string | null {
  const { t, i18n } = useTranslation();
  const { data, lugar } = useCasa();
  if (!lista.filtrando) return null;
  const termo = busca.replace(/\s+/g, " ").trim();
  if (lista.termo) return t("cardapio.casa.produtos.serie.busca", { termo });
  const filtros = painelComOEndereco(painel, lugar.filtro);
  const ligados = filtrosLigados(filtros);
  const pilula = lista.pilula === "tudo" ? null : lista.pilula;
  if (ligados.length + (pilula ? 1 : 0) !== 1) return t("cardapio.casa.produtos.serie.filtro");
  if (pilula) return t(SERIE_DA_PILULA[pilula]);
  const chave = ligados[0];
  if (!chave) return t("cardapio.casa.produtos.serie.filtro");
  const rotulo = rotuloDoFiltro(chave, filtros, data, t);
  const comNome =
    (chave === "praca" && filtros.praca !== SEM_PRACA) || (chave === "categoria" && filtros.categoria !== SEM_CATEGORIA) || chave === "marca";
  return comNome ? t("cardapio.casa.produtos.serie.em", { nome: rotulo }) : rotulo.toLocaleLowerCase(i18n.language);
}

type ConexaoDoPreco = { publicId: string; loja: string | null };

export function useListaDeProdutos(busca: string, painel: FiltrosDoPainel): ListaDeProdutos {
  const ctx = useCasa();
  const { i18n } = useTranslation();
  const { token } = useAuth();
  const { data, prontidao, conexoes, lugar, vitrine, pode, lojaDaLente } = ctx;
  const lente = data.lens;
  const marca = lente.activeBrandId;
  const todasAsMarcas = lente.enabled && marca === null && lente.brands.length > 1;

  /* Os produtos da lente sao a regra unica da ficha (`produtosDaLente`), a mesma do
     cartao "Nomes que nao cabem" de Canais. So o que ela le entra na conta: `data`
     nasce de novo a cada desenho da casa. */
  const produtosDaLoja = data.products;
  const todosOsProdutos = data.allProducts;
  const produtos = useMemo(
    () => produtosDaLente({ produtos: produtosDaLoja, todos: todosOsProdutos, marca }),
    [produtosDaLoja, todosOsProdutos, marca],
  );
  /* O limite do nome e o do cartao "Nomes que nao cabem" de Canais (a regra
     unica, `limiteDaLente`): a 99Food desconectada ou de outra loja nao corta
     a lente, e o "Ver os 2" de la mostra os mesmos 2 aqui. */
  const limite = limiteDaLente(conexoes, lojaDaLente, lente.enabled);
  const fatos = useMemo(
    () =>
      fatosDosProdutos({
        produtos,
        views: data.views,
        porProduto: prontidao.porProduto,
        gruposPorId: data.groupsById,
        pracas: data.stations,
        limiteDoNome: limite,
      }),
    [produtos, data.views, prontidao.porProduto, data.groupsById, data.stations, limite],
  );
  const todos = useMemo(() => [...fatos.values()], [fatos]);
  const contagem = useMemo(() => contagemDasPilulas(todos), [todos]);
  const pilula = pilulaDoFiltro(lugar.filtro);
  const filtros = useMemo<FiltrosDoPainel>(() => painelComOEndereco(painel, lugar.filtro), [lugar.filtro, painel]);
  const termo = termoDaBusca(busca);

  const { achados, visiveis, totalDaPilula } = useMemo(() => {
    const mapa = new Map<string, AchadoDaBusca>();
    const lista: FatoDoProduto[] = [];
    let total = 0;
    for (const fato of todos) {
      if (!passaNaPilula(fato, pilula)) continue;
      total += 1;
      if (!passaNoPainel(fato, filtros)) continue;
      const achado = buscarNoProduto(fato.produto, termo, data.groupsById);
      if (!achado) continue;
      if (termo) mapa.set(fato.produto.id, achado);
      lista.push(fato);
    }
    return { achados: mapa, visiveis: lista, totalDaPilula: total };
  }, [todos, pilula, filtros, termo, data.groupsById]);

  const painelLigado = Object.values(filtros).some((valor) => valor !== null && valor !== false);
  const filtrando = pilula !== "tudo" || painelLigado || termo !== "";
  const comparar = useMemo(() => compararPelaOrdem(lugar.ordem, i18n.language), [lugar.ordem, i18n.language]);
  const folhas = useMemo(
    () =>
      folhasDaLista({
        visiveis,
        todos,
        categorias: data.categories,
        pracas: data.stations,
        agrupar: lugar.agrupar,
        filtrando,
        comparar,
      }),
    [visiveis, todos, data.categories, data.stations, lugar.agrupar, filtrando, comparar],
  );

  const tambem = useMemo(() => tambemEm(termo, produtos, data.groupsById), [termo, produtos, data.groupsById]);

  /* A posicao na loja: a da lente; em "Todas as marcas", a da loja principal e
     a de cada marca (a categoria fica com a da loja em que aparece). */
  const lojasDaPosicao = useMemo<(string | null)[]>(() => {
    if (marca && marca !== MAIN_STORE_ID) return [marca];
    if (!todasAsMarcas) return [null];
    return [null, ...lente.brands.filter((loja) => loja.id !== MAIN_STORE_ID).map((loja) => loja.id)];
  }, [marca, todasAsMarcas, lente.brands]);
  const posicoes = useMemo(() => {
    /* A lente ja tem a vitrine da loja dela montada: so "Todas" monta as outras. */
    if (lojasDaPosicao.length === 1 && !todasAsMarcas) {
      const mapa = new Map<string, number>();
      vitrine.categorias.forEach((categoria, indice) => {
        if (!mapa.has(categoria.id)) mapa.set(categoria.id, indice + 1);
      });
      return mapa;
    }
    return posicoesNaLoja({
      produtos: data.allProducts,
      categorias: data.allCategories,
      gruposPorId: data.groupsById,
      pracas: data.stations,
      lojas: lojasDaPosicao,
    });
  }, [lojasDaPosicao, todasAsMarcas, vitrine, data.allProducts, data.allCategories, data.groupsById, data.stations]);

  const lojas = lente.brands;
  const lojasDe = useMemo(() => {
    const cache = new Map<string, readonly string[]>();
    return (produto: Product) => {
      if (!todasAsMarcas) return [];
      const ja = cache.get(produto.id);
      if (ja) return ja;
      const nomes = lojasDoProduto(produto, lojas);
      cache.set(produto.id, nomes);
      return nomes;
    };
  }, [todasAsMarcas, lojas]);

  /* As conexoes do iFood que importam para a lente (a frase do preco proprio). */
  const doPreco = useMemo<ConexaoDoPreco[]>(() => {
    if (!pode.ver || !pode.verConfig) return [];
    const rodam = conexoes.filter((conexao) => conexao.provedor === "ifood" && (conexao.papel === "publica" || conexao.papel === "so-pedidos"));
    if (todasAsMarcas) return rodam.map((conexao) => ({ publicId: conexao.publicId, loja: conexao.loja }));
    const loja = marca ?? MAIN_STORE_ID;
    const daLente = rodam.find((conexao) => storeOfSaved(conexao.loja) === loja);
    return daLente ? [{ publicId: daLente.publicId, loja: null }] : [];
  }, [pode.ver, pode.verConfig, conexoes, todasAsMarcas, marca]);
  /* `combine` estavel: o resultado so muda de identidade quando uma lista muda. */
  const juntarListas = useCallback(
    (resultados: readonly { data?: ChannelPriceList }[]) => resultados.map((resultado) => resultado.data ?? null),
    [],
  );
  const listas = useQueries({
    queries: doPreco.map((conexao) => ({
      queryKey: ["channel-prices", conexao.publicId],
      queryFn: () => api.channelPrices(token as string, conexao.publicId),
      enabled: Boolean(token),
    })),
    combine: juntarListas,
  });
  const precosNoCanal = useMemo(() => {
    const porConexao = doPreco.map((conexao, indice) => ({
      conexao,
      nomeDaLoja: todasAsMarcas ? (lojas.find((loja) => loja.id === storeOfSaved(conexao.loja))?.name ?? null) : null,
      linhas: new Map((listas[indice]?.products ?? []).map((linha) => [linha.productId, linha])),
    }));
    return (produto: Product): readonly PrecoNoCanal[] => {
      const saida: PrecoNoCanal[] = [];
      for (const { conexao, nomeDaLoja, linhas } of porConexao) {
        if (todasAsMarcas && !productInBrand(produto, storeOfSaved(conexao.loja))) continue;
        const linha = linhas.get(produto.id);
        if (!linha || typeof linha.channelPriceCents !== "number" || linha.channelPriceCents === produto.priceCents) continue;
        saida.push({ loja: nomeDaLoja, centavos: linha.channelPriceCents });
      }
      return saida;
    };
  }, [listas, doPreco, todasAsMarcas, lojas]);

  return useMemo(
    () => ({
      produtos,
      fatos,
      todos,
      pilula,
      contagem,
      visiveis,
      folhas,
      totalDaPilula,
      filtrando,
      termo,
      achados,
      tambem,
      posicoes,
      lojasDe,
      precosNoCanal,
      todasAsMarcas,
    }),
    [produtos, fatos, todos, pilula, contagem, visiveis, folhas, totalDaPilula, filtrando, termo, achados, tambem, posicoes, lojasDe, precosNoCanal, todasAsMarcas],
  );
}
