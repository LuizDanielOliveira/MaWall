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
 * O bloco anterior desenhava até três pedidos com data, contagem de itens, dois
 * botões cada e um "apagar meus pedidos" no rodapé: **492px medidos em
 * 375×812** — mais de meia tela — entre o cabeçalho e o primeiro produto, para
 * uma superfície que só serve a quem já pediu antes.
 *
 * Agora é UMA faixa: o último pedido, duas ações. Fica no cardápio porque é ali
 * que o cliente que volta decide. A lista inteira e o "apagar" moram na aba
 * Pedidos da v5. A cópia que existia dentro de "Informações" saiu na R3 (C5,
 * 03/10/2026): a lei não a tem, e duas listas iguais eram dois lugares para a
 * mesma correção ficar para trás.
 */

function whenOf(order: PastOrder, store: Store): string {
  return formatDateTime(
    new Date(order.placedAt),
    { locale: store.locale, timeZone: store.timezone },
    { day: '2-digit', month: '2-digit' },
  );
}

export function RecentOrderStrip({
  order,
  store,
  onTrack,
  onReorder,
}: {
  order: PastOrder;
  store: Store;
  onTrack: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void;
}) {
  return (
    <section className="shop-recent">
      <div className="shop-recent__facts">
        <p className="shop-recent__title">{t.orders.lastOrder}</p>
        <p className="shop-recent__meta">
          <strong>{money(order.totalCents, store)}</strong>
          {' · '}
          {whenOf(order, store)}
          {' · '}
          {t.orders.items(order.lines.length)}
        </p>
      </div>
      <div className="shop-recent__actions">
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
      </div>
    </section>
  );
}
