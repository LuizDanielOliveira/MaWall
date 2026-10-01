import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { t } from "../strings";
import { BannerCarousel } from "./BannerCarousel";
import { StoriesRail } from "./StoriesRail";
import { Icon } from "./Icon";
import { homeNotice } from "../state/home-view";
import { nextOpenView } from "../state/next-open";
import { StoreStatusChips } from "./StoreIdentity";
export function HomeContent({ beforeMode = false }: { beforeMode?: boolean }) {
  const shell = useShopShell(); const store = shell.store;
  if (!store) return null;
  const promo = store.variants?.home === "PROMO";
  const notice = homeNotice(store);
  const opening = shell.availability.nextOpenAt ? nextOpenView(shell.availability.nextOpenAt, Date.now(), store.locale, store.timezone) : null;
  const opens = opening ? `Abre ${opening.kind === "today" ? "hoje" : opening.kind === "tomorrow" ? "amanhã" : opening.weekday} às ${opening.time}` : null;
  const canSchedule = shell.canScheduleWhenClosed && store.schedule?.enabled !== false;
  if (beforeMode) return promo ? <><BannerCarousel large /><StoreStatusChips store={store} availability={shell.availability} fulfillment={shell.fulfillment} promo /></> : null;
  return <>
    {shell.table.state !== "none" ? <div className="shop-home-aviso" role="status"><Icon name="info" /><p>{shell.table.state === "loading" ? ta.table.loading : shell.table.state === "resolved" ? <><strong>{shell.table.label}</strong> · {shell.table.sessionOpen ? ta.table.ready : ta.home.tableClosed}</> : store.capabilities.table && store.fulfillment.table ? ta.table.unavailable : ta.table.disabled}</p>{shell.table.state === "unavailable" && store.capabilities.table && store.fulfillment.table ? <button type="button" onClick={shell.retryTable}>{ta.table.retry}</button> : null}</div> :
      (!store.fulfillment.pickup && !store.fulfillment.delivery) || shell.availability.state === "closed" || shell.availability.state === "stale" ? <div className="shop-home-aviso is-closed" role="status">
        <div className="shop-home-aviso__heading"><Icon name="clock" />
          <strong>{!store.fulfillment.pickup && !store.fulfillment.delivery ? t.menu.orderingUnavailableBanner : shell.availability.state === "closed" ? t.menu.closedBanner : t.menu.statusUnknownBanner}</strong>
        </div>
        <div className="shop-home-aviso__copy">
          {shell.availability.state === "closed" && opens ? <p className="shop-home-aviso__opening">{opens}</p> : null}
          <p>{canSchedule ? "Peça já e agende." : shell.availability.state === "closed" ? t.menu.closedBannerHint : t.menu.statusUnknownHint}</p>
        </div>
        {canSchedule ? <button type="button" onClick={() => void shell.enterCheckout()}>{ta.home.schedule}</button> : null}
      </div> : notice ? <div className="shop-home-aviso" role="status"><Icon name="info" /><p>{notice}</p></div> : null}
    <StoriesRail />{!promo ? <BannerCarousel /> : null}
  </>;
}
