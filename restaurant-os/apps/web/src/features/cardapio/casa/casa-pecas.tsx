import { useLayoutEffect, useRef, type ReactNode, type Ref, type RefObject } from "react";
import { ChevronRight, Smartphone, type LucideIcon } from "lucide-react";
import { Button } from "../../../ui/components/Button";
import "./casa-kit.css";
import "./casa-cardapio.css";
import "./movimento/movimento.css";

/*
 * AS PECAS DA CASCA DO CARDAPIO (a pele; plano 2.6 e conceito 3 e 4.0). A
 * marcacao e a mesma do kit das Configuracoes (trilho com destinos, palco com
 * a pergunta do dono, quadro de cartoes, coluna "como aparece"), com o
 * prefixo cdk-, e as medidas foram conferidas contra as Configuracoes reais
 * (a regua da bancada). Sao pecas so de desenho: quem decide rota, dados e
 * texto e a casa. Nenhum texto mora aqui (catraca de i18n): tudo chega por
 * prop, ja traduzido.
 * A API da casca e do contrato do Prato (plano 2.6): `CasaShell` com a coluna
 * recolhida, a coluna em folha e o celular; `CasaPrevia` com a dica, as acoes
 * e o pe; `CasaPalco` com `data-casa-area` e o botao "Ver como o cliente ve"
 * da faixa tablet, montado na cabeca unica (`CabecaDaCasa`, regua unica 4.7).
 * O botao e sempre o `Button` do sistema (`ds-btn`),
 * repintado na medida da casa; o peso no toque mora em movimento.css.
 * Comentario sem acento (catraca de i18n).
 */

export type CasaTom = "brand" | "cat1" | "cat2" | "cat3" | "cat4" | "cat5" | "cat6" | "muted";

/** Mede a altura que sobra ate o pe da janela e a entrega a raiz (como o kit faz). */
function useCasaAltura(host: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const measure = () => {
      const visible = window.visualViewport;
      const bottom = (visible?.height ?? window.innerHeight) + (visible?.offsetTop ?? 0);
      const top = root.getBoundingClientRect().top + window.scrollY;
      const gutter = window.innerWidth < 768 ? 0 : 16;
      root.style.setProperty("--cdk-height", `${Math.max(0, Math.round(bottom - top - gutter))}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    const topbar = document.querySelector(".app-topbar");
    if (topbar && observer) observer.observe(topbar);
    /* A secao do painel entra subindo 8 px (operations-shell-v2.css) e o
       getBoundingClientRect conta o transform: medida na montagem, a casca
       ficava 8 px curta ate o proximo resize. Mede de novo quando a animacao
       ou a transicao de um ancestral termina. */
    const aoAssentar = (evento: Event) => {
      const alvo = evento.target;
      if (alvo instanceof Element && alvo !== root && alvo.contains(root)) measure();
    };
    document.addEventListener("animationend", aoAssentar);
    document.addEventListener("animationcancel", aoAssentar);
    document.addEventListener("transitionend", aoAssentar);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      document.removeEventListener("animationend", aoAssentar);
      document.removeEventListener("animationcancel", aoAssentar);
      document.removeEventListener("transitionend", aoAssentar);
      root.style.removeProperty("--cdk-height");
    };
  }, [host]);
}

export function CasaShell({
  layout = "board",
  trilho,
  previa,
  children,
  area,
  colunaRecolhida = false,
  colunaFolha = false,
  mobile = false,
}: {
  layout?: "board" | "page";
  trilho: ReactNode;
  previa?: ReactNode;
  children: ReactNode;
  area: string;
  /** A coluna da direita encolhida na faixa de 56 (conteiner de 1120 a 1239). */
  colunaRecolhida?: boolean;
  /** A coluna aberta como folha por cima (conteiner abaixo de 1120 e celular). */
  colunaFolha?: boolean;
  /** Janela de celular: as tres camadas, a pagina rola. */
  mobile?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  useCasaAltura(host);
  return (
    <div className="cdk-root" ref={host}>
      <div className="cdk-area">
        <div
          className="cdk-shell"
          data-layout={layout}
          data-area={area}
          data-panel-open="false"
          data-index-open="false"
          data-mobile={mobile ? "true" : "false"}
          data-preview={previa ? "true" : "false"}
          data-preview-open={previa && colunaFolha ? "true" : "false"}
          data-preview-collapsed={previa && colunaRecolhida ? "true" : "false"}
        >
          {trilho}
          {children}
          {previa}
        </div>
      </div>
    </div>
  );
}

/** O trilho da secao: o resumo (`cdk-summary`, 0.cabecalho: o subtitulo, o resumo e o aviso de marca de antes) e os destinos. */
export function CasaTrilho({ rotulo, resumo, children, ref }: { rotulo: string; resumo: ReactNode; children: ReactNode; ref?: Ref<HTMLElement> }) {
  return (
    <nav className="cdk-nav" aria-label={rotulo} ref={ref}>
      <div className="cdk-summary" data-inv="0.cabecalho">
        {resumo}
      </div>
      {children}
    </nav>
  );
}

export function CasaGrupo({ children }: { children: ReactNode }) {
  return <p className="cdk-nav__label">{children}</p>;
}

/**
 * Um destino do trilho (0.abas: as abas de topo de antes viraram os
 * destinos). Com conteiner abaixo de 1120 o destino e so o icone: o nome e o
 * contador ficam para o leitor de tela (casa-kit.css) e o nome vai no title.
 */
export function CasaDestino({
  icon: Icon,
  tom = "brand",
  ativo,
  rotulo,
  estado,
  onClick,
}: {
  icon: LucideIcon;
  tom?: CasaTom;
  ativo: boolean;
  rotulo: string;
  estado?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`cdk-navi cdk-tone--${tom}${ativo ? " is-on" : ""}`}
      aria-current={ativo ? "page" : undefined}
      title={rotulo}
      data-inv="0.abas"
      onClick={onClick}
    >
      <span className="cdk-navi__ic" aria-hidden="true">
        <Icon size={16} />
      </span>
      <span className="cdk-navi__t">{rotulo}</span>
      <span className="cdk-navi__state">{estado}</span>
    </button>
  );
}

/** O voltar da cabeca: fantasma de 44 com o rotulo a vista (a seta e o lugar, ja traduzidos: `cardapio.casa.voltarPara`); `classe` guarda o gancho da pagina. */
export type CasaVoltar = { rotulo: string; aoVoltar: () => void; classe?: string };

/**
 * A CABECA UNICA da casa (regua unica 4.7): a `.cdk-ahead`, a mesma em todo
 * lugar que e pagina ou destino. O destino a recebe pelo `CasaPalco`; a Ordem
 * e o Trazer a usam direto; o produto aberto e a conexao a passam no slot
 * `cabeca` do `EditorDaCasa`, que a poe fora do cartao.
 *   Faixa de 52: `voltar` (coluna 1, so quando ha), o titulo (h2, papel T,
 *   preso no alto: a 1a linha no mesmo y com 1 ou 2 linhas) e `acoes` (so
 *   controles: chave, botoes de 44, o segmentado de 52, o "Mudou hoje").
 *   2a fileira: `pergunta` (C 14/400 muted), a UNICA que some com a janela
 *   baixa (<= 799). Texto de valor nunca vai nela.
 *   3a fileira: `olho` e `abaixo`, a linha de baixo, que NUNCA some ("Partes",
 *   olho, frase das lojas, estado da conexao, selos de 2a onda numa fileira
 *   de 24, recusa, "Nao vende").
 * `classe` vai no header e `tituloClasse` no h2: os ganchos das paginas
 * (cda-ed-cabeca, cda-can-cabeca, cda-cat-ordem__cabeca, cda-tra-cabeca;
 * cda-ed-nome, cda-can-nome) que os testes e a bancada leem.
 */
export function CabecaDaCasa({
  id,
  titulo,
  tituloClasse,
  voltar,
  acoes,
  pergunta,
  olho,
  abaixo,
  classe,
}: {
  /** O id do h2 (a secao se nomeia por ele). */
  id: string;
  titulo: ReactNode;
  tituloClasse?: string;
  voltar?: CasaVoltar;
  acoes?: ReactNode;
  pergunta?: ReactNode;
  /** O olho (R 12/700 em caixa alta): a 1a linha da linha de baixo. */
  olho?: ReactNode;
  abaixo?: ReactNode;
  classe?: string;
}) {
  const temAbaixo = Boolean(olho) || Boolean(abaixo);
  return (
    <header className={["cdk-ahead", voltar ? "cdk-ahead--voltar" : "", classe ?? ""].filter(Boolean).join(" ")}>
      {voltar ? (
        <Button variant="ghost" className={["cdk-ahead__voltar", voltar.classe ?? ""].filter(Boolean).join(" ")} onClick={voltar.aoVoltar}>
          {voltar.rotulo}
        </Button>
      ) : null}
      <h2 id={id} className={["cdk-ahead__titulo", tituloClasse ?? ""].filter(Boolean).join(" ")}>
        {titulo}
      </h2>
      {acoes ? <div className="cdk-ahead__right">{acoes}</div> : null}
      {pergunta ? <p className="cdk-ahead__pergunta">{pergunta}</p> : null}
      {temAbaixo ? (
        <div className="cdk-ahead__abaixo">
          {olho ? <p className="cdk-ahead__olho">{olho}</p> : null}
          {abaixo}
        </div>
      ) : null}
    </header>
  );
}

export function CasaPalco({
  id,
  tom = "brand",
  titulo,
  pergunta,
  direita,
  acoes,
  notas,
  children,
  area,
  verComoOClienteVe,
  voltar,
  olho,
  abaixo,
  classe,
  tituloClasse,
}: {
  id: string;
  tom?: CasaTom;
  titulo: string;
  /** A pergunta da area (some com a janela baixa). */
  pergunta?: string;
  /** As acoes da cabeca (o slot `acoes` da CabecaDaCasa). */
  direita?: ReactNode;
  /** O mesmo lugar de `direita` (vem depois dela). */
  acoes?: ReactNode;
  notas?: ReactNode;
  children: ReactNode;
  /** O destino ou a pagina deste palco (`data-casa-area`, para a bancada e os testes). */
  area?: string;
  /** O botao que abre a coluna em folha; so aparece na faixa tablet (a folha do encaixe decide). */
  verComoOClienteVe?: { rotulo: string; aoAbrir: () => void };
  voltar?: CasaVoltar;
  olho?: ReactNode;
  /** A linha de baixo da cabeca, que nunca some. */
  abaixo?: ReactNode;
  /** A classe da cabeca (o header), gancho da pagina. */
  classe?: string;
  tituloClasse?: string;
}) {
  const temAcoes = Boolean(direita) || Boolean(acoes) || Boolean(verComoOClienteVe);
  return (
    <section className={`cdk-stage cdk-tone--${tom}`} aria-labelledby={id} data-casa-area={area}>
      <CabecaDaCasa
        id={id}
        titulo={titulo}
        tituloClasse={tituloClasse}
        voltar={voltar}
        pergunta={pergunta}
        olho={olho}
        abaixo={abaixo}
        classe={classe}
        acoes={
          temAcoes ? (
            <>
              {direita}
              {acoes}
              {verComoOClienteVe ? (
                <Button
                  variant="secondary"
                  className="cdk-ahead__preview"
                  iconLeft={<Smartphone size={16} aria-hidden="true" />}
                  onClick={verComoOClienteVe.aoAbrir}
                >
                  {verComoOClienteVe.rotulo}
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      <div className="cdk-stage__body">
        {notas ? <div className="cdk-stage__notes">{notas}</div> : null}
        <div className="cdk-boardwrap">{children}</div>
      </div>
    </section>
  );
}

export function CasaQuadro({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={["cdk-board", className].filter(Boolean).join(" ")}>{children}</div>;
}

export function CasaCartao({
  icon: Icon,
  tom = "brand",
  titulo,
  valor,
  sub,
  status,
  ir,
  span,
  children,
  onAbrir,
}: {
  icon: LucideIcon;
  tom?: CasaTom;
  titulo: string;
  valor?: ReactNode;
  sub?: ReactNode;
  status?: ReactNode;
  ir: string;
  span?: 2 | 3;
  children?: ReactNode;
  onAbrir: () => void;
}) {
  return (
    <article className={["cdk-card", `cdk-tone--${tom}`, span ? `cdk-card--span${span}` : ""].filter(Boolean).join(" ")}>
      <div className="cdk-card__head">
        <span className="cdk-card__ic" aria-hidden="true">
          <Icon size={16} />
        </span>
        <h3 className="cdk-card__title">
          <button type="button" className="cdk-card__open" onClick={onAbrir}>
            {titulo}
          </button>
        </h3>
      </div>
      {children ? <div className="cdk-card__vis">{children}</div> : null}
      {valor ? <p className="cdk-card__val">{valor}</p> : null}
      {sub ? <p className="cdk-card__sub">{sub}</p> : null}
      <div className="cdk-card__foot">
        {status}
        <span className="cdk-card__go" aria-hidden="true">
          {ir}
          <ChevronRight size={16} aria-hidden="true" />
        </span>
      </div>
    </article>
  );
}

export function CasaPrevia({
  id,
  titulo,
  dica,
  selo,
  acoes,
  pe,
  children,
}: {
  id: string;
  titulo: string;
  /** A segunda linha da cabeca ("toque no celular para editar"). */
  dica?: string;
  selo?: ReactNode;
  /** Os botoes da cabeca, a direita (Ver maior, Recolher, Fechar). */
  acoes?: ReactNode;
  /** O pe da coluna: a faixa "Quem recebe" e a linha de alcance. */
  pe?: ReactNode;
  children: ReactNode;
}) {
  return (
    <aside className="cdk-preview" aria-labelledby={id}>
      <div className="cdk-preview__head">
        <div className="cdk-preview__nome">
          <h2 className="cdk-preview__title" id={id}>
            {titulo}
          </h2>
          {dica ? <p className="cdk-preview__dica">{dica}</p> : null}
        </div>
        {selo}
        {acoes ? <div className="cdk-preview__acoes">{acoes}</div> : null}
      </div>
      <div className="cdk-preview__body">{children}</div>
      {pe ? <div className="cdk-preview__pe">{pe}</div> : null}
    </aside>
  );
}
