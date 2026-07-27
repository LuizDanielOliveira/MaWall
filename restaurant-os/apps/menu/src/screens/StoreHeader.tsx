import type { Store } from '../api';
import { money, t } from '../strings';

export function StoreHeader({
  store,
  open,
}: {
  store: Store | null;
  open: boolean;
}) {
  return (
    <header className="shop-header">
      <div className="shop-wrap">
        <div className="shop-header__row">
          {store?.logoUrl ? (
            <img
              className="shop-header__logo"
              src={store.logoUrl}
              alt=""
              width={52}
              height={52}
              // Logo é o LCP provável desta tela: carrega cedo e com prioridade.
              fetchPriority="high"
              decoding="async"
            />
          ) : (
            <div className="shop-header__logo" aria-hidden="true" />
          )}

          <div style={{ minWidth: 0 }}>
            {store ? (
              <h1 className="shop-header__name">{store.name}</h1>
            ) : (
              // Esqueleto com a MESMA altura do título: sem isso o texto
              // empurra a página quando chega, e o cliente toca no lugar errado.
              <div
                className="shop-skeleton"
                style={{ width: '11rem', height: '1.75rem' }}
              />
            )}
          </div>
        </div>

        <div className="shop-header__meta">
          <span
            className={`shop-pill ${open ? 'shop-pill--open' : 'shop-pill--closed'}`}
          >
            <span className="shop-pill__dot" />
            {open ? t.store.openNow : t.store.closedNow}
          </span>

          {store ? (
            <>
              <span className="shop-pill">
                {t.store.prepRange(
                  store.prepMinutes.min,
                  store.prepMinutes.max,
                )}
              </span>
              <span className="shop-pill">{t.store.pickupOnly}</span>
              {store.minOrderCents > 0 ? (
                <span className="shop-pill">
                  {t.store.minOrder(
                    money(store.minOrderCents, store.currency),
                  )}
                </span>
              ) : null}
            </>
          ) : null}
        </div>

        {store?.notice ? (
          <p className="shop-notice">{store.notice}</p>
        ) : null}
      </div>
    </header>
  );
}
