import { money } from "../format";
import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
export function WelcomeCouponPopup({ dismiss }: { dismiss: () => void }) {
  const { store, setCouponCode, toast } = useShopShell();
  const coupon = store?.welcomeCoupon;
  if (!store || !coupon || !store.capabilities.coupon) return null;
  return <Sheet title={ta.welcome.title} onClose={dismiss}>
    <div className="shop-welcome"><span className="shop-welcome__icon"><Icon name="ticket" /></span>
      <h3>{coupon.headline}</h3><strong className="shop-welcome__code">{coupon.code}</strong>
      {coupon.minSubtotalCents > 0 ? <p>{ta.welcome.minimum(money(coupon.minSubtotalCents, store))}</p> : null}
      {coupon.firstOrderOnly ? <p>{ta.welcome.first}</p> : null}
      {coupon.endsAt ? <p>{ta.welcome.ends(new Intl.DateTimeFormat(store.locale, { timeZone: store.timezone, dateStyle: "short" }).format(new Date(coupon.endsAt)))}</p> : null}
      <button type="button" className="shop-action" onClick={() => { setCouponCode(coupon.code); dismiss(); toast("ok", ta.welcome.copied); }}>{ta.welcome.use}</button>
      <button type="button" className="shop-welcome__later" onClick={dismiss}>{ta.welcome.later}</button>
    </div>
  </Sheet>;
}
