import { Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Store, Fulfillment } from '../api';
import { homeEta, homeTrust } from '../state/home-view';
import { siblingBrandsOf } from '../state/sibling-brands';
import { closesAtLabel, hourLabel } from '../state/home-facts';
import { nextOpenView } from '../state/next-open';
import { BrandSheet } from '../state/lazy-screens';
import { tv } from '../strings-home';
import { formatDecimal } from '../format';
import { Icon } from './Icon';
import { initialsOf } from '../state/menu-view';
import type { StoreAvailabilityObservation } from '../state/store-availability';
import { t } from '../strings';
import { ta } from '../strings-app';

/**
 * A IDENTIDADE DA LOJA, EM TRÊS SUPERFÍCIES.
 *
 * Antes havia uma só, e ela era renderizada em TODOS os passos: capa, logo,
 * nome, estado, aviso e "Sobre o restaurante" apareciam de novo no fechamento e
 * na confirmação. Medido em 375×812: **532px — 66% do viewport — de apresentação
 * repetida antes de "Finalizar pedido"**. Quem está pagando não precisa ser
 * reapresentado ao restaurante.
 *
 * E "Sobre o restaurante" vinha ANTES do cardápio. Com capa, descrição e um
 * cliente que já pediu antes, o primeiro produto começava a **1263px — 1,56
 * viewport** de rolagem. A pessoa abriu o link para pedir comida e via, nesta
 * ordem, uma foto, um cartão de visita, um texto institucional e o histórico
 * dela mesma.
 *
 * As três superfícies agora são:
 *
 *   `StoreHero`      capa + nome + estado + prazo + aviso. **Só no cardápio.**
 *   `StoreBar`       barra compacta que aparece ao rolar: marca, estado, busca,
 *                    sacola. É o que sobra da identidade depois do topo.
 *   `StoreInfoDrawer` "Sobre", endereço, telefone e o crédito da
 *                    plataforma. Sob demanda, atrás de um botão.
 *
 * O cabeçalho `<h1>` vive no hero, e o hero só existe no cardápio — então
 * "exatamente um `<h1>` por tela" passa a ser garantido pela ESTRUTURA e não por
 * uma bandeira `primary` que qualquer chamador podia passar errado. Fechamento e
 * confirmação já têm o `<h1>` deles.
 */

/**
 * A CAPA — 1200x630, o mesmo recorte que WhatsApp e Instagram usam na prévia.
 *
 * Três decisões, e cada uma evita um jeito de a loja ficar pior COM a capa do
 * que sem ela:
 *
 * 1. FALHA VOLTA AO ESTADO SEM CAPA. O endereço é colado de fora — Google
 *    Imagens, Drive, um site que sai do ar. Esses links expiram e bloqueiam
 *    hotlink. Uma faixa rasgada no topo faz a loja parecer abandonada; sumir em
 *    silêncio devolve exatamente a tela que existia antes do campo.
 *
 * 2. `width`/`height` reservam a proporção antes de o byte chegar. Sem eles a
 *    capa empurra o cardápio para baixo ao carregar, e o toque que a pessoa já
 *    tinha mirado cai noutro produto — é CLS que vira pedido errado.
 *
 * 3. `alt=""` e `aria-hidden`. É decoração: o nome da loja está no `h1` logo
 *    abaixo, e um leitor de tela anunciando "capa de Mel" antes do nome só
 *    atrasa quem já sabe onde está.
 */
function StoreCover({ store }: { store: Store }) {
  const [failed, setFailed] = useState(false);
  const url = store.coverUrl;

  // `https:` porque a CSP da página é `img-src 'self' data: https:` — um
  // endereço `http://` seria bloqueado pelo navegador e o cliente veria um vazio
  // sem explicação. O painel já avisa isso na hora de colar; aqui é a rede.
  if (!url || !/^https:\/\//i.test(url)) return null;

  if (failed) {
    return (
      <div className="shop-cover" aria-hidden="true">
        <div className="shop-cover__fallback">
          <span>{initialsOf(store.name)}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="shop-cover" aria-hidden="true">
      <img
        src={url}
        alt=""
        width={1200}
        height={630}
        sizes="100vw"
        loading="eager"
        fetchPriority="high"
        decoding="async"
        referrerPolicy="no-referrer"
        // O recorte segue o ponto focal que o dono marcou no painel (c3).
        style={store.coverFocal ? { objectPosition: `${store.coverFocal.x}% ${store.coverFocal.y}%` } : undefined}
        onError={() => setFailed(true)}
      />
      {/*
        O VÉU (scrim) é um IRMÃO absoluto da imagem, nunca um pai de texto:
        `background-image`/gradiente em ANCESTRAL de texto torna o contraste
        IMENSURÁVEL e reprova a catraca do gate de navegador. Por isso o texto
        do hero mora FORA da capa, logo abaixo dela — o véu só assenta a foto
        na página e dá chão para a logo sobreposta.
      */}
      <i className="shop-cover__scrim" />
    </div>
  );
}

/**
 * A MARCA DA LOJA (logo, ou as iniciais no campo de cor). Exportada na R3
 * (m29) para a tela de entrada desenhar o mesmo logo da home, como a lei pede
 * (L:901-906), em vez de uma inicial propria.
 */
export function StoreMark({ store, small }: { store: Store; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  const className = small ? 'shop-mark is-small' : 'shop-mark';

  if (store.logoUrl && !failed) {
    return (
      <img
        className={className}
        src={store.logoUrl}
        alt=""
        onError={() => setFailed(true)}
        loading="eager"
        decoding="async"
        width={small ? 36 : 64}
        height={small ? 36 : 64}
        referrerPolicy="no-referrer"
      />
    );
  }

  // Sem logo, as iniciais no campo de cor da marca. É identidade de verdade
  // (constante, do restaurante) e não um ícone genérico de garfo e faca.
  return (
    <span className={`${className} is-fallback`} aria-hidden="true">
      {initialsOf(store.name)}
    </span>
  );
}

function stateLabelOf(availability: StoreAvailabilityObservation): string {
  if (availability.state === 'open') return t.store.openNow;
  if (availability.state === 'closed') return t.store.closedNow;
  if (availability.state === 'stale') return t.store.statusStale;
  return t.store.statusChecking;
}

function closedReason(reason: string | null): string | null {
  if (reason === 'CLOSED_BY_SCHEDULE') return t.store.closedBySchedule;
  if (reason === 'CLOSED_BY_PAUSE') return t.store.closedByPause;
  if (reason === 'NO_SHIFT') return t.store.noShift;
  return null;
}

/** The same operational facts and colors in both home variants. */
export function StoreStatusChips({ store, availability, fulfillment, distance = null, promo = false }: {
  store: Store;
  availability: StoreAvailabilityObservation;
  fulfillment: Fulfillment;
  distance?: number | null;
  promo?: boolean;
}) {
  const eta = homeEta(store, fulfillment);
  // Prototipo v7: a etiqueta diz ATE QUANDO ("Aberto ate 23h") e, fechada hoje, quando abre.
  const closing = availability.state === 'open' ? closesAtLabel(store as Store & { openingHours?: unknown }, Date.now()) : null;
  const opening = availability.state === 'closed' && availability.nextOpenAt ? nextOpenView(availability.nextOpenAt, Date.now(), store.locale, store.timezone) : null;
  return <div className={`shop-homechips${promo ? ' shop-homechips--promo' : ''}`}>
    {availability.state === 'unknown'
      ? <span className="shop-homechip shop-homechip--pending"><span className="shop-sr">{t.store.statusChecking}</span><span className="shop-skeleton" aria-hidden="true" /></span>
      : <span className={`shop-homechip shop-homechip--status is-${availability.state}`}><span className="shop-state-dot" aria-hidden="true" />{availability.state === 'open' && closing ? tv.openUntil(closing) : availability.state === 'closed' && opening?.kind === 'today' ? tv.closedOpens(hourLabel(opening.time)) : stateLabelOf(availability)}</span>}
    <span className="shop-homechip shop-homechip--time"><Icon name="clock" />{eta.min}–{eta.max} min</span>
    {store.rating && store.capabilities.reviews ? <span className="shop-homechip shop-homechip--rating"><Icon name="star" />{formatDecimal(store.rating.average, store.locale)}</span> : null}
    {distance !== null ? <span className="shop-homechip">{formatDecimal(distance, store.locale)} km</span> : null}
  </div>;
}

/**
 * O TOPO DO CARDÁPIO — e só do cardápio.
 *
 * Responde às três perguntas dos primeiros segundos (que loja é esta, ela está
 * aberta, como o pedido chega) e sai da frente. O que era prosa institucional
 * virou um botão: quem quer saber a história do restaurante toca "Informações";
 * quem quer jantar rola meia tela a menos.
 */
export function StoreHero({ store, availability, fulfillment = 'PICKUP', skeletonVisible = true, onOpenInfo, onOpenBranch, onSearch, side = null, controls = null, distance = null }: {
  store: Store | null;
  availability: StoreAvailabilityObservation;
  fulfillment?: Fulfillment;
  skeletonVisible?: boolean;
  onOpenInfo: () => void;
  onOpenBranch?: () => void;
  /** A lupa da capa (prototipo v6): ausente, a capa nao desenha botao morto. */
  onSearch?: () => void;
  side?: React.ReactNode;
  controls?: React.ReactNode;
  distance?: number | null;
}) {
  const [brandsOpen, setBrandsOpen] = useState(false);
  if (!store) return skeletonVisible ? <header className="shop-homehero shop-homehero--skeleton" aria-busy="true"><div className="shop-skeleton shop-skeleton--title" /><div className="shop-skeleton shop-skeleton--line" /></header> : null;
  const promo = store.variants?.home === 'PROMO';
  const detail = availability.state === 'closed' ? closedReason(availability.reason) : null;
  if (promo) return <header className="shop-homehero shop-homehero--promo">
    <div className="shop-promo-header">
      <button type="button" className="shop-promo-header__mark" onClick={onOpenInfo} aria-label={t.store.infoAction}><StoreMark store={store} small /></button>
      <div className="shop-homehero__names"><p className="shop-homehero__tagline">{ta.home.here}</p><h1 data-step-title="menu" tabIndex={-1}>
        {onOpenBranch ? <button type="button" className="shop-promo-header__branch" aria-haspopup="dialog" onClick={onOpenBranch}>{store.name}<Icon name="chevron-down" /></button> : store.name}
      </h1></div>
    </div>{side ? <div className="shop-homehero__side">{side}</div> : null}
  </header>;
  // Daqui para baixo e sempre a capa: a promo ja voltou acima. As duas
  // perguntas `promo ?` que moravam aqui eram ramos que nunca rodavam (R3, C8).
  /*
   * "3 CARDAPIOS" AO LADO DA LUPA (prototipo v6): so quando o servidor manda
   * ao menos uma marca irma da mesma filial. Sem o campo, nada — nem o botao.
   */
  const brands = siblingBrandsOf(store);
  return <header className="shop-homehero shop-homehero--capa">
    <div className="shop-homehero__art" aria-hidden="true">
      {store.coverUrl && /^https:\/\//i.test(store.coverUrl) ? <StoreCover store={store} /> : <span className="shop-homehero__watermark" data-letter={initialsOf(store.network?.name ?? store.name).slice(0, 1)} />}
    </div>
    <div className="shop-homehero__controls">{controls}{brands.length || onSearch ? <span className="shop-hero-btns">
      {brands.length ? <button type="button" className="shop-hero-swap" aria-haspopup="dialog" onClick={() => setBrandsOpen(true)}><Icon name="chevron-down" />{tv.brands(brands.length + 1)}</button> : null}
      {onSearch ? <button type="button" className="shop-hero-glass" aria-label={tv.search} onClick={onSearch}><SearchGlyph /></button> : null}
    </span> : null}</div>
    {/* A folha vai para o fim da raiz da loja (.shop), fora da capa: a capa cria uma camada propria (stacking context) e prendia a folha atras da faixa do presente e dos cartoes. */}
    {brandsOpen && brands.length ? createPortal(<Suspense fallback={null}><BrandSheet store={store} brands={brands} onClose={() => setBrandsOpen(false)} /></Suspense>, document.querySelector(".shop") ?? document.body) : null}
    <div className="shop-homehero__body">
      <div className="shop-homehero__identity"><StoreMark store={store} />
        <div className="shop-homehero__names">
          {store.tagline ? <p className="shop-homehero__tagline">{store.tagline}</p> : null}
          <div className="shop-homehero__title"><h1 data-step-title="menu" tabIndex={-1} data-name-length={store.name.trim().length > 12 ? 'long' : undefined}>{store.name}</h1><button type="button" onClick={onOpenInfo} aria-label={t.store.infoAction}><Icon name="info" /></button></div>
        </div>
      </div>
      <StoreStatusChips store={store} availability={availability} fulfillment={fulfillment} distance={distance} />
      {detail ? <p className="shop-sr">{detail}</p> : null}
      {side ? <div className="shop-homehero__side">{side}{homeTrust(store, fulfillment) ? <p className="shop-trust"><Icon name="shield" />{homeTrust(store, fulfillment)}</p> : null}</div> : null}
    </div>
  </header>;
}

/**
 * A BARRA COMPACTA que aparece ao rolar.
 *
 * Devolve as duas ações que a pessoa procura quando já está no meio do
 * cardápio — buscar e ver o pedido — e o estado da loja, que é o único fato do
 * topo que continua valendo enquanto ela escolhe.
 *
 * Nunca carrega `<h1>`: o título da tela é o do hero, e um segundo `<h1>` faria
 * o leitor de tela anunciar dois títulos de página para o mesmo documento.
 */
export function StoreBar({
  store,
  availability,
  itemCount,
  compact,
  onSearch,
  onOpenOrder,
}: {
  store: Store | null;
  availability: StoreAvailabilityObservation;
  itemCount: number;
  /**
   * Quem observa o sentinela agora e o App (useStickyHeader): o sentinela
   * mudou de casa para DEPOIS da busca do fluxo — a barra so nasce quando a
   * busca do hero ja saiu da tela, senao ficavam duas "buscas" visiveis por
   * ~125px de rolagem (veredito 28/08, captura do dono).
   */
  compact: boolean;
  /**
   * Ausente nos passos que NÃO têm busca. A lupa era renderizada nos quatro
   * passos e o `searchRef` apontava para um input já desmontado em dois deles:
   * um botão morto no lugar mais visível da barra. Botão que não faz nada é
   * pior que botão que não existe — ele consome o único gesto que a pessoa
   * tinha em mente.
   */
  onSearch?: () => void;
  onOpenOrder: () => void;
}) {
  const open = availability.state === 'open';
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = bar.current; const root = node?.closest<HTMLElement>('.shop-app');
    if (!node || !root) return;
    const measure = () => root.style.setProperty('--shop-compact-height', `${compact ? node.getBoundingClientRect().height : 0}px`);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(node); window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); root.style.removeProperty('--shop-compact-height'); };
  }, [compact]);

  return (
    <>
      <div
        ref={bar}
        className={compact ? 'shop-sticky is-visible' : 'shop-sticky'}
        aria-hidden={!compact}
      >
        {store ? (
          <div className="shop-sticky__inner">
            <StoreMark store={store} small />
            <div className="shop-sticky__text">
              <strong>{store.name}</strong>
              <span
                className={
                  open ? 'shop-state-dot is-open' : 'shop-state-dot is-closed'
                }
              >
                <i aria-hidden="true" />
                {stateLabelOf(availability)}
              </span>
            </div>
            {onSearch ? (
              <button
                type="button"
                className="shop-sticky__action"
                onClick={onSearch}
                tabIndex={compact ? 0 : -1}
                aria-label={t.menu.searchPlaceholder}
              >
                <SearchGlyph />
              </button>
            ) : null}
            {itemCount > 0 ? (
              <button
                type="button"
                className="shop-sticky__action is-order"
                onClick={onOpenOrder}
                tabIndex={compact ? 0 : -1}
                aria-label={t.cart.openWithCount(itemCount)}
              >
                <BagGlyph />
                <b>{itemCount}</b>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

/**
 * Passou do cabeçalho?
 *
 * `IntersectionObserver` sobre um sentinela, com fallback para `scroll` quando
 * o navegador não tem o observer. Medir a posição a cada quadro custaria
 * trabalho de layout em toda rolagem, numa tela que precisa caber em 200ms de
 * INP.
 *
 * Exportado (veredito 28/08): o sentinela agora e renderizado pelo
 * MenuScreen, DEPOIS da busca do fluxo — e o MenuScreen monta mais tarde que
 * o App. Por isso o ref e um CALLBACK que rearma o observer quando o
 * elemento troca de identidade, e nao um ref mudo que o efeito unico nunca
 * reveria.
 */
export function useStickyHeader() {
  const [compact, setCompact] = useState(false);
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sentinel) {
      setCompact(false);
      return;
    }
    const Observer = (
      window as Window & {
        IntersectionObserver?: typeof IntersectionObserver;
      }
    ).IntersectionObserver;
    if (typeof Observer !== 'function') {
      const onScroll = () =>
        setCompact(sentinel.getBoundingClientRect().top < 0);
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => window.removeEventListener('scroll', onScroll);
    }
    // Home can be taller than the viewport. Observe the whole positive side
    // so a jump from above the top to below the viewport still changes the
    // intersection; otherwise the compact bar stays visible over the hero.
    const belowViewport = Math.max(document.documentElement.scrollHeight, window.innerHeight);
    const observer = new Observer(([entry]) => {
      setCompact(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    }, { rootMargin: `0px 0px ${belowViewport}px 0px` });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel]);

  return { compact, sentinelRef: setSentinel };
}

/** A lupa da barra compacta e do campo de busca: um desenho so (R3, C8). */
export function SearchGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="10.8" cy="10.8" r="6.6" />
      <path d="M15.6 15.6l4.8 4.8" />
    </svg>
  );
}

function BagGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5.4 7.8h13.2l-1.2 11.4h-10.8l-1.2-11.4Z" />
      <path d="M9 7.8V6a3 3 0 0 1 6 0v1.8" />
    </svg>
  );
}
