import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { t } from "../strings";
import { BannerCarousel } from "./BannerCarousel";
import { StoriesRail } from "./StoriesRail";
import { Suspense } from "react";
import { GiftStrip } from "../state/lazy-screens";
import { Icon } from "./Icon";
import { homeNotice } from "../state/home-view";
import { nextOpenView } from "../state/next-open";
import { StoreStatusChips } from "./StoreIdentity";
/**
 * `gift`: o App ja conferiu que o presente de boas-vindas vale para esta
 * pessoa (a mesma decisao que abria o pop-up) — a faixa "Presente da casa"
 * aparece entre as historias e os banners (prototipo v6). `onGiftTaken`: o
 * App marca o presente como usado neste aparelho, como o pop-up fazia.
 */
export function HomeContent({ beforeMode = false, gift = false, onGiftTaken }: { beforeMode?: boolean; gift?: boolean; onGiftTaken?: () => void }) {
  const shell = useShopShell(); const store = shell.store;
  if (!store) return null;
  const promo = store.variants?.home === "PROMO";
  const notice = homeNotice(store);
  const opening = shell.availability.nextOpenAt ? nextOpenView(shell.availability.nextOpenAt, Date.now(), store.locale, store.timezone) : null;
  // As palavras ("hoje", "amanhã", "às", o dia sem "-feira") moram no
  // dicionario, em `closedOpens` (revisao de engenharia da R3, E14); a
  // manchete cabe numa linha a 360 px (pedido do dono de 03/10/2026).
  const off = !store.fulfillment.pickup && !store.fulfillment.delivery;
  const closed = shell.availability.state === "closed";
  const paused = closed && !opening && shell.availability.reason === "CLOSED_BY_PAUSE";
  const table = shell.table; const tableOn = store.capabilities.table && store.fulfillment.table;
  const retry = table.state === "unavailable" && tableOn;
  if (beforeMode) return promo ? <><BannerCarousel large /><StoreStatusChips store={store} availability={shell.availability} fulfillment={shell.fulfillment} promo /></> : null;
  /*
   * OS AVISOS DA HOME EM NO MAXIMO DUAS LINHAS (pedido do dono, 03/10/2026):
   * manchete em negrito e a saida na frase seguinte. O botao da mesa ganhou
   * linha propria (`.is-action`): ao lado do texto ele virava uma pilula de
   * duas linhas colada na borda. O gate mede as duas regras a 360 e 390 px
   * (`messageLinesProbe` em scripts/check-menu-browser-quality.mjs).
   */
  return <>
    {table.state !== "none" ? <div className={retry ? "shop-home-aviso is-action" : "shop-home-aviso"} role="status"><Icon name="info" /><p>{table.state === "loading" ? ta.table.loading : table.state === "resolved" ? <><strong>{table.label}</strong> · {table.sessionOpen ? ta.table.ready : ta.home.tableClosed}</> : tableOn ? <><strong>{ta.table.missing}</strong> {ta.table.missingHint}</> : ta.table.disabled}</p>{retry ? <button type="button" onClick={shell.retryTable}>{ta.table.retry}</button> : null}</div> :
      off || closed || shell.availability.state === "stale" ? <div className="shop-home-aviso is-closed" role="status">
        <p className="shop-home-aviso__heading"><Icon name={closed && !off ? "clock" : "info"} /><strong>{off ? t.menu.orderingUnavailableBanner : !closed ? t.menu.statusUnknownBanner : opening ? t.menu.closedOpens(opening.kind, opening.weekday, opening.time) : paused ? t.menu.pausedBanner : t.menu.closedBanner}</strong></p>
        <p>{off ? t.menu.orderingUnavailableHint : !closed ? t.menu.statusUnknownHint : paused ? t.menu.pausedHint : t.menu.closedBannerHint}</p>
      </div> : notice ? <div className="shop-home-aviso" role="status"><Icon name="info" /><p>{notice}</p></div> : null}
    <StoriesRail />{gift && shell.availability.state !== "closed" ? <Suspense fallback={null}><GiftStrip visible onTake={onGiftTaken} /></Suspense> : null}{!promo ? <BannerCarousel /> : null}
  </>;
}
