import { useMemo, useState } from 'react';
import type { MenuCategory, MenuItem, Store } from '../api';
import type { useCart } from '../state/cart';
import { money, t } from '../strings';

type Cart = ReturnType<typeof useCart>;

export function MenuScreen({
  store,
  categories,
  cart,
  open,
  onPick,
  onCheckout,
}: {
  store: Store | null;
  categories: MenuCategory[] | null;
  cart: Cart;
  open: boolean;
  onPick: (item: MenuItem) => void;
  onCheckout: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (!categories) return null;
    const term = query.trim().toLowerCase();
    if (!term) return categories;
    return categories
      .map((category) => ({
        ...category,
        items: category.items.filter((item) =>
          item.name.toLowerCase().includes(term),
        ),
      }))
      .filter((category) => category.items.length > 0);
  }, [categories, query]);

  const currency = store?.currency ?? 'BRL';
  const minOrder = store?.minOrderCents ?? 0;
  const missing = minOrder - cart.subtotalCents;
  const canCheckout = cart.count > 0 && missing <= 0 && open;

  return (
    <>
      <main className="shop-wrap">
        <div className="shop-search">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t.menu.searchPlaceholder}
            aria-label={t.menu.searchPlaceholder}
            enterKeyHint="search"
          />
        </div>

        {filtered && filtered.length > 1 ? (
          <nav className="shop-catnav" aria-label="Categorias">
            {filtered.map((category) => (
              <button
                key={category.id}
                type="button"
                className="shop-catnav__chip"
                aria-current={active === category.id}
                onClick={() => {
                  setActive(category.id);
                  document
                    .getElementById(`cat-${category.id}`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              >
                {category.name}
              </button>
            ))}
          </nav>
        ) : null}

        {!filtered ? <MenuSkeleton /> : null}

        {filtered && filtered.length === 0 ? (
          <div className="shop-state">
            <p className="shop-state__title">
              {query ? t.menu.searchEmpty : t.menu.empty}
            </p>
            <p className="shop-state__body">
              {query ? t.menu.searchEmptyHint : t.menu.emptyHint}
            </p>
          </div>
        ) : null}

        {filtered?.map((category) => (
          <section
            key={category.id}
            id={`cat-${category.id}`}
            className="shop-section"
          >
            <h2 className="shop-section__title">{category.name}</h2>
            {category.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className="shop-card"
                disabled={!item.available}
                onClick={() => onPick(item)}
              >
                <div className="shop-card__body">
                  <p className="shop-card__name">{item.name}</p>
                  {item.description ? (
                    <p className="shop-card__desc">{item.description}</p>
                  ) : null}
                  <p className="shop-card__price">
                    {money(item.priceCents, currency)}
                  </p>
                  {!item.available ? (
                    <span className="shop-tag">{t.menu.soldOut}</span>
                  ) : null}
                </div>
                {item.imageUrl ? (
                  <img
                    className="shop-card__thumb"
                    src={item.imageUrl}
                    alt=""
                    width={80}
                    height={80}
                    loading="lazy"
                    decoding="async"
                  />
                ) : null}
              </button>
            ))}
          </section>
        ))}
      </main>

      {cart.count > 0 ? (
        <div className="shop-bar">
          <div className="shop-bar__inner">
            {canCheckout ? (
              <button
                type="button"
                className="shop-btn shop-btn--primary"
                onClick={onCheckout}
              >
                <span
                  className="shop-btn__count"
                  aria-label={t.a11y.cartCount(cart.count)}
                >
                  {cart.count}
                </span>
                {t.cart.checkout}
                <span className="shop-btn__spacer" />
                {money(cart.subtotalCents, currency)}
              </button>
            ) : (
              // O slot do CTA vira a EXPLICAÇÃO do bloqueio. Um botão cinza sem
              // motivo faz o cliente achar que o site quebrou.
              <p className="shop-btn shop-btn--blocked" role="status">
                {!open
                  ? t.errors.storeClosed
                  : t.cart.minOrderGap(
                      money(missing, currency),
                      money(minOrder, currency),
                    )}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

function MenuSkeleton() {
  return (
    <div style={{ paddingTop: '1.25rem' }} aria-label={t.a11y.loading}>
      {[0, 1, 2, 3].map((index) => (
        <div
          key={index}
          className="shop-skeleton"
          style={{ height: '6.5rem', marginBottom: '0.625rem' }}
        />
      ))}
    </div>
  );
}
