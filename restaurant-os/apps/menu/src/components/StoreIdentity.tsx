import { useEffect, useState } from 'react';
import type { Fulfillment, Store } from '../api';
import { money } from '../format';
import { initialsOf } from '../state/menu-view';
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
 * Sem capa real, não inventamos fotografia de comida: a marca aparece pelo logo
 * e por um campo de cor derivado do accent da filial. Um gradiente genérico
 * gigante seria pior que nada — ocuparia meia tela dizendo nada.
 */
export function StoreIdentity({
  store,
  open,
  fulfillment,
  itemCount,
  onSearch,
  onOpenOrder,
}: {
  store: Store | null;
  open: boolean;
  fulfillment: Fulfillment;
  itemCount: number;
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
  const compact = useStickyHeader();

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
      <header className="shop-identity">
        <div className="shop-identity__inner">
          <StoreMark store={store} />

          <div className="shop-identity__text">
            {/*
              O alvo de foco do passo "cardápio". A troca de passo leva o foco
              ao título do passo novo — sem isso ele caía no `body` e quem
              navega por teclado recomeçava do topo do documento a cada tela.
            */}
            <h1 data-step-title="menu" tabIndex={-1}>
              {store.name}
            </h1>

            <p className="shop-identity__ops">
              <span
                className={
                  open ? 'shop-state-dot is-open' : 'shop-state-dot is-closed'
                }
              >
                <i aria-hidden="true" />
                {open ? t.store.openNow : t.store.closedNow}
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
                    {t.store.minOrder(money(store.minOrderCents, store.currency))}
                  </span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        {store.notice ? (
          <p className="shop-identity__notice" role="status">
            {store.notice}
          </p>
        ) : null}
      </header>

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
              {open ? t.store.openNow : t.store.closedNow}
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

  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        setCompact((current) => (current ? y > 96 : y > 148));
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return compact;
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
