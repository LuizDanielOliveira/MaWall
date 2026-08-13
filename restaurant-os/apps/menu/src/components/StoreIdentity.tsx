import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '@restaurant-os/money-core';
import type { Fulfillment, Store } from '../api';
import { money } from '../format';
import { initialsOf } from '../state/menu-view';
import type { StoreAvailabilityObservation } from '../state/store-availability';
import { t } from '../strings';

/**
 * QUEM É ESTA LOJA, ELA ESTÁ ABERTA, E COMO O PEDIDO CHEGA.
 *
 * As três perguntas que o cliente faz nos primeiros três segundos. O cabeçalho
 * anterior respondia às três com uma fileira de etiquetas de mesmo peso — o
 * olho não sabia onde pousar e o nome do restaurante disputava atenção com
 * "pedido mínimo".
 *
 * Aqui há hierarquia explícita: o NOME domina; o estado da loja e a modalidade
 * vêm logo abaixo porque decidem se dá para pedir; tempo e pedido mínimo ficam
 * em terceiro porque são consulta, não decisão.
 *
 * A CAPA, quando a loja tem uma. Ela era gravada no painel, viajava no payload
 * e caía no chão: `coverUrl` existia no tipo do cliente e em NENHUM lugar da
 * tela. O dono colava o endereço da foto, via a prévia funcionar no painel, e a
 * loja continuava sem capa — sem erro em lugar nenhum para explicar.
 *
 * Sem capa não inventamos fotografia de comida: a marca aparece pelo logo e por
 * um campo de cor derivado do accent da filial. Um gradiente genérico gigante
 * seria pior que nada — ocuparia meia tela dizendo nada. E é por isso que a
 * falha de carregamento tem de voltar a esse estado em vez de deixar o ícone de
 * imagem quebrada: endereço colado de fora expira, bloqueia hotlink e some, e
 * uma loja com foto rasgada parece abandonada.
 */
export function StoreIdentity({
  store,
  availability,
  fulfillment,
  itemCount,
  primary,
  onSearch,
  onOpenOrder,
}: {
  store: Store | null;
  availability: StoreAvailabilityObservation;
  fulfillment: Fulfillment;
  itemCount: number;
  /** Apenas o cardápio possui o título principal da página. */
  primary: boolean;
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
  const { compact, sentinelRef } = useStickyHeader();
  const open = availability.state === 'open';
  const stateLabel =
    availability.state === 'open'
      ? t.store.openNow
      : availability.state === 'closed'
        ? t.store.closedNow
        : availability.state === 'stale'
          ? t.store.statusStale
          : t.store.statusChecking;
  const closedDetail = availability.state === 'closed'
    ? closedReason(availability.reason)
    : null;
  const nextOpen = availability.nextOpenAt && store
    ? formatDateTime(
        new Date(availability.nextOpenAt),
        { locale: store.locale, timeZone: store.timezone },
        { weekday: 'long', hour: '2-digit', minute: '2-digit' },
      )
    : null;

  if (!store) {
    return (
      <header className="shop-identity" aria-busy="true">
        <div className="shop-identity__inner">
          <div className="shop-skeleton shop-skeleton--logo" />
          <div className="shop-identity__text">
            <div className="shop-skeleton shop-skeleton--title" />
            <div className="shop-skeleton shop-skeleton--line" />
          </div>
        </div>
      </header>
    );
  }

  return (
    <>
      <StoreCover store={store} />
      <header className="shop-identity">
        <div className="shop-identity__inner">
          <StoreMark store={store} />

          <div className="shop-identity__text">
            {/*
              O alvo de foco do passo "cardápio". A troca de passo leva o foco
              ao título do passo novo — sem isso ele caía no `body` e quem
              navega por teclado recomeçava do topo do documento a cada tela.
            */}
            {primary ? (
              <h1 data-step-title="menu" tabIndex={-1}>{store.name}</h1>
            ) : (
              <p className="shop-identity__name">{store.name}</p>
            )}

            <p className="shop-identity__ops">
              <span
                className={
                  open ? 'shop-state-dot is-open' : 'shop-state-dot is-closed'
                }
              >
                <i aria-hidden="true" />
                {stateLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {fulfillment === 'DELIVERY'
                  ? t.fulfillment.delivery
                  : t.store.pickupOnly}
              </span>
            </p>

            <p className="shop-identity__meta">
              <span>
                {t.store.prepReady(store.prepMinutes.min, store.prepMinutes.max)}
              </span>
              {store.minOrderCents > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t.store.minOrder(
                      money(store.minOrderCents, store),
                    )}
                  </span>
                </>
              ) : null}
            </p>
            {closedDetail || nextOpen ? (
              <p className="shop-identity__closed-detail">
                {closedDetail}
                {closedDetail && nextOpen ? ' · ' : null}
                {nextOpen ? t.store.nextOpen(nextOpen) : null}
              </p>
            ) : null}
          </div>
        </div>

        {store.notice ? (
          <p className="shop-identity__notice" role="status">
            {store.notice}
          </p>
        ) : null}
      </header>

      <div ref={sentinelRef} className="shop-sticky-sentinel" aria-hidden="true" />

      {store.description ? (
        <section className="shop-about" aria-labelledby="shop-about-title">
          <h2 id="shop-about-title">{t.store.aboutTitle}</h2>
          <p>{store.description}</p>
          <p className="shop-platform-credit">{t.store.platformCredit}</p>
        </section>
      ) : (
        <p className="shop-platform-credit shop-platform-credit--solo">
          {t.store.platformCredit}
        </p>
      )}

      {/* Barra reduzida: aparece ao rolar e devolve as duas ações que a pessoa
          procura quando já está no meio do cardápio — buscar e ver o pedido. */}
      <div
        className={compact ? 'shop-sticky is-visible' : 'shop-sticky'}
        aria-hidden={!compact}
      >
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
              {stateLabel}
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
      </div>
    </>
  );
}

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
 * 2. SOME AO ROLAR, junto com o cabeçalho compacto. A capa é apresentação: ela
 *    vale nos primeiros segundos e vira desperdício de tela quando a pessoa já
 *    está escolhendo comida — e a tela do celular é o recurso mais escasso aqui.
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
        sizes="(max-width: 1344px) 100vw, 1344px"
        loading="eager"
        fetchPriority="high"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function StoreMark({ store, small }: { store: Store; small?: boolean }) {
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

/**
 * Passou do cabeçalho?
 *
 * `scroll` com `passive` e um limiar com histerese: sem a faixa morta entre
 * mostrar e esconder, um scroll trêmulo no celular faz a barra piscar.
 */
function useStickyHeader() {
  const [compact, setCompact] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const Observer = (
      window as Window & {
        IntersectionObserver?: typeof IntersectionObserver;
      }
    ).IntersectionObserver;
    if (typeof Observer !== 'function') {
      const onScroll = () => setCompact(sentinel.getBoundingClientRect().top < 0);
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => window.removeEventListener('scroll', onScroll);
    }
    const observer = new Observer(([entry]) => {
      setCompact(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  return { compact, sentinelRef };
}

function closedReason(reason: string | null): string | null {
  if (reason === 'CLOSED_BY_SCHEDULE') return t.store.closedBySchedule;
  if (reason === 'CLOSED_BY_PAUSE') return t.store.closedByPause;
  if (reason === 'NO_SHIFT') return t.store.noShift;
  return null;
}

function SearchGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13 13l4 4" />
    </svg>
  );
}

function BagGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M4.5 6.5h11l-1 9.5h-9l-1-9.5Z" />
      <path d="M7.5 6.5V5a2.5 2.5 0 0 1 5 0v1.5" />
    </svg>
  );
}
