import { formatDateTime } from '@restaurant-os/money-core';
import type { Store } from '../api';
import { money } from '../format';
import type { PastOrder } from '../state/order-history';
import { t } from '../strings';

/**
 * "PEDIR DE NOVO", SEM CONTA E SEM OCUPAR O CARDÁPIO.
 *
 * A lista mora NESTE aparelho. Não há busca por telefone e não vai haver —
 * telefone é enumerável, e um formulário "digite seu telefone" seria um dump da
 * agenda de clientes da loja.
 *
 * O que mudou foi o TAMANHO, não a ideia. O bloco anterior desenhava até três
 * pedidos com data, contagem de itens, dois botões cada e um "apagar meus
 * pedidos" no rodapé: **492px medidos em 375×812** — mais de meia tela — entre o
 * cabeçalho e o primeiro produto, para uma superfície que só serve a quem já
 * pediu antes. Quem chega pela primeira vez pagava o custo inteiro e não via
 * nada.
 *
 * Agora são duas superfícies com pesos diferentes:
 *
 *   `RecentOrderStrip`  UMA faixa, o último pedido, duas ações. Fica no
 *                       cardápio porque é ali que o cliente que volta decide.
 *   `RecentOrderList`   a lista inteira e o "apagar", dentro de "Informações".
 *                       É consulta, não decisão — e consulta pertence à gaveta.
 */

function whenOf(order: PastOrder, store: Store): string {
  return formatDateTime(
    new Date(order.placedAt),
    { locale: store.locale, timeZone: store.timezone },
    { day: '2-digit', month: '2-digit' },
  );
}

/**
 * As duas acoes, uma vez so.
 *
 * A faixa e a lista ofereciam o mesmo par de botoes com a mesma ordem e as
 * mesmas classes. Duas copias sobrevivem ate a primeira correcao passar por uma
 * so — e a que fica para tras e sempre a que o cliente encontra.
 */
function OrderActions({
  order,
  onTrack,
  onReorder,
}: {
  order: PastOrder;
  onTrack: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void;
}) {
  return (
    <>
      <button
        type="button"
        className="shop-btn shop-btn--ghost"
        onClick={() => onTrack(order)}
      >
        {t.orders.track}
      </button>
      <button
        type="button"
        className="shop-btn shop-btn--primary"
        onClick={() => onReorder(order)}
      >
        {t.orders.again}
      </button>
    </>
  );
}

/**
 * A LINHA DE UM PEDIDO — os mesmos fatos e as mesmas acoes nas duas telas.
 *
 * A faixa e a lista descreviam o mesmo pedido com duas marcacoes diferentes
 * (`shop-recent__*` e `shop-past__*`), duas ordens de campo e dois formatos de
 * data. Nada disso era decisao de produto: era o que sobrou de as duas terem
 * nascido em momentos diferentes. Uma linha so significa que corrigir o formato
 * do dinheiro, do prazo ou do alvo de toque corrige nos dois lugares.
 */
function OrderRow({
  order,
  store,
  label,
  onTrack,
  onReorder,
}: {
  order: PastOrder;
  store: Store;
  /** So a faixa do cardapio se apresenta; dentro da gaveta o titulo ja veio. */
  label?: string;
  onTrack: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void;
}) {
  return (
    <>
      <div className="shop-recent__facts">
        {label ? <p className="shop-recent__title">{label}</p> : null}
        <p className="shop-recent__meta">
          <strong>{money(order.totalCents, store)}</strong>
          {' · '}
          {whenOf(order, store)}
          {' · '}
          {t.orders.items(order.lines.length)}
        </p>
      </div>
      <div className="shop-recent__actions">
        <OrderActions order={order} onTrack={onTrack} onReorder={onReorder} />
      </div>
    </>
  );
}

export function RecentOrderStrip(props: {
  order: PastOrder;
  store: Store;
  onTrack: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void;
}) {
  return (
    <section className="shop-recent">
      <OrderRow {...props} label={t.orders.lastOrder} />
    </section>
  );
}

export function RecentOrderList({
  orders,
  store,
  onTrack,
  onReorder,
  onForget,
}: {
  orders: PastOrder[];
  store: Store;
  onTrack: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void;
  onForget: () => void;
}) {
  if (orders.length === 0) return null;

  return (
    <section className="shop-info__block">
      <h3>{t.orders.allOrders}</h3>
      <p className="shop-info__hint">{t.orders.hint}</p>
      <ul className="shop-recent__list">
        {orders.slice(0, 3).map((order) => (
          <li key={order.token} className="shop-recent">
            <OrderRow
              order={order}
              store={store}
              onTrack={onTrack}
              onReorder={onReorder}
            />
          </li>
        ))}
      </ul>
      <button type="button" className="shop-past__forget" onClick={onForget}>
        {t.orders.forget}
      </button>
    </section>
  );
}
