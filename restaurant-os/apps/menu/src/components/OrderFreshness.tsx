import type { OrderViewModel } from '../state/order-view';
import { orderTime } from '../state/order-presentation';
import { to } from '../strings-order';
import { Icon } from './Icon';
export function OrderFreshness({ view }: { view: OrderViewModel }) {
  const updated = orderTime(view.updatedAt, view.store);
  const message = !view.online ? to.common.offline : view.trackError === 'gone' ? to.common.gone : view.trackError === 'stale' ? to.common.stale : null;
  return <div className="shop-order__freshness">{message ? <p role="status"><Icon name={view.online ? 'alert' : 'wifi-off'} />{message}</p> : null}
    {updated ? <p>{to.common.updated(updated)}</p> : null}
    {view.trackError || view.step === 'PRONTO_PARA_RETIRAR' ? <button type="button" className="shop-order__refresh" disabled={!view.online || view.checking} onClick={() => { void view.refresh().catch(() => undefined); }}><Icon name="refresh" />{view.checking ? to.common.checking : to.common.retry}</button> : null}
  </div>;
}
