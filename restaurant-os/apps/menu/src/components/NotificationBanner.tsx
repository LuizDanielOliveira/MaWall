import { useEffect } from "react";
import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { Icon } from "./Icon";
export function NotificationBanner() {
  const { notification, modal, paymentOpen, dismissNotification } = useShopShell();
  const visible = notification && !modal && !paymentOpen;
  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(dismissNotification, 6000);
    return () => window.clearTimeout(timer);
  }, [visible, dismissNotification]);
  if (!visible) return null;
  return <div className="shop-notification" role="status" aria-live="polite"><Icon name="orders" />
    <div><strong>{notification.title}</strong><p>{notification.text}</p></div>
    <button type="button" onClick={dismissNotification} aria-label={ta.notice.close}><Icon name="close" /></button>
  </div>;
}
