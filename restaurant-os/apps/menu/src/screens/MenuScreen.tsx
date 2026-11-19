import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import type { Fulfillment, MenuCategory, MenuItem, Store } from "../api";
import { CategoryNav } from "../components/CategoryNav";
import { Icon } from "../components/Icon";
import { FulfillmentPicker } from "./FulfillmentPicker";
import { MenuSearch } from "../components/MenuSearch";
import { MobileOrderBar } from "../components/BagBar";
import { KitchenBrands, MakeYours, OrderPanel, PartySuggest, RankRail, SearchScreen } from "../state/lazy-screens";
import { ProductCard } from "../components/ProductCard";
import type { CartLine } from "../state/cart";
import type { StoreAvailability } from "../state/store-availability";
import { preferredScrollBehavior } from "../state/motion";
import { homeEta, homeStreetLine, homeTrust } from "../state/home-view";
import { FlavorRail } from "../components/FlavorRail";
import {
  createTrailingDebounce,
  SEARCH_DEBOUNCE_MS,
} from "../state/search-debounce";
import { useMediaQuery } from "../state/viewport";
import { StoreContact } from "../components/StoreContact";
import {
  activeSectionId,
  countItems,
  gapFillers,
  maximumOrderState,
  minimumOrderState,
  newBadgeAllowed,
  offerOf,
  pizzaRailsOf,
  priceFloorOf,
  POPULAR_SECTION_ID,
  type PizzaRail,
} from "../state/menu-view";
import { tv } from "../strings-home";

/** A secao sintetica "Monte a sua" (prototipo v7). Estavel: o espiao indexa por id. */
const MAKE_SECTION_ID = "__monte-a-sua";
import { t } from "../strings";
import { ta } from "../strings-app";
import {
  discoverMenu,
  EMPTY_FILTERS,
  type DiscoveryFilters,
} from "../state/menu-discovery";
import { useMenuFavorites } from "../components/useMenuFavorites";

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
  deliveryAddressLabel,
  onFulfillmentChange,
  onReselectDelivery,
  table,
  onTable,
  onPick,
  onQuickAdd,
  onCheckout,
  onOpenOrder,
  onEditLine,
  onRemoveLine,
  searchRef,
  stickySentinelRef,
  beforeMode,
  afterMode,
  recentOrder,
  loyaltyTeaser,
  categoryRequest,
  searchOpen = false,
  onSearchClose,
  onOpenFlavor,
}: {
  categoryRequest?: { id: string; sequence: number } | null;
  /** A lupa da capa foi tocada: o campo de busca aparece (no celular ele mora escondido). */
  searchOpen?: boolean;
  /** A seta da busca (prototipo v7): limpa o termo e devolve o inicio inteiro. */
  onSearchClose?: () => void;
  /**
   * Abre a FICHA de um sabor (tela do grupo B, ligada pelo integrador): o
   * produto do montador e o nome da opcao. Sem ela, o toque no sabor abre o
   * montador — nunca um toque morto.
   */
  onOpenFlavor?: (productId: string, optionName: string) => void;
  beforeMode?: ReactNode;
  afterMode?: ReactNode;
  recentOrder?: ReactNode;
  loyaltyTeaser?: ReactNode;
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
  deliveryAddressLabel?: string | null;
  onFulfillmentChange: (next: Fulfillment) => void;
  onReselectDelivery?: () => void;
  table?:{available:boolean;selected:boolean;label?:string|null;failed?:boolean};
  onTable?:()=>void;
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
  // Sem "monte agora e agende no fechamento" (R3, C9): pedir e com a loja aberta.
  const canOrder = open;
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
  const [filters, setFilters] = useState<DiscoveryFilters>(EMPTY_FILTERS);
  const {
    favorites,
    toggle: toggleSaved,
    notice: favoriteNotice,
  } = useMenuFavorites(store?.slug ?? "");
  // Sem a gaveta de filtros (09/11/2026) sobra so o atalho de favoritos: e o
  // unico refinamento que o cliente ainda alcanca.
  const refined = filters.saved;
  const catalogRef = useRef<HTMLElement>(null);
  const focusAfterRemove = useRef<number | null>(null);
  const toggleFavorite = useCallback(
    (id: string) => {
      if (filters.saved && favorites.has(id)) {
        const buttons = [
          ...(catalogRef.current?.querySelectorAll<HTMLButtonElement>(
            ".shop-card__save",
          ) ?? []),
        ];
        const focusedIndex = buttons.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        if (focusedIndex >= 0) focusAfterRemove.current = focusedIndex;
      }
      toggleSaved(id);
    },
    [filters.saved, favorites, toggleSaved],
  );
  useLayoutEffect(() => {
    const index = focusAfterRemove.current;
    if (index === null) return;
    focusAfterRemove.current = null;
    const buttons = [
      ...(catalogRef.current?.querySelectorAll<HTMLButtonElement>(
        ".shop-card__save",
      ) ?? []),
    ];
    const next =
      buttons[Math.min(index, buttons.length - 1)] ??
      catalogRef.current?.querySelector<HTMLButtonElement>(
        "[data-discovery-favorites]",
      );
    next?.focus({ preventScroll: true });
  }, [favorites]);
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
    return discoverMenu(categories ?? [], query, filters, "house", favorites);
  }, [categories, query, filters, favorites]);
  // Com termo digitado quem fala do resultado e a SearchScreen (produtos + sabores);
  // o campo contava so os produtos e dizia "nenhum item" com 16 sabores na tela.
  const resultCount = query ? null : refined ? countItems(sections) : null;
  /*
   * "MAIS PEDIDOS HOJE" SAI DA LISTA DE SECOES (prototipo v7): vira o trilho
   * numerado ANTES da barra de categorias. A barra, o espiao de rolagem e a
   * grade passam a ler `listed` (as secoes sem ele); busca e filtros nunca
   * tiveram a colecao, entao ali as duas listas sao a mesma.
   */
  const popular = sections.find((section) => section.id === POPULAR_SECTION_ID);
  const listed = useMemo(() => (popular ? sections.filter((section) => section !== popular) : sections), [sections, popular]);
  /*
   * O TRILHO DE SABORES de cada categoria com pizza montavel (prototipo v6):
   * o produto do montador e o par broto saem da grade e viram o trilho.
   */
  const rails = useMemo(() => {
    const map = new Map<string, PizzaRail[]>();
    for (const category of categories ?? []) {
      const found = pizzaRailsOf(category);
      if (found.length) map.set(category.id, found);
    }
    return map;
  }, [categories]);
  /*
   * "MONTE A SUA" (prototipo v7): a aba e o cartao escuro entram ANTES da 1a
   * categoria que tem pizza de duas metades. E uma secao sintetica — a barra, o
   * espiao de rolagem e o salto por aba tratam como qualquer outra; so o
   * desenho e outro. Busca e filtros nao a mostram.
   */
  const make = useMemo(() => {
    if (query || refined) return null;
    for (const section of listed) {
      const rail = rails.get(section.id)?.find((entry) => entry.halves && entry.builder.available && entry.flavors.some((flavor) => flavor.available));
      if (rail) return { before: section.id, rail };
    }
    return null;
  }, [listed, rails, query, refined]);
  const shown = useMemo(() => (make ? listed.flatMap((section) => (section.id === make.before ? [{ id: MAKE_SECTION_ID, name: tv.makeChip, items: [], total: 0, featured: false }, section] : [section])) : listed), [listed, make]);
  // O selo NOVO so quando menos da metade do que esta na tela e novo.
  const showNew = useMemo(() => newBadgeAllowed(sections), [sections]);
  const categoryRevealed = useRef<number | null>(null);
  useEffect(() => {
    if (!categoryRequest || !categories?.some((category) => category.id === categoryRequest.id)) return;
    setTerm(""); setFilters(EMPTY_FILTERS);
  }, [categoryRequest, categories]);
  useLayoutEffect(() => {
    if (!categoryRequest || query || refined || categoryRevealed.current === categoryRequest.sequence || !sections.some((section) => section.id === categoryRequest.id)) return;
    const node = sectionRefs.current.get(categoryRequest.id);
    if (!node) return;
    categoryRevealed.current = categoryRequest.sequence;
    spySuppressed.current = true; setActive(categoryRequest.id);
    node.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    window.scrollTo({ top: Math.max(0, node.getBoundingClientRect().top + window.scrollY - 100), behavior: preferredScrollBehavior() });
    window.clearTimeout(spySettleTimer.current);
    spySettleTimer.current = window.setTimeout(() => { spySuppressed.current = false; }, SPY_SETTLE_MS);
  }, [categoryRequest, query, refined, sections]);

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
    [
      categories,
      cart.lines,
      minimum.required,
      minimum.reached,
      minimum.missingCents,
    ],
  );

  // A mesma soma aparece no destaque e na categoria, inclusive quando o
  // produto tem várias linhas com observações/complementos diferentes.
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
    if (shown.length === 0) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // Mudo enquanto uma rolagem programada viaja. Quem devolve a voz e o
      // timer de assentamento — que zera a bandeira ANTES de medir.
      if (spySuppressed.current) return;
      const positions = shown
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
  }, [shown]);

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

  const searchPlaceholder = categories?.length ? ta.home.search(categories.slice(0, 3).map((category) => category.name).join(", ")) : undefined;
  const categoryControls = (
<div className="shop-catrow">
          <CategoryNav
            sections={shown}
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
                top: node.offsetTop - 100,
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
              placeholder={searchPlaceholder}
            />
          ) : null}
        </div>
  );
  return (
    <div className={(store.variants?.home === "PROMO" ? "shop-layout shop-home--promo" : "shop-layout shop-home--capa") + (!wide && (term || searchOpen) ? " is-searching" : "")}>
      {wide ? <aside className="shop-layout__rail">{categoryControls}</aside> : null}

      <main
        ref={catalogRef}
        className="shop-layout__main"
        id="conteudo-principal"
      >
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
        {!query ? beforeMode : null}
        {wide ? null : (
          <div className="shop-fulfil-top shop-recv">
            <FulfillmentPicker
              value={fulfillment}
              available={store.fulfillment}
              disabled={!canOrder}
              onChange={onFulfillmentChange}
              onReselectDelivery={onReselectDelivery}
              table={table} onTable={onTable}
              note={table?.selected?table.label??ta.table.hint:fulfillment === "PICKUP" ? homeStreetLine(store.addressLabel) ?? ta.home.pickup : deliveryAddressLabel ?? ta.home.delivery}
              noteCompact
            />
            {/* A LINHA DE CONFIANCA (prototipo v6, .trust): o minimo REAL da
                loja e o "so paga na porta" so quando nada e cobrado antes. */}
            {homeTrust(store, fulfillment) ? <p className="shop-trust"><Icon name="shield" />{homeTrust(store, fulfillment)}</p> : null}
          </div>
        )}

        {/* "Oi de novo" logo abaixo do cartao de receber (prototipo v6):
            quem volta decide antes de rolar as historias. */}
        {!query && recentOrder ? <div className="shop-home-recent">{recentOrder}</div> : null}
        {!query && !refined && canOrder && store.variants?.home !== "PROMO" ? <Suspense fallback={null}><PartySuggest categories={categories} store={store} onPick={onPick} /></Suspense> : null}
        {!query ? afterMode : null}
        {popular ? <Suspense fallback={null}><RankRail section={popular} store={store} disabled={!canOrder} onPick={onPick} /></Suspense> : null}
        {wide ? null : (
          <>
            {/* No celular a busca e a LUPA da capa (prototipo v6): o campo so volta
                quando ja ha um termo (quem veio de um link com busca). */}
            {term || searchOpen ? <div className="shop-searchbar"><button type="button" className="shop-catalog__back" aria-label={tv.searchBack} onClick={() => { setTerm(""); onSearchClose?.(); }}><Icon name="chevron-left" /></button><MenuSearch
              ref={searchRef}
              value={term}
              resultCount={resultCount}
              onChange={setTerm}
            /></div> : null}
            {stickySentinelRef ? (
              <div
                ref={stickySentinelRef}
                className="shop-sticky-sentinel"
                aria-hidden="true"
              />
            ) : null}
          </>
        )}

        {!wide ? <div className="shop-mobilecats">{categoryControls}</div> : null}
        {/* SEM O "FILTRAR CARDAPIO" (09/11/2026, pedido do dono): a gaveta de
            filtros e ordenacao abria um bloco a mais entre as categorias e o
            cardapio, que quase ninguem usava num cardapio de poucas secoes. A
            busca e as categorias continuam; o aviso do favorito (o coracao do
            cartao) segue respondendo aqui. O atalho "Favoritos" fica, mas so
            aparece para quem ja salvou algum prato: sem ele, o coracao do
            cartao guardaria pratos que ninguem conseguiria ver. */}
        {!emptyMenu && (favorites.size > 0 || filters.saved) ? (
          <div className="shop-discovery__filters shop-favbar">
            <button
              type="button"
              data-discovery-favorites
              aria-pressed={filters.saved}
              onClick={() =>
                setFilters((current) => ({
                  ...current,
                  saved: !current.saved,
                }))
              }
            >
              <Icon name="heart" /> Favoritos
            </button>
          </div>
        ) : null}
        {favoriteNotice ? (
          <p role="status" className="shop-field__hint">
            {favoriteNotice}
          </p>
        ) : null}

        {!afterMode && !open ? (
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
        ) : query ? (
          <Suspense fallback={<p role="status">{t.a11y.loading}</p>}><SearchScreen
            term={query}
            sections={sections}
            categories={categories}
            currency={store.currency}
            locale={store.locale}
            onOpenProduct={onPick}
            onOpenFlavor={onOpenFlavor}
            onClear={() => {
              setTerm("");
              setFilters(EMPTY_FILTERS);
            }}
          /></Suspense>
        ) : sections.length === 0 ? (
          <EmptyState
            title={
              filters.saved && !query
                ? "Seus favoritos ficam aqui"
                : t.menu.searchNone(query)
            }
            body={
              filters.saved && !query
                ? "Toque no coração de um produto para encontrá-lo mais rápido na próxima visita."
                : t.menu.searchEmptyHint
            }
            action={{
              label: "Ver todo o cardápio",
              onClick: () => {
                setTerm("");
                setFilters(EMPTY_FILTERS);
              },
            }}
          />
        ) : (
          shown.map((section, sectionIndex) => {
            if (section.id === MAKE_SECTION_ID) {
              return make ? <section key={section.id} className="shop-section shop-section--make" aria-label={tv.makeChip}
                ref={(node) => { if (node) sectionRefs.current.set(section.id, node); else sectionRefs.current.delete(section.id); }}>
                <Suspense fallback={null}><MakeYours rail={make.rail} disabled={!canOrder} onOpen={onPick} /></Suspense>
              </section> : null;
            }
            // "9 ofertas" + a frase, quando a secao e de promocoes de verdade (ao menos metade com preco de antes).
            const offers = section.items.filter((item) => offerOf(item, priceFloorOf(item).cents)).length;
            const offerSection = offers >= 2 && offers * 2 >= section.items.length;
            // Trilho so com sabor a venda; sem nenhum, os produtos voltam a ser cartoes.
            const sectionRails = refined ? undefined : rails.get(section.id)?.filter((rail) => rail.flavors.some((flavor) => flavor.available));
            const railIds = new Set(sectionRails?.flatMap((rail) => [rail.builder.id, rail.broto?.id ?? ""]));
            const cards = sectionRails ? section.items.filter((item) => !railIds.has(item.id)) : section.items;
            const flavorCount = sectionRails?.reduce((sum, rail) => sum + rail.flavors.filter((flavor) => flavor.available).length, 0) ?? 0;
            return (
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
              <h2 className="shop-section__title" id={`sec-${section.id}`} tabIndex={-1}>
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
                ) : flavorCount > 0 ? (
                  <small className="shop-section__hint">
                    {tv.flavors(flavorCount)}
                  </small>
                ) : offerSection ? (
                  <small className="shop-section__hint">
                    {tv.offers(section.items.length)}
                  </small>
                ) : null}
              </h2>
              {offerSection && !categories?.find((category) => category.id === section.id)?.note ? <p className="shop-section__note">{tv.offersHint}</p> : null}
              {categories?.find((category) => category.id === section.id)?.note ? <p className="shop-section__note">{categories.find((category) => category.id === section.id)?.note}</p> : null}
              {sectionRails?.map((rail) => (
                <FlavorRail
                  key={rail.builder.id}
                  rail={rail}
                  currency={store.currency}
                  locale={store.locale}
                  onOpenFlavor={onOpenFlavor}
                  onOpenBuilder={onPick}
                />
              ))}
              {cards.length ? <div className={!query && store.variants?.home !== "PROMO" && sectionIndex === shown.findIndex((entry) => entry.featured) ? "shop-grid shop-grid--rail" : "shop-grid"}>
                {cards.map((item) => (
                  <ProductCard
                    key={item.id}
                    item={item}
                    currency={store.currency}
                    locale={store.locale}
                    quantityInOrder={inOrder.get(item.id) ?? 0}
                    disabled={!canOrder}
                    onOpen={onPick}
                    onQuickAdd={onQuickAdd}
                    featured={
                      section.id === POPULAR_SECTION_ID || section.featured
                    }
                    saved={favorites.has(item.id)}
                    onToggleSaved={toggleFavorite}
                    showNew={showNew}
                  />
                ))}
              </div> : null}
              {sectionIndex === 2 && !query ? loyaltyTeaser : null}
            </section>
            );
          })
        )}
        {!query && !refined && !emptyMenu ? <Suspense fallback={null}><KitchenBrands store={store} /></Suspense> : null}
      </main>

      {wide ? <aside className="shop-layout__aside">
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
          <Suspense fallback={<p role="status">{t.a11y.loading}</p>}><OrderPanel
            lines={cart.lines}
            currency={store.currency}
            locale={store.locale}
            subtotalCents={cart.subtotalCents}
            minimum={minimum}
            maximum={maximum}
            disabled={!canOrder}
            onEdit={onEditLine}
            onRemove={onRemoveLine}
            onStepQuantity={cart.stepQuantity}
            onCheckout={onCheckout}
            fillers={fillers}
            onAddFiller={onQuickAdd}
            fulfillment={fulfillment}
          /></Suspense>
        </div>
      </aside> : null}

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
      {orderOpen || !canOrder ? null : (
        <MobileOrderBar
          count={cart.count}
          subtotalCents={cart.subtotalCents}
          currency={store.currency}
          locale={store.locale}
          minimum={minimum}
          maximum={maximum}
          eta={fulfillment === "PICKUP" ? tv.bagPickup(homeEta(store, fulfillment).min, homeEta(store, fulfillment).max) : tv.bagDelivery(homeEta(store, fulfillment).min, homeEta(store, fulfillment).max)}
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
