import type { Step } from "../state/steps";
import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { Icon, type IconName } from "./Icon";

/** S1 enables only real surfaces. S4/S5 replace the disabled slots. */
export function TabBar({ desktop = false }: { desktop?: boolean }) {
  const shell = useShopShell();
  const tabs: Array<{ step: Step; label: string; icon: IconName; ready: boolean }> = [
    { step: "menu", label: ta.tabs.home, icon: "home", ready: true },
    { step: "orders", label: ta.tabs.orders, icon: "orders", ready: true },
    { step: "coupons", label: ta.tabs.coupons, icon: "ticket", ready: false },
    { step: "account", label: ta.tabs.account, icon: "person", ready: false },
  ];
  return <nav className={desktop ? "shop-desktop-tabs" : "shop-tabbar"} aria-label={ta.tabs.label}>
    {tabs.map((tab) => <button key={tab.step} type="button"
      className={shell.route.step === tab.step ? "is-active" : ""}
      aria-current={shell.route.step === tab.step ? "page" : undefined}
      disabled={!tab.ready} title={!tab.ready ? ta.tabs.pending : undefined}
      aria-label={!tab.ready ? `${tab.label}. ${ta.tabs.pending}` : tab.label}
      onClick={() => shell.goTo({ step: tab.step })}>
      <span className="shop-tabbar__icon"><Icon name={tab.icon} />
        {tab.step === "orders" && shell.activeOrders.length > 0 ? <span className="shop-tabbar__badge">{shell.activeOrders.length}</span> : null}
      </span><span>{tab.label}</span>
    </button>)}
  </nav>;
}
