import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { MenuCategory, MenuItem, Store } from "../api";
import { CategoryNav } from "../components/CategoryNav";
import { MenuSearch } from "../components/MenuSearch";
import { MobileOrderBar, OrderPanel } from "../components/OrderPanel";
import { ProductCard } from "../components/ProductCard";
import type { CartLine } from "../state/cart";
import type { StoreAvailability } from "../state/store-availability";
import { preferredScrollBehavior } from "../state/motion";
import { StoreContact } from "../components/StoreContact";
import {
  activeSectionId,
  countItems,
  filterMenu,
  maximumOrderState,
  minimumOrderState,
} from "../state/menu-view";
import { t } from "../strings";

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
  cart,
  availability,
  orderingEnabled,
  onPick,
  onQuickAdd,
  onCheckout,
  onOpenOrder,
  onEditLine,
  onRemoveLine,
  searchRef,
}: {
  store: Store | null;
  categories: MenuCategory[] | null;
  cart: {
    lines: CartLine[];
    count: number;
    subtotalCents: number;
    stepQuantity: (index: number, delta: number) => void;
  };
  availability: StoreAvailability;
  orderingEnabled: boolean;
  onPick: (item: MenuItem) => void;
  onQuickAdd: (item: MenuItem) => void;
  onCheckout: () => void;
  onOpenOrder: () => void;
  onEditLine: (index: number) => void;
  onRemoveLine: (index: number) => void;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  const open = availability === "open" && orderingEnabled;
  const [term, setTerm] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const sectionRefs = useRef(new Map<string, HTMLElement>());

  const sections = useMemo(
    () => filterMenu(categories ?? [], term),
    [categories, term],
  );
  const resultCount = term ? countItems(sections) : null;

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
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [sections]);

  if (!store || !categories) return <MenuSkeleton />;

  const emptyMenu = categories.length === 0;

  return (
    <div className="shop-layout">
      <aside className="shop-layout__rail">
        <CategoryNav
          sections={sections}
          activeId={active}
          onPick={(id) => {
            const node = sectionRefs.current.get(id);
            if (!node) return;
            window.scrollTo({
              top: node.offsetTop - 96,
              behavior: preferredScrollBehavior(),
            });
          }}
        />
      </aside>

      <main className="shop-layout__main" id="conteudo-principal">
        <MenuSearch
          ref={searchRef}
          value={term}
          resultCount={resultCount}
          onChange={setTerm}
        />

        {!open ? (
          <div className="shop-notice is-closed" role="status">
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
            title={t.menu.searchNone(term)}
            body={t.menu.searchEmptyHint}
            action={{ label: t.menu.searchClear, onClick: () => setTerm("") }}
          />
        ) : (
          sections.map((section) => (
            <section
              key={section.id}
              className="shop-section"
              ref={(node) => {
                if (node) sectionRefs.current.set(section.id, node);
                else sectionRefs.current.delete(section.id);
              }}
              aria-labelledby={`sec-${section.id}`}
            >
              <h2 className="shop-section__title" id={`sec-${section.id}`}>
                {section.name}
                <em>{section.total}</em>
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
          <h2 className="shop-aside__title">{t.cart.title}</h2>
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
          />
        </div>
      </aside>

      <MobileOrderBar
        count={cart.count}
        subtotalCents={cart.subtotalCents}
        currency={store.currency}
        locale={store.locale}
        minimum={minimum}
        maximum={maximum}
        onOpen={onOpenOrder}
      />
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
 */
function MenuSkeleton() {
  return (
    <div className="shop-layout" aria-busy="true">
      <aside className="shop-layout__rail" />
      <main className="shop-layout__main" id="conteudo-principal">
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
