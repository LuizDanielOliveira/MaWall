import { useState } from 'react';
import { Icon } from './Icon';
import { StoreContact } from './StoreContact';
import type { OrderViewModel } from '../state/order-view';
import { to } from '../strings-order';

/** Published static map only. No local geolocation, tracking SDK or fake route. */
export function OrderDeliveryMap({ imageUrl, view }: { imageUrl: string; view: OrderViewModel }) {
  const [failed, setFailed] = useState(false);
  const courier = view.store.tracking?.showsCourier && view.step === 'SAIU_PARA_ENTREGA' ? view.tracked?.courier : null;
  return <section className="shop-order__card shop-order__map-card" aria-label={to.tracking.map}>
    {failed ? <p className="shop-order__map-error" role="status"><Icon name="map-off" />{to.tracking.mapUnavailable}</p> : <img className="shop-order__map" src={imageUrl} alt={to.tracking.map} width={358} height={176} referrerPolicy="no-referrer" decoding="async" onError={() => setFailed(true)} />}
    {courier ? <div className="shop-order__courier"><span className="shop-order__courier-avatar" aria-hidden="true">{courier.firstName.slice(0, 2).toLocaleUpperCase(view.store.locale)}</span><div><strong>{courier.firstName}</strong>{courier.vehicle ? <p>{courier.vehicle}</p> : <p>{to.tracking.courier}</p>}</div><StoreContact store={view.store} className="shop-order__courier-call" icon="phone" /></div> : null}
  </section>;
}
