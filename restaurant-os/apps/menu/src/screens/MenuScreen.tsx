import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Fulfillment, MenuCategory, MenuItem, Store } from "../api";
import { CategoryNav } from "../components/CategoryNav";
import { Icon } from "../components/Icon";
import { FulfillmentPicker } from "./FulfillmentPicker";
import { MenuSearch } from "../components/MenuSearch";
import { MobileOrderBar, OrderPanel } from "../components/OrderPanel";
import { ProductCard } from "../components/ProductCard";
import type { CartLine } from "../state/cart";
import type { StoreAvailability } from "../state/store-availability";
import { preferredScrollBehavior } from "../state/motion";
import {
  createTrailingDebounce,
  SEARCH_DEBOUNCE_MS,
} from "../state/search-debounce";
import { useMediaQuery } from "../state/viewport";
import { StoreContact } from "../components/StoreContact";
import {
  activeSectionId,
  countItems,
  filterMenu,
  gapFillers,
  maximumOrderState,
  minimumOrderState,
  POPULAR_SECTION_ID,
  popularSection,
} from "../state/menu-view";
import { t } from "../strings";

/**
 * Quanto tempo SEM evento de rolagem conta como "a rolagem assentou".
 *
 * Não é duração de animação — é o debounce que devolve a voz ao scroll-spy
 * depois de um toque numa categoria. Enquanto a rolagem programada viaja, o
 * spy fica mudo: sem isso cada seção atravessada no caminho rouba o destaque
 * por um quadro e a faixa de categorias pisca até o destino.
 */
const SPY_SETTLE_MS = 160;

/**
 * Quando a entrada escalonada das células já terminou com folga.
 *
 * Cobre o pior caso do CSS (`--store-dur-enter` 300ms + último degrau de
 * stagger 200ms) e sobra meio degrau. Depois disso a classe `section-stagger`
 * sai do DOM: os keyframes terminam no estado natural do elemento, então a
 * remoção não salta — e célula montada DEPOIS (busca limpa, refresh
 * silencioso) nasce parada, que é o "anima UMA vez" da regra.
 */
const STAGGER_DONE_MS = 700;

/**
 * O TERMO DA BUSCA, ASSENTADO (PERF-008, 02/09/2026).
 *
 * Devolve o valor depois de `delayMs` sem tecla nova. O campo continua
 * controlado pelo valor IMEDIATO — quem digita ve a letra na hora; o que espera
 * assentar e so a decisao de quais itens mostrar, que custa uma passada de
 * `normalize('NFD')` sobre o cardapio inteiro mais um render da lista.
 *
 * Campo esvaziado nao espera: ver `createTrailingDebounce`.
 */
function useDebouncedValue(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  const debounce = useMemo(
    () =>
      createTrailingDebounce<string>(setSettled, delayMs, {
        immediate: (next) => next === "",
      }),
    [delayMs],
  );
  useEffect(() => {
    debounce.push(value);
  }, [debounce, value]);
  // Desmontar com filtragem pendente entregaria estado a um componente que ja
  // saiu da arvore.
  useEffect(() => () => debounce.cancel(), [debounce]);
  return settled;
}

/**
 * A VITRINE.
 *
 * Tres zonas no desktop largo — categorias, catalogo, pedido — e uma coluna no
 * celular. A versao anterior usava a MESMA coluna estreita nos dois, o que
 * deixava 900px vazios numa tela de 1440 e fazia o cardapio parecer um
 * formulario administrativo esticado.
 *
 * A rolagem e da PAGINA, nao de um conteiner interno: rolagem aninhada quebra o
 * gesto de voltar do celular e some com a barra de endereco do navegador em
 * momentos aleatorios. As colunas laterais ficam presas com `position: sticky`.
 */
export function MenuScreen({
  store,
  categories,
  skeletonVisible,
  cart,
  availability,
  orderingEnabled,
  orderOpen,
  fulfillment,
  onFulfillmentChange,
  onPick,
  onQuickAdd,
  onCheckout,
  onOpenOrder,
  onEditLine,
  onRemoveLine,
  searchRef,
  stickySentinelRef,
}: {
  store: Store | null;
  categories: MenuCategory[] | null;
  /**
   * O esqueleto é adiado pelo App (anti-flash): carga rápida pinta direto o
   * cardápio real e nunca existe a troca esqueleto→conteúdo — que é a maior
   * fonte de CLS medida pelo gate, porque barra nunca tem a altura do texto
   * em toda largura e escala.
   */
  skeletonVisible: boolean;
  fulfillment: Fulfillment;
  onFulfillmentChange: (next: Fulfillment) => void;
  cart: {
    lines: CartLine[];
    count: number;
    subtotalCents: number;
    stepQuantity: (index: number, delta: number) => void;
  };
  availability: StoreAvailability;
  orderingEnabled: boolean;
  /** A gaveta da sacola esta aberta? Ver a barra inferior mais abaixo. */
  orderOpen: boolean;
  onPick: (item: MenuItem) => void;
  /** Devolve se o item ENTROU — o card só dispara o voo até a sacola no sim. */
  onQuickAdd: (item: MenuItem) => boolean;
  onCheckout: () => void;
  onOpenOrder: () => void;
  onEditLine: (index: number) => void;
  onRemoveLine: (index: number) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  /**
   * O sentinela da barra compacta (veredito 28/08): ele mora AQUI, logo
   * abaixo da busca do fluxo, para a barra — que traz a propria lupa — so
   * nascer quando a busca do hero ja saiu da tela. Callback-ref do
   * useStickyHeader do App; no desktop nem monta (Tela 04 nao tem barra
   * compacta).
   */
  stickySentinelRef?: (node: HTMLDivElement | null) => void;
}) {
  const open = availability === "open" && orderingEnabled;
  /*
   * A CASA de dois controles muda com o viewport (Tela 04 do mockup): no
   * desktop o seletor de modalidade mora no cartao de identidade (o App o
   * poe la) e a BUSCA mora na barra de categorias; no celular os dois ficam
   * aqui na coluna. Decisao de DOM via matchMedia, e nao um duplicado
   * escondido por CSS: dois seletores montados colidiriam no name= dos
   * radios, e duas buscas disputariam a mesma ref.
   */
  const wide = useMediaQuery("(min-width: 62rem)");
  const [term, setTerm] = useState("");
  /**
   * O que o FILTRO le — o termo depois de a digitacao assentar. O campo
   * continua lendo `term`, que muda a cada tecla.
   */
  const query = useDebouncedValue(term, SEARCH_DEBOUNCE_MS);
  const [active, setActive] = useState<string | null>(null);
  const sectionRefs = useRef(new Map<string, HTMLElement>());
  /**
   * O spy está MUDO porque um toque em categoria acabou de mandar a página
   * rolar. Refs e não estado: mudar isso não deve re-renderizar nada — só
   * decidir se a próxima medição de rolagem fala ou fica quieta.
   */
  const spySuppressed = useRef(false);
  const spySettleTimer = useRef(0);
  /**
   * A entrada escalonada roda na PRIMEIRA carga e nunca mais. Estado (e não
   * ref) porque a remoção da classe precisa de um render — ver o efeito
   * `STAGGER_DONE_MS` logo abaixo.
   */
  const [intro, setIntro] = useState(true);

  /**
   * "MAIS PEDIDOS" ANTES DAS CATEGORIAS — e só quando não há busca.
   *
   * A coleção é uma resposta para quem NÃO sabe o que quer. Quem digitou algo já
   * sabe, e manter a vitrine ali empurraria o resultado da busca para baixo — o
   * mesmo defeito de arquitetura que esta frente veio consertar, só que dentro
   * do próprio cardápio.
   *
   * O item aparece aqui E na categoria dele de propósito: é assim que cardápio
   * de restaurante funciona, e escondê-lo da categoria faria quem procura em
   * "Bebidas" não achar a cerveja mais vendida da casa.
   */
  const sections = useMemo(() => {
    const filtered = filterMenu(categories ?? [], query);
    if (query) return filtered;
    const popular = popularSection(categories ?? []);
    return popular ? [popular, ...filtered] : filtered;
  }, [categories, query]);
  const resultCount = query ? countItems(sections) : null;

  const minimum = minimumOrderState(
    cart.subtotalCents,
    store?.minOrderCents ?? 0,
  );
  // O teto do link, medido no cardapio: o bloqueio aparece enquanto a pessoa
  // ainda esta escolhendo, e nao depois de ela digitar nome, telefone e
  // endereco.
  const maximum = maximumOrderState(
    cart.subtotalCents,
    cart.count,
    store?.maxOrderCents,
    store?.maxItems,
  );

  /**
   * O que fecha o pedido minimo, calculado UMA vez por render do cardapio.
   *
   * Fica aqui e nao dentro do painel porque a regra precisa do cardapio inteiro,
   * e o painel so conhece as linhas da sacola. Passar o cardapio para dentro
   * dele daria ao componente de sacola uma responsabilidade que nao e dele.
   */
  const fillers = useMemo(
    () =>
      minimum.required && !minimum.reached
        ? gapFillers(
            categories ?? [],
            new Set(cart.lines.map((line) => line.productId)),
            minimum.missingCents,
          )
        : [],
    [categories, cart.lines, minimum.required, minimum.reached, minimum.missingCents],
  );

  // Quantas unidades de cada produto ja estao no pedido — o card mostra isso
  // no lugar do "+", que e como o cliente sabe que o toque funcionou sem
  // precisar abrir a sacola.
  const inOrder = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart.lines) {
      map.set(line.productId, (map.get(line.productId) ?? 0) + line.quantity);
    }
    return map;
  }, [cart.lines]);

  // Categoria ativa acompanhando a rolagem. Mede no scroll (rAF) em vez de
  // IntersectionObserver porque a regra aqui e "a ultima secao cujo topo passou
  // da linha de leitura" — um observer responde outra pergunta (quanto esta
  // visivel) e destaca a errada em secoes curtas.
  useEffect(() => {
    if (sections.length === 0) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // Mudo enquanto uma rolagem programada viaja. Quem devolve a voz e o
      // timer de assentamento — que zera a bandeira ANTES de medir.
      if (spySuppressed.current) return;
      const positions = sections
        .map((section) => {
          const node = sectionRefs.current.get(section.id);
          if (!node) return null;
          return { id: section.id, top: node.offsetTop };
        })
        .filter(
          (value): value is { id: string; top: number } => value !== null,
        );
      setActive(activeSectionId(positions, window.scrollY));
    };
    const onScroll = () => {
      // Um toque em categoria já escolheu o destaque e mandou a página rolar:
      // enquanto os eventos de rolagem chegam, o spy fica mudo. Cada evento
      // empurra o "assentou" para SPY_SETTLE_MS adiante; quando a rolagem
      // (suave ou interrompida pelo dedo) para de emitir, a última medição
      // devolve a voz ao spy no lugar onde a página realmente ficou.
      if (spySuppressed.current) {
        window.clearTimeout(spySettleTimer.current);
        spySettleTimer.current = window.setTimeout(() => {
          spySuppressed.current = false;
          measure();
        }, SPY_SETTLE_MS);
        return;
      }
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      window.clearTimeout(spySettleTimer.current);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [sections]);

  // A entrada escalonada expira sozinha. Remover a classe depois que os
  // keyframes acabaram nao salta nada (eles terminam no estado natural), e
  // garante que refresh silencioso e busca nunca re-animam o cardapio.
  useEffect(() => {
    if (!store || !categories || !intro) return;
    const timer = window.setTimeout(() => setIntro(false), STAGGER_DONE_MS);
    return () => window.clearTimeout(timer);
  }, [store, categories, intro]);

  if (!store || !categories) {
    return skeletonVisible ? <MenuSkeleton fulfillment={fulfillment} /> : null;
  }

  const emptyMenu = categories.length === 0;

  return (
    <div className="shop-layout">
      <aside className="shop-layout__rail">
        {/* A fileira da Tela 04: categorias a esquerda, busca a direita —
            no desktop; no celular a fileira e so a faixa de categorias. */}
        <div className="shop-catrow">
        <CategoryNav
          sections={sections}
          activeId={active}
          onPick={(id) => {
            const node = sectionRefs.current.get(id);
            if (!node) return;
            // O destaque muda JA — o sublinhado viaja direto para o destino —
            // e o spy fica mudo ate a rolagem assentar. Sem a supressao, cada
            // secao atravessada no caminho roubaria o destaque por um quadro.
            spySuppressed.current = true;
            setActive(id);
            // Se a pagina ja esta no lugar (nenhum evento de rolagem vira),
            // este timer devolve a voz ao spy; qualquer evento que chegar o
            // empurra adiante a partir do handler de scroll.
            window.clearTimeout(spySettleTimer.current);
            spySettleTimer.current = window.setTimeout(() => {
              spySuppressed.current = false;
            }, SPY_SETTLE_MS);
            window.scrollTo({
              top: node.offsetTop - 96,
              behavior: preferredScrollBehavior(),
            });
          }}
        />
        {wide ? (
          <MenuSearch
            ref={searchRef}
            value={term}
            resultCount={resultCount}
            onChange={setTerm}
          />
        ) : null}
        </div>
      </aside>

      <main className="shop-layout__main" id="conteudo-principal">
        {/*
          COMO O PEDIDO CHEGA — antes do cardápio, não no fechamento.
          Estava enterrado no checkout, e é a escolha que muda o preço (taxa), o
          prazo e o que a próxima tela vai pedir. Quem só descobre no fim que
          escolheu errado refaz o caminho inteiro. Quando a loja aceita uma
          modalidade só, o componente já se reduz sozinho a uma linha de
          informação — não há escolha a oferecer.

          No DESKTOP este seletor mora no cartao de identidade (Tela 04); quem
          o poe la e o App, com o MESMO changeFulfillment — a regra de
          invalidacao continua uma so.
        */}
        {wide ? null : (
          <div className="shop-fulfil-top">
            <FulfillmentPicker
              value={fulfillment}
              available={store.fulfillment}
              disabled={!open}
              onChange={onFulfillmentChange}
            />
          </div>
        )}

        {wide ? null : (
          <>
            <MenuSearch
              ref={searchRef}
              value={term}
              resultCount={resultCount}
              onChange={setTerm}
            />
            {stickySentinelRef ? (
              <div
                ref={stickySentinelRef}
                className="shop-sticky-sentinel"
                aria-hidden="true"
              />
            ) : null}
          </>
        )}

        {!open ? (
          <div className="shop-notice is-closed" role="status">
            {/* O desenho ao lado da manchete (B-08/E3): relogio quando e
                questao de horario; informacao quando e estado da loja. */}
            <span className="shop-notice__icon" aria-hidden="true">
              <Icon
                name={
                  orderingEnabled && availability === "closed"
                    ? "clock"
                    : "info"
                }
              />
            </span>
            <strong>
              {!orderingEnabled
                ? t.menu.orderingUnavailableBanner
                : availability === "closed"
                  ? t.menu.closedBanner
                  : t.menu.statusUnknownBanner}
            </strong>
            <span>
              {!orderingEnabled
                ? t.menu.orderingUnavailableHint
                : availability === "closed"
                  ? t.menu.closedBannerHint
                  : t.menu.statusUnknownHint}
            </span>
          </div>
        ) : null}

        {emptyMenu ? (
          // "Fale com o restaurante para saber o que tem hoje" era um beco sem
          // saida: a tela mandava falar e nao dava como. Com telefone
          // publicado, a frase ganha o caminho; sem ele, continua como era.
          <EmptyState title={t.menu.empty} body={t.menu.emptyHint}>
            <StoreContact store={store} />
          </EmptyState>
        ) : sections.length === 0 ? (
          <EmptyState
            title={t.menu.searchNone(query)}
            body={t.menu.searchEmptyHint}
            action={{ label: t.menu.searchClear, onClick: () => setTerm("") }}
          />
        ) : (
          sections.map((section) => (
            <section
              key={section.id}
              className={[
                "shop-section",
                section.id === POPULAR_SECTION_ID
                  ? "shop-section--popular"
                  : "",
                // A destacada NAO muda de posicao — o servidor ja a entrega
                // primeiro no array. A classe so muda a APARENCIA da secao.
                section.featured ? "shop-section--featured" : "",
                // Entrada escalonada: so na primeira carga. `intro` expira num
                // timer e a classe some — celula montada depois nasce parada.
                intro ? "section-stagger" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              ref={(node) => {
                if (node) sectionRefs.current.set(section.id, node);
                else sectionRefs.current.delete(section.id);
              }}
              aria-labelledby={`sec-${section.id}`}
            >
              <h2 className="shop-section__title" id={`sec-${section.id}`}>
                {/* A ESTRELA da secao de mais pedidos (mockup .msec-head
                    .star): caixinha brand-soft antes do nome — so nela. */}
                {section.id === POPULAR_SECTION_ID ? (
                  <span className="shop-section__star" aria-hidden="true">
                    <Icon name="star" />
                  </span>
                ) : null}
                {section.name}
                {section.featured ? (
                  <span className="shop-section__flag">
                    {t.menu.featuredBadge}
                  </span>
                ) : null}
                {/* O small do mockup, alinhado a direita — a frase da casa. */}
                {section.id === POPULAR_SECTION_ID ? (
                  <small className="shop-section__hint">
                    {t.menu.popularHint}
                  </small>
                ) : null}
              </h2>
              <div className="shop-grid">
                {section.items.map((item) => (
                  <ProductCard
                    key={item.id}
                    item={item}
                    currency={store.currency}
                    locale={store.locale}
                    quantityInOrder={inOrder.get(item.id) ?? 0}
                    disabled={!open}
                    onOpen={onPick}
                    onQuickAdd={onQuickAdd}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </main>

      <aside className="shop-layout__aside">
        <div className="shop-aside__panel">
          <h2 className="shop-aside__title">
            {t.cart.title}
            {/* O badge de contagem do desktop — o irmão do que vive na pill do
                celular: é nele que o voo do "+" aterrissa e é ele que pulsa.
                Só existe com item, como a pill. */}
            {cart.count > 0 ? (
              <span className="shop-aside__badge">{cart.count}</span>
            ) : null}
          </h2>
          <OrderPanel
            lines={cart.lines}
            currency={store.currency}
            locale={store.locale}
            subtotalCents={cart.subtotalCents}
            minimum={minimum}
            maximum={maximum}
            disabled={!open}
            onEdit={onEditLine}
            onRemove={onRemoveLine}
            onStepQuantity={cart.stepQuantity}
            onCheckout={onCheckout}
            fillers={fillers}
            onAddFiller={onQuickAdd}
            fulfillment={fulfillment}
          />
        </div>
      </aside>

      {/*
        A BARRA SOME QUANDO A GAVETA ABRE.
        =================================
        Medido em 375×812 com a sacola aberta: o painel da gaveta termina em
        718px e a barra começa em **725px** — ela não fica atrás do painel, fica
        no vão de 94px abaixo dele, coberta só por um véu de 52% de opacidade.
        Resultado: dois totais do MESMO pedido na tela ao mesmo tempo, um deles
        meio apagado e sem resposta ao toque (o `Sheet` marca os irmãos como
        `inert`).

        Esconder por CSS não bastaria: um elemento `display:none` some, mas o
        raciocínio de "por que ele existe aqui" some junto. Não renderizar diz o
        que se quer dizer — enquanto a sacola está aberta, ela É a interface do
        pedido, e a barra não tem função.
      */}
      {orderOpen ? null : (
        <MobileOrderBar
          count={cart.count}
          subtotalCents={cart.subtotalCents}
          currency={store.currency}
          locale={store.locale}
          minimum={minimum}
          maximum={maximum}
          onOpen={onOpenOrder}
        />
      )}
    </div>
  );
}

function EmptyState({
  title,
  body,
  action,
  children,
}: {
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
  /** A saida que so existe as vezes — hoje, o telefone da loja. */
  children?: React.ReactNode;
}) {
  return (
    <div className="shop-empty" role="status">
      {/* O circulo com a sacola (B-08/E1): o vazio ganha um rosto — antes era
          so texto flutuando numa caixa. */}
      <span className="shop-empty__icon" aria-hidden="true">
        <Icon name="bag" />
      </span>
      <p className="shop-empty__title">{title}</p>
      <p className="shop-empty__body">{body}</p>
      {action ? (
        <button type="button" className="shop-btn" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
      {children}
    </div>
  );
}

/**
 * Esqueleto com a FORMA real do cardapio.
 *
 * Um spinner centralizado nao diz nada sobre o que vem; blocos no formato dos
 * cards fazem a pagina parecer que ja chegou. E como as alturas batem com as
 * reais, nao ha salto de layout quando o conteudo troca.
 *
 * A PARIDADE E MEDIDA, NAO ESTETICA. O gate soma layout-shift da carga
 * inteira (CLS <= 0.1), e cada bloco que o conteudo real tem e o esqueleto
 * nao tinha vira um empurrao na pagina no momento da troca. Os dois maiores
 * eram invisiveis de tao obvios:
 *
 *   - o rail de categorias nascia VAZIO e a faixa real chega com ~54px
 *     (`.shop-skeleton--cats` reserva exatamente a caixa da lista);
 *   - o seletor de modalidade nao existia no esqueleto. Aqui ele e o
 *     COMPONENTE REAL com `available: null` — que ja renderiza sozinho a
 *     mesma linha unica que a loja so-retirada mostra depois dos dados, entao
 *     para o caso comum a troca nem repinta o bloco.
 */
function MenuSkeleton({ fulfillment }: { fulfillment: Fulfillment }) {
  return (
    <div className="shop-layout" aria-busy="true">
      <aside className="shop-layout__rail">
        <div className="shop-skeleton shop-skeleton--cats" />
      </aside>
      <main className="shop-layout__main" id="conteudo-principal">
        <div className="shop-fulfil-top">
          <FulfillmentPicker
            value={fulfillment}
            available={null}
            disabled
            onChange={() => {}}
          />
        </div>
        <div className="shop-skeleton shop-skeleton--search" />
        {[0, 1].map((section) => (
          <section key={section} className="shop-section">
            <div className="shop-skeleton shop-skeleton--title" />
            <div className="shop-grid">
              {[0, 1, 2, 3].map((card) => (
                <div key={card} className="shop-skeleton shop-skeleton--card" />
              ))}
            </div>
          </section>
        ))}
      </main>
      <aside className="shop-layout__aside" />
      <span className="shop-sr" role="status">
        {t.a11y.loading}
      </span>
    </div>
  );
}
