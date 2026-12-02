import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Check, ChevronLeft, Clock3, Minus, Plus, Search, X } from "lucide-react";
import { PhoneFrame } from "../../../../components/settings/storefront/preview/PhoneFrame";
import "../../../../components/settings/storefront-store.css";
import {
  ehNenhuma,
  montarEtapas,
  nomeDaOpcao,
  opcoesEmOrdem,
  regraDoGrupo,
  usaCartoes,
  vaosHarmonicos,
  type Etapa,
  type NomesDasEtapas,
  type TextosDaRegra,
  type TipoDoGrupo,
} from "./espelho-etapas";
import { descricaoMostrada, iniciais, matiz, nomeCurtoDaCategoria, ofertaDe, partesDoNome, pisoDoPreco } from "./espelho-regras";
import type { EspelhoCategoria, EspelhoGrupo, EspelhoOpcao, EspelhoProduto, EspelhoTrilho } from "./espelho-tipos";
import { rolarAte, topoDentro } from "./rolagem";
import "./espelho.css";

export type { EspelhoCategoria, EspelhoGrupo, EspelhoOpcao, EspelhoProduto, EspelhoSabor, EspelhoTrilho } from "./espelho-tipos";

/*
 * O ESPELHO: a loja como o cliente ve no celular, com as medidas da Loja 2.0.
 * Duas telas, no mesmo celular:
 *   - o CARDAPIO inteiro (capa, logo e frase da loja quando a configuracao
 *     chega; lista em folha por categoria, foto quadrada de 106 a direita,
 *     nome 17/700, preco em Space Grotesk 17/700, "+" de 44);
 *   - a PAGINA DO PRODUTO (foto de 210, conteudo que sobe com raio 24, etapas
 *     do pedido, o grupo da vez com o disco do meio a meio, cartoes de opcao
 *     com foto ou etiquetas, observacao e o botao "Adicionar"). O "Jeito de
 *     mostrar" da loja manda: pagina inteira, ou painel por cima do cardapio.
 * Tudo e tocavel e abre a edicao certa (foto, preco, produto, grupo, opcao).
 * O celular segue o palco: rola ate o produto escolhido e ate a categoria que
 * a lista do palco grudou (360 ms na curva padrao; seco no leve e no
 * reduzido). Os alvos dos colchetes da coluna moram em atributos `data-cdm-*`
 * (o produto, o topo da pagina, o grupo, a opcao, o trilho, a categoria): os
 * colchetes sao desenhados fora do celular, na camada do painel.
 * A raiz leva `data-espelho`: as reguas da bancada pulam o miolo da loja.
 * O celular fica fora da ordem do Tab (a moldura e `role="img"`): o caminho de
 * teclado e o palco. Texto nenhum mora aqui (catraca de i18n): chega pronto em
 * `textos`.
 */

export type EspelhoTela = { tipo: "cardapio" } | { tipo: "produto"; produtoId: string; grupos: readonly EspelhoGrupo[]; grupoAtivo?: string | null };

/** O "Jeito de mostrar" da Loja publica: a pagina inteira (PAGE) ou o painel por cima (SHEET). */
export type JeitoDoProduto = "pagina" | "painel";

export type EspelhoTextos = {
  rotulo: string;
  aberto: string;
  tempo: string;
  buscar: string;
  aPartirDe: string;
  esgotado: string;
  economize: (valor: string) => string;
  off: (porcento: number) => string;
  maisPedido: string;
  novo: string;
  /* As secoes da loja (MenuScreen, FlavorRail, MakeYours). */
  sabores: (n: number) => string;
  ofertas: (n: number) => string;
  ofertasDica: string;
  verTodos: string;
  verTodosMetades: string;
  verTodosUma: string;
  monteChip: string;
  monteTitulo: string;
  monteDica: string;
  monteDicaBroto: string;
  monteIr: string;
  tocarFoto: string;
  tocarPreco: string;
  tocarProduto: string;
  tocarGrupo: string;
  tocarOpcao: string;
  voltar: string;
  /* A pagina do produto, com as frases da loja (ProductConfigurator). */
  etapas: string;
  nomesDasEtapas: NomesDasEtapas;
  escolher: string;
  obrigatorio: string;
  opcional: string;
  incluso: string;
  gratis: string;
  esgotadoHoje: string;
  primeira: string;
  segunda: string;
  saboresDa: (titulo: string) => string;
  metadesDica: (sabores: number, inclusos: boolean) => string;
  escolhaOSabor: string;
  saborDica: (sabores: number, inclusos: boolean) => string;
  bebidaTitulo: (refrigerante: boolean, obrigatorio: boolean) => string;
  bebidaDica: (inclusa: boolean) => string;
  bordaDa: (titulo: string) => string;
  bordaDica: (nenhuma: string) => string;
  regra: TextosDaRegra;
  pronto: string;
  aPartirDeFrase: (valor: string) => string;
  proximo: (titulo: string) => string;
  esperaMetades: string;
  esperaBebida: string;
  esperaOpcao: string;
  adicionarASacola: string;
  observacao: string;
  observacaoDica: string;
  observacaoConta: string;
  adicionar: string;
  /** O ponto que junta as etiquetas do cartao (o ponto do meio da loja); as bancadas antigas nao o mandam. */
  ponto?: string;
};

export type EspelhoAlvo =
  | { produto: string; parte: "foto" | "preco" | "produto" | "voltar" }
  | { produto: string; parte: "grupo"; grupo: string }
  | { produto: string; parte: "opcao"; grupo: string; opcao: string };

/**
 * O que a moldura do celular recebe: as mesmas props do `PhoneFrame` das
 * Configuracoes (intocado). A coluna troca a moldura pelo recorte com a
 * silhueta quando o celular inteiro fica pequeno demais.
 */
export type PropsDaMoldura = {
  dark: boolean;
  style: CSSProperties | undefined;
  label: string;
  children: ReactNode;
  screenRef: RefObject<HTMLDivElement | null>;
  onHot: (panel: string, tab: string | null) => void;
};

/* O ponto que a loja poe entre as etiquetas do cartao (U+00B7), escrito por
   codigo: arquivo de codigo so leva ASCII. */
const PONTO_DA_LOJA = String.fromCharCode(0xb7);

/* A capa e o logo so por https, como a loja (a pagina publica so aceita https). */
const HTTPS = /^https:\/\//i;

/* A secao no topo da tela fica embaixo da barra de categorias que gruda. */
const ALTURA_DA_BARRA = 66;
/* O produto escolhido para um pouco abaixo do topo (a pessoa ve o contexto). */
const RESPIRO_DO_PRODUTO = 180;
/* Dentro do produto, o grupo da etapa a vista sobe ate perto do topo. */
const RESPIRO_DO_GRUPO = 12;

function lerAlvo(alvo: string, aba: string | null): EspelhoAlvo | null {
  const [tipo, produto, grupo, opcao] = alvo.split(":");
  if (!produto) return null;
  if (tipo === "p") return { produto, parte: aba === "foto" || aba === "preco" ? aba : "produto" };
  if (tipo === "v") return { produto, parte: "voltar" };
  if (tipo === "g" && grupo) return { produto, parte: "grupo", grupo };
  if (tipo === "o" && grupo && opcao) return { produto, parte: "opcao", grupo, opcao };
  return null;
}

const SEM_TRILHOS: ReadonlyMap<string, readonly EspelhoTrilho[]> = new Map();

export function EspelhoLoja({
  loja,
  escuro = false,
  cor,
  tinta,
  categorias,
  produtos,
  trilhos = SEM_TRILHOS,
  selecionado,
  categoria = null,
  tela = { tipo: "cardapio" },
  jeito = "pagina",
  logo = null,
  capa = null,
  slogan = null,
  textos,
  dinheiro,
  onTocar,
  moldura,
}: {
  loja: string;
  escuro?: boolean;
  /** A cor da loja (accentColor da marca, ou da filial); sem ela, a da loja padrao. */
  cor?: string | null;
  /** A tinta legivel sobre a cor (`storefrontReadableInk`). */
  tinta?: string | null;
  categorias: readonly EspelhoCategoria[];
  produtos: readonly EspelhoProduto[];
  /** Trilhos de sabores por secao (`montarVitrine`). */
  trilhos?: ReadonlyMap<string, readonly EspelhoTrilho[]>;
  /** O produto que o palco escolheu: o celular rola ate ele. */
  selecionado: string | null;
  /** A categoria que a lista do palco grudou: o celular rola ate a secao dela. */
  categoria?: string | null;
  tela?: EspelhoTela;
  /** O "Jeito de mostrar" da configuracao da loja (padrao: a pagina inteira). */
  jeito?: JeitoDoProduto;
  /** O logo e a capa da loja mostrada (configuracao da loja ou da marca), e a frase dela. */
  logo?: string | null;
  capa?: string | null;
  slogan?: string | null;
  textos: EspelhoTextos;
  dinheiro: (centavos: number) => string;
  onTocar: (alvo: EspelhoAlvo) => void;
  /** A moldura do celular; sem ela, o `PhoneFrame` (o celular inteiro). */
  moldura?: (props: PropsDaMoldura) => ReactNode;
}) {
  const raiz = useRef<HTMLDivElement>(null);
  const estilo = cor ? ({ "--sfs-acc": cor, ...(tinta ? { "--sfs-acc-ink": tinta } : {}) } as CSSProperties) : undefined;
  const produto = tela.tipo === "produto" ? produtos.find((item) => item.id === tela.produtoId) : undefined;
  const cardapio = (
    <TelaCardapio
      raiz={raiz}
      loja={loja}
      logo={logo && HTTPS.test(logo) ? logo : null}
      capa={capa && HTTPS.test(capa) ? capa : null}
      slogan={slogan}
      categorias={categorias}
      produtos={produtos}
      trilhos={trilhos}
      selecionado={selecionado}
      categoria={categoria}
      textos={textos}
      dinheiro={dinheiro}
    />
  );
  const paginaDoProduto =
    tela.tipo === "produto" && produto ? (
      <TelaProduto key={produto.id} produto={produto} grupos={tela.grupos} grupoAtivo={tela.grupoAtivo ?? null} textos={textos} dinheiro={dinheiro} />
    ) : null;
  /* No painel (SHEET) o produto sobe por cima do cardapio, que fica atras do
     veu; tocar no veu e o "voltar" da loja. Na pagina (PAGE), a tela inteira. */
  const conteudo =
    paginaDoProduto && produto ? (
      jeito === "painel" ? (
        <>
          {cardapio}
          <span className="cdm-veu" data-hot={`v:${produto.id}`} data-hot-label={textos.voltar} />
          <div className="cdm-painel">{paginaDoProduto}</div>
        </>
      ) : (
        paginaDoProduto
      )
    ) : (
      cardapio
    );
  const props: PropsDaMoldura = {
    dark: escuro,
    style: estilo,
    label: textos.rotulo,
    screenRef: raiz,
    onHot: (alvo, aba) => {
      const lido = lerAlvo(alvo, aba);
      if (lido) onTocar(lido);
    },
    children: conteudo,
  };
  return (
    <div className="cdm-espelho" data-espelho="loja">
      {moldura ? moldura(props) : <PhoneFrame {...props} />}
    </div>
  );
}

/* Os selos do cartao na ordem da loja (ProductCard): desconto, etiquetas do
   cadastro e, por ultimo, "Novo" ou (em secao destaque, sem etiqueta) "Mais
   pedido". O "mais pedido" das vendas da semana nao chega ao painel. */
function rotulosDe(produto: EspelhoProduto, categoria: EspelhoCategoria | undefined, oferta: ReturnType<typeof ofertaDe>, textos: EspelhoTextos) {
  const quente = Boolean(categoria?.destaque) && !produto.etiquetas.length;
  return [
    ...(oferta && oferta.porcento > 0 ? [textos.off(oferta.porcento)] : []),
    ...produto.etiquetas,
    ...(produto.novo ? [textos.novo] : quente ? [textos.maisPedido] : []),
  ];
}

function Foto({ url, nome, className }: { url: string | null; nome: string; className: string }) {
  return url ? (
    <img className={className} src={url} alt="" loading="lazy" decoding="async" />
  ) : (
    <span className={`${className} cdm-none`} style={{ "--cdm-h": matiz(nome) } as CSSProperties}>
      <span className="cdm-disc">{iniciais(nome)}</span>
    </span>
  );
}

function Preco({ produto, textos, dinheiro, className }: { produto: EspelhoProduto; textos: EspelhoTextos; dinheiro: (c: number) => string; className: string }) {
  const piso = pisoDoPreco(produto.precoCents, produto.aPartirDeCents);
  const oferta = ofertaDe(produto.antesCents, produto.descricao, piso.centavos);
  return (
    <span className={className} data-hot={`p:${produto.id}`} data-hot-tab="preco" data-hot-label={textos.tocarPreco}>
      {piso.aproximado ? <em className="cdm-from">{textos.aPartirDe}</em> : null}
      <span className="cdm-amount">{dinheiro(piso.centavos)}</span>
      {oferta ? (
        <>
          <s className="cdm-was">{dinheiro(oferta.antesCents)}</s>
          <span className="cdm-economy">{textos.economize(dinheiro(oferta.economiaCents))}</span>
        </>
      ) : null}
      {produto.vendendo ? null : <em className="cdm-state">{textos.esgotado}</em>}
    </span>
  );
}

/* A foto redonda do sabor (FlavorPhoto da loja): foto ou disco de iniciais. */
function FotoDoSabor({ url, nome }: { url: string | null; nome: string }) {
  return url ? (
    <img className="cdm-flc__photo" src={url} alt="" loading="lazy" decoding="async" />
  ) : (
    <span className="cdm-flc__photo is-fallback" style={{ "--cdm-h": matiz(nome) } as CSSProperties}>
      {iniciais(nome)}
    </span>
  );
}

/* O trilho de sabores (FlavorRail): ate 5 sabores a venda e "Ver todos". */
function TrilhoDeSabores({ trilho, textos, dinheiro }: { trilho: EspelhoTrilho; textos: EspelhoTextos; dinheiro: (centavos: number) => string }) {
  const aVenda = trilho.sabores.filter((sabor) => sabor.aVenda);
  if (!aVenda.length) return null;
  return (
    <div className="cdm-flrail" data-cdm-trilho={trilho.montadorId}>
      {aVenda.slice(0, LIMITE_DO_TRILHO).map((sabor) => (
        <span
          key={sabor.opcaoId}
          className="cdm-flc"
          data-cdm-opcao={sabor.opcaoId}
          data-hot={`o:${trilho.montadorId}:${trilho.grupoId}:${sabor.opcaoId}`}
          data-hot-label={textos.tocarOpcao}
        >
          <FotoDoSabor url={sabor.fotoUrl} nome={sabor.nome} />
          <strong>{sabor.nome}</strong>
          <span className="cdm-flc__from">
            {textos.aPartirDe}
            <b>{dinheiro(sabor.aPartirDeCents)}</b>
          </span>
        </span>
      ))}
      <span className="cdm-flc is-all" data-hot={`p:${trilho.montadorId}`} data-hot-tab="produto" data-hot-label={textos.tocarProduto}>
        <span className="cdm-flc__count">{aVenda.length}</span>
        <strong>{textos.verTodos}</strong>
        <span className="cdm-flc__sub">{trilho.metades ? textos.verTodosMetades : textos.verTodosUma}</span>
      </span>
    </div>
  );
}

/* "Monte sua pizza" (MakeYours): o cartao escuro antes da 1a secao com pizza
   de duas metades a venda. As duas fotos formam o disco do meio a meio (aqui
   parado: o celular do painel nao gira). */
function MonteSuaPizza({ trilho, textos }: { trilho: EspelhoTrilho; textos: EspelhoTextos }) {
  const fotos = [...new Set(trilho.sabores.filter((sabor) => sabor.aVenda && sabor.fotoUrl).map((sabor) => sabor.fotoUrl as string))].slice(0, 2);
  return (
    <section className="cdm-sec cdm-sec--make">
      <span
        className="cdm-make"
        data-cdm-trilho={trilho.montadorId}
        data-hot={`p:${trilho.montadorId}`}
        data-hot-tab="produto"
        data-hot-label={textos.tocarProduto}
      >
        <span className="cdm-make__text">
          <strong>{textos.monteTitulo}</strong>
          <span>{trilho.brotoId ? textos.monteDicaBroto : textos.monteDica}</span>
          <em>
            {textos.monteIr}
            <Plus size={16} aria-hidden="true" />
          </em>
        </span>
        {fotos.length === 2 ? (
          <span className="cdm-make__disc" aria-hidden="true">
            {fotos.map((src) => (
              <img key={src} src={src} alt="" loading="lazy" decoding="async" />
            ))}
          </span>
        ) : null}
      </span>
    </section>
  );
}

/* A capa da loja (StoreCover): sem rede ou com o endereco quebrado, some (a
   loja volta ao topo sem capa, nunca uma faixa rasgada). */
function Capa({ url }: { url: string }) {
  const [falhou, setFalhou] = useState(false);
  if (falhou) return null;
  return (
    <div className="cdm-capa" aria-hidden="true">
      <img className="cdm-capa__img" src={url} alt="" width={1200} height={630} decoding="async" referrerPolicy="no-referrer" onError={() => setFalhou(true)} />
    </div>
  );
}

/* O logo da loja (StoreMark): a imagem, ou as iniciais no campo da cor. */
function Logo({ url, loja }: { url: string | null; loja: string }) {
  const [falhou, setFalhou] = useState(false);
  if (url && !falhou) {
    return <img className="cdm-head__logo is-img" src={url} alt="" width={48} height={48} decoding="async" referrerPolicy="no-referrer" onError={() => setFalhou(true)} />;
  }
  return (
    <span className="cdm-head__logo" aria-hidden="true">
      {iniciais(loja)}
    </span>
  );
}

const LIMITE_DO_TRILHO = 5;

function TelaCardapio({
  raiz,
  loja,
  logo,
  capa,
  slogan,
  categorias,
  produtos,
  trilhos,
  selecionado,
  categoria,
  textos,
  dinheiro,
}: {
  raiz: RefObject<HTMLDivElement | null>;
  loja: string;
  logo: string | null;
  capa: string | null;
  slogan: string | null;
  categorias: readonly EspelhoCategoria[];
  produtos: readonly EspelhoProduto[];
  trilhos: ReadonlyMap<string, readonly EspelhoTrilho[]>;
  selecionado: string | null;
  categoria: string | null;
  textos: EspelhoTextos;
  dinheiro: (centavos: number) => string;
}) {
  /* As secoes como a loja desenha (MenuScreen): o trilho tira o montador e o
     par broto da grade; secao so de trilho fica sem grade; "N sabores" ou
     "N ofertas" no titulo; a 1a secao destaque vira trilho de cartoes. */
  const secoes = useMemo(() => {
    return categorias
      .filter((item) => item.naLoja)
      .map((item) => {
        const itens = produtos.filter((produto) => produto.categoriaId === item.id);
        const daSecao = trilhos.get(item.id) ?? [];
        const noTrilho = new Set(daSecao.flatMap((trilho) => [trilho.montadorId, trilho.brotoId ?? ""]));
        const cartoes = daSecao.length ? itens.filter((produto) => !noTrilho.has(produto.id)) : itens;
        const sabores = daSecao.reduce((soma, trilho) => soma + trilho.sabores.filter((sabor) => sabor.aVenda).length, 0);
        const ofertas = itens.filter((produto) => ofertaDe(produto.antesCents, produto.descricao, pisoDoPreco(produto.precoCents, produto.aPartirDeCents).centavos)).length;
        return { categoria: item, itens, trilhos: daSecao, cartoes, sabores, deOfertas: ofertas >= 2 && ofertas * 2 >= itens.length };
      })
      .filter((secao) => secao.itens.length > 0);
  }, [categorias, produtos, trilhos]);
  const monte = useMemo(() => {
    for (const secao of secoes) {
      const trilho = secao.trilhos.find((candidato) => candidato.metades && candidato.montadorAVenda && candidato.sabores.some((sabor) => sabor.aVenda));
      if (trilho) return { antes: secao.categoria.id, trilho };
    }
    return null;
  }, [secoes]);
  const primeiraDestaque = secoes.findIndex((secao) => secao.categoria.destaque);
  const ponto = textos.ponto ?? PONTO_DA_LOJA;

  /* O celular segue o palco: rola ate o produto escolhido (como a previa da
     Loja publica rola ate o trecho do painel aberto) e ate a categoria que
     grudou na lista. A primeira rolagem de cada um e seca (nada anima ao
     montar); as seguintes, 360 ms na curva padrao. */
  const montadoProduto = useRef(false);
  useEffect(() => {
    const primeira = !montadoProduto.current;
    montadoProduto.current = true;
    if (!selecionado) return;
    const tela = raiz.current;
    const alvo = tela?.querySelector<HTMLElement>(`[data-cdm-produto="${CSS.escape(selecionado)}"]`) ?? tela?.querySelector<HTMLElement>(`[data-cdm-trilho~="${CSS.escape(selecionado)}"]`);
    const rolador = tela?.querySelector<HTMLElement>("[data-sfscroll]");
    if (!alvo || !rolador) return;
    return rolarAte(rolador, topoDentro(alvo, rolador) - RESPIRO_DO_PRODUTO, primeira);
  }, [selecionado, raiz]);
  const montadoCategoria = useRef(false);
  useEffect(() => {
    const primeira = !montadoCategoria.current;
    montadoCategoria.current = true;
    if (!categoria) return;
    const tela = raiz.current;
    const alvo = tela?.querySelector<HTMLElement>(`[data-anchor="cat-${CSS.escape(categoria)}"]`);
    const rolador = tela?.querySelector<HTMLElement>("[data-sfscroll]");
    if (!alvo || !rolador) return;
    return rolarAte(rolador, topoDentro(alvo, rolador) - ALTURA_DA_BARRA, primeira);
  }, [categoria, raiz]);

  return (
    <div className="sfs__scroll cdm" data-sfscroll="">
      {capa ? <Capa url={capa} /> : null}
      <header className={capa ? "cdm-head cdm-head--capa" : "cdm-head"}>
        <Logo url={logo} loja={loja} />
        <span className="cdm-head__t">
          {slogan ? <span className="cdm-head__slogan">{slogan}</span> : null}
          <b>{loja}</b>
          <span className="cdm-head__chips">
            <span className="cdm-chip cdm-chip--open">{textos.aberto}</span>
            {textos.tempo ? (
              <span className="cdm-chip">
                <Clock3 size={13} aria-hidden="true" />
                {textos.tempo}
              </span>
            ) : null}
          </span>
        </span>
      </header>
      <div className="cdm-search" aria-hidden="true">
        <Search size={18} />
        <span>{textos.buscar}</span>
      </div>
      <nav className="cdm-cats" aria-hidden="true">
        {secoes.flatMap((secao, indice) => [
          ...(monte && monte.antes === secao.categoria.id
            ? [
                <span key="__monte" className={`cdm-cats__item${indice === 0 ? " is-on" : ""}`}>
                  {textos.monteChip}
                </span>,
              ]
            : []),
          <span key={secao.categoria.id} className={`cdm-cats__item${indice === 0 && !(monte && monte.antes === secao.categoria.id) ? " is-on" : ""}`}>
            {nomeCurtoDaCategoria(secao.categoria.nome)}
          </span>,
        ])}
      </nav>
      {secoes.map(({ categoria: daSecao, trilhos: trilhosDaSecao, cartoes, sabores, deOfertas, itens }, indice) => {
        const emTrilho = indice === primeiraDestaque;
        const montadores = trilhosDaSecao.map((trilho) => trilho.montadorId).join(" ");
        return (
          <Fragment key={daSecao.id}>
            {monte && monte.antes === daSecao.id ? <MonteSuaPizza trilho={monte.trilho} textos={textos} /> : null}
            <section className={`cdm-sec${daSecao.destaque ? " is-destaque" : ""}`} data-anchor={`cat-${daSecao.id}`}>
              <h2 className="cdm-sec__t" data-cdm-categoria={daSecao.id} data-cdm-trilho={montadores || undefined}>
                <span>{daSecao.nome}</span>
                {sabores > 0 ? <small>{textos.sabores(sabores)}</small> : deOfertas ? <small>{textos.ofertas(itens.length)}</small> : null}
              </h2>
              {deOfertas && !daSecao.nota ? <p className="cdm-sec__nota">{textos.ofertasDica}</p> : null}
              {daSecao.nota ? <p className="cdm-sec__nota">{daSecao.nota}</p> : null}
              {trilhosDaSecao.map((trilho) => (
                <TrilhoDeSabores key={trilho.montadorId} trilho={trilho} textos={textos} dinheiro={dinheiro} />
              ))}
              {cartoes.length ? (
                <div className={emTrilho ? "cdm-folha cdm-folha--trilho" : "cdm-folha"}>
                  {cartoes.map((produto) => {
                    const nome = partesDoNome(produto.nome);
                    const piso = pisoDoPreco(produto.precoCents, produto.aPartirDeCents);
                    const oferta = ofertaDe(produto.antesCents, produto.descricao, piso.centavos);
                    const descricao = descricaoMostrada(produto.descricao);
                    const rotulos = rotulosDe(produto, daSecao, oferta, textos);
                    return (
                      <article
                        key={produto.id}
                        className={`cdm-card${produto.vendendo ? "" : " is-soldout"}${selecionado === produto.id ? " is-sel" : ""}`}
                        data-cdm-produto={produto.id}
                        data-hot={`p:${produto.id}`}
                        data-hot-label={textos.tocarProduto}
                      >
                        <span className="cdm-card__body">
                          {rotulos.length ? <span className="cdm-card__tags">{[...new Set(rotulos)].join(` ${ponto} `)}</span> : null}
                          <span className="cdm-card__name">
                            {nome.principal}
                            {nome.detalhe ? <span className="cdm-card__detail">{nome.detalhe}</span> : null}
                          </span>
                          {descricao && !emTrilho ? <span className="cdm-card__desc">{descricao}</span> : null}
                          <Preco produto={produto} textos={textos} dinheiro={dinheiro} className="cdm-card__price" />
                        </span>
                        <span className="cdm-card__media" data-hot={`p:${produto.id}`} data-hot-tab="foto" data-hot-label={textos.tocarFoto}>
                          <Foto url={produto.fotoUrl} nome={produto.nome} className="cdm-card__thumb" />
                          <span className="cdm-card__add" aria-hidden="true">
                            <Plus size={20} />
                          </span>
                        </span>
                      </article>
                    );
                  })}
                </div>
              ) : null}
            </section>
          </Fragment>
        );
      })}
    </div>
  );
}

/* A pagina do produto como a loja monta (ProductScreen + ProductConfigurator):
   selos (desconto e a primeira etiqueta), nome, descricao, preco, trilho de
   etapas, o corpo da etapa da vez (disco, cartoes ou etiquetas, borda junto
   da pizza), observacao e o rodape com o botao da vez. Sem escolha feita: e o
   que o cliente ve ao abrir. A unica escolha pronta e a da loja: borda
   obrigatoria ja vem em "Sem borda". */
type Grupos = readonly EspelhoGrupo[];

/** A borda obrigatoria com "Sem borda" disponivel ja nasce escolhida (`initialSelection`). */
function nenhumaPronta(grupo: EspelhoGrupo, tipo: TipoDoGrupo): EspelhoOpcao | null {
  if (!grupo.obrigatorio || tipo !== "crust") return null;
  return grupo.opcoes.find((opcao) => opcao.ativa && ehNenhuma(opcao)) ?? null;
}

const tipoDeNome = (etapa: Etapa): TipoDoGrupo => (etapa.tipo === "options" && /borda/iu.test(etapa.grupo.nome) ? "crust" : etapa.tipo);

function etapaPronta(etapa: Etapa): boolean {
  const principal = !etapa.grupo.obrigatorio || Boolean(nenhumaPronta(etapa.grupo, tipoDeNome(etapa)));
  return principal && etapa.extras.every((grupo) => !grupo.obrigatorio || Boolean(nenhumaPronta(grupo, "crust")));
}

function Opcoes({
  produto,
  grupo,
  tipo,
  cartoes,
  baseZero,
  escolhida,
  textos,
  dinheiro,
}: {
  produto: string;
  grupo: EspelhoGrupo;
  tipo: TipoDoGrupo;
  cartoes: boolean;
  baseZero: boolean;
  escolhida: string | null;
  textos: EspelhoTextos;
  dinheiro: (centavos: number) => string;
}) {
  const opcoes = opcoesEmOrdem(grupo);
  const vaos = vaosHarmonicos(opcoes.length, cartoes ? 2 : 3);
  const preco = (opcao: EspelhoOpcao, zero: string) =>
    !opcao.ativa ? textos.esgotadoHoje : opcao.precoCents ? (baseZero ? dinheiro(opcao.precoCents) : `+ ${dinheiro(opcao.precoCents)}`) : zero;
  return (
    <div className={`cdm-opts ${cartoes ? "cdm-opts--cards" : "cdm-opts--chips"}`}>
      {opcoes.map((opcao, indice) => {
        const nome = nomeDaOpcao(opcao.nome, tipo);
        const classe = `cdm-opt ${cartoes ? "cdm-opt--card" : "cdm-opt--chip"}${opcao.ativa ? "" : " is-off"}${escolhida === opcao.id ? " is-on" : ""}`;
        return (
          <span
            key={opcao.id}
            className={classe}
            style={{ "--cdm-span": vaos[indice] } as CSSProperties}
            data-cdm-opcao={opcao.id}
            data-hot={`o:${produto}:${grupo.id}:${opcao.id}`}
            data-hot-label={textos.tocarOpcao}
          >
            {cartoes ? (
              opcao.fotoUrl ? (
                <img className="cdm-opt__art" src={opcao.fotoUrl} alt="" loading="lazy" decoding="async" />
              ) : (
                <span className="cdm-opt__art cdm-none" style={{ "--cdm-h": matiz(opcao.nome) } as CSSProperties}>
                  {ehNenhuma(opcao) ? <X size={22} aria-hidden="true" /> : <span className="cdm-disc">{iniciais(nome)}</span>}
                </span>
              )
            ) : null}
            <span className="cdm-opt__name">{nome}</span>
            {cartoes && opcao.descricao ? <span className="cdm-opt__desc">{opcao.descricao}</span> : null}
            <span className="cdm-opt__price">{preco(opcao, cartoes ? textos.incluso : textos.gratis)}</span>
          </span>
        );
      })}
    </div>
  );
}

function Cabeca({ titulo, selo, pronto, dica }: { titulo: string; selo: string; pronto?: boolean; dica?: string | null }) {
  return (
    <div className="cdm-group__top">
      <div className="cdm-group__head">
        <strong>{titulo}</strong>
        <span className={`cdm-group__count${pronto ? " is-ok" : ""}`}>{selo}</span>
      </div>
      {dica ? <small className="cdm-group__hint">{dica}</small> : null}
    </div>
  );
}

function CorpoDaEtapa({
  produto,
  etapa,
  pizzas,
  baseZero,
  textos,
  dinheiro,
}: {
  produto: EspelhoProduto;
  etapa: Etapa;
  pizzas: number;
  baseZero: boolean;
  textos: EspelhoTextos;
  dinheiro: (centavos: number) => string;
}) {
  const grupo = etapa.grupo;
  const inclusos = grupo.opcoes.every((opcao) => opcao.precoCents === 0);
  const tipo = tipoDeNome(etapa);
  const pronta = nenhumaPronta(grupo, tipo);
  const obrigatorio = grupo.obrigatorio ? textos.obrigatorio : textos.opcional;
  let cabeca;
  if (etapa.tipo === "halves") {
    cabeca = (
      <>
        <div className="cdm-pizza" aria-hidden="true">
          <span className="cdm-pizza__disc">
            <span className="cdm-pizza__half is-1">{textos.primeira}</span>
            <span className="cdm-pizza__half is-2">{textos.segunda}</span>
          </span>
        </div>
        <Cabeca titulo={textos.saboresDa(etapa.titulo)} selo={`0/${Math.min(2, grupo.max)}`} dica={textos.metadesDica(grupo.opcoes.length, inclusos)} />
      </>
    );
  } else if (etapa.tipo === "pizza1") {
    cabeca = (
      <>
        <div className="cdm-pizza" aria-hidden="true">
          <span className="cdm-pizza__disc cdm-pizza__disc--inteira" />
        </div>
        <Cabeca titulo={textos.escolhaOSabor} selo="0/1" dica={textos.saborDica(grupo.opcoes.length, inclusos)} />
      </>
    );
  } else if (etapa.tipo === "drink") {
    cabeca = (
      <Cabeca
        titulo={textos.bebidaTitulo(etapa.titulo === textos.nomesDasEtapas.refrigerante, grupo.obrigatorio)}
        selo={obrigatorio}
        dica={textos.bebidaDica(inclusos)}
      />
    );
  } else {
    cabeca = (
      <Cabeca
        titulo={etapa.titulo}
        selo={pronta ? textos.pronto : obrigatorio}
        pronto={Boolean(pronta)}
        dica={grupo.max !== 1 ? regraDoGrupo(grupo, textos.regra) || grupo.descricao : grupo.descricao}
      />
    );
  }
  return (
    <>
      <section className="cdm-group" data-cdm-grupo={grupo.id} data-hot={`g:${produto.id}:${grupo.id}`} data-hot-label={textos.tocarGrupo}>
        {cabeca}
        <Opcoes
          produto={produto.id}
          grupo={grupo}
          tipo={tipo}
          cartoes={usaCartoes(etapa)}
          baseZero={baseZero}
          escolhida={pronta?.id ?? null}
          textos={textos}
          dinheiro={dinheiro}
        />
      </section>
      {etapa.extras.map((extra) => {
        const nenhuma = extra.opcoes.find(ehNenhuma);
        const jaPronta = nenhumaPronta(extra, "crust");
        return (
          <section key={extra.id} className="cdm-group" data-cdm-grupo={extra.id} data-hot={`g:${produto.id}:${extra.id}`} data-hot-label={textos.tocarGrupo}>
            <Cabeca
              titulo={pizzas > 1 ? textos.bordaDa(etapa.titulo) : textos.nomesDasEtapas.borda}
              selo={jaPronta ? textos.pronto : extra.obrigatorio ? textos.obrigatorio : textos.opcional}
              pronto={Boolean(jaPronta)}
              dica={nenhuma && extra.obrigatorio ? textos.bordaDica(nomeDaOpcao(nenhuma.nome, "crust")) : null}
            />
            <Opcoes
              produto={produto.id}
              grupo={extra}
              tipo="crust"
              cartoes={false}
              baseZero={baseZero}
              escolhida={jaPronta?.id ?? null}
              textos={textos}
              dinheiro={dinheiro}
            />
          </section>
        );
      })}
    </>
  );
}

function TelaProduto({
  produto,
  grupos,
  grupoAtivo,
  textos,
  dinheiro,
}: {
  produto: EspelhoProduto;
  grupos: Grupos;
  grupoAtivo: string | null;
  textos: EspelhoTextos;
  dinheiro: (centavos: number) => string;
}) {
  const nome = partesDoNome(produto.nome);
  const piso = pisoDoPreco(produto.precoCents, produto.aPartirDeCents);
  const oferta = ofertaDe(produto.antesCents, produto.descricao, produto.precoCents);
  const descricao = descricaoMostrada(produto.descricao);
  const etiqueta = produto.etiquetas[0] && !(oferta && /%/.test(produto.etiquetas[0])) ? produto.etiquetas[0] : null;
  const etapas = useMemo(() => montarEtapas(grupos, textos.nomesDasEtapas), [grupos, textos.nomesDasEtapas]);
  const primeiraAberta = etapas.findIndex((etapa) => !etapaPronta(etapa));
  const escolhida = etapas.findIndex((etapa) => etapa.grupo.id === grupoAtivo || etapa.extras.some((extra) => extra.id === grupoAtivo));
  const atual = escolhida >= 0 ? escolhida : Math.max(0, primeiraAberta);
  const etapa = etapas[atual] ?? null;
  const pizzas = etapas.filter((candidata) => candidata.tipo === "halves").length;
  const baseZero = produto.precoCents === 0;
  /* O trilho anda de lado ate a etapa da vez (StepRail da loja centraliza o
     chip atual; so o trilho rola, a pagina fica). */
  const trilho = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const lista = trilho.current;
    const chip = lista?.children[atual] as HTMLElement | undefined;
    if (!lista || !chip) return;
    lista.scrollTo({ left: Math.max(0, chip.offsetLeft - (lista.clientWidth - chip.offsetWidth) / 2) });
  }, [atual]);
  /* O celular segue o palco tambem dentro do produto: o grupo do bloco a
     vista (a borda depois de 40 sabores, por exemplo) sobe ate perto do topo,
     para os colchetes ficarem na tela. A primeira rolagem e seca (o produto
     acabou de abrir; a chave do produto remonta esta tela). */
  const pagina = useRef<HTMLDivElement>(null);
  const montadoGrupo = useRef(false);
  useEffect(() => {
    const primeira = !montadoGrupo.current;
    montadoGrupo.current = true;
    const rolador = pagina.current;
    if (!grupoAtivo || !rolador) return;
    const alvo = rolador.querySelector<HTMLElement>(`[data-cdm-grupo="${CSS.escape(grupoAtivo)}"]`);
    if (!alvo) return;
    return rolarAte(rolador, topoDentro(alvo, rolador) - RESPIRO_DO_GRUPO, primeira);
  }, [grupoAtivo]);

  /* O botao do rodape (`stepCta`) e o preco ao lado: sem escolha, base zero
     mostra "A partir de"; o resto mostra o preco-base. */
  const tudoPronto = primeiraAberta < 0;
  /* A proxima etapa aberta depois da atual, dando a volta (`nextIncompleteStep`). */
  let proxima = -1;
  for (let passo = 1; passo < etapas.length && proxima < 0; passo += 1) {
    const indice = (atual + passo) % etapas.length;
    if (!etapaPronta(etapas[indice])) proxima = indice;
  }
  const rotulo = tudoPronto
    ? etapas.length
      ? textos.adicionarASacola
      : textos.adicionar
    : etapa && etapaPronta(etapa) && proxima >= 0
      ? textos.proximo(etapas[proxima].titulo)
      : etapa?.tipo === "halves"
        ? textos.esperaMetades
        : etapa?.tipo === "drink"
          ? textos.esperaBebida
          : textos.esperaOpcao;
  const aPartir = !tudoPronto && produto.precoCents === 0 && piso.centavos > 0 ? textos.aPartirDeFrase(dinheiro(piso.centavos)) : null;
  const precoDoTopo = oferta ? dinheiro(produto.precoCents) : (aPartir ?? dinheiro(produto.precoCents));
  const esperando = !tudoPronto && !(etapa && etapaPronta(etapa) && proxima >= 0);

  return (
    <>
      <div ref={pagina} className="sfs__scroll cdm cdm-prod" data-sfscroll="">
        <div className="cdm-prod__hero" data-hot={`p:${produto.id}`} data-hot-tab="foto" data-hot-label={textos.tocarFoto}>
          <Foto url={produto.fotoUrl} nome={produto.nome} className="cdm-prod__img" />
          <span className="cdm-prod__back" data-hot={`v:${produto.id}`} data-hot-label={textos.voltar}>
            <ChevronLeft size={22} aria-hidden="true" />
          </span>
        </div>
        <div className="cdm-prod__content">
          <div className="cdm-prod__topo" data-cdm-topo={produto.id}>
            <div data-hot={`p:${produto.id}`} data-hot-tab="produto" data-hot-label={textos.tocarProduto}>
              {oferta || etiqueta ? (
                <span className="cdm-prod__tags">
                  {oferta ? <span className="cdm-prod__off">{textos.off(oferta.porcento)}</span> : null}
                  {etiqueta ? <span>{etiqueta}</span> : null}
                </span>
              ) : null}
              <h2 className="cdm-prod__name">
                {nome.principal}
                {nome.detalhe ? <small>{nome.detalhe}</small> : null}
              </h2>
              {descricao ? <p className="cdm-prod__desc">{descricao}</p> : null}
            </div>
            <span className="cdm-prod__price" data-hot={`p:${produto.id}`} data-hot-tab="preco" data-hot-label={textos.tocarPreco}>
              <span className="cdm-amount">{precoDoTopo}</span>
              {oferta ? (
                <>
                  <s className="cdm-was">{dinheiro(oferta.antesCents)}</s>
                  <span className="cdm-economy">{textos.economize(dinheiro(oferta.economiaCents))}</span>
                </>
              ) : null}
              {produto.vendendo ? null : <em className="cdm-state">{textos.esgotado}</em>}
            </span>
          </div>
          {etapas.length >= 2 ? (
            <ol ref={trilho} className="cdm-steps" aria-label={textos.etapas}>
              {etapas.map((candidata, indice) => {
                /* `stepComplete` e `stepStatus` da loja: pronta ganha o check; o
                   texto e a escolha feita (so a borda ja vem escolhida). */
                const feita = etapaPronta(candidata);
                const nenhuma = nenhumaPronta(candidata.grupo, tipoDeNome(candidata));
                return (
                  <li
                    key={candidata.grupo.id}
                    className={`cdm-step${indice === atual ? " is-current" : ""}${feita ? " is-done" : ""}`}
                    data-hot={`g:${produto.id}:${candidata.grupo.id}`}
                    data-hot-label={textos.tocarGrupo}
                  >
                    <span className="cdm-step__k">{feita ? <Check size={16} aria-hidden="true" /> : indice + 1}</span>
                    <span className="cdm-step__t">
                      <b>{candidata.titulo}</b>
                      <span>{nenhuma ? nomeDaOpcao(nenhuma.nome, "crust") : candidata.grupo.obrigatorio ? textos.escolher : textos.opcional}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : null}
          {etapa ? <CorpoDaEtapa produto={produto} etapa={etapa} pizzas={pizzas} baseZero={baseZero} textos={textos} dinheiro={dinheiro} /> : null}
          <div className="cdm-note">
            <strong>{textos.observacao}</strong>
            <span className="cdm-note__box">{textos.observacaoDica}</span>
            <small className="cdm-note__count">{textos.observacaoConta}</small>
          </div>
        </div>
      </div>
      <div className={`cdm-addbar${etapas.length ? " is-wide" : ""}`} aria-hidden="true">
        {etapas.length ? null : (
          <span className="cdm-qty">
            <Minus size={18} />
            <b>1</b>
            <Plus size={18} />
          </span>
        )}
        <span className={`cdm-add${esperando ? " is-wait" : ""}`}>
          <span>{rotulo}</span>
          {esperando && !etapas.length ? null : <b>{aPartir ?? dinheiro(produto.precoCents)}</b>}
        </span>
      </div>
    </>
  );
}
