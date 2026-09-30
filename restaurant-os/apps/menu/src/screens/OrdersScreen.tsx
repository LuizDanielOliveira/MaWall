import type { Store } from "../api";
import type { PastOrder } from "../state/order-history";
import { ta } from "../strings-app";
import { RecentOrderList } from "../components/RecentOrders";
import { useEffect, useRef } from "react";
/** S1's real device history. S4 adds server history/active cards through the shell. */
export function OrdersScreen({ store, orders, onTrack, onReorder, onForget, onBack }: {
  store: Store; orders: PastOrder[]; onTrack: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void; onForget: () => void; onBack: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  return <main className="shop-destination" id="conteudo-principal"><h1 ref={title} data-step-title="orders" tabIndex={-1}>{ta.orders.title}</h1><p>{ta.orders.device}</p>
    <RecentOrderList orders={orders} store={store} onTrack={onTrack} onReorder={onReorder} onForget={onForget} />
    {!orders.length ? <p>{ta.orders.empty}</p> : null}
    <button type="button" className="shop-action" onClick={onBack}>{ta.home.returnMenu}</button>
  </main>;
}
