import { Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Lock, Smartphone, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CatalogIdentityBoundary } from "../../../components/menu/CatalogIdentityBoundary";
import { MenuNavigationContext } from "../../../components/menu/menu-navigation";
import { RemoteDataGroup } from "../../../components/remote-data/RemoteDataGroup";
import type { Modifier, ModifierGroup, Product } from "../../../lib/api";
import { reportClientError } from "../../../lib/client-error-telemetry";
import { retryableLazyComponent, retryRejectedLazy } from "../../../lib/retryable-lazy";
import { Button } from "../../../ui/components/Button";
import type { CardapioScreenProps } from "../CardapioScreen";
import { useBulkActions } from "../hooks/use-bulk-actions";
import { useCardapioActions } from "../hooks/use-cardapio-actions";
import { useCardapioData } from "../hooks/use-cardapio-data";
import { useCatalogActions } from "../hooks/use-catalog-actions";
import { desfazerPelaAcao, useDesfazerVarios, useHistory } from "../hooks/use-history";
import { isTypingTarget, modalOpen, useUndoKey } from "../hooks/use-undo-key";
import type { HistoryEntry } from "../model/historico";
import { usePaginaActions } from "../pagina/use-pagina-actions";
import {
  CasaProvedor,
  useCasa,
  type CasaAreaId,
  type CasaBlocoId,
  type CasaContexto,
  type CasaLargura,
  type CasaLugar,
  type CasaMarcaNoCelular,
  type CasaObjeto,
  type CasaOpcoesDeIr,
  type CasaPaginaId,
  type CasaPreviaDePreco,
} from "./casa-contexto";
import { useConexoes, useLojaDaLente, useProntidao, useSemConfirmacaoNosCanais, useTemInsumos } from "./casa-dados";
import {
  criarTentativas,
  focarCampo,
  useCatalogoDaCasa,
  useGravacaoDaCasa,
  useLoteDaCasa,
  usePaginaDaCasa,
  useSemTrocarDigitando,
} from "./casa-gravacao-resumo";
import { useLarguraDaCasa } from "./casa-largura";
import { CasaShell } from "./casa-pecas";
import { usePodeDaCasa } from "./casa-permissoes";
import { AREAS, PRE_CARGA, areaDe, blocoDe, paginaDe, type CasaAreaDef, type CasaPaginaDef } from "./casa-registro";
import { baseDoLugar, destinoDaArea, destinoDaTrocaDeLoja, objetoDoLugar, rotearToque, useIrPelaGuarda, useLugarEChegadaDaCasa, type ObjetosDaCasa } from "./casa-rota";
import { ColunaDaCasa } from "./coluna/ColunaDaCasa";
import type { EspelhoAlvo } from "./espelho/EspelhoLoja";
import { useVitrine } from "./espelho/use-vitrine";
import { semMovimento } from "./movimento/voo";
import { CascaDoCelular } from "./pecas/CascaDoCelular";
import { TopoDoCelular } from "./trilho/ResumoDoTrilho";
import { BuscaDoTrilho, ContadorDoTrilho, PerguntaDeSaida, TrilhoDaCasa } from "./trilho/TrilhoDaCasa";
import { useTonsDoTrilho } from "./trilho/tons";
import { useFotoDoProduto } from "./use-gravacao";

/*
 * A CASA DO CARDAPIO "PRATO" (plano de construcao 1.1): a tela do Cardapio na
 * familia das Configuracoes. A esquerda o trilho com os 7 destinos, no meio o
 * palco do destino (ou a pagina longa que o cobre), a direita a coluna de
 * quem recebe, com a loja de verdade no celular. Mesmas props, consultas e
 * acoes do Cardapio de antes: so a tela muda.
 *
 * Esta casa compoe e entrega pelo contexto (`casa-contexto.tsx`) tudo o que
 * as areas usam: dado, acoes, historico, vitrine, permissoes, prontidao,
 * conexoes, faixa da tela, o lugar ligado ao endereco, a coluna, a gravacao
 * e os rascunhos, e a busca do trilho. Cada destino, pagina e bloco e um
 * pedaco sob demanda do registro (`casa-registro.ts`).
 *
 * A tecla "/" e da casa enquanto ela esta na tela (`data-cardapio-barra`): a
 * busca do destino, ou "Buscar no cardapio". Ctrl/Cmd+Z desfaz a ultima
 * mudanca fora de campo de texto, tambem com o produto aberto.
 *
 * A casa e a guarda de saida do Cardapio: ela prove a navegacao do Cardapio
 * (`MenuNavigationContext`) no lugar do `MenuNavigationGuard`, e decide os
 * tres caminhos de sair (trilho do app, outra marca, voltar do navegador)
 * com a pergunta da conceito: a por falha presa ao selo (`gravacao.saida`), a
 * por rascunho no rodape da pagina que o guarda (`gravacao.saidaNoLugar`)
 * quando ele esta na tela. Os editores de
 * antes que morarem dentro dela se registram nessa mesma navegacao. A foto
 * que nao subiu tem o "Tentar de novo" da pergunta mesmo com o produto
 * fechado (`ReenviosDasFotos`).
 *
 * O palco troca de destino com o gesto da casa na primeira visita de cada um
 * (conceito 11; `EntradaDoDestino`), e a camada 1 do celular traz a busca,
 * os tons e os contadores do trilho (conceito 9; `CamadaDaCasa`).
 * Comentario sem acento (catraca de i18n).
 */

export function CardapioCasa(props: CardapioScreenProps) {
  return (
    <CatalogIdentityBoundary>
      <CasaCorpo {...props} />
    </CatalogIdentityBoundary>
  );
}

const BuscaDoCardapio = retryableLazyComponent(() => import("./indice/BuscaDoCardapio"));
/* O Inicio da camada 1 do celular (o heroi compacto e "O que acabou?"): pedaco sob demanda, so no celular. */
const InicioNaCamadaUm = retryableLazyComponent(() => import("./areas/inicio/InicioNaCamadaUm"));

type EstadoDaBusca = { aberta: boolean; termo: string };
const BUSCA_FECHADA: EstadoDaBusca = { aberta: false, termo: "" };

/** O campo da busca do trilho aberta (indice/BuscaDoCardapio.tsx): o "/" volta a ele. */
const CAMPO_DA_BUSCA = '.cdk-index input[type="search"]';

type Camada = "casa" | "destino";

/* ---------- a coluna da direita ---------- */

const PREFERENCIA_DA_COLUNA = "mawall.cardapio.casa.coluna";

function lerPreferenciaDaColuna(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const valor = window.localStorage.getItem(PREFERENCIA_DA_COLUNA);
    return valor === "recolhida" ? true : valor === "aberta" ? false : null;
  } catch {
    /* Aparelho sem armazenamento: vale o padrao de cada destino. */
    return null;
  }
}

function gravarPreferenciaDaColuna(recolhida: boolean) {
  try {
    window.localStorage.setItem(PREFERENCIA_DA_COLUNA, recolhida ? "recolhida" : "aberta");
  } catch {
    /* Aparelho sem armazenamento: a escolha vale so nesta visita. */
  }
}

/** O que a coluna guardou, e em que visita. */
type DaVisita<T> = { visita: number; valor: T } | null;

function naVisita<T>(guardado: DaVisita<T>, visita: number): T | null {
  return guardado && guardado.visita === visita ? guardado.valor : null;
}

/** O objeto padrao de cada destino e de cada bloco, do registro da casa (`objetoDoLugar`). */
const OBJETOS_DO_REGISTRO: ObjetosDaCasa = {
  daArea: (area) => areaDe(area).objeto,
  doBloco: (bloco) => blocoDe(bloco).objeto,
};

/**
 * O estado da coluna (plano 2.3 e 2.5). O objeto: a escolha na faixa vence
 * ate o lugar mudar; senao, o do bloco a vista do produto; senao, o do
 * destino. A escolha, a marca no celular, a categoria seguida, a previa e o
 * bloco a vista valem so na visita em que foram guardados (`visita`, a do
 * lugar, `useVisitaDoLugar`; a mesma que guarda a chegada): abrir e fechar o
 * produto, ou ir a Sabores e voltar, comeca do zero, e o bloco pedido no
 * endereco vence o da visita anterior. Recolhida: com conteiner de 1120 a
 * 1239, a escolha guardada no aparelho ou o padrao do destino (o produto
 * aberto abre com a coluna a vista); abaixo de 1120 e no celular, a folha
 * fechada; acima de 1239, nunca.
 */
function useColunaDaCasa(lugar: CasaLugar, largura: CasaLargura, visita: number): CasaContexto["coluna"] {
  const area = areaDe(lugar.area);
  const [manual, setManual] = useState<DaVisita<CasaObjeto>>(null);
  const [preferida, setPreferida] = useState<boolean | null>(lerPreferenciaDaColuna);
  const [folhaAberta, setFolhaAberta] = useState(false);
  const [marcaGuardada, setMarca] = useState<DaVisita<CasaMarcaNoCelular | null>>(null);
  const [seguida, setSeguida] = useState<DaVisita<string | null>>(null);
  const [previaGuardada, setPreviaGuardada] = useState<DaVisita<CasaPreviaDePreco>>(null);
  const [bloco, setBloco] = useState<DaVisita<CasaBlocoId | null>>(null);

  useEffect(() => {
    if (largura === "larga" || largura === "media") setFolhaAberta(false);
  }, [largura]);

  const blocoAVista = naVisita(bloco, visita);
  const escolhido = naVisita(manual, visita);
  const objeto = useSemTrocarDigitando(escolhido ?? objetoDoLugar(lugar, blocoAVista, OBJETOS_DO_REGISTRO));
  const padrao = lugar.pagina === "produto" ? false : area.recolheNaMedia;
  const recolhida = largura === "media" ? (preferida ?? padrao) : largura === "larga" ? false : !folhaAberta;
  const conexaoDaFicha = lugar.pagina === "conexao" ? lugar.conexao : null;
  const marca = naVisita(marcaGuardada, visita);
  const categoriaSeguida = naVisita(seguida, visita);
  const previa = naVisita(previaGuardada, visita);

  const escolher = useCallback((o: CasaObjeto | null) => setManual(o ? { visita, valor: o } : null), [visita]);
  const setRecolhida = useCallback(
    (valor: boolean) => {
      if (largura === "media") {
        setPreferida(valor);
        gravarPreferenciaDaColuna(valor);
      } else if (largura !== "larga") {
        setFolhaAberta(!valor);
      }
    },
    [largura],
  );
  const marcar = useCallback((m: CasaMarcaNoCelular | null) => setMarca({ visita, valor: m }), [visita]);
  const seguirCategoria = useCallback((id: string | null) => setSeguida({ visita, valor: id }), [visita]);
  const setPrevia = useCallback((p: CasaPreviaDePreco) => setPreviaGuardada({ visita, valor: p }), [visita]);
  const setBlocoAVista = useCallback((b: CasaBlocoId | null) => setBloco({ visita, valor: b }), [visita]);

  return useMemo(
    () => ({
      objeto,
      conexaoDaFicha,
      escolher,
      recolhida,
      setRecolhida,
      marca,
      marcar,
      categoriaSeguida,
      seguirCategoria,
      previa,
      setPrevia,
      blocoAVista,
      setBlocoAVista,
      visita,
    }),
    [
      objeto,
      conexaoDaFicha,
      escolher,
      recolhida,
      setRecolhida,
      marca,
      marcar,
      categoriaSeguida,
      seguirCategoria,
      previa,
      setPrevia,
      blocoAVista,
      setBlocoAVista,
      visita,
    ],
  );
}

/* ---------- a casa ---------- */

function lerSegundaOnda(): boolean {
  if (typeof window === "undefined") return false;
  return (window as Window & { __casaSegundaOnda?: unknown }).__casaSegundaOnda === true;
}

function CasaCorpo(props: CardapioScreenProps) {
  const { token, realtimeActive, onRemoteStateChange } = props;
  const host = useRef<HTMLDivElement | null>(null);
  const pode = usePodeDaCasa(props);
  const data = useCardapioData({ token, canView: pode.ver, realtimeActive, onRemoteStateChange });
  const history = useHistory();
  /* Como tentar de novo cada falha a vista (o "Tentar de novo" da pergunta de saida). */
  const [tentativas] = useState(criarTentativas);
  const actions = useCardapioActions({ token, canManage: pode.editar, history: history.store });
  /* O lote, o catalogo e as acoes de pagina entram no contexto embrulhados:
     a recusa de cada um acende o selo (os ganchos so a diziam a quem pediu).
     Os embrulhos ouvem o historico: a mudanca aceita mais nova que grava o
     mesmo campo tira a recusa do lote velho. */
  const loteDoGancho = useBulkActions({ token, canManage: pode.editar, history: history.store, lock: actions.lock });
  const bulk = useLoteDaCasa(loteDoGancho, data.allProducts, tentativas, history.store);
  const catalogoDoGancho = useCatalogActions({ token, canManage: pode.editar, history: history.store });
  const catalog = useCatalogoDaCasa(catalogoDoGancho, tentativas, history.store);
  const paginaDoGancho = usePaginaActions({ token, canManage: pode.editar, data, catalog: catalogoDoGancho });
  const pagina = usePaginaDaCasa(paginaDoGancho, tentativas);
  const conexoes = useConexoes({ token, pode });
  const temInsumos = useTemInsumos({ token, pode });
  /* As alteracoes sem confirmacao somam no contador de Canais (a mesma consulta do cartao da conexao). */
  const semConfirmacao = useSemConfirmacaoNosCanais({ token, pode, conexoes });
  const lojaDaLente = useLojaDaLente();
  const lente = data.lens.activeBrandId;
  const vitrine = useVitrine(data, lente);
  const prontidao = useProntidao({ data, conexoes, temInsumos, nomeDaLente: lojaDaLente.nome, semConfirmacao });
  const { largura, alturaBaixa } = useLarguraDaCasa(host);
  /* So a bancada liga a 2a onda; no ar ela nunca aparece. */
  const [segundaOnda] = useState(lerSegundaOnda);
  /* O lugar (no endereco), a visita a ele e a chegada (so na sessao, so
     nesta visita: o voltar e o avancar do navegador nunca a revivem). */
  const { lugar, visita, chegada, ir: irNaRota } = useLugarEChegadaDaCasa();
  const coluna = useColunaDaCasa(lugar, largura, visita);

  /* Desfazer: pela acao que fez a mudanca. Varias de uma vez ("Pausar os 5"):
     junto quer dizer junto. O gancho confere a cadeia nos dados da tela antes
     de mandar qualquer coisa e desfaz da mais nova para a mais velha; se uma
     mudou depois, nada volta e so ela fica recusada no historico. */
  const desfazerAgora = useCallback(
    (entrada: HistoryEntry) => desfazerPelaAcao(entrada, { produto: actions, lote: bulk, catalogo: catalog }),
    [actions, bulk, catalog],
  );
  const desfazer = useCallback(
    (entrada: HistoryEntry) => {
      void desfazerAgora(entrada);
    },
    [desfazerAgora],
  );
  const { gravacao, rascunhos, campos, navegacao } = useGravacaoDaCasa({
    pode,
    actions,
    catalog,
    bulk,
    pagina,
    entradas: history.entries,
    raiz: host,
    lente,
    tentativas,
    desfazer: desfazerAgora,
    nomes: { produtos: data.allProducts, categorias: data.allCategories, pracas: data.stations, grupos: data.groupsById },
  });
  const desfazerVarios = useDesfazerVarios({
    store: history.store,
    produto: actions,
    lote: bulk,
    catalogo: catalog,
    agora: () => ({
      produtos: data.allProducts,
      categorias: data.allCategories,
      pracas: data.stations,
      grupos: data.groupsById.values(),
    }),
  });
  const ultima = history.last;
  useUndoKey(
    host,
    () => {
      if (ultima) desfazer(ultima);
    },
    bulk.busy !== null,
  );

  /* O lugar de agora e de onde o produto abriu. */
  const lugarAgora = useRef(lugar);
  lugarAgora.current = lugar;
  const entradasAgora = useRef(history.entries);
  entradasAgora.current = history.entries;
  const abertura = useRef<{ lugarAntes: CasaLugar; desde: number } | null>(null);
  const [busca, setBusca] = useState<EstadoDaBusca>(BUSCA_FECHADA);
  /* A camada do celular: 1 (o Cardapio, "casa") ou 2 (o destino). */
  const [camada, setCamada] = useState<Camada>("destino");
  const camadaAgora = useRef(camada);
  camadaAgora.current = camada;
  /* A camada e o destino de onde a pagina (o produto, a Ordem, o Trazer, a
     conexao) abriu, guardados ao sair do destino para a pagina; e as idas que
     sao o fechar do produto (`fecharProduto`), reconhecidas pelo objeto. */
  const paginaAberta = useRef<{ camada: Camada; area: CasaLugar["area"] } | null>(null);
  const fechamentos = useRef(new WeakSet<Partial<CasaLugar>>());

  /* `lugarDoDestino`: o destino que nomeia a area e um destino novo (o
     conserto da prontidao com o produto aberto fecha o produto); o resto muda
     so o que nomeia. A chegada pedida vale so na visita do destino
     (`useLugarEChegadaDaCasa`). O pedido que chega depois de a casa sair da
     tela (o endereco ja e de outra secao) nao muda nada.
     A camada 1 do celular nao mostra lugar nenhum: a ida que troca a base, ou
     que nomeia um lugar (a busca, o Inicio, o toque no celular; tudo menos a
     arrumacao em "replace", como a troca de loja e os filtros), mostra o
     destino (camada 2). Fechar a pagina volta a camada de onde ela abriu:
     fecha a ida que sai da pagina para o destino sem nomear outro (o fechar
     do produto, o voltar do Trazer, o da Ordem e o da conexao, que nomeiam o
     destino de onde vieram, e a troca de loja). O conserto que sai do
     produto para um destino mostra o destino. */
  const irAgora = useCallback(
    (destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr) => {
      const troca = irNaRota(destino, opcoes);
      if (!troca) return;
      const { antes, depois } = troca;
      if (depois.pagina === "produto" && antes.pagina !== "produto") {
        abertura.current = { lugarAntes: antes, desde: entradasAgora.current[0]?.id ?? 0 };
      } else if (depois.pagina !== "produto") {
        abertura.current = null;
      }
      const guardada = paginaAberta.current;
      if (antes.pagina === null && depois.pagina !== null) paginaAberta.current = { camada: camadaAgora.current, area: antes.area };
      else if (depois.pagina === null) paginaAberta.current = null;
      const novaBase = baseDoLugar(depois) !== baseDoLugar(antes);
      const camadaDaVolta =
        guardada &&
        antes.pagina !== null &&
        depois.pagina === null &&
        (fechamentos.current.has(destino) || destino.area === undefined || (antes.pagina !== "produto" && destino.area === guardada.area))
          ? guardada.camada
          : null;
      if (camadaDaVolta) setCamada(camadaDaVolta);
      else if (novaBase || opcoes?.modo !== "replace") setCamada("destino");
      if (novaBase) setBusca(BUSCA_FECHADA);
      lugarAgora.current = depois;
    },
    [irNaRota],
  );

  /* A ida que troca a pagina desmonta quem tem rascunho registrado (a ordem,
     a ficha, os codigos): a guarda da casa pergunta antes, como no voltar do
     navegador (`useIrPelaGuarda`, casa-rota.ts, testado com a guarda de
     verdade). */
  const ir = useIrPelaGuarda(lugarAgora, irAgora, gravacao.andar);

  const abrirProduto = useCallback<CasaContexto["abrirProduto"]>(
    (id, opcoes) => {
      ir(
        { pagina: "produto", produto: id, bloco: opcoes?.bloco ?? null, grupo: null },
        {
          modo: "push",
          chegada: { foco: opcoes?.foco ?? null, serie: opcoes?.serie ?? null, miniatura: opcoes?.miniatura ?? null },
          jaPerguntou: opcoes?.jaPerguntou,
        },
      );
    },
    [ir],
  );

  /* Fechar o produto volta ao lugar de onde ele abriu, com o realce das
     mudancas feitas nele nesta abertura. */
  const fecharProduto = useCallback<CasaContexto["fecharProduto"]>(
    (opcoes) => {
      const aberto = lugarAgora.current;
      if (aberto.pagina !== "produto" || !aberto.produto) return;
      const produto = aberto.produto;
      const guardado = abertura.current;
      const desde = guardado?.desde ?? 0;
      const entradas = entradasAgora.current.filter((item) => item.productId === produto && item.id > desde).map((item) => item.id);
      const volta = guardado ? guardado.lugarAntes : aberto;
      const destino: Partial<CasaLugar> = { ...volta, pagina: volta.pagina === "produto" ? null : volta.pagina, produto: null, bloco: null };
      /* A guarda passa o mesmo objeto adiante: o irAgora o reconhece como o fechar (a camada de onde abriu). */
      fechamentos.current.add(destino);
      ir(destino, { modo: "push", chegada: { realcar: entradas.length ? { produto, entradas } : null }, jaPerguntou: opcoes?.jaPerguntou });
    },
    [ir],
  );

  const preCarregar = useCallback((alvo: CasaPaginaId | CasaBlocoId) => {
    void PRE_CARGA[alvo]().catch(() => undefined);
  }, []);

  const fecharFolha = coluna.setRecolhida;
  const gruposPorId = data.groupsById;
  const irPeloToque = useCallback(
    (alvo: EspelhoAlvo) => {
      const { foco, ...destino } = rotearToque(alvo, vitrine, gruposPorId);
      if (!Object.keys(destino).length) return;
      /* No celular a folha cobre a tela toda: ela fecha para o lugar aparecer. */
      if (largura === "celular") fecharFolha(true);
      ir(destino, { modo: "push", chegada: { foco: foco ?? null } });
    },
    [vitrine, gruposPorId, largura, fecharFolha, ir],
  );

  /* Trocou de loja na barra de cima: sai o que era da loja de antes
     (`destinoDaTrocaDeLoja`). O produto aberto fecha, e as paginas Ordem e
     Trazer tambem (o rascunho que a troca descartou nao fica na tela); a
     lista e o grupo pedidos no endereco saem (a grade da Dom Vitorio
     mostraria e gravaria a lista da Caserita com a lente na Dom); a chegada
     perde o foco, o termo, o realce e o produto de onde veio (o foco do nome
     do sabor novo nao pula para a grade da outra loja). */
  const lenteAntes = useRef(lente);
  useEffect(() => {
    if (lenteAntes.current === lente) return;
    lenteAntes.current = lente;
    /* A troca de marca ja passou pela guarda (`askBrandSwitch`): a loja ja mudou, nada a perguntar. */
    ir(destinoDaTrocaDeLoja(lugarAgora.current), { modo: "replace", chegada: {}, jaPerguntou: true });
  }, [lente, ir]);

  /* Chegou com um campo para focar: ele recebe o foco quando aparecer. */
  useEffect(() => {
    if (!chegada.foco) return;
    return focarCampo(host.current, chegada.foco);
  }, [chegada]);

  const abrirBusca = useCallback((termo?: string) => setBusca({ aberta: true, termo: termo ?? "" }), []);
  const fecharBusca = useCallback(() => setBusca(BUSCA_FECHADA), []);

  /* A tecla "/" (a casca do painel a cede enquanto a casa esta na tela): a
     busca do destino que tem busca propria, senao "Buscar no cardapio".
     O FOCO SAI DE DENTRO DO EVENTO (a-barra-tem-um-dono-so, foto do dono de
     18/09): focar o campo no proprio keydown deixa a barra pousar nele como
     texto, e o filtro "/" esconde a lista. No quadro seguinte o evento ja
     acabou; o quadro pendente e cancelado na troca e ao desmontar.
     Com a busca do trilho aberta e o foco fora dela (no trilho), o "/" volta
     ao campo dela, nunca a busca do destino que esta atras da camada (dentro
     da camada, o proprio indice cuida do "/"). */
  const barraAgora = useRef(areaDe(lugar.area).barra);
  barraAgora.current = areaDe(lugar.area).barra;
  const buscaAbertaAgora = useRef(busca.aberta);
  buscaAbertaAgora.current = busca.aberta;
  useEffect(() => {
    let quadroDoFoco: number | null = null;
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "/" || evento.defaultPrevented || evento.ctrlKey || evento.metaKey || evento.altKey) return;
      if (isTypingTarget(evento.target) || modalOpen(document)) return;
      const raiz = host.current;
      if (!raiz || raiz.closest("[inert]")) return;
      evento.preventDefault();
      if (quadroDoFoco !== null) window.cancelAnimationFrame(quadroDoFoco);
      quadroDoFoco = window.requestAnimationFrame(() => {
        quadroDoFoco = null;
        /* O pedaco da busca ainda chegando: o indice foca o proprio campo ao montar. */
        if (buscaAbertaAgora.current) {
          host.current?.querySelector<HTMLElement>(CAMPO_DA_BUSCA)?.focus();
          return;
        }
        const daArea =
          barraAgora.current === "area" && lugarAgora.current.pagina === null
            ? host.current?.querySelector<HTMLElement>('[data-barra="area"]')
            : null;
        if (daArea) daArea.focus();
        else abrirBusca();
      });
    };
    window.addEventListener("keydown", aoTeclar);
    return () => {
      window.removeEventListener("keydown", aoTeclar);
      if (quadroDoFoco !== null) window.cancelAnimationFrame(quadroDoFoco);
    };
  }, [abrirBusca]);

  const contexto = useMemo<CasaContexto>(
    () => ({
      data,
      actions,
      bulk,
      catalog,
      pagina,
      historico: { entries: history.entries, desfazer, desfazerVarios },
      vitrine,
      pode,
      prontidao,
      conexoes,
      lojaDaLente,
      largura,
      alturaBaixa,
      segundaOnda,
      lugar,
      chegada,
      ir,
      abrirProduto,
      fecharProduto,
      preCarregar,
      irPeloToque,
      coluna,
      gravacao,
      rascunhos,
      campos,
      busca: { aberta: busca.aberta, abrir: abrirBusca, fechar: fecharBusca },
    }),
    [
      data,
      actions,
      bulk,
      catalog,
      pagina,
      history.entries,
      desfazer,
      desfazerVarios,
      vitrine,
      pode,
      prontidao,
      conexoes,
      lojaDaLente,
      largura,
      alturaBaixa,
      segundaOnda,
      lugar,
      chegada,
      ir,
      abrirProduto,
      fecharProduto,
      preCarregar,
      irPeloToque,
      coluna,
      gravacao,
      rascunhos,
      campos,
      busca.aberta,
      abrirBusca,
      fecharBusca,
    ],
  );

  const celular = largura === "celular";
  return (
    <MenuNavigationContext.Provider value={navegacao}>
      <CasaProvedor valor={contexto}>
        {/* Portas do inventario que sao a casa inteira, e nao um controle: a
            moldura de 3 colunas (0.layout), o endereco (0.deep-link), a guarda
            de saida e de rascunho (0.guarda, T10), as permissoes (0.permissoes,
            12.permissoes, R2) e a fronteira da identidade que o
            CatalogIdentityBoundary desenha por fora (0.fronteira-identidade, R7). */}
        <div
          ref={host}
          className="cdk-host"
          data-cardapio-barra=""
          data-inv="0.layout 0.deep-link 0.guarda T10 0.permissoes 12.permissoes R2 0.fronteira-identidade R7"
        >
          <CasaShell
            area={lugar.area}
            trilho={celular ? null : <TrilhoDaCasa />}
            previa={pode.ver ? <ColunaDaCasa /> : undefined}
            colunaRecolhida={largura === "media" && coluna.recolhida}
            colunaFolha={(largura === "tablet" || celular) && !coluna.recolhida}
            mobile={celular}
          >
            <PalcoDaCasa camada={camada} aoMudarCamada={setCamada} termoDaBusca={busca.termo} />
          </CasaShell>
        </div>
        <ReenviosDasFotos />
      </CasaProvedor>
    </MenuNavigationContext.Provider>
  );
}

/* ---------- a foto que nao subiu ---------- */

/**
 * O "Tentar de novo" da pergunta de saida para a foto que nao subiu (falha
 * "foto:produto:ID" ou "foto:opcao:GRUPO:OPCAO"): o envio de sempre
 * (use-gravacao.ts) sobe de novo o arquivo guardado e grava no produto ou na
 * opcao dele, mesmo com o produto fechado. So monta enquanto a falha esta a
 * vista; nao desenha nada.
 */
function ReenviosDasFotos() {
  const { gravacao, data } = useCasa();
  return gravacao.falhas.map((falha) => {
    const [fonte, tipo, id, opcaoId] = falha.split(":");
    if (fonte !== "foto") return null;
    if (tipo === "produto") {
      const produto = data.allProducts.find((item) => item.id === id);
      return produto ? <ReenvioDaFotoDoProduto key={falha} chave={falha} produto={produto} /> : null;
    }
    const grupo = tipo === "opcao" ? data.groupsById.get(id) : undefined;
    const opcao = grupo?.modifiers.find((item) => item.id === opcaoId);
    return grupo && opcao ? (
      <ParteQuieta key={falha}>
        <Suspense fallback={null}>
          <ReenvioDaFotoDaOpcao chave={falha} grupo={grupo} opcao={opcao} />
        </Suspense>
      </ParteQuieta>
    ) : null;
  });
}

/**
 * A foto da opcao vem sob demanda (a do sabor grava em todas as listas da
 * familia e precisa do codigo de Sabores, que a abertura da casa nao carrega).
 */
const ReenvioDaFotoDaOpcao = retryableLazyComponent(() => import("./areas/sabores/ReenvioDaFotoDaOpcao"));

/**
 * A parte opcional que nao abriu (o pedaco sob demanda nao chegou, ou quebrou
 * ao desenhar) some sem derrubar quem esta em volta: o reenvio da foto (a
 * falha continua no selo e na pergunta) e o Inicio da camada 1 (a busca e os
 * 7 destinos ficam). O erro vai para a telemetria, e o pedaco recusado fica
 * pronto para tentar de novo na proxima vez que a parte montar.
 */
class ParteQuieta extends Component<{ children: ReactNode }, { falhou: boolean }> {
  state = { falhou: false };

  static getDerivedStateFromError(): { falhou: boolean } {
    return { falhou: true };
  }

  componentDidCatch(erro: unknown) {
    reportClientError(erro, "cardapio-casa");
    retryRejectedLazy(erro);
  }

  render() {
    return this.state.falhou ? null : this.props.children;
  }
}

function useTentativaDaFoto(chave: string, tentar: () => void) {
  const registrar = useCasa().gravacao.registrarTentativa;
  useEffect(() => registrar(chave, tentar), [registrar, chave, tentar]);
}

function ReenvioDaFotoDoProduto({ chave, produto }: { chave: string; produto: Product }) {
  const { actions } = useCasa();
  const rotulo = useMemo(() => ({ key: "cardapio.history.image", params: { name: produto.name } }), [produto.name]);
  const { tentar } = useFotoDoProduto(produto, actions, rotulo);
  useTentativaDaFoto(chave, tentar);
  return null;
}

/* ---------- o palco ---------- */

type FalhaDaParteProps = { chave: string; texto: string; tentar: string; children: ReactNode };
type FalhaDaParteEstado = { falhou: boolean; erro: unknown };

/**
 * A parte que nao abriu (o pedaco sob demanda nao chegou, ou quebrou ao
 * desenhar) fica no lugar dela, com "Tentar de novo"; o trilho e a coluna
 * seguem. Trocar de destino ou de pagina tenta de novo sozinho.
 */
class FalhaDaParte extends Component<FalhaDaParteProps, FalhaDaParteEstado> {
  state: FalhaDaParteEstado = { falhou: false, erro: null };

  static getDerivedStateFromError(erro: unknown): FalhaDaParteEstado {
    return { falhou: true, erro };
  }

  componentDidCatch(erro: unknown) {
    reportClientError(erro, "cardapio-casa");
  }

  componentDidUpdate(antes: FalhaDaParteProps) {
    if (this.state.falhou && antes.chave !== this.props.chave) this.tentarDeNovo();
  }

  tentarDeNovo = () => {
    retryRejectedLazy(this.state.erro);
    this.setState({ falhou: false, erro: null });
  };

  render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <section className="cdk-stage">
        <div className="remote-data-state is-terminal is-failed" role="alert">
          <TriangleAlert size={24} aria-hidden="true" />
          <div>
            <strong>{this.props.texto}</strong>
          </div>
          <Button variant="secondary" onClick={this.tentarDeNovo}>
            {this.props.tentar}
          </Button>
        </div>
      </section>
    );
  }
}

/** Enquanto o pedaco do destino chega: o palco vazio do tamanho certo, sem giro. */
function EsperaDoPalco() {
  return <section className="cdk-stage" aria-busy="true" />;
}

/** Sem product.view: o cadeado e a frase, sem "Tentar de novo" (um 403 nao muda ao clicar). */
function SemAcesso() {
  const { t } = useTranslation();
  return (
    <section className="cdk-stage" aria-labelledby="cdk-sem-acesso" data-inv="R1">
      <div className="remote-data-state is-terminal is-forbidden" role="alert">
        <Lock size={24} aria-hidden="true" />
        <div>
          <strong id="cdk-sem-acesso">{t("cardapio.casa.estado.acessoRestrito")}</strong>
          <span>{t("cardapio.casa.estado.semVer")}</span>
        </div>
      </div>
    </section>
  );
}

/* ---------- a entrada do destino (conceito 11, "Troca de destino") ---------- */

/** Os destinos que ja entraram nesta sessao: a segunda visita e silencio (conceito 11). */
const DESTINOS_VISTOS = new Set<CasaAreaId>();

/** A posicao do oitavo na fila: dali em diante todos chegam juntos (como `.ros-cascade`). */
const TETO_DA_FILA = 7;

/**
 * O gesto da casa na fila de chegada (`ros-cascade-lead` e `ros-cascade-in`,
 * ui/components.css) nos filhos do palco do destino, so com tokens: 220 na
 * curva de entrar, 36 entre vizinhos, teto no oitavo, e o primeiro so pousa
 * (nunca nasce transparente). Cada filho limpa o proprio estilo ao terminar.
 */
function entrarEmFila(palco: HTMLElement) {
  Array.from(palco.children).forEach((filho, indice) => {
    if (!(filho instanceof HTMLElement)) return;
    const estilo = filho.style;
    estilo.animation = `${indice ? "ros-cascade-in" : "ros-cascade-lead"} var(--ros-duration-base) var(--ros-ease-enter) both`;
    estilo.animationDelay = `calc(var(--ros-stagger) * ${Math.min(indice, TETO_DA_FILA)})`;
    const limpar = (evento: Event) => {
      if (evento.target !== filho) return;
      estilo.removeProperty("animation");
      estilo.removeProperty("animation-delay");
      filho.removeEventListener("animationend", limpar);
      filho.removeEventListener("animationcancel", limpar);
    };
    filho.addEventListener("animationend", limpar);
    filho.addEventListener("animationcancel", limpar);
  });
}

/**
 * Monta junto com o palco do destino (no mesmo Suspense): na primeira visita
 * de cada destino nesta sessao, o conteudo do palco entra com o gesto da
 * casa. Nada ao montar a casa (o primeiro destino que aparece), na segunda
 * visita, no modo leve nem com movimento reduzido. Nao desenha nada.
 */
function EntradaDoDestino({ area, palco, montando }: { area: CasaAreaId; palco: RefObject<HTMLElement | null>; montando: RefObject<boolean> }) {
  useLayoutEffect(() => {
    const abriuAgora = montando.current;
    montando.current = false;
    const voltou = DESTINOS_VISTOS.has(area);
    DESTINOS_VISTOS.add(area);
    if (abriuAgora || voltou || semMovimento()) return;
    const destino = palco.current?.querySelector<HTMLElement>(`[data-casa-area="${area}"]`);
    if (destino) entrarEmFila(destino);
  }, [area, palco, montando]);
  return null;
}

/* ---------- a camada 1 do celular (conceito 9) ---------- */

/**
 * A camada 1 (o Cardapio): o topo (a loja, o selo e "Cardapio de antes"),
 * "Buscar no cardapio" e os 7 destinos em linhas, cada uma no tom da area
 * pela regra dos 20 graus (a mesma conta do trilho, `useTonsDoTrilho`) e com
 * o contador do destino. A busca e o contador sao os do trilho (sem a tecla
 * "/", que o celular nao tem). Entre a busca e os destinos, o Inicio da
 * camada (`InicioNaCamadaUm`: o heroi compacto e "O que acabou?"), pedaco sob
 * demanda que so o celular baixa; enquanto chega, nada (os destinos ja estao
 * na tela). Se ele nao chegar ou quebrar, some sozinho (`ParteQuieta`): a
 * camada 1 e a navegacao do celular e continua inteira; voltar a ela tenta o
 * pedaco de novo. O valor de cada linha ("61 produtos - 3 pausados") espera as
 * chaves no ramo casca.
 */
function CamadaDaCasa({ palco, aoMudarCamada }: { palco: RefObject<HTMLElement | null>; aoMudarCamada: (camada: Camada) => void }) {
  const { t } = useTranslation();
  const { ir, lojaDaLente, prontidao } = useCasa();
  const tons = useTonsDoTrilho(palco, AREAS, lojaDaLente.id);
  return (
    <CascaDoCelular
      camada={1}
      rotulo={t("cardapio.casa.navegacao")}
      topo={<TopoDoCelular />}
      destinos={AREAS.map((item) => {
        const contador = prontidao.contadores[item.id];
        return {
          id: item.id,
          icone: item.icone,
          tom: tons[item.id] ?? item.tom,
          titulo: t(item.rotulo),
          estado: contador && ("fracao" in contador || contador.n > 0) ? <ContadorDoTrilho area={item.id} /> : undefined,
          aoAbrir: () => {
            ir(destinoDaArea(item.id));
            aoMudarCamada("destino");
          },
        };
      })}
    >
      <BuscaDoTrilho tecla={false} />
      <ParteQuieta>
        <Suspense fallback={null}>
          <InicioNaCamadaUm />
        </Suspense>
      </ParteQuieta>
    </CascaDoCelular>
  );
}

function ConteudoDoPalco({
  area,
  pagina,
  camada,
  aoMudarCamada,
  palco,
  montando,
}: {
  area: CasaAreaDef;
  pagina: CasaPaginaDef | null;
  camada: Camada;
  aoMudarCamada: (camada: Camada) => void;
  palco: RefObject<HTMLElement | null>;
  montando: RefObject<boolean>;
}) {
  const { t } = useTranslation();
  const { largura, coluna } = useCasa();
  const noCelular = largura === "celular";
  /* O destino aberto no celular tambem conta como visto: voltar a janela larga nao o faz entrar. */
  useLayoutEffect(() => {
    if (noCelular && camada === "destino") DESTINOS_VISTOS.add(area.id);
  }, [noCelular, camada, area.id]);
  if (pagina) {
    const Pagina = pagina.Pagina;
    return (
      <Suspense fallback={<EsperaDoPalco />}>
        <Pagina />
      </Suspense>
    );
  }
  if (!noCelular) {
    const Palco = area.Palco;
    return (
      <Suspense key={area.id} fallback={<EsperaDoPalco />}>
        <Palco />
        <EntradaDoDestino area={area.id} palco={palco} montando={montando} />
      </Suspense>
    );
  }
  /* Celular: a camada 1 (o Cardapio, com os 7 destinos em linhas) e a camada
     2 (o destino, com a cabeca da casa e o conteudo do destino). */
  if (camada === "casa") return <CamadaDaCasa palco={palco} aoMudarCamada={aoMudarCamada} />;
  const Celular = area.Celular;
  return (
    <CascaDoCelular
      camada={2}
      id={`cdk-celular-${area.id}`}
      voltar={{ rotulo: t("cardapio.casa.voltarAoCardapio"), aoVoltar: () => aoMudarCamada("casa") }}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      acoes={
        <Button variant="secondary" iconLeft={<Smartphone size={16} aria-hidden="true" />} onClick={() => coluna.setRecolhida(false)}>
          {t("cardapio.casa.verComoOClienteVe")}
        </Button>
      }
    >
      <Suspense fallback={null}>
        <Celular />
      </Suspense>
    </CascaDoCelular>
  );
}

function PalcoDaCasa({ camada, aoMudarCamada, termoDaBusca }: { camada: Camada; aoMudarCamada: (camada: Camada) => void; termoDaBusca: string }) {
  const { t } = useTranslation();
  const { lugar, largura, pode, data, busca } = useCasa();
  const palco = useRef<HTMLDivElement | null>(null);
  /* O primeiro destino que aparece depois de montar a casa e a montagem: silencio. */
  const montando = useRef(true);
  if (!pode.ver) {
    return (
      <div className="cdk-palco" ref={palco}>
        <SemAcesso />
      </div>
    );
  }
  const area = areaDe(lugar.area);
  const pagina = lugar.pagina ? paginaDe(lugar.pagina) : null;
  const falhou = t("cardapio.casa.estado.falhou");
  const tentar = t("cardapio.casa.estado.tentarDeNovo");
  const chave = pagina ? `pagina:${pagina.id}` : largura === "celular" ? `celular:${camada}:${area.id}` : `area:${area.id}`;
  /* Abaixo de 1120 (e no celular) o resumo do trilho nao aparece: a pergunta
     de saida sobe para o topo do palco. */
  const semResumo = largura === "tablet" || largura === "celular";
  return (
    <div className="cdk-palco" ref={palco} data-inv="0.estados">
      {semResumo ? <PerguntaDeSaida /> : null}
      <RemoteDataGroup sources={data.sources}>
        <FalhaDaParte chave={chave} texto={falhou} tentar={tentar}>
          <ConteudoDoPalco area={area} pagina={pagina} camada={camada} aoMudarCamada={aoMudarCamada} palco={palco} montando={montando} />
        </FalhaDaParte>
      </RemoteDataGroup>
      {busca.aberta ? (
        <FalhaDaParte chave="busca" texto={falhou} tentar={tentar}>
          <Suspense fallback={null}>
            <BuscaDoCardapio termoInicial={termoDaBusca} />
          </Suspense>
        </FalhaDaParte>
      ) : null}
    </div>
  );
}
