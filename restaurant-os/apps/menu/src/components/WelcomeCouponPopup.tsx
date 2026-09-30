import { money } from "../format";
import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { initialsOf } from "../state/menu-view";
import { Sheet } from "./Sheet";
export function WelcomeCouponPopup({ dismiss }: { dismiss: () => void }) {
  const { store, setCouponCode, toast } = useShopShell();
  const coupon = store?.welcomeCoupon;
  if (!store || !coupon || !store.capabilities.coupon) return null;
  const discount = coupon.percentOff ? `${coupon.percentOff}%` : coupon.amountOffCents ? money(coupon.amountOffCents, store) : null;
  return <Sheet title={ta.welcome.title} onClose={dismiss}>
    <div className="shop-welcome"><div className="shop-welcome__hero">
      <span className="shop-welcome__eyebrow">{ta.welcome.gift}</span>
      {discount ? <strong className="shop-welcome__discount" data-amount={!coupon.percentOff || undefined}>{discount}<small>{ta.welcome.off}</small></strong> : null}
      <h3>{coupon.headline}</h3><span className="shop-welcome__watermark" aria-hidden="true">{initialsOf(store.name).slice(0, 1)}</span>
    </div><div className="shop-welcome__body"><div className="shop-welcome__ticket">
      <div><small>{ta.welcome.code}</small><strong className="shop-welcome__code">{coupon.code}</strong></div>
      <div className="shop-welcome__terms">{coupon.endsAt ? <p>{ta.welcome.ends(new Intl.DateTimeFormat(store.locale, { timeZone: store.timezone, dateStyle: "short" }).format(new Date(coupon.endsAt)))}</p> : null}
        {coupon.minSubtotalCents > 0 ? <p>{ta.welcome.minimum(money(coupon.minSubtotalCents, store))}</p> : null}
        {coupon.firstOrderOnly ? <p>{ta.welcome.first}</p> : null}
      </div></div>
      <button type="button" className="shop-action" onClick={() => { setCouponCode(coupon.code); dismiss(); toast("ok", ta.welcome.copied); }}>{ta.welcome.use}</button>
      <button type="button" className="shop-welcome__later" onClick={dismiss}>{ta.welcome.later}</button>
    </div></div>
  </Sheet>;
}
