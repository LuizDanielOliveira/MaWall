import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Category, Modifier, ModifierGroup, Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { flavorKey } from "../../../../../components/menu/flavor-matrix";
import { formatMoney } from "../../../model/dinheiro";
import type { CatalogItem } from "../../../model/historico";
import { scopeProducts } from "../../../model/lojas";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { familiasDe, listasDaLoja, listasSemProduto, rotulosDasListas, type FamiliaDeSabores, type ListaDeSabores } from "./familias";
import { colunasDaFamilia, linhasDaGrade, nomesDoLote, saboresDoLote, type ColunaDaGrade, type LinhaDaGrade } from "./grade";

/*
 * OS SABORES DE UMA LOJA E AS ACOES DA GRADE (conceito 4.4). O palco e a
 * camada do celular leem daqui as mesmas listas, familias e colunas, e gravam
 * pelas mesmas acoes da casa:
 *   - preco de uma celula: `catalog.patch` da opcao (o historico e o
 *     Desfazer da casa); a celula vazia cria o sabor naquela lista
 *     (`pagina.addOption`, como sabor);
 *   - pausar ou voltar a vender em varias listas, nome, recheio, foto e o
 *     reajuste: `catalog.patchMany` (um Desfazer so para tudo), nunca o
 *     "esgotar por nome" do servidor, que nao volta;
 *   - o multiplicador do tamanho: `catalog.patch` da opcao do grupo Tamanho
 *     (o mesmo valor que Complementos mostra).
 * O rotulo do historico (o retorno no lugar e "Mudancas desta visita") diz o
 * nome curto do sabor (`nomeCurto`, regua unica 11).
 * Em "Todas as marcas" a grade pede uma loja (as listas sao de cada marca):
 * a escolha vale so aqui e nao troca a lente.
 * Comentario sem acento (catraca de i18n).
 */

export type LojaDosSabores = { id: string; nome: string };

const SEM_LISTAS: readonly string[] = [];

export type SaboresDaLoja = {
  /** A lente esta em "Todas as marcas": a grade pede uma loja. */
  todas: boolean;
  lojas: readonly LojaDosSabores[];
  loja: string | null;
  /** Os produtos da loja das listas (em "Todas as marcas", os da loja escolhida). */
  produtos: readonly Product[];
  listas: readonly ListaDeSabores[];
  familias: readonly FamiliaDeSabores[];
};

/** As listas e as familias da loja da lente (ou da escolhida em "Todas as marcas"). */
export function useSaboresDaLoja(lojaEscolhida: string | null, extras: readonly string[]): SaboresDaLoja {
  const { data } = useCasa();
  const lente = data.lens;
  const todas = lente.enabled && lente.activeBrandId === null;
  const lojas = useMemo<LojaDosSabores[]>(() => lente.brands.map((marca) => ({ id: marca.id, nome: marca.name })), [lente.brands]);
  const chaveDosExtras = extras.join("|");
  /* Em "Todas as marcas", a lista pedida pelo endereco escolhe a loja que a
     usa (quem veio da pizza da Dom Vitorio ve a grade da Dom Vitorio). */
  const lojaDaPedida = useMemo(() => {
    if (!todas || lojaEscolhida || !chaveDosExtras) return null;
    const pedidas = chaveDosExtras.split("|").filter(Boolean);
    const usa = (marca: string) =>
      listasDaLoja({ produtos: scopeProducts(data.allProducts, marca), categorias: data.allCategories, gruposPorId: data.groupsById, extras: [] }).some(
        (lista) => pedidas.includes(lista.id),
      );
    return lojas.find((marca) => usa(marca.id))?.id ?? null;
  }, [todas, lojaEscolhida, chaveDosExtras, lojas, data.allProducts, data.allCategories, data.groupsById]);
  const loja = todas
    ? lojaEscolhida && lojas.some((item) => item.id === lojaEscolhida)
      ? lojaEscolhida
      : (lojaDaPedida ?? lojas[0]?.id ?? MAIN_STORE_ID)
    : lente.activeBrandId;
  const produtos = useMemo(() => (todas ? scopeProducts(data.allProducts, loja) : data.products), [todas, data.allProducts, data.products, loja]);
  const principal = !lente.enabled || loja === null || loja === MAIN_STORE_ID;
  const semProduto = useMemo(() => listasSemProduto(data.groupsById, data.allProducts), [data.groupsById, data.allProducts]);
  const orfas = principal ? semProduto : SEM_LISTAS;
  /* A lista pedida entra como extra so quando nenhum produto da filial a usa:
     a lista de outra marca nunca aparece (nem se edita) na grade desta; as
     ligadas a produtos desta loja ja entram pelos produtos. */
  const extrasDaLoja = chaveDosExtras
    .split("|")
    .filter((id) => id && semProduto.includes(id))
    .join("|");
  const listas = useMemo(
    () =>
      listasDaLoja({
        produtos,
        categorias: data.allCategories,
        gruposPorId: data.groupsById,
        extras: [...extrasDaLoja.split("|").filter(Boolean), ...orfas],
      }),
    [produtos, data.allCategories, data.groupsById, extrasDaLoja, orfas],
  );
  const familias = useMemo(() => familiasDe(listas), [listas]);
  return { todas, lojas, loja, produtos, listas, familias };
}

export type SaborNaFamilia = { familia: ColunaDaGrade[]; linha: LinhaDaGrade; celula: { coluna: ColunaDaGrade; opcao: Modifier } };

/**
 * O sabor de uma opcao na familia da loja cujos produtos usam a lista dela:
 * as listas da familia (as escondidas inclusive), a linha do sabor e a celula
 * da opcao. Cada marca tem as suas listas: a familia nunca junta o sabor de
 * mesmo nome de outra marca. Null quando nenhuma loja usa a lista (a lista
 * sem produto) ou a opcao nao esta nela.
 */
export function saborNaFamilia(
  dados: {
    lens: { enabled: boolean; brands: readonly { id: string }[] };
    allProducts: readonly Product[];
    allCategories: readonly Category[];
    groupsById: ReadonlyMap<string, ModifierGroup>;
  },
  grupoId: string,
  opcaoId: string,
): SaborNaFamilia | null {
  const lojas: (string | null)[] = dados.lens.enabled ? [MAIN_STORE_ID, ...dados.lens.brands.map((marca) => marca.id)] : [null];
  for (const loja of lojas) {
    const produtos = loja === null ? dados.allProducts : scopeProducts(dados.allProducts, loja);
    const listas = listasDaLoja({ produtos, categorias: dados.allCategories, gruposPorId: dados.groupsById, extras: [] });
    const familia = familiasDe(listas).find((item) => item.listas.some((lista) => lista.id === grupoId));
    if (!familia) continue;
    const colunas = colunasVisiveis(familia, true, []);
    const coluna = colunas.find((item) => item.id === grupoId);
    const linha = linhasDaGrade(colunas).find((item) => item.cells[grupoId]?.id === opcaoId);
    const opcao = linha?.cells[grupoId];
    if (coluna && linha && opcao) return { familia: colunas, linha, celula: { coluna, opcao } };
  }
  return null;
}

/** As colunas da familia que a grade mostra (a lista sem pizza a venda so com "Mostrar", ou quando foi pedida). */
export function colunasVisiveis(familia: FamiliaDeSabores | null, mostrarEscondidas: boolean, pedidas: readonly string[]): ColunaDaGrade[] {
  if (!familia) return [];
  const rotulos = rotulosDasListas(familia.listas, familia.nome);
  const visiveis = new Set(familia.listas.filter((lista) => mostrarEscondidas || lista.aVenda || pedidas.includes(lista.id)).map((lista) => lista.id));
  return colunasDaFamilia(familia, rotulos, visiveis);
}

/** As familias com alguma lista a vista. */
export function familiasVisiveis(familias: readonly FamiliaDeSabores[], mostrarEscondidas: boolean, pedidas: readonly string[]): FamiliaDeSabores[] {
  return familias.filter((familia) => familia.listas.some((lista) => mostrarEscondidas || lista.aVenda || pedidas.includes(lista.id)));
}

/** Quantas listas estao escondidas (sem pizza a venda) na loja. */
export function listasEscondidas(listas: readonly ListaDeSabores[], pedidas: readonly string[]): number {
  return listas.filter((lista) => !lista.aVenda && !pedidas.includes(lista.id)).length;
}

/** O item de lote de uma opcao (o antes e o depois so dos campos que mudam). */
function itemDaOpcao(coluna: Pick<ColunaDaGrade, "id">, opcao: Modifier, depois: Partial<Modifier>): CatalogItem {
  const antes: Record<string, unknown> = {};
  for (const campo of Object.keys(depois) as (keyof Modifier)[]) antes[campo] = opcao[campo] ?? null;
  return { entity: "modifier", id: opcao.id, groupId: coluna.id, name: opcao.name, before: antes, after: { ...depois } };
}

/** As celulas da linha nas colunas dadas. */
export function celulasDaLinha(linha: LinhaDaGrade, colunas: readonly ColunaDaGrade[]): { coluna: ColunaDaGrade; opcao: Modifier }[] {
  return colunas.flatMap((coluna) => {
    const opcao = linha.cells[coluna.id];
    return opcao ? [{ coluna, opcao }] : [];
  });
}

/**
 * As celulas do sabor em todas as listas da familia, as escondidas inclusive
 * (a linha foi montada so com as listas a vista): o sabor se acha pela chave
 * do nome, como a grade casa os nomes.
 */
export function celulasNaFamilia(linha: LinhaDaGrade, colunas: readonly ColunaDaGrade[]): { coluna: ColunaDaGrade; opcao: Modifier }[] {
  return colunas.flatMap((coluna) => {
    const opcao = linha.cells[coluna.id] ?? coluna.grupo.modifiers.find((item) => flavorKey(item.name) === linha.key);
    return opcao ? [{ coluna, opcao }] : [];
  });
}

export function useAcoesDosSabores() {
  const { catalog, pagina } = useCasa();
  const { t, i18n } = useTranslation();
  const idioma = i18n.language;

  const gravarPreco = useCallback(
    (coluna: ColunaDaGrade, opcao: Modifier, nome: string, centavos: number) =>
      catalog.patch(
        { entity: "modifier", id: opcao.id, groupId: coluna.id, name: opcao.name },
        { priceCents: opcao.priceCents },
        { priceCents: centavos },
        "price",
        { key: "cardapio.casa.sabores.historico.preco", params: { name: nomeCurto(nome), lista: coluna.rotulo, preco: formatMoney(centavos) } },
      ),
    [catalog],
  );

  /** A celula vazia: cria o sabor naquela lista (como sabor, no historico). */
  const criarNaLista = useCallback((coluna: ColunaDaGrade, nome: string, centavos: number) => pagina.addOption(coluna.grupo, nome, centavos, true), [pagina]);

  /** Pausar (ativo falso) ou voltar a vender nas celulas dadas; as que ja estao assim ficam de fora. */
  const mudarVenda = useCallback(
    (celulas: readonly { coluna: ColunaDaGrade; opcao: Modifier }[], nome: string, ativo: boolean) => {
      const itens = celulas.filter(({ opcao }) => opcao.isActive !== ativo).map(({ coluna, opcao }) => itemDaOpcao(coluna, opcao, { isActive: ativo }));
      if (!itens.length) return Promise.resolve(null);
      if (itens.length === 1) {
        const [unico] = itens;
        const coluna = celulas.find((celula) => celula.opcao.id === unico.id)?.coluna;
        return catalog
          .patch(
            { entity: "modifier", id: unico.id, groupId: unico.groupId, name: unico.name },
            unico.before,
            unico.after,
            "active",
            { key: ativo ? "cardapio.casa.sabores.historico.voltaUma" : "cardapio.casa.sabores.historico.pausaUma", params: { name: nomeCurto(nome), lista: coluna?.rotulo ?? "" } },
          )
          .then((ok) => (ok ? { feitos: 1, recusados: 0, motivo: null as string | null } : { feitos: 0, recusados: 1, motivo: null as string | null }));
      }
      return catalog
        .patchMany(itens, { key: ativo ? "cardapio.casa.sabores.historico.volta" : "cardapio.casa.sabores.historico.pausa", params: { name: nomeCurto(nome) } })
        .then((saida) => (saida ? { feitos: saida.done.length, recusados: saida.failed.length, motivo: saida.reason } : null));
    },
    [catalog],
  );

  /**
   * "Pausar os 5" / "Voltar a vender os 5" (Selecionar): as celulas das linhas
   * marcadas, num lote so. O historico diz os sabores pelo nome ("Pausou
   * Abobrinha, Atum II e mais 3"), e nao a contagem do lote, que conta celulas
   * (uma por lista).
   */
  const mudarVendaEmLote = useCallback(
    (celulas: readonly { coluna: ColunaDaGrade; opcao: Modifier }[], ativo: boolean) => {
      const itens = celulas.filter(({ opcao }) => opcao.isActive !== ativo).map(({ coluna, opcao }) => itemDaOpcao(coluna, opcao, { isActive: ativo }));
      if (!itens.length) return Promise.resolve(null);
      const nomes = nomesDoLote(saboresDoLote(itens).map(nomeCurto), (chave, params) => t(chave, params), idioma);
      return catalog.patchMany(itens, { key: ativo ? "cardapio.casa.sabores.historico.loteVolta" : "cardapio.casa.sabores.historico.lotePausa", params: { nomes } });
    },
    [catalog, t, idioma],
  );

  /**
   * O mesmo campo em todas as celulas da linha (nome, recheio, foto): um lote
   * so, um Desfazer so. Diz se todas gravaram e, quando alguma foi recusada, a
   * frase do servidor (o nome que ja existe numa das listas, por exemplo).
   */
  const mudarNaLinha = useCallback(
    (
      celulas: readonly { coluna: ColunaDaGrade; opcao: Modifier }[],
      depois: Partial<Modifier>,
      rotulo: { key: string; params: Record<string, string | number> },
    ): Promise<{ ok: boolean; motivo: string | null }> => {
      const campos = Object.keys(depois) as (keyof Modifier)[];
      const itens = celulas
        .filter(({ opcao }) => campos.some((campo) => (opcao[campo] ?? null) !== (depois[campo] ?? null)))
        .map(({ coluna, opcao }) => itemDaOpcao(coluna, opcao, depois));
      if (!itens.length) return Promise.resolve({ ok: true, motivo: null });
      return catalog.patchMany(itens, rotulo).then((saida) => ({
        ok: Boolean(saida && !saida.failed.length),
        motivo: saida && saida.failed.length ? saida.reason : null,
      }));
    },
    [catalog],
  );

  /** O reajuste: um lote com o preco novo de cada celula. */
  const reajustar = useCallback(
    (precos: readonly { coluna: ColunaDaGrade; opcao: Modifier; centavos: number }[]) => {
      const itens = precos.filter(({ opcao, centavos }) => opcao.priceCents !== centavos).map(({ coluna, opcao, centavos }) => itemDaOpcao(coluna, opcao, { priceCents: centavos }));
      if (!itens.length) return Promise.resolve(null);
      return catalog.patchMany(itens, { key: "cardapio.casa.sabores.historico.reajuste", params: {} });
    },
    [catalog],
  );

  /** O multiplicador de uma opcao do grupo Tamanho, em pontos-base (6000 = 0,60). */
  const mudarMultiplicador = useCallback(
    (grupoId: string, opcao: Modifier, bps: number) =>
      catalog.patch(
        { entity: "modifier", id: opcao.id, groupId: grupoId, name: opcao.name },
        { priceMultiplierBps: opcao.priceMultiplierBps ?? 10_000 },
        { priceMultiplierBps: bps },
        "multiplier",
        { key: "cardapio.casa.sabores.historico.multiplicador", params: { name: nomeCurto(opcao.name) } },
      ),
    [catalog],
  );

  return {
    gravarPreco,
    criarNaLista,
    mudarVenda,
    mudarVendaEmLote,
    mudarNaLinha,
    reajustar,
    mudarMultiplicador,
    isPending: catalog.isPending,
    errorOf: catalog.errorOf,
  };
}

