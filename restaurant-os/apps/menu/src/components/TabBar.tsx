import type { Step } from "../state/steps";
import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { Icon, type IconName } from "./Icon";
import { useLayoutEffect, useRef } from "react";

/** Enable only real surfaces; phone entry is available without SMS capability. */
export function TabBar({ desktop = false }: { desktop?: boolean }) {
  const shell = useShopShell();
  const navigation = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (desktop || !navigation.current) return;
    const nav = navigation.current;
    const root = document.documentElement;
    const measure = () => {
      const height = nav.getBoundingClientRect().height;
      if (height > 0) root.style.setProperty("--shop-tabbar-height", `${height}px`);
      else root.style.removeProperty("--shop-tabbar-height");
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(nav);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--shop-tabbar-height");
    };
  }, [desktop]);
  const tabs: Array<{ step: Step; label: string; icon: IconName; ready: boolean }> = [
    { step: "menu", label: ta.tabs.home, icon: "home", ready: true },
    { step: "orders", label: ta.tabs.orders, icon: "orders", ready: true },
    { step: "coupons", label: ta.tabs.coupons, icon: "ticket", ready: true },
    { step: "account", label: ta.tabs.account, icon: "person", ready: true },
  ];
  return <nav ref={navigation} className={desktop ? "shop-desktop-tabs" : "shop-tabbar"} aria-label={ta.tabs.label}>
    {tabs.map((tab) => <button key={tab.step} type="button"
      className={shell.route.step === tab.step || (tab.step === "account" && shell.route.step === "login") ? "is-active" : ""}
      aria-current={shell.route.step === tab.step || (tab.step === "account" && shell.route.step === "login") ? "page" : undefined}
      disabled={!tab.ready} title={!tab.ready ? ta.tabs.pending : undefined}
      aria-label={!tab.ready ? `${tab.label}. ${ta.tabs.pending}` : tab.label}
      onClick={() => shell.goTo({ step: tab.step })}>
      <span className="shop-tabbar__icon"><Icon name={tab.icon} />
        {tab.step === "orders" && shell.activeOrders.length > 0 ? <span className="shop-tabbar__badge">{shell.activeOrders.length}</span> : null}
        {tab.step === "coupons" && shell.giftWaiting ? <span className="shop-tabbar__badge" aria-hidden="true">1</span> : null}
      </span><span>{tab.label}</span>
    </button>)}
  </nav>;
}
