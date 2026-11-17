import type { Store } from '../api';
import type { PastOrder } from '../state/order-history';
import { useOptionalShopShell } from '../state/shop-shell';
import { Suspense } from 'react';
import { ReorderCard } from '../state/lazy-screens';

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

/**
 * LOJA PUBLICA 2.0 (17/11/2026): a faixa virou o cartao "Oi de novo" do
 * prototipo v6 (`ReorderCard`) — o mesmo pedido, o mesmo `onReorder`, agora
 * com as fotos e os sabores do que a pessoa pediu e o nome que o aparelho
 * lembra. O "Acompanhar" mora na aba Pedidos (e na faixa de pedido ativo, que
 * continua acima desta quando ha pedido em andamento): `onTrack` segue aceito
 * para o App nao mudar de assinatura.
 */
export function RecentOrderStrip({
  order,
  store,
  onReorder,
}: {
  order: PastOrder;
  store: Store;
  onTrack?: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void;
}) {
  const shell = useOptionalShopShell();
  return (
    <Suspense fallback={null}><ReorderCard
      order={order}
      store={store}
      categories={shell?.categories ?? null}
      name={shell?.customer?.name ?? null}
      onReorder={onReorder}
    /></Suspense>
  );
}
