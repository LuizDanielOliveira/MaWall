import { createContext, useContext, type ReactNode } from "react";
import type { Fulfillment, MenuCategory, MenuItem, Quote, Store } from "../api";
import type { ConfiguratorDraft } from "../components/ProductConfigurator";
import type { CartLine, useCart } from "./cart";
import type { CouponTotals } from "./coupon";
import type { CustomerMemory, SavedAddress } from "./customer";
import type { ShopModal } from "./modal-queue";
import type { PastOrder } from "./order-history";
import type { ConfirmedOrderTransaction } from "./public-order-transaction";
import type { StoreAvailabilityObservation } from "./store-availability";
import type { Route } from "./steps";
import type { ToastKind } from "./toasts";
import type { TableContextRef } from "./table-order";

/** Session transport is filled by S5; null never authorizes account-only actions. */
export type ShopAccount = {
  token: string; name: string; phoneMasked: string; since: string;
  loyalty?: { balance: number; nextReward: { name: string; missingPoints: number } | null } | null;
};
export type ShopNotification = { id: number; title: string; text: string };
export type ShopShell = {
  store: Store | null;
  categories: MenuCategory[] | null;
  availability: StoreAvailabilityObservation;
  capabilities: Store["capabilities"] | null;
  canOrder: boolean;
  canScheduleWhenClosed: boolean;
  fulfillment: Fulfillment;
  changeFulfillment: (next: Fulfillment) => void;
  /** TABLE is explicit service context; guest Fulfillment remains PICKUP | DELIVERY. */
  table: { selected:boolean; token: string | null; contextRef:TableContextRef|null; label: string | null; sessionOpen: boolean; state: "none" | "loading" | "resolved" | "unavailable" };
  selectTable:()=>void;
  retryTable: () => void;
  cart: ReturnType<typeof useCart>;
  addConfigured: (item: MenuItem, draft: ConfiguratorDraft, editingIndex?: number) => boolean;
  quickAdd: (item: MenuItem) => boolean;
  openProduct: (item: MenuItem) => void;
  /** Resets discovery before revealing a real catalog category. */
  openCategory: (categoryId: string) => void;
  editLine: (index: number) => void;
  removeLine: (index: number) => void;
  undo: { line: CartLine; index: number; id: number } | null;
  couponCode: string;
  setCouponCode: (code: string) => void;
  applyCoupon: (code: string) => Promise<boolean>;
  quote: Quote | null;
  totals: CouponTotals;
  feeLabel: string;
  pointsPreview: number | null;
  freeDeliveryRemainingCents: number | null;
  inCart: (productId: string) => number;
  supportsQuickAdd: (item: MenuItem) => boolean;
  upsell: MenuItem[];
  customer: CustomerMemory;
  updateCustomer: (next: { name: string; phone: string }) => void;
  updateDeviceProfile: (patch: Partial<CustomerMemory>) => void;
  forgetDeviceProfile: () => void;
  useSavedAddress: (address: SavedAddress) => void;
  notificationsEnabled: boolean;
  setNotificationsEnabled: (enabled: boolean) => void;
  account: ShopAccount | null;
  setAccount: (account: ShopAccount | null) => void;
  route: Route;
  goTo: (route: Route, options?: { replace?: boolean }) => void;
  back: () => void;
  pushHistoryState: (state: { rate: boolean }) => void;
  enterCheckout: () => Promise<void>;
  toast: (kind: ToastKind, message: string) => void;
  notify: (title: string, text: string) => void;
  notification: ShopNotification | null;
  dismissNotification: () => void;
  modal: ShopModal | null;
  openSheet: (id: ShopModal) => void;
  closeSheet: (id?: ShopModal) => void;
  activeOrders: ConfirmedOrderTransaction[];
  pastOrders: PastOrder[];
  wideViewport: boolean;
  reducedMotion: boolean;
  paymentOpen: boolean;
};
const Context = createContext<ShopShell | null>(null);
export function ShopShellProvider({ value, children }: { value: ShopShell; children: ReactNode }) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useShopShell(): ShopShell {
  const shell = useContext(Context);
  if (!shell) throw new Error("ShopShellProvider is required");
  return shell;
}
