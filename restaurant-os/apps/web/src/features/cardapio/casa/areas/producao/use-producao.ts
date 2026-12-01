import { useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type KitchenStation, type KitchenStationType, type Product } from "../../../../../lib/api";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import type { CatalogItem } from "../../../model/historico";
import { useCasa } from "../../casa-contexto";
import {
  bandejasDaProducao,
  contasDaFilial,
  itensDaTroca,
  posicaoDaNova,
  pracasEmOrdem,
  trocaDeOrdem,
  type BandejaDaProducao,
  type ContasDaFilial,
} from "./perguntas";

/*
 * AS BANDEJAS E AS ACOES DE PRODUCAO (conceito 4.7). Tudo grava pelas acoes
 * da casa (o selo do resumo, a recusa no lugar e o Desfazer):
 *   - praca: ligar, nome, tipo e ordem por `catalog.patch` e
 *     `catalog.patchMany` (entidade "station"); a praca nova por
 *     POST /kitchen-stations, por fora das acoes, entao pela casa
 *     (`gravacao.acompanhar`: o selo diz "Salvando" e a saida espera), nunca
 *     no meio de uma troca de login; a recusa dela, que a bandeja de criacao
 *     diz no lugar, entra no selo pela casa tambem ("praca:nova",
 *     `useFalhaPorFora`, o gancho da casa em use-gravacao.ts, sobre
 *     `gravacao.registrarFalha`), e a bandeja aberta
 *     mora na casa nesta visita (`useBandejaDeCriacao`): a largura que troca
 *     a arvore nao fecha a bandeja nem apaga a recusa do selo;
 *   - produto: o tempo de um por `actions.setField` ("prep"); a praca de um
 *     pelo lote da casa (`bulk.runMany` "station" com um produto so), que nao
 *     e otimista: a linha so viaja para a outra bandeja depois do sim do
 *     servidor. Otimista, a linha mudava de bandeja na hora (outra lista,
 *     outra montagem) e a recusa morria com a montagem que pediu; pelo lote,
 *     a recusa fica na linha, que nao saiu do lugar, e a casa registra o
 *     "Tentar de novo" da pergunta de saida ("lote:station:ID"). Varios pelo
 *     mesmo lote ("prep" e "station"); "Pausar os 34" e "Voltar os 34" pelo
 *     lote do servidor.
 * As bandejas leem os produtos da lente (a marca recorta o que se ve) e as
 * pracas da filial (a cozinha e uma so). As perguntas de desligar e de mudar
 * a padrao contam a FILIAL (`filial`): desligar a Cozinha numa marca trava os
 * produtos dela nas outras lojas tambem, e a frase diz o alcance. A conta e
 * uma so (`contasDaFilial`, perguntas.ts), a mesma da chave da praca em
 * Produtos (`contasDaPraca`, publico.ts).
 * Comentario sem acento (catraca de i18n).
 */

export function useBandejas(): { bandejas: readonly BandejaDaProducao[]; pracas: readonly KitchenStation[]; filial: ContasDaFilial } {
  const { data } = useCasa();
  const { products, allProducts, stations, views, groupsById, lens } = data;
  const marcaDaLente = lens.activeBrandId;
  const pracas = useMemo(() => pracasEmOrdem(stations), [stations]);
  const bandejas = useMemo(
    () => bandejasDaProducao({ produtos: products, pracas: stations, vende: (produto) => views.get(produto.id)?.state?.state === "SELLING" }),
    [products, stations, views],
  );
  /* As perguntas contam a filial pela conta unica (a da chave da praca em Produtos, `contasDaPraca`). */
  const filial = useMemo(
    () => contasDaFilial({ products, allProducts, stations, views, groupsById, lens: { activeBrandId: marcaDaLente } }),
    [products, allProducts, stations, views, groupsById, marcaDaLente],
  );
  return { bandejas, pracas, filial };
}

/* ---------- a falha por fora, no selo da casa ---------- */

/* O gancho e o da casa (use-gravacao.ts), o mesmo do Custo: a praca nova
   registra a recusa por ele ("praca:nova"). */
export { useFalhaPorFora } from "../../use-gravacao";

/* ---------- a bandeja de criacao aberta, na casa ---------- */

/** A chave, na casa, da bandeja de criacao aberta: o valor e a visita em que ela abriu. */
const RASCUNHO_DA_BANDEJA = "producao.nova.aberta";

export type BandejaDeCriacao = {
  criando: boolean;
  /** Ela voltou aberta sozinha (a largura trocou a arvore), sem ninguem abrir agora: o foco so vai ao nome se estava nele. */
  restaurada: boolean;
  abrir: () => void;
  fechar: () => void;
};

/**
 * A bandeja de criacao da praca nova aberta mora na casa nesta visita (plano
 * 2.3; conceito 4.11, "Mudar a largura da janela": o texto digitado e o foco
 * continuam). A largura que troca a arvore (o palco e o celular) a traz de
 * volta aberta, com o nome e a recusa do servidor (NovaPraca), e o selo segue
 * dizendo "Nao foi salvo" (conceito 3.3: o selo so volta a "Tudo salvo"
 * quando a gravacao passa). Sair da area e voltar e outra visita: ela comeca
 * fechada.
 */
export function useBandejaDeCriacao(): BandejaDeCriacao {
  const { campos, coluna } = useCasa();
  const { visita } = coluna;
  const [estado, setEstado] = useState(() => ({ criando: campos.lerRascunho(RASCUNHO_DA_BANDEJA) === String(visita), restaurada: true }));
  const abrir = useCallback(() => {
    campos.guardarRascunho(RASCUNHO_DA_BANDEJA, String(visita));
    setEstado({ criando: true, restaurada: false });
  }, [campos, visita]);
  const fechar = useCallback(() => {
    campos.guardarRascunho(RASCUNHO_DA_BANDEJA, undefined);
    setEstado({ criando: false, restaurada: false });
  }, [campos]);
  return { criando: estado.criando, restaurada: estado.criando && estado.restaurada, abrir, fechar };
}

type Rotulo = { key: string; params: Record<string, string | number> };

const HISTORICO = {
  ligou: "cardapio.casa.producao.historico.ligou",
  desligou: "cardapio.casa.producao.historico.desligou",
  nome: "cardapio.casa.producao.historico.nome",
  tipo: "cardapio.casa.producao.historico.tipo",
  ordem: "cardapio.casa.producao.historico.ordem",
  criou: "cardapio.casa.producao.historico.criou",
  tempo: "cardapio.casa.producao.historico.tempo",
} as const;

export type SaidaDaPraca = { ok: true; praca: KitchenStation } | { ok: false; erro: string };

/** O resultado de uma troca de ordem: null quando nem comecou (sem vez, sem permissao). */
export type SaidaDaOrdem = { ok: true } | { ok: false; motivo: string } | null;

/*
 * OS GESTOS DE ORDEM RECUSADOS. A recusa de cada praca num lote de ordem mora
 * na casa ("station:ID:lote", `catalog.errorOf`), e a casa sabe tenta-la de
 * novo na pergunta de saida: reenvia so os itens que continuam recusados, com
 * o numero pedido no gesto. O "Tentar de novo" no lugar faz o mesmo envio, e
 * para isso o gesto (os itens pedidos e a frase do historico) fica guardado
 * aqui, fora dos componentes: a cabeca que remonta (sair e voltar a area) e a
 * vizinha que tambem falhou tentam o mesmo. Recontar a troca a partir da
 * ordem de agora (meio aplicada numa falha parcial) moveria de novo, em vez
 * de reenviar. So este arquivo grava lote de ordem de praca, entao toda
 * recusa "station:ID:lote" tem o gesto dela aqui; o gesto sai quando o item
 * passa.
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

export function useAcoesDaProducao() {
  const { catalog, actions, bulk, gravacao, data } = useCasa();
  const { acompanhar } = gravacao;
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { stations } = data;

  const alvo = useCallback((praca: KitchenStation) => ({ entity: "station" as const, id: praca.id, name: praca.name }), []);
  const rotulo = useCallback((key: string, nome: string): Rotulo => ({ key, params: { name: nome } }), []);

  const ligar = useCallback(
    (praca: KitchenStation, ligada: boolean) =>
      catalog.patch(alvo(praca), { isActive: praca.isActive }, { isActive: ligada }, "active", rotulo(ligada ? HISTORICO.ligou : HISTORICO.desligou, praca.name)),
    [catalog, alvo, rotulo],
  );

  const renomear = useCallback(
    (praca: KitchenStation, nome: string) => catalog.patch(alvo(praca), { name: praca.name }, { name: nome }, "name", rotulo(HISTORICO.nome, praca.name)),
    [catalog, alvo, rotulo],
  );

  const mudarTipo = useCallback(
    (praca: KitchenStation, tipo: KitchenStationType) => catalog.patch(alvo(praca), { type: praca.type }, { type: tipo }, "type", rotulo(HISTORICO.tipo, praca.name)),
    [catalog, alvo, rotulo],
  );

  /** Manda os itens de um gesto de ordem; guarda o gesto dos que o servidor recusou. */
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

  /** Move a praca uma casa: as trocas de `orderPatches`, num lote de catalogo com um Desfazer so. */
  const mover = useCallback(
    (praca: KitchenStation, passo: -1 | 1): Promise<SaidaDaOrdem> =>
      mandarOrdem(itensDaTroca(trocaDeOrdem(stations, praca.id, passo), stations), rotulo(HISTORICO.ordem, praca.name)),
    [mandarOrdem, stations, rotulo],
  );

  /** A recusa da ordem desta praca tem o que tentar de novo (o gesto que ela pediu). */
  const temTentativaDaOrdem = useCallback((pracaId: string) => gestosRecusados.has(pracaId), []);

  /** "Tentar de novo" da ordem: reenvia so os itens do gesto que continuam recusados (o mesmo que a pergunta de saida faz). */
  const tentarOrdem = useCallback(
    (pracaId: string): Promise<SaidaDaOrdem> => {
      const gesto = gestosRecusados.get(pracaId);
      if (!gesto) return Promise.resolve(null);
      const ainda = gesto.itens.filter((item) => catalog.errorOf(item.entity, item.id, "lote"));
      return ainda.length ? mandarOrdem(ainda, gesto.rotulo) : Promise.resolve(null);
    },
    [catalog, mandarOrdem],
  );

  /** A praca nova (POST /kitchen-stations) depois de todas, ligada; entra no historico sem Desfazer. */
  const criar = useCallback(
    async (nome: string, tipo: KitchenStationType): Promise<SaidaDaPraca> => {
      if (!token || authenticationTransitionPending()) return { ok: false, erro: "" };
      return acompanhar(async (): Promise<SaidaDaPraca> => {
        try {
          const praca = await api.createKitchenStation(token, { name: nome, type: tipo, isActive: true, sortOrder: posicaoDaNova(stations) });
          catalog.note(rotulo(HISTORICO.criou, praca.name), { entity: "station", id: praca.id, name: praca.name });
          await Promise.all([queryClient.invalidateQueries({ queryKey: ["kitchen-stations"] }), queryClient.invalidateQueries({ queryKey: ["products"] })]);
          return { ok: true, praca };
        } catch (falha) {
          return { ok: false, erro: catalog.messageOf(falha) };
        }
      });
    },
    [token, acompanhar, stations, catalog, rotulo, queryClient],
  );

  const mudarTempo = useCallback(
    (produto: Product, minutos: number) =>
      actions.setField(produto, "prep", { preparationTimeMinutes: minutos }, rotulo(HISTORICO.tempo, produto.name)),
    [actions, rotulo],
  );

  /**
   * "Mudar de praca" de uma linha: o lote da casa com um produto so. Verdadeiro
   * so quando o servidor aceitou este produto; o lote que nem comecou (outro
   * rodando, troca de login) e falso, como a acao que nao teve a vez.
   */
  const mudarPraca = useCallback(
    async (produto: Product, praca: KitchenStation) => {
      const saida = await bulk.runMany("station", [produto], () => praca.id, praca.name);
      return Boolean(saida && !saida.keepIds.includes(produto.id) && !saida.lines.some((linha) => linha.tone === "bad"));
    },
    [bulk],
  );

  return {
    ligar,
    renomear,
    mudarTipo,
    mover,
    temTentativaDaOrdem,
    tentarOrdem,
    criar,
    mudarTempo,
    mudarPraca,
    pausarOuVoltar: bulk.runServer,
    mandarVarios: bulk.runMany,
    errorOf: catalog.errorOf,
    isPending: catalog.isPending,
  };
}
