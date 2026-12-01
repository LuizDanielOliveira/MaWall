import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MAIN_STORE_ID, useBrandLens } from "../../../../lib/brand-lens";
import { productInBrand, storeOfSaved } from "../../../../lib/brand-lens-scope";
import { retryableLazyComponent } from "../../../../lib/retryable-lazy";
import { Skeleton } from "../../../../ui/components/Skeleton";
import { formatMoney } from "../../model/dinheiro";
import type { HistoryEntry } from "../../model/historico";
import { joinList } from "../../model/texto";
import { useCasa, type CasaObjeto } from "../casa-contexto";
import { useConfigDaLoja, usePrecosDoCanal } from "../casa-dados";
import { CasaPrevia } from "../casa-pecas";
import { irAoResultado } from "../casa-rota";
import { movimentoContido } from "../espelho/rolagem";
import { useCorDaLoja } from "../espelho/use-cor-da-loja";
import { alcanceDa, canaisQueRecebem, nomeCurtoDaLista, notaDoLugar, PONTOS_APAGADOS, textoDoAlcance, type CtxDoAlcance } from "./alcance";
import { CabecaDaColuna } from "./CabecaDaColuna";
import type { PropsDoCartaoDoBalcao } from "./CartaoDoBalcao";
import type { PropsDaComanda } from "./Comanda";
import { FaixaQuemRecebe } from "./FaixaQuemRecebe";
import { FaixaRecolhida } from "./FaixaRecolhida";
import type { PropsDaFichaDoCanal } from "./FichaDoCanal";
import type { PropsDaFolhaDoCelular } from "./FolhaDoCelular";
import { LinhaDeAlcance, type OpcaoDeTroca } from "./LinhaDeAlcance";
import {
  canalDaFicha,
  DICA_DO_OBJETO,
  marcaApertada,
  marcasDaFaixa,
  medidaDoCelular,
  objetoDaMarca,
  produtoDaColuna,
  provedorDaMarca,
  TITULO_DO_OBJETO,
  type CaixaDoCelular,
  type MarcaDaFaixa,
  type PropsDoObjetoLoja,
  type ProvedorDoCanal,
} from "./objeto-da-coluna";
import "./coluna.css";

/*
 * A COLUNA DE QUEM RECEBE (conceito 3.4 e 4.9; plano 2.5, pacote P2). A
 * direita do palco, o objeto que mostra como a mudanca chega a quem recebe:
 *   Loja      o celular da loja (`ObjetoLoja`, pedaco sob demanda proprio);
 *   Balcao    o cartao do Novo pedido;
 *   Cozinha   a comanda de papel com o carimbo da praca;
 *   iFood     a ficha do canal (ou a 99Food), um bloco por conexao.
 * Quem decide o objeto e a casa (`ctx.coluna.objeto`: o lugar, o bloco a
 * vista, ou a escolha na faixa ate o lugar mudar; nunca troca enquanto a
 * pessoa digita). A troca e de 140 de saida e 220 de entrada, com 6 px.
 * No pe, a faixa "Quem recebe" (que tambem escolhe o objeto) e a linha de
 * alcance da ultima gravacao (`alcanceDa`, do historico da casa).
 * Larguras (a casca decide a grade, casa-cardapio.css):
 *   larga   a coluna de 372 com o celular inteiro (0,828 a 1920 x 1000);
 *   media   340, ou a faixa recolhida de 56; o celular em recorte (0,871);
 *   tablet  a folha de 416, aberta pelo "Ver como o cliente ve" do palco;
 *   celular a folha que sobe de baixo, com a tela na largura cheia.
 * Em "Todas as marcas" o celular mostra a loja principal, e o "Trocar" da
 * linha troca so o celular, nunca a lente. A cor do celular e a da loja
 * mostrada. Sem branch.manage, os padroes da loja e a frase da conceito.
 * Os objetos baixam sob demanda (risco R1: o pedaco principal mora perto do
 * teto): o celular (`ObjetoLoja`), o cartao do balcao, a comanda, a ficha do
 * canal e a folha do celular so chegam quando a coluna os mostra, cada um com
 * um lugar guardado do tamanho dele (a troca de 140 + 220 nao pisca). A
 * coluna so importa os tipos deles.
 * Comentario sem acento (catraca de i18n).
 */

const ObjetoLoja = retryableLazyComponent<PropsDoObjetoLoja>(() => import("./ObjetoLoja"));
const CartaoDoBalcao = retryableLazyComponent<PropsDoCartaoDoBalcao>(() => import("./CartaoDoBalcao"));
const Comanda = retryableLazyComponent<PropsDaComanda>(() => import("./Comanda"));
const FichaDoCanal = retryableLazyComponent<PropsDaFichaDoCanal>(() => import("./FichaDoCanal"));
const FolhaDoCelular = retryableLazyComponent<PropsDaFolhaDoCelular>(() => import("./FolhaDoCelular"));

type Fase = "parado" | "sai" | "entra";

/* A troca de objeto: 140 de saida, depois o novo entra em 220 (tokens fast e
   base). No leve e no reduzido, seca. */
const SAIDA_MS = 140;
const ENTRADA_MS = 220;

function useTroca(alvo: string): { mostrado: string; fase: Fase } {
  const [estado, setEstado] = useState<{ mostrado: string; fase: Fase }>({ mostrado: alvo, fase: "parado" });
  /* O ultimo alvo pedido: a troca so depende dele (o relogio de entrada nao
     pode ser cancelado pela propria troca do que se mostra). */
  const pedido = useRef(alvo);
  useEffect(() => {
    if (pedido.current === alvo) return;
    pedido.current = alvo;
    if (movimentoContido()) {
      setEstado({ mostrado: alvo, fase: "parado" });
      return;
    }
    setEstado((antes) => ({ mostrado: antes.mostrado, fase: "sai" }));
    const trocar = window.setTimeout(() => setEstado({ mostrado: alvo, fase: "entra" }), SAIDA_MS);
    const parar = window.setTimeout(() => setEstado({ mostrado: alvo, fase: "parado" }), SAIDA_MS + ENTRADA_MS);
    return () => {
      window.clearTimeout(trocar);
      window.clearTimeout(parar);
    };
  }, [alvo]);
  return estado;
}

/**
 * Cada gravacao aceita (ou Desfeita) acende a faixa e faz a frase entrar
 * (cena 4). Ao montar, nada acende: a mudanca de antes ja estava la.
 */
function useAcender(ultima: HistoryEntry | null): number {
  const assinatura = ultima ? `${ultima.id}:${ultima.status}` : "";
  const vista = useRef(assinatura);
  const [vez, setVez] = useState(0);
  const status = ultima?.status ?? null;
  useEffect(() => {
    if (!assinatura || assinatura === vista.current) return;
    vista.current = assinatura;
    if (status === "open" || status === "done") setVez((antes) => antes + 1);
  }, [assinatura, status]);
  return vez;
}

function prefereEscuro(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** O lugar guardado de um objeto enquanto o pedaco dele baixa: o tamanho do objeto, sem giro. */
function Guardado({ classe, largura, altura, raio }: { classe: string; largura: string; altura: string; raio: number }) {
  return (
    <div className={classe}>
      <Skeleton width={largura} height={altura} radius={raio} />
    </div>
  );
}

export function ColunaDaCasa() {
  const { t, i18n } = useTranslation();
  const { coluna, largura, lugar, vitrine, data, lojaDaLente, irPeloToque, ir, historico, conexoes, pode } = useCasa();
  /* "Ver se chegou >": a pagina da conexao, no resultado da ultima publicacao (ou em "Sem confirmacao"). */
  const aoVerSeChegou = useCallback((conexao: string) => irAoResultado(ir, conexao), [ir]);
  const config = useConfigDaLoja();
  const lente = useBrandLens();
  const { setRecolhida, escolher } = coluna;

  /* ---- a loja do celular ---- */
  const lojasAtivas = useMemo(() => (lente.enabled ? lente.brands.filter((marca) => marca.isActive !== false) : []), [lente.enabled, lente.brands]);
  /* "Trocar" em "Todas as marcas" vale ate a proxima troca de lente. */
  const [lojaEscolhida, setLojaEscolhida] = useState<{ troca: number; loja: string } | null>(null);
  const escolhida = lojaDaLente.todas && lojaEscolhida && lojaEscolhida.troca === lente.switchCount ? lojaEscolhida.loja : null;
  const lojaDoCelular = lojaDaLente.todas ? (escolhida ?? MAIN_STORE_ID) : (lojaDaLente.id ?? MAIN_STORE_ID);
  const marcaDoCelular = lente.brands.find((marca) => marca.id === lojaDoCelular) ?? null;
  const corEscolhida = useCorDaLoja(escolhida && marcaDoCelular && marcaDoCelular.id !== MAIN_STORE_ID ? marcaDoCelular.accentColor : null);
  const cor = escolhida ? corEscolhida : lojaDaLente.cor;
  const ehPrincipal = lojaDoCelular === MAIN_STORE_ID;
  const nomeDaPrincipal = lente.brands.find((marca) => marca.id === MAIN_STORE_ID)?.name ?? t("cardapio.casa.lojaPrincipal");
  const nomeDoCelular = marcaDoCelular?.name ?? (ehPrincipal ? nomeDaPrincipal : lojaDaLente.nome);

  /* ---- o canal da ficha e a faixa ---- */
  /* O canal escolhido na faixa vale so na visita em que foi escolhido: voltar
     ao mesmo lugar comeca do canal da conexao (nunca ressuscita). */
  const { visita } = coluna;
  const [canalEscolhido, setCanalEscolhido] = useState<{ visita: number; provedor: ProvedorDoCanal } | null>(null);
  const canal = canalDaFicha({
    escolhido: canalEscolhido && canalEscolhido.visita === visita ? canalEscolhido.provedor : null,
    conexaoDaFicha: coluna.conexaoDaFicha,
    conexoes,
  });
  const marcas = useMemo(() => marcasDaFaixa(conexoes), [conexoes]);
  const escolherMarca = useCallback(
    (marca: MarcaDaFaixa) => {
      const provedor = provedorDaMarca(marca);
      if (provedor) setCanalEscolhido({ visita, provedor });
      escolher(objetoDaMarca(marca));
    },
    [visita, escolher],
  );

  /* ---- a troca de objeto ---- */
  const { mostrado, fase } = useTroca(coluna.objeto === "canal" ? `canal:${canal}` : coluna.objeto);
  const objeto: CasaObjeto = mostrado.startsWith("canal") ? "canal" : (mostrado as CasaObjeto);
  const canalMostrado: ProvedorDoCanal = mostrado === "canal:99food" ? "99food" : "ifood";
  const marcaDoTitulo: MarcaDaFaixa = objeto === "canal" ? canalMostrado : objeto;
  const titulo = t(TITULO_DO_OBJETO[marcaDoTitulo]);
  const dica = t(DICA_DO_OBJETO[objeto]);

  /* ---- a caixa do objeto (a medida do celular) ---- */
  const [elemento, setElemento] = useState<HTMLDivElement | null>(null);
  const [caixa, setCaixa] = useState<CaixaDoCelular | null>(null);
  useLayoutEffect(() => {
    if (!elemento) return;
    const medir = () => {
      const retangulo = elemento.getBoundingClientRect();
      const proxima = { largura: Math.round(retangulo.width), altura: Math.round(retangulo.height) };
      setCaixa((antes) => (antes && antes.largura === proxima.largura && antes.altura === proxima.altura ? antes : proxima));
    };
    medir();
    if (typeof ResizeObserver !== "function") return;
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    return () => observador.disconnect();
  }, [elemento]);
  /* Rede de seguranca: a frase cabe nas duas linhas guardadas (as do
     catalogo sao medidas no teste da coluna, a 342 com o atalho e a 328 e a
     310 sem ele, sem nenhuma sobra; a regua `__colunaAlcance` da bancada
     reprova a que passa). Quando um nome muito comprido (mais de 24 letras
     no nome curto) faz a frase crescer, a sobra sai do celular e a forma (inteiro
     ou recorte) se decide sem ela: o celular nao troca de forma. */
  const [linha, setLinha] = useState<HTMLDivElement | null>(null);
  const [emprestado, setEmprestado] = useState(0);
  useLayoutEffect(() => {
    if (!linha) return;
    const medir = () => {
      const guardada = parseFloat(getComputedStyle(linha).minHeight) || 0;
      const sobra = Math.max(0, Math.round(linha.getBoundingClientRect().height - guardada));
      setEmprestado((antes) => (antes === sobra ? antes : sobra));
    };
    medir();
    if (typeof ResizeObserver !== "function") return;
    const observador = new ResizeObserver(medir);
    observador.observe(linha);
    return () => observador.disconnect();
  }, [linha]);
  const medida = medidaDoCelular(caixa, largura, emprestado);

  /* ---- "Ver maior" ---- */
  /* A camada vale para a visita, a largura e o celular em que abriu: o trilho
     fica a vista e clicavel, e trocar de lugar (ou o objeto deixar de ser a
     Loja) fecha a camada de vez. Ela nunca reabre sozinha ao voltar: a volta
     ao mesmo lugar e outra visita. */
  const ondeAbriu = `${visita}|${largura}`;
  const [verMaior, setVerMaior] = useState<string | null>(null);
  const maiorAberto = verMaior === ondeAbriu && objeto === "loja";
  useEffect(() => {
    if (verMaior !== null && !maiorAberto) setVerMaior(null);
  }, [verMaior, maiorAberto]);
  const fecharMaior = useCallback(() => setVerMaior(null), []);

  /* A folha abaixo de 1120 fecha no Esc (a camada "Ver maior" tem o seu). */
  const folhaAberta = largura === "tablet" && !coluna.recolhida;
  useEffect(() => {
    if (!folhaAberta || maiorAberto) return;
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape" || evento.defaultPrevented) return;
      setRecolhida(true);
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [folhaAberta, maiorAberto, setRecolhida]);

  /* ---- o alcance da ultima gravacao ---- */
  const ultima = historico.entries[0] ?? null;
  const acender = useAcender(ultima);
  const { allProducts, groupsById, stations } = data;
  /* O preco proprio do iFood so importa depois de uma mudanca de preco (de um
     produto ou do lote): a consulta e a da conexao que a frase nomeia (a que
     publica, senao a primeira que vende o que mudou). */
  const ifoodDoPreco = useMemo(() => {
    if (!ultima) return null;
    const ids =
      ultima.kind === "price" || (ultima.kind === "field" && "priceCents" in ultima.after)
        ? [ultima.productId]
        : ultima.kind === "bulk" && ultima.bulk?.action === "price"
          ? ultima.bulk.items.map((item) => item.productId)
          : [];
    const produtos = allProducts.filter((item) => ids.includes(item.id));
    return produtos.length ? canaisQueRecebem(produtos, conexoes).conexao : null;
  }, [ultima, allProducts, conexoes]);
  const precos = usePrecosDoCanal(ifoodDoPreco);
  const pecaTambem = config?.upsellProductIds;
  const idioma = i18n.language;
  const ctx = useMemo<CtxDoAlcance>(
    () => ({
      conexoes,
      produtos: allProducts,
      /* Cada loja da lista e uma loja concreta (nunca "Todas"): passa por
         `storeOfSaved`, como manda a catraca da lente. */
      lojasDoProduto: (produto) =>
        lojasAtivas.length > 1 ? lojasAtivas.filter((marca) => productInBrand(produto, storeOfSaved(marca.id))).map((marca) => marca.name) : [],
      /* Sem a lista (lendo, falhou ou sem settings.view) ou sem a linha do
         produto, nao se sabe: undefined, e a frase nao fala de envio. */
      precosDoCanal: (id) => {
        if (!precos.lista) return undefined;
        const linha = precos.porProduto.get(id);
        if (!linha) return undefined;
        return typeof linha.channelPriceCents === "number" ? linha.channelPriceCents : null;
      },
      dinheiro: formatMoney,
      juntarLojas: (lojas) => joinList(idioma, lojas.map((loja) => t("cardapio.casa.coluna.alcance.naLoja", { loja }))),
      juntar: (itens) => joinList(idioma, itens),
      grupos: groupsById,
      nomeDaLista: (grupoId) => nomeCurtoDaLista(grupoId, allProducts, groupsById),
      pracas: new Map(stations.map((praca) => [praca.id, praca.name])),
      pecaTambem: new Set(pecaTambem ?? []),
    }),
    [conexoes, allProducts, lojasAtivas, precos.lista, precos.porProduto, idioma, t, groupsById, stations, pecaTambem],
  );
  const alcance = useMemo(() => alcanceDa(ultima, ctx), [ultima, ctx]);
  const pontos = alcance?.pontos ?? PONTOS_APAGADOS;

  /* ---- o produto dos objetos e a nota do lugar ---- */
  const produtoId = produtoDaColuna(lugar, coluna.marca, vitrine);
  const produto = produtoId ? (allProducts.find((item) => item.id === produtoId) ?? null) : null;
  const marca = coluna.marca;
  const grupoMarcado = marca && marca.tipo === "grupo" && lugar.pagina !== "produto" ? marca : null;
  const nomeDoProduto = (id: string) => allProducts.find((item) => item.id === id)?.name ?? "";
  const montado = Boolean(produto && produto.builderKind === "HALF_AND_HALF");
  const nota = notaDoLugar({
    objeto,
    previa: Boolean(coluna.previa),
    bloco: lugar.pagina === "produto" ? (coluna.blocoAVista ?? lugar.bloco) : null,
    grupo: grupoMarcado ? { produto: grupoMarcado.produto, nome: nomeDoProduto(grupoMarcado.produto) } : null,
    todas: lojaDaLente.todas && lojasAtivas.length > 1 ? { loja: nomeDoCelular } : null,
    pizza: montado && (lugar.pagina === "produto" || marca?.tipo === "trilho"),
    semMarcas: !pode.marcas,
  });
  const opcoesDaTroca = useMemo<OpcaoDeTroca[]>(() => {
    if (grupoMarcado) {
      return allProducts
        .filter(
          (item) =>
            item.isActive &&
            (item.modifierGroups ?? []).some((vinculo) => (vinculo.modifierGroup?.id ?? vinculo.modifierGroupId) === grupoMarcado.grupo),
        )
        .map((item) => ({ id: item.id, nome: item.name }));
    }
    return lojasAtivas.map((loja) => ({ id: loja.id, nome: loja.name }));
  }, [grupoMarcado, allProducts, lojasAtivas]);
  const switchCount = lente.switchCount;
  const marcar = coluna.marcar;
  const aoTrocar = useCallback(
    (id: string) => {
      if (grupoMarcado) marcar({ tipo: "grupo", produto: id, grupo: grupoMarcado.grupo });
      else setLojaEscolhida({ troca: switchCount, loja: id });
    },
    [grupoMarcado, marcar, switchCount],
  );

  /* Os pedacos dos outros objetos baixam no ocioso, dois segundos depois que a
     coluna tem dado: o pedaco principal continua sem eles, e a primeira troca
     de objeto quase nunca mostra o lugar guardado. */
  const temDado = data.hasData;
  useEffect(() => {
    if (!temDado) return;
    const baixar = () => {
      const ignorar = () => undefined;
      import("./CartaoDoBalcao").catch(ignorar);
      import("./Comanda").catch(ignorar);
      import("./FichaDoCanal").catch(ignorar);
      if (largura === "celular") import("./FolhaDoCelular").catch(ignorar);
    };
    const espera = window.setTimeout(baixar, 2000);
    return () => window.clearTimeout(espera);
  }, [temDado, largura]);

  /* ---- o objeto ---- */
  const vazio = <p className="cdm-objeto__vazio">{t("cardapio.casa.coluna.vazio")}</p>;
  let conteudo;
  if (!data.hasData) {
    conteudo = (
      <div className="cdm-celular">
        <Skeleton width="100%" height="100%" radius={24} />
      </div>
    );
  } else if (objeto === "loja") {
    conteudo = (
      <Suspense
        fallback={
          <div className="cdm-celular">
            <Skeleton width="100%" height="100%" radius={24} />
          </div>
        }
      >
        <ObjetoLoja
          medida={medida}
          loja={lojaDoCelular}
          nomeDaLoja={nomeDoCelular}
          cor={cor}
          logo={ehPrincipal ? (config?.logoUrl ?? null) : (marcaDoCelular?.logoUrl ?? null)}
          capa={ehPrincipal ? (config?.coverUrl ?? null) : (marcaDoCelular?.coverUrl ?? null)}
          slogan={ehPrincipal ? (config?.tagline ?? null) : null}
          escuro={config ? config.theme === "dark" || (config.theme === "auto" && prefereEscuro()) : false}
          jeito={config?.productVariant === "SHEET" ? "painel" : "pagina"}
          diasDeNovo={config?.newBadgeDays ?? 14}
          tempo={config ? { de: config.prepMinutesMin, ate: config.prepMinutesMax } : null}
          verMaior={maiorAberto}
          aoFecharMaior={fecharMaior}
          titulo={titulo}
          dica={dica}
          aoTocar={irPeloToque}
        />
      </Suspense>
    );
  } else if (!produto) {
    conteudo = vazio;
  } else if (objeto === "balcao") {
    conteudo = (
      <Suspense fallback={<Guardado classe="cdm-balcao" largura="100%" altura="6.625rem" raio={20} />}>
        <CartaoDoBalcao produto={produto} gruposPorId={groupsById} />
      </Suspense>
    );
  } else if (objeto === "cozinha") {
    conteudo = (
      <Suspense fallback={<Guardado classe="cdm-cozinha" largura="min(100%, 18.75rem)" altura="15rem" raio={6} />}>
        <Comanda produto={produto} gruposPorId={groupsById} pracas={stations} />
      </Suspense>
    );
  } else {
    conteudo = (
      <Suspense fallback={<Guardado classe="cdm-ficha" largura="100%" altura="10rem" raio={16} />}>
        <FichaDoCanal produto={produto} gruposPorId={groupsById} provedor={canalMostrado} />
      </Suspense>
    );
  }

  const corpo = (
    <div className="cdm-objeto" ref={setElemento} data-objeto={objeto} data-fase={fase}>
      <div className="cdm-troca">{conteudo}</div>
    </div>
  );
  const pe = (
    <>
      <FaixaQuemRecebe marcas={marcas} apertada={marcaApertada(objeto, canalMostrado)} pontos={pontos} acender={acender} aoEscolher={escolherMarca} />
      <div className="cdm-linha" ref={setLinha}>
        <LinhaDeAlcance
          alcance={alcance}
          nota={nota}
          acender={acender}
          opcoes={opcoesDaTroca}
          atual={grupoMarcado ? grupoMarcado.produto : lojaDoCelular}
          aoTrocar={aoTrocar}
          aoVerSeChegou={aoVerSeChegou}
          comAtalho={largura === "larga" || largura === "tablet"}
        />
      </div>
    </>
  );

  if (largura === "celular") {
    /* A folha sobe de baixo quando o pedaco chega (520 ms): ate la, nada. */
    return coluna.recolhida ? null : (
      <Suspense fallback={null}>
        <FolhaDoCelular titulo={titulo} dica={dica} aoFechar={() => setRecolhida(true)} corpo={corpo} pe={pe} />
      </Suspense>
    );
  }
  if (largura === "tablet" && coluna.recolhida) return null;
  if (largura === "media" && coluna.recolhida) {
    const frase = textoDoAlcance(alcance, (chave, params) => String(t(chave, params)), false);
    return <FaixaRecolhida marcas={marcas} pontos={pontos} acender={acender} frase={frase} aoMostrar={() => setRecolhida(false)} />;
  }
  return (
    <CasaPrevia
      id="cdk-coluna-titulo"
      titulo={titulo}
      dica={dica}
      acoes={
        <CabecaDaColuna
          faixa={largura}
          celular={objeto === "loja" && data.hasData ? medida.forma : null}
          aoVerMaior={() => setVerMaior(ondeAbriu)}
          aoRecolher={() => setRecolhida(true)}
          aoFechar={() => setRecolhida(true)}
        />
      }
      pe={pe}
    >
      {corpo}
    </CasaPrevia>
  );
}
