import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { t } from "../strings";
import { BannerCarousel } from "./BannerCarousel";
import { StoriesRail } from "./StoriesRail";
import { Icon } from "./Icon";
import { homeEta, homeNotice } from "../state/home-view";
import { nextOpenView } from "../state/next-open";
export function HomeContent({ beforeMode = false }: { beforeMode?: boolean }) {
  const shell = useShopShell(); const store = shell.store;
  if (!store) return null;
  const promo = store.variants?.home === "PROMO";
  const eta = homeEta(store, shell.fulfillment);
  const notice = homeNotice(store);
  const opening = shell.availability.nextOpenAt ? nextOpenView(shell.availability.nextOpenAt, Date.now(), store.locale, store.timezone) : null;
  const opens = opening ? ` · abre ${opening.kind === "today" ? "hoje" : opening.kind === "tomorrow" ? "amanhã" : opening.weekday} às ${opening.time}` : "";
  if (beforeMode) return promo ? <><BannerCarousel large /><div className="shop-homechips shop-homechips--promo">
    {shell.availability.state === "unknown" ? <span className="shop-homechip shop-homechip--pending"><span className="shop-sr">{t.store.statusChecking}</span><span className="shop-skeleton" aria-hidden="true" /></span> : <span className={`shop-homechip ${shell.availability.state === "open" ? "is-open" : ""}`}>{shell.availability.state === "open" ? t.store.openNow : shell.availability.state === "closed" ? t.store.closedNow : t.store.statusStale}</span>}
    <span className="shop-homechip"><Icon name="clock" />{eta.min}–{eta.max} min</span>
    {store.rating && store.capabilities.reviews ? <span className="shop-homechip"><Icon name="star" />{new Intl.NumberFormat(store.locale, { maximumFractionDigits: 1 }).format(store.rating.average)}</span> : null}
  </div></> : null;
  return <>
    {shell.table.state !== "none" ? <div className="shop-home-aviso" role="status"><Icon name="info" /><p>{shell.table.state === "loading" ? ta.table.loading : shell.table.state === "resolved" ? <><strong>{shell.table.label}</strong> · {shell.table.sessionOpen ? ta.home.tablePending : ta.home.tableClosed}</> : store.capabilities.table && store.fulfillment.table ? ta.table.unavailable : ta.table.disabled}</p>{shell.table.state === "unavailable" && store.capabilities.table && store.fulfillment.table ? <button type="button" onClick={shell.retryTable}>{ta.table.retry}</button> : null}</div> :
      (!store.fulfillment.pickup && !store.fulfillment.delivery) || shell.availability.state === "closed" || shell.availability.state === "stale" ? <div className="shop-home-aviso is-closed" role="status"><Icon name="clock" /><div><strong>{!store.fulfillment.pickup && !store.fulfillment.delivery ? t.menu.orderingUnavailableBanner : shell.availability.state === "closed" ? `${t.menu.closedBanner}${opens}` : t.menu.statusUnknownBanner}</strong><p>{shell.canScheduleWhenClosed ? "Peça já e agende." : shell.availability.state === "closed" ? t.menu.closedBannerHint : t.menu.statusUnknownHint}</p></div>{shell.canScheduleWhenClosed ? <button type="button" onClick={() => void shell.enterCheckout()}>{ta.home.schedule}</button> : null}</div> : notice ? <div className="shop-home-aviso" role="status"><Icon name="info" /><p>{notice}</p></div> : null}
    <StoriesRail />{!promo ? <BannerCarousel /> : null}
  </>;
}
