/* -------------------------------------------------------------------------- */
/* COMANDA RAPIDA — o modo de pedir que substitui o catalogo rolavel.          */
/*                                                                            */
/* POR QUE ELE EXISTE (10/08/2026). O jeito anterior tinha dois defeitos que   */
/* se somavam em cima do garcom com o salao cheio:                            */
/*                                                                            */
/*  1. ERA LENTO POR CONSTRUCAO. Cada toque num produto disparava             */
/*     `addOrderItem`, esperava a resposta, esperava o refetch da mesa E       */
/*     mantinha `submitting` ligado — que desabilitava TODOS os botoes do      */
/*     cardapio enquanto isso. Pedir dez itens era dez esperas em fila, com a  */
/*     tela travada entre elas. O primeiro item era pior: `createOrder` +      */
/*     refresh + `addOrderItem` + refresh, quatro idas ao servidor por um      */
/*     unico toque.                                                           */
/*                                                                            */
/*  2. NAO CABIA NA TELA. O catalogo rolava, e o que estava embaixo so         */
/*     aparecia com zoom out do navegador. Num terminal de salao, rolar uma    */
/*     lista para achar um produto e tempo que o cliente espera de pe.        */
/*                                                                            */
/* O QUE MUDA AQUI:                                                           */
/*                                                                            */
/*  - O TOQUE E LOCAL. A linha entra na rodada na hora, e a escrita no         */
/*    servidor acontece atras, em fila, sem travar nada. Quem pede ve o        */
/*    resultado no tempo do dedo, nao no tempo da rede.                        */
/*                                                                            */
/*  - NAO EXISTE ROLAGEM NO CATALOGO. A grade MEDE o espaco disponivel e       */
/*    pagina: sempre cabe um numero inteiro de produtos, sem corte e sem       */
/*    barra de rolagem. Trocar de pagina e um toque, e a posicao do produto    */
/*    na grade fica estavel — memoria muscular vale mais que scroll.          */
/*                                                                            */
/*  - O TECLADO PEDE MAIS RAPIDO QUE O DEDO. Digitar e apertar Enter lanca o   */
/*    primeiro resultado e limpa a busca, pronto para o proximo item.         */
/* -------------------------------------------------------------------------- */

import {
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Minus,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { OrderItem, Product } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";
import { useTabList } from "../../ui/use-tab-list";
import "./order-pad.css";

/** Linha que ja existe no rascunho do servidor. */
export type PadDraftLine = {
  key: string;
  name: string;
  quantity: number;
  totalCents: number;
  unitPriceCents: number;
  detail: string | null;
  item: OrderItem;
};

/** Linha que o dedo ja criou e a rede ainda nao confirmou. */
export type PadPendingLine = {
  key: string;
  productId: string;
  name: string;
  quantity: number;
  totalCents: number;
  failed: boolean;
};

/**
 * Um pedido ja enviado, como a comanda precisa mostra-lo: quando saiu, quantos
 * itens levou e em que pe esta a producao.
 */
export type PadSentOrder = {
  key: string;
  number: number;
  at: string;
  itemCount: number;
  statusKey: "preparing" | "ready" | "served";
};

export type OrderPadProps = Readonly<{
  products: readonly Product[];
  categories: readonly (readonly [string, string])[];
  categoryId: string;
  onCategoryChange: (id: string) => void;
  search: string;
  onSearchChange: (value: string) => void;

  draftLines: readonly PadDraftLine[];
  pendingLines: readonly PadPendingLine[];
  onQuickAdd: (product: Product) => void;
  onCustomize: (product: Product) => void;
  onChangeQty: (item: OrderItem, delta: number) => void;
  onRetryPending: (key: string) => void;
  onDiscardPending: (key: string) => void;
  onClearDraft: () => void;
  canEditDraft: boolean;
  canCancelDraft: boolean;

  totalCents: number;
  itemCount: number;
  routingLabel: string;
  onSend: () => void;
  canSend: boolean;
  sending: boolean;
  /** Bloqueio real (pagamento em curso, sem permissao): mostra o motivo. */
  lockedReason: string | null;
  /** Rodadas ja enviadas — resumo, nao a lista inteira. */
  sentSummary: string | null;
  /**
   * Historico compacto dos pedidos ja enviados: hora, numero, quantos itens e
   * em que pe esta a producao. E a segunda das tres partes que a comanda
   * precisa ter — a frase de resumo sozinha nao responde "a que horas foi" nem
   * "o que ainda esta na praca".
   */
  sentTimeline: readonly PadSentOrder[];
  onOpenSent: () => void;
  footerExtra?: ReactNode;
}>;

/**
 * ALTURA E LARGURA ALVO DE UM BOTAO DE PRODUTO.
 *
 * Sao ALVOS, nao travas: a grade divide o espaco real por estes numeros para
 * descobrir quantas colunas e linhas cabem, e depois estica os botoes para
 * ocupar tudo. E isso que garante que nunca sobre meia fileira cortada na
 * borda de baixo — a origem do "tem conteudo embaixo e nao da para ver".
 */
/*
 * O TAMANHO DE ALVO DO CARTAO, EM PIXELS.
 *
 * O dono especificou 160-200px de largura por 88-120px de altura, e desenhou
 * o conteudo: nome, descricao, e a linha de preco com o "+". A altura subiu de
 * 86 para 104 porque a descricao entrou — em 86px ela espremia o preco contra
 * o nome. 104 fica no meio da faixa pedida e ainda cabe 6 linhas numa caixa de
 * 640px, que e a altura util do desktop.
 */
const ALVO_LARGURA = 178;
const ALVO_ALTURA = 104;

/*
 * O ALVO CRESCE COM A CAIXA — SENAO A TELA GRANDE SO GANHA MAIS VAZIO.
 *
 * Com alvo fixo, uma caixa maior nao produz cartao maior: produz MAIS
 * CELULAS. Medido num monitor de 1920 (caixa de 1149x630): 6 colunas por 6
 * linhas = 36 celulas para um cardapio de 10 produtos — dois tercos da area
 * nascem vazios, e os 10 cartoes que existem ficam com 184x100, o mesmo
 * tamanho que teriam num tablet. O dono ve a tela grande como "tudo pequeno e
 * junto, com um buraco embaixo", e as duas metades da queixa tem a mesma
 * causa.
 *
 * Os degraus sao poucos de proposito: cada um muda quantas celulas cabem, e
 * portanto onde a paginacao corta. Faixas largas evitam que uma diferenca de
 * dois pixels na caixa mude a pagina inteira debaixo do dedo de quem lanca.
 *
 * O piso e o alvo original: em tablet nada muda.
 */
function alvoDoCartao(largura: number, altura: number) {
  const larguraAlvo =
    largura >= 1_040 ? 212 : largura >= 760 ? 194 : ALVO_LARGURA;
  const alturaAlvo = altura >= 560 ? 126 : altura >= 430 ? 114 : ALVO_ALTURA;
  return { larguraAlvo, alturaAlvo };
}

function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).slice(0, 2);
  return (
    partes
      .map((parte) => parte[0] ?? "")
      .join("")
      .toUpperCase() || "?"
  );
}

export function OrderPad(props: OrderPadProps) {
  const showAllCategories = props.categories.length > 1 || props.categoryId === "ALL";
  const categoryTabs = useTabList({
    items: [...(showAllCategories ? ["ALL"] : []), ...props.categories.map(([id]) => id)],
    active: props.categoryId,
    onChange: props.onCategoryChange,
    orientation: "auto",
  });
  const { t } = useTranslation();
  const gradeRef = useRef<HTMLDivElement | null>(null);
  const [caixa, setCaixa] = useState({ largura: 0, altura: 0 });
  const [pagina, setPagina] = useState(0);

  /*
    A MEDICAO E O QUE SUBSTITUI A ROLAGEM. Sem ela so existiriam duas saidas
    ruins: fixar um numero de colunas (que corta em tela pequena e desperdica
    em tela grande) ou rolar (que e o problema). O observador roda tambem
    quando o modal muda de tamanho e quando a barra de categorias quebra.
  */
  useLayoutEffect(() => {
    const alvo = gradeRef.current;
    if (!alvo) return;
    const observador = new ResizeObserver((entradas) => {
      const retangulo = entradas[0]?.contentRect;
      if (!retangulo) return;
      setCaixa({ largura: retangulo.width, altura: retangulo.height });
    });
    observador.observe(alvo);
    return () => observador.disconnect();
  }, []);

  const visiveis = props.products;
  const { larguraAlvo, alturaAlvo } = alvoDoCartao(caixa.largura, caixa.altura);
  const colunas = Math.max(
    2,
    Math.min(6, Math.floor(caixa.largura / larguraAlvo) || 2),
  );
  const linhas = Math.max(1, Math.floor(caixa.altura / alturaAlvo) || 1);
  const porPagina = colunas * linhas;
  const totalPaginas = Math.max(1, Math.ceil(visiveis.length / porPagina));
  const paginaAtual = Math.min(pagina, totalPaginas - 1);
  const naPagina = visiveis.slice(
    paginaAtual * porPagina,
    paginaAtual * porPagina + porPagina,
  );

  // Trocar de categoria ou buscar recomeca da primeira pagina: continuar na
  // pagina 3 de uma lista que agora tem uma pagina mostra tela vazia.
  useEffect(() => {
    setPagina(0);
  }, [props.categoryId, props.search]);

  const estiloGrade = {
    "--pad-cols": colunas,
    "--pad-rows": linhas,
  } as CSSProperties;

  function aoTeclarNaBusca(evento: ReactKeyboardEvent<HTMLInputElement>) {
    if (evento.key !== "Enter") return;
    const primeiro = visiveis.find((produto) => produto.isAvailable);
    if (!primeiro) return;
    evento.preventDefault();
    props.onQuickAdd(primeiro);
    props.onSearchChange("");
  }

  const temLinhas = props.draftLines.length + props.pendingLines.length > 0;

  return (
    <div className="pad">
      {/*
        TRILHO DE CATEGORIAS — a primeira das tres colunas.

        Ate agora as categorias eram uma faixa horizontal dentro da barra de
        busca, e a folha ate defendia a rolagem lateral. Numa coluna elas ficam
        todas visiveis de uma vez: o dono pediu reconhecimento em vez de
        memoria, e uma faixa que rola esconde metade do cardapio atras de um
        gesto.
      */}
      <nav
        className="pad-rail"
        {...categoryTabs.listProps}
        aria-label={t("pad.categoriesAria")}
      >
        {showAllCategories ? (
          <button
            type="button"
            {...categoryTabs.tabProps("ALL")}
            className={props.categoryId === "ALL" ? "is-active" : ""}
          >
            {t("pad.allCategories")}
          </button>
        ) : null}
        {props.categories.map(([id, nome]) => (
          <button
            key={id}
            type="button"
            {...categoryTabs.tabProps(id)}
            className={props.categoryId === id ? "is-active" : ""}
          >
            {nome}
          </button>
        ))}
      </nav>

      <section className="pad-menu" {...categoryTabs.panelProps}>
        <header className="pad-bar">
          <label className="pad-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={props.search}
              onChange={(evento) => props.onSearchChange(evento.target.value)}
              onKeyDown={aoTeclarNaBusca}
              placeholder={t("pad.searchPlaceholder")}
              autoComplete="off"
            />
            {props.search ? (
              <span className="pad-search-hint">
                <CornerDownLeft size={13} aria-hidden="true" />
                {t("pad.enterAdds")}
              </span>
            ) : null}
          </label>

          {/* O paginador so aparece quando existe mais de uma pagina: um
              controle permanentemente desabilitado e ruido. */}
          {totalPaginas > 1 ? (
            <div className="pad-pager">
              <button
                type="button"
                disabled={paginaAtual === 0}
                onClick={() => setPagina((atual) => Math.max(0, atual - 1))}
                aria-label={t("pad.prevPage")}
              >
                <ChevronLeft size={17} />
              </button>
              <b aria-live="polite">
                {paginaAtual + 1}/{totalPaginas}
              </b>
              <button
                type="button"
                disabled={paginaAtual >= totalPaginas - 1}
                onClick={() =>
                  setPagina((atual) => Math.min(totalPaginas - 1, atual + 1))
                }
                aria-label={t("pad.nextPage")}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          ) : null}
        </header>

        {props.lockedReason ? (
          <div className="pad-locked">{props.lockedReason}</div>
        ) : (
          <div ref={gradeRef} className="pad-grid" style={estiloGrade}>
            {naPagina.map((produto) => {
              const esgotado = !produto.isAvailable;
              const temOpcoes = Boolean(produto.modifierGroups?.length);
              return (
                <article
                  key={produto.id}
                  className={esgotado ? "pad-tile is-out" : "pad-tile"}
                >
                  <button
                    type="button"
                    className="pad-tile-main"
                    disabled={esgotado}
                    onClick={() => props.onQuickAdd(produto)}
                    aria-label={t("pad.addAria", {
                      name: produto.name,
                      price: formatCurrency(produto.priceCents),
                    })}
                  >
                    <span className="pad-tile-name">{produto.name}</span>
                    {produto.description ? (
                      <span className="pad-tile-desc">
                        {produto.description}
                      </span>
                    ) : null}
                    <span className="pad-tile-foot">
                      <b>{formatCurrency(produto.priceCents)}</b>
                      {esgotado ? (
                        <em>{t("pad.soldOut")}</em>
                      ) : (
                        /*
                          Afordancia de "adicionar", nao um botao: o cartao
                          INTEIRO ja e o botao, e botao dentro de botao nao
                          existe em HTML — o navegador desmonta a arvore de um
                          jeito imprevisivel. Um `span` com `aria-hidden`
                          mostra o gesto sem inventar um segundo alvo.
                        */
                        <span className="pad-tile-add" aria-hidden="true">
                          <Plus size={13} />
                        </span>
                      )}
                    </span>
                  </button>
                  {temOpcoes ? (
                    <button
                      type="button"
                      className="pad-tile-config"
                      disabled={esgotado}
                      onClick={() => props.onCustomize(produto)}
                      aria-label={t("pad.customizeAria", {
                        name: produto.name,
                      })}
                      title={t("pad.customizeAria", { name: produto.name })}
                    >
                      <SlidersHorizontal size={13} />
                    </button>
                  ) : null}
                </article>
              );
            })}
            {naPagina.length === 0 ? (
              <p className="pad-empty">
                {t(props.search ? "pad.noResults" : "pad.noProducts")}
              </p>
            ) : null}
          </div>
        )}
      </section>

      <aside className="pad-round" aria-label={t("pad.roundAria")}>
        <header className="pad-round-head">
          <div>
            <strong>{t("pad.roundTitle")}</strong>
            <span>
              {props.itemCount === 0
                ? t("pad.roundEmpty")
                : t("pad.roundCount", { count: props.itemCount })}
            </span>
          </div>
          {temLinhas && props.canCancelDraft ? (
            <button
              type="button"
              className="pad-round-clear"
              onClick={props.onClearDraft}
              aria-label={t("pad.clear")}
              title={t("pad.clear")}
            >
              <Trash2 size={15} />
            </button>
          ) : null}
        </header>

        <div className="pad-round-list">
          {!temLinhas ? (
            <p className="pad-round-empty">{t("pad.roundHint")}</p>
          ) : (
            <>
              {props.draftLines.map((linha) => (
                <div key={linha.key} className="pad-line">
                  <span className="pad-line-tile" aria-hidden="true">
                    {iniciais(linha.name)}
                  </span>
                  <span className="pad-line-copy">
                    <strong>{linha.name}</strong>
                    {linha.detail ? <small>{linha.detail}</small> : null}
                  </span>
                  <span className="pad-qty">
                    <button
                      type="button"
                      disabled={
                        linha.quantity <= 1
                          ? !props.canCancelDraft
                          : !props.canEditDraft
                      }
                      onClick={() => props.onChangeQty(linha.item, -1)}
                      aria-label={t("pad.decrease")}
                    >
                      <Minus size={13} />
                    </button>
                    <b>{linha.quantity}</b>
                    <button
                      type="button"
                      disabled={!props.canEditDraft}
                      onClick={() => props.onChangeQty(linha.item, 1)}
                      aria-label={t("pad.increase")}
                    >
                      <Plus size={13} />
                    </button>
                  </span>
                  <b className="pad-line-total">
                    {formatCurrency(linha.totalCents)}
                  </b>
                </div>
              ))}

              {/*
                AS LINHAS AINDA NAO CONFIRMADAS FICAM VISIVEIS E MARCADAS.
                Esconde-las faria a rodada "piscar" a cada confirmacao; fingir
                que ja estao salvas esconderia uma falha de rede. Marcadas,
                dizem a verdade: ja valem para quem pede, ainda nao para o
                servidor.
              */}
              {props.pendingLines.map((linha) => (
                <div
                  key={linha.key}
                  className={
                    linha.failed ? "pad-line is-failed" : "pad-line is-pending"
                  }
                >
                  <span className="pad-line-tile" aria-hidden="true">
                    {iniciais(linha.name)}
                  </span>
                  <span className="pad-line-copy">
                    <strong>{linha.name}</strong>
                    {/*
                      A LINHA NAO ANUNCIA A REDE.

                      Ela dizia "salvando" enquanto a escrita subia. O item ja
                      esta na comanda, ja conta no total e ja pode ser enviado
                      — o rotulo nao acrescentava informacao, so chamava
                      atencao para uma espera que o lancamento otimista existe
                      justamente para esconder. Era o "fica carregando" que o
                      dono relatou.

                      Falha continua falando, porque ai a espera importa: e a
                      unica hora em que o operador precisa decidir alguma
                      coisa.
                    */}
                    {linha.failed ? <small>{t("pad.failed")}</small> : null}
                  </span>
                  {linha.failed ? (
                    <span className="pad-line-actions">
                      <button
                        type="button"
                        disabled={!props.canEditDraft}
                        onClick={() => props.onRetryPending(linha.key)}
                      >
                        {t("pad.retry")}
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onDiscardPending(linha.key)}
                      >
                        {t("pad.discard")}
                      </button>
                    </span>
                  ) : (
                    <b className="pad-line-qty-flat">{linha.quantity}&times;</b>
                  )}
                  <b className="pad-line-total">
                    {formatCurrency(linha.totalCents)}
                  </b>
                </div>
              ))}
            </>
          )}

          {/*
            PEDIDOS ENVIADOS — a segunda parte da comanda.

            Fica DENTRO do mesmo scroller do pedido atual, de proposito: a
            folha inteira mantem exatamente uma regiao rolavel por painel, e o
            contrato deste arquivo cobra isso. Uma secao propria com rolagem
            propria devolveria a rolagem aninhada que acabou de sair da conta.
          */}
          {props.sentTimeline.length > 0 ? (
            <section className="pad-sent" aria-label={t("pad.sentAria")}>
              <div className="pad-sent-kicker">{t("pad.sentTitle")}</div>
              <ol className="pad-sent-list">
                {[...props.sentTimeline].reverse().map((pedido) => (
                  <li key={pedido.key} className="pad-sent-row">
                    <time className="pad-sent-at">{pedido.at}</time>
                    <span className="pad-sent-copy">
                      <strong>
                        {t("pad.sentOrderNumber", { number: pedido.number })}
                      </strong>
                      <small>
                        {t("pad.sentItems", { count: pedido.itemCount })}
                        {" · "}
                        {t(`pad.sentState.${pedido.statusKey}`)}
                      </small>
                    </span>
                    <i
                      className={`pad-sent-dot is-${pedido.statusKey}`}
                      aria-hidden="true"
                    />
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>

        <footer className="pad-round-foot">
          {props.sentSummary ? (
            <button
              type="button"
              className="pad-sent-link"
              onClick={props.onOpenSent}
            >
              {props.sentSummary}
            </button>
          ) : null}
          <div className="pad-total">
            <span>{t("pad.total")}</span>
            <strong>{formatCurrency(props.totalCents)}</strong>
          </div>
          <button
            type="button"
            className="pad-send"
            disabled={props.sending || props.itemCount === 0 || !props.canSend}
            onClick={props.onSend}
          >
            <Send size={17} aria-hidden="true" />
            <span>
              {props.itemCount > 0
                ? t("pad.sendCount", { count: props.itemCount })
                : t("pad.send")}
              {props.routingLabel ? <em>{props.routingLabel}</em> : null}
            </span>
          </button>
          {props.footerExtra}
        </footer>
      </aside>
    </div>
  );
}
