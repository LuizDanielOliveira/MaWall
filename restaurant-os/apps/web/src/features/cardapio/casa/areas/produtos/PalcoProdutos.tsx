import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Plus, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Category, KitchenStation, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { EmptyState } from "../../../../../ui/components/EmptyState";
import { sortCategories } from "../../../model/agrupar";
import { CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { CasaPalco } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { FOCO_DAS_FOTOS, FOCO_DO_ACABOU } from "../../indice/focos";
import { semMovimento } from "../../movimento/voo";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { BarraDeProdutos } from "./BarraDeProdutos";
import { CriarProduto } from "./CriarProduto";
import {
  criadosNoDia,
  filtrosLigados,
  FOCO_DA_CRIACAO,
  painelComOEndereco,
  RASCUNHO_DO_ABERTO,
  SEM_CATEGORIA,
  type FatoDoProduto,
  type FolhaDaLista,
} from "./filtros";
import { FolhaDeProdutos } from "./FolhaDeProdutos";
import { IndiceDeProdutos } from "./IndiceDeProdutos";
import { LinhaDoProduto } from "./LinhaDoProduto";
import { LinhaDosFiltros } from "./LinhaDosFiltros";
import { AvisoNaLinha, LoteDeProdutos, type AvisoDaLista } from "./LoteDeProdutos";
import { VAZIO_DA_PILULA } from "./textos";
import { useLote } from "./use-lote";
import { serieDaFolha, useBuscaEPainel, useListaDeProdutos, useNomeDaSerie } from "./use-produtos";
import "./produtos.css";

/*
 * PRODUTOS, A TELA FRIA (conceito 4.2). O cabecalho ("Produtos" - "O que voce
 * vende e por quanto?", o segmentado "Lista | Fotos", "Trazer cardapio" e o
 * lider "Novo produto"); a barra (ou a barra do lote); a linha dos filtros e
 * os avisos do palco; embaixo, o indice de 196 e a lista de 940, cada um
 * rolando por dentro (a tela cabe: so as duas listas rolam). A lista mora em
 * folhas por categoria (ou por praca), com a linha de criacao no topo da
 * categoria escolhida.
 *   - A linha tocada vira a atual e o celular a marca; a cabeca que gruda leva
 *     o celular a categoria dela e acende a linha do indice.
 *   - Voltando do produto, a lista volta como estava (a busca e o "Filtrar e
 *     ordenar" moram na casa enquanto ela vive) e rola ate a linha de onde se
 *     veio, que vira a atual; com mudanca, ela ganha o veredito da volta.
 *   - A consulta de conteiner da area (`.cda-pro`, 1124) tira o indice, passa
 *     a barra para duas faixas e troca o nome da folha pelo botao do indice.
 *   - Sem nenhum produto, o vazio tem o unico dourado ("Novo produto") e o
 *     cabecalho fica so com o nome e a pergunta (um dourado por vista).
 *   - "Trazer cardapio" abre o importador como pagina do palco
 *     (`ctx.ir({ pagina: "trazer" })`), no cabecalho e no vazio.
 *   - As chegadas: `FOCO_DA_CRIACAO` (o "Criar o primeiro produto" do Inicio
 *     vazio) abre a linha de criacao com o foco no nome; `FOCO_DAS_FOTOS` (o
 *     sinonimo "foto" da busca, conceito 4.10) abre no modo Fotos. Cada
 *     chegada vale uma vez (a que chega com a tela ja montada tambem).
 * Comentario sem acento (catraca de i18n).
 */

type ModoDeVer = "lista" | "fotos";

/* O modo de ver vale na sessao (voltar a Produtos volta como estava). */
let modoGuardado: ModoDeVer = "lista";

/* As chegadas ja atendidas (a mesma chegada nao reabre a linha nem troca o modo de novo). */
const CHEGADAS_LIDAS = new WeakSet<object>();

/** Rola a lista ate o elemento (com o movimento da casa; sem `scrollIntoView`, nada). */
function rolarAte(elemento: Element | null | undefined, bloco: ScrollLogicalPosition, suave = true): void {
  if (!elemento || typeof elemento.scrollIntoView !== "function") return;
  elemento.scrollIntoView({ block: bloco, behavior: suave && !semMovimento() ? "smooth" : "auto" });
}

/**
 * Poe o foco no modo marcado do "Lista | Fotos" que esta a vista. Ha duas
 * copias (a da cabeca e a da linha de cima, a folha esconde uma); a escondida
 * nao tem caixa (`getClientRects` vazio). Sem caixa nenhuma (a janela do
 * teste nao mede), vale a primeira.
 */
function focarOModoMarcado(raiz: Element | null | undefined): void {
  if (!raiz) return;
  const marcados = Array.from(raiz.querySelectorAll<HTMLElement>('.cda-pro-cabeca__modo [role="radio"][aria-checked="true"]'));
  const alvo = marcados.find((radio) => radio.getClientRects().length > 0) ?? marcados[0];
  alvo?.focus({ preventScroll: true });
}

function seletorDoProduto(id: string): string {
  const escapado = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/["\\]/g, "");
  return `[data-produto="${escapado}"]`;
}

export default function PalcoProdutos() {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { coluna, pode, lugar, chegada, data, bulk, campos } = ctx;
  const area = areaDe("produtos");
  /* A chegada pelas fotos ja nasce no modo Fotos (sem desenhar a lista antes). */
  const [modo, setModoCru] = useState<ModoDeVer>(() => (chegada.foco === FOCO_DAS_FOTOS && !CHEGADAS_LIDAS.has(chegada) ? "fotos" : modoGuardado));
  const { busca, setBusca, painel, setPainel } = useBuscaEPainel();
  const lista = useListaDeProdutos(busca, painel);
  const lote = useLote(lista);
  const nomeDaSerie = useNomeDaSerie(lista, painel, busca);
  /* A chegada do Inicio vazio ja nasce com a linha de criacao aberta (o vazio
     com o "Novo produto" dourado nao pisca antes); a categoria e a mesma que o
     `abrirCriacao` escolheria na montagem (o filtro, senao a primeira). */
  const [criacao, setCriacao] = useState<{ categoria: string | null } | null>(() =>
    chegada.foco === FOCO_DA_CRIACAO && data.hasData && pode.editar && !CHEGADAS_LIDAS.has(chegada)
      ? { categoria: painel.categoria && painel.categoria !== SEM_CATEGORIA ? painel.categoria : (sortCategories(data.categories)[0]?.id ?? null) }
      : null,
  );
  const [fotoDaCriacao, setFotoDaCriacao] = useState<File | null>(null);
  const [criados, setCriados] = useState<readonly string[]>([]);
  const [recemCriado, setRecemCriado] = useState<string | null>(null);
  const [aVista, setAVista] = useState<string | null>(null);
  const [aviso, setAviso] = useState<AvisoDaLista | null>(null);
  const [loteDaPraca, setLoteDaPraca] = useState<string | null>(null);
  const rolador = useRef<HTMLDivElement | null>(null);

  const setModo = (novo: ModoDeVer) => {
    modoGuardado = novo;
    setModoCru(novo);
  };

  const categorias = useMemo(() => sortCategories(data.categories), [data.categories]);

  /* ---------- a linha tocada, a categoria que gruda e o indice ---------- */

  const { marcar: marcarNoCelular, seguirCategoria, marca } = coluna;
  const tocou = useCallback(
    (alvo: EventTarget | null) => {
      /* O alvo do toque e um no da tela (pela forma: a janela do teste nao traz o `Element`). */
      const no = alvo as Partial<Element> | null;
      if (!no || typeof no.closest !== "function") return;
      const id = no.closest<HTMLElement>("[data-produto]")?.dataset.produto;
      if (!id || (marca?.tipo === "produto" && marca.produto === id)) return;
      marcarNoCelular({ tipo: "produto", produto: id });
    },
    [marca, marcarNoCelular],
  );

  const aoGrudar = useCallback(
    (folha: FolhaDaLista, grudou: boolean) => {
      if (!grudou) return;
      setAVista(folha.id);
      if (folha.tipo === "categoria") seguirCategoria(folha.id === SEM_CATEGORIA ? null : folha.id);
    },
    [seguirCategoria],
  );

  const irNaFolha = useCallback((folha: FolhaDaLista) => {
    setAVista(folha.id);
    const nome = rolador.current?.ownerDocument.getElementById(`cda-pro-folha-${folha.tipo}-${folha.id}`);
    rolarAte(nome?.closest("section"), "start");
  }, []);

  /* Voltando do produto: a linha de onde se veio aparece e vira a atual. O
     realce da casa so chega quando algo mudou; sem ele, vale o produto que a
     lista guardou ao abrir (lido na montagem e esquecido: voltar a Produtos
     por outro caminho depois nao rola de novo). */
  const [abertoAntes] = useState(() => campos.lerRascunho(RASCUNHO_DO_ABERTO) ?? null);
  useEffect(() => {
    campos.guardarRascunho(RASCUNHO_DO_ABERTO, undefined);
  }, [campos]);
  const realcar = chegada.realcar?.produto ?? null;
  const voltaDe = realcar ?? abertoAntes;
  const temDados = data.hasData;
  useEffect(() => {
    if (!voltaDe || !temDados) return;
    rolarAte(rolador.current?.querySelector<HTMLElement>(seletorDoProduto(voltaDe)), "nearest", false);
    marcarNoCelular({ tipo: "produto", produto: voltaDe });
  }, [voltaDe, temDados, marcarNoCelular]);

  /* Abrir um produto pela lista: ela guarda quem abriu (a volta rola ate ele). */
  const abrirDaLista = (id: string, serie: ReturnType<typeof serieDaFolha>) => {
    campos.guardarRascunho(RASCUNHO_DO_ABERTO, id);
    ctx.abrirProduto(id, { serie });
  };

  /* ---------- a linha de criacao ---------- */

  const categoriaDaCriacao: Category | null = criacao ? (categorias.find((categoria) => categoria.id === criacao.categoria) ?? null) : null;
  const abrirCriacao = (categoria?: Category) => {
    lote.setRegua(null);
    const aVistaReal = aVista && aVista !== SEM_CATEGORIA && lugar.agrupar !== "praca" ? aVista : null;
    const doFiltro = painel.categoria && painel.categoria !== SEM_CATEGORIA ? painel.categoria : null;
    setCriacao({ categoria: categoria?.id ?? aVistaReal ?? doFiltro ?? categorias[0]?.id ?? null });
    setCriados([]);
  };
  const fecharCriacao = () => {
    setCriacao(null);
    setCriados([]);
  };
  /* Trocar a categoria leva a linha (e a rolagem) ate la. */
  const criacaoAberta = criacao !== null;
  const criacaoEm = criacao?.categoria ?? null;
  useEffect(() => {
    if (!criacaoAberta) return;
    const caixa = rolador.current?.querySelector<HTMLElement>(".cda-pro-criar");
    rolarAte(caixa?.closest("section") ?? caixa, "start");
  }, [criacaoAberta, criacaoEm]);
  const aoCriar = (produto: Product) => {
    setCriados((antes) => [produto.id, ...antes]);
    setRecemCriado(produto.id);
  };

  /* ---------- as chegadas: a linha de criacao e o modo Fotos ---------- */

  /* A criacao espera a leitura (a categoria da linha sai das categorias) e a
     permissao de editar; o modo Fotos vale na hora. A linha que abre ja poe o
     foco no nome (`CriarProduto`), e o nome leva o `data-campo` do foco pedido.
     Os inicializadores do modo e da criacao cobrem a chegada que monta o
     palco; o efeito marca a chegada como lida e cobre a que chega com o palco
     ja montado (a busca aberta por cima de Produtos) ou antes da leitura.
     Nas fotos o foco vai ao "Fotos" marcado, no quadro seguinte (a busca ja
     fechou); o quadro nao e cancelado na limpeza (o efeito duplo do modo
     estrito o perderia, porque a chegada ja esta lida), e sem a tela nada. */
  const abrirCriacaoAgora = useRef(abrirCriacao);
  abrirCriacaoAgora.current = abrirCriacao;
  const podeEditar = pode.editar;
  useEffect(() => {
    if (CHEGADAS_LIDAS.has(chegada)) return;
    if (chegada.foco === FOCO_DAS_FOTOS) {
      CHEGADAS_LIDAS.add(chegada);
      modoGuardado = "fotos";
      setModoCru("fotos");
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => focarOModoMarcado(rolador.current?.closest(".cdk-stage")));
    } else if (chegada.foco === FOCO_DA_CRIACAO && temDados && podeEditar) {
      CHEGADAS_LIDAS.add(chegada);
      abrirCriacaoAgora.current();
    }
  }, [chegada, temDados, podeEditar]);

  /* ---------- "Por de volta" e o lote da praca ---------- */

  const aoPorDeVolta = useCallback((produto: Product, voltou: boolean, motivo: string | null) => {
    if (voltou) setAviso({ tipo: "deVolta", produto: produto.id });
    else if (motivo) setAviso({ tipo: "recusado", texto: motivo });
  }, []);

  const { executar } = lote;
  const aoLoteDaPraca = useCallback(
    (acao: "pause" | "resume", produtos: readonly Product[], praca: KitchenStation | null) => {
      if (loteDaPraca) return;
      setLoteDaPraca(praca?.id ?? null);
      void executar(acao, produtos).then((feito) => {
        setLoteDaPraca(null);
        if (feito) setAviso({ tipo: "lote", resultado: feito.resultado });
      });
    },
    [executar, loteDaPraca],
  );

  /* ---------- a chegada da importacao (?filtro=fora&ordem=novos) ---------- */

  const daImportacao = lista.pilula === "fora" && lugar.ordem === "novos";
  const criadosHoje = useMemo(() => (daImportacao ? criadosNoDia(lista.visiveis, new Date()) : []), [daImportacao, lista.visiveis]);

  /* ---------- as linhas ---------- */

  const atual = marca?.tipo === "produto" ? marca.produto : null;
  const seco = bulk.busy !== null;
  const linhaDe = (folha: FolhaDaLista) => {
    const serie = serieDaFolha(folha, lista, nomeDaSerie);
    return (fato: FatoDoProduto) => {
      const id = fato.produto.id;
      const depois = lote.regua ? lote.previa.precos.get(id) : undefined;
      return (
        <LinhaDoProduto
          key={id}
          produto={fato.produto}
          fato={fato}
          achado={lista.achados.get(id) ?? null}
          lojas={lista.lojasDe(fato.produto)}
          precosNoCanal={lista.precosNoCanal(fato.produto)}
          marcando={lote.selecionando ? { marcado: lote.marcados.has(id), aoMarcar: (marcado) => lote.marcar([id], marcado) } : null}
          previa={depois !== undefined ? { antes: fato.produto.priceCents, depois } : null}
          atual={atual === id}
          serie={serie}
          realce={realcar === id ? (chegada.realcar?.entradas ?? null) : null}
          recemCriado={recemCriado === id}
          trocaSeca={seco}
          aoPorDeVolta={aoPorDeVolta}
        />
      );
    };
  };

  /* O que acabou de nascer pousa logo embaixo da linha de criacao. */
  const folhaComOsCriados = (folha: FolhaDaLista): FolhaDaLista => {
    if (!criacao || !criados.length || folha.tipo !== "categoria") return folha;
    const novos = folha.fatos
      .filter((fato) => criados.includes(fato.produto.id))
      .sort((a, b) => criados.indexOf(a.produto.id) - criados.indexOf(b.produto.id));
    if (!novos.length) return folha;
    return { ...folha, fatos: [...novos, ...folha.fatos.filter((fato) => !criados.includes(fato.produto.id))] };
  };

  const linhaDeCriacao = criacao ? (
    <CriarProduto
      categoria={categoriaDaCriacao}
      aoTrocarCategoria={(categoria) => setCriacao({ categoria: categoria.id })}
      aoFechar={fecharCriacao}
      aoCriar={aoCriar}
      arquivo={fotoDaCriacao}
      aoArquivo={setFotoDaCriacao}
    />
  ) : null;
  const folhaDaCriacao = criacao && lugar.agrupar !== "praca" ? lista.folhas.find((folha) => folha.id === (criacao.categoria ?? SEM_CATEGORIA)) : undefined;

  /* ---------- "Trazer cardapio" ---------- */

  /* O importador como pagina do palco (P8: "1 Trazer", "2 Conferir os itens",
     "3 Cadastrar desligados"), com "< Produtos" e, no fim, os criados primeiro
     em "Fora do cardapio". O botao fantasma da casa, com o icone de subir. */
  const trazer = (inv: string) => (
    <Button
      variant="ghost"
      className="cda-pro-trazer"
      data-inv={inv}
      iconLeft={<Upload size={16} aria-hidden="true" />}
      onClick={() => ctx.ir({ pagina: "trazer" }, { modo: "push" })}
    >
      {t("cardapio.casa.produtos.cabeca.trazer")}
    </Button>
  );

  /* ---------- os vazios ---------- */

  /* Sem nenhum produto (nem filtro): o vazio e a vista inteira. */
  const semNenhum = data.hasData && !lista.produtos.length && !lista.filtrando;
  const comFiltro = filtrosLigados(painelComOEndereco(painel, lugar.filtro)).length > 0;
  let vazio: ReactNode = null;
  if (semNenhum && !criacao) {
    vazio = (
      <div className="cda-pro-nada" data-inv="A12 A12.nenhum">
        <EmptyState
          title={t("cardapio.casa.produtos.vazio.titulo")}
          description={t("cardapio.casa.produtos.vazio.texto")}
          actions={
            pode.editar ? (
              <>
                <Button variant="primary" iconLeft={<Plus size={16} aria-hidden="true" />} onClick={() => abrirCriacao()}>
                  {t("cardapio.casa.produtos.cabeca.novo")}
                </Button>
                {trazer("A12")}
              </>
            ) : undefined
          }
        />
      </div>
    );
  } else if (data.hasData && !lista.visiveis.length && lista.filtrando) {
    let texto: string;
    if (lista.termo) texto = t("cardapio.casa.produtos.busca.nada", { termo: busca.trim() });
    else if (comFiltro || lista.pilula === "tudo") texto = t("cardapio.casa.produtos.vazio.filtros");
    else texto = t(VAZIO_DA_PILULA[lista.pilula]);
    vazio = (
      <p className="cda-pro-nada__texto" role="status" data-inv="A12 A12.nada-achado">
        {texto}
      </p>
    );
  }

  /* ---------- a cabeca da area e as linhas de cima ---------- */

  /* "Lista | Fotos" (52) e "Trazer cardapio" moram na faixa de 52 do
     cabecalho a 1920 e a 1366 (regua 4.7); so com a casa ate 1119 (a faixa
     tablet, onde o botao "Ver como o cliente ve" entra no cabecalho) descem
     para a linha de cima da area. A folha escolhe qual dos dois aparece.
     Sem nenhum produto, o vazio diz tudo (e tem o dourado). */
  const modoETrazer = (
    <>
      <span className="cda-pro-cabeca__modo" data-inv="0.modos">
        <CasaSegmentado<ModoDeVer>
          rotulo={t("cardapio.casa.produtos.cabeca.mostrarComo")}
          opcoes={[
            { valor: "lista", rotulo: t("cardapio.casa.produtos.cabeca.lista") },
            { valor: "fotos", rotulo: t("cardapio.casa.produtos.cabeca.fotos") },
          ]}
          valor={modo}
          onEscolher={setModo}
        />
      </span>
      {pode.editar ? trazer("12.importar P1 V7.importar") : null}
    </>
  );
  const direita = semNenhum ? undefined : (
    <>
      <span className="cda-pro-cabeca__sobe">{modoETrazer}</span>
      {pode.editar ? (
        <Button
          variant={lote.regua ? "secondary" : "primary"}
          className="cda-pro-cabeca__novo"
          data-inv="1.criar D1 N.criar-simples"
          iconLeft={<Plus size={16} aria-hidden="true" />}
          aria-expanded={criacao !== null}
          onClick={() => (criacao ? rolador.current?.querySelector<HTMLInputElement>(".cda-pro-criar input")?.focus() : abrirCriacao())}
        >
          {t("cardapio.casa.produtos.cabeca.novo")}
        </Button>
      ) : null}
    </>
  );

  const termoEscrito = busca.trim();
  const tambem = lista.tambem;
  const onde = tambem
    ? tambem.listas && tambem.grupos.length
      ? t("cardapio.casa.produtos.busca.tambem.listasEGrupos", { count: tambem.listas, grupos: tambem.grupos.join(", ") })
      : tambem.listas
        ? t("cardapio.casa.produtos.busca.tambem.listas", { count: tambem.listas })
        : t("cardapio.casa.produtos.busca.tambem.grupos", { grupos: tambem.grupos.join(", ") })
    : "";

  return (
    <CasaPalco
      id="cda-pro-titulo"
      area={area.id}
      tom={area.tom}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      direita={direita}
      verComoOClienteVe={{ rotulo: t("cardapio.casa.verComoOClienteVe"), aoAbrir: () => coluna.setRecolhida(false) }}
    >
      <div className="cda-pro-area" data-modo={modo}>
        <div className="cda-pro-topo">
          {semNenhum ? null : <div className="cda-pro-cabeca-baixa">{modoETrazer}</div>}
          {lote.selecionando ? (
            <LoteDeProdutos lista={lista} lote={lote} />
          ) : (
            <BarraDeProdutos
              lista={lista}
              busca={busca}
              aoBuscar={setBusca}
              aoConfirmar={() => {
                const folha = lista.folhas[0];
                const primeiro = folha?.fatos[0];
                if (folha && primeiro) abrirDaLista(primeiro.produto.id, serieDaFolha(folha, lista, nomeDaSerie));
              }}
              painel={painel}
              aoMudarPainel={setPainel}
              aoSelecionar={lote.entrar}
            />
          )}
          {!lote.selecionando ? <LinhaDosFiltros lista={lista} painel={painel} aoMudar={setPainel} /> : null}
          {!pode.editar ? (
            <p className="cda-pro-aviso__texto" data-inv="R6">
              {t("cardapio.casa.estado.soLeitura")}
            </p>
          ) : null}
          {tambem && lista.termo ? (
            <p className="cda-pro-aviso__texto cda-pro-tambem" data-inv="N.busca-sabor">
              {t("cardapio.casa.produtos.busca.tambem.frase", { termo: termoEscrito, onde })}{" "}
              <button
                type="button"
                className="cdk-go"
                onClick={() => ctx.ir({ area: "inicio" }, { chegada: { veioDe: "produtos", foco: FOCO_DO_ACABOU, termo: termoEscrito } })}
              >
                {t("cardapio.casa.produtos.busca.tambem.pausarTudo", { termo: termoEscrito.toLocaleLowerCase() })}
              </button>
            </p>
          ) : null}
          {daImportacao && pode.editar ? (
            <p className="cda-pro-aviso__texto">
              {t("cardapio.casa.produtos.lote.criadosPrimeiro")}{" "}
              {criadosHoje.length ? (
                <button type="button" className="cdk-go" onClick={() => lote.marcar(criadosHoje.map((fato) => fato.produto.id), true)}>
                  {t("cardapio.casa.produtos.lote.selecionarCriadosHoje", { count: criadosHoje.length })}
                </button>
              ) : null}
            </p>
          ) : null}
          {lista.pilula === "fora" ? <SegundaOnda rotulo={t("cardapio.casa.produtos.fora.excluir")} selo={t("cardapio.casa.comum.segundaOnda")} /> : null}
          {aviso ? (
            <div className="cda-pro-aviso" role="status">
              <AvisoNaLinha aviso={aviso} lista={lista} />
            </div>
          ) : null}
        </div>
        <div className="cda-pro-corpo">
          {lista.folhas.length ? (
            <div className="cda-pro-lado">
              <IndiceDeProdutos folhas={lista.folhas} posicoes={lista.posicoes} aVista={aVista} aoIr={irNaFolha} />
            </div>
          ) : null}
          <div
            ref={rolador}
            className="cda-pro-lista"
            data-inv="A10 A7"
            onPointerDownCapture={(evento) => tocou(evento.target)}
            onFocusCapture={(evento) => tocou(evento.target)}
          >
            {!data.hasData ? (
              <div className="cda-pro-lista__guardado" data-inv="A11">
                <LugarGuardado forma={modo === "fotos" ? "grade" : "linhas"} />
              </div>
            ) : null}
            {vazio}
            {linhaDeCriacao && !folhaDaCriacao ? <div className="cda-pro-lista__criar">{linhaDeCriacao}</div> : null}
            {lista.folhas.map((folha) => (
              <FolhaDeProdutos
                key={`${folha.tipo}:${folha.id}`}
                folha={folhaComOsCriados(folha)}
                lista={lista}
                modo={modo}
                selecionando={lote.selecionando}
                marcados={lote.marcados}
                aoMarcar={lote.marcar}
                aVista={aVista}
                aoGrudar={aoGrudar}
                aoIr={irNaFolha}
                criacao={folhaDaCriacao === folha ? linhaDeCriacao : null}
                aoCriarAqui={(categoria) => abrirCriacao(categoria)}
                linha={linhaDe(folha)}
                aoLoteDaPraca={aoLoteDaPraca}
                loteDaPraca={loteDaPraca}
              />
            ))}
          </div>
        </div>
      </div>
    </CasaPalco>
  );
}
