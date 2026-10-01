import { useEffect, useState } from "react";
import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { Icon } from "./Icon";
export function NotificationBanner() {
  const { notification, modal, paymentOpen, dismissNotification } = useShopShell();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const visible = notification && !modal && !paymentOpen;
  useEffect(() => { if (!visible) { setHovered(false); setFocused(false); } }, [visible]);
  useEffect(() => {
    if (!visible || hovered || focused) return;
    const timer = window.setTimeout(dismissNotification, 6000);
    return () => window.clearTimeout(timer);
  }, [visible, hovered, focused, dismissNotification]);
  if (!visible) return null;
  return <div className="shop-notification" role="status" aria-live="polite" aria-atomic="true" onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHovered(true); }} onPointerLeave={() => setHovered(false)} onFocusCapture={() => setFocused(true)} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}><div className="shop-notification__content"><Icon name="orders" />
    <div className="shop-notification__message"><strong>{notification.title}</strong><p>{notification.text}</p></div>
    <button className="shop-notification__dismiss" type="button" onClick={dismissNotification} aria-label={ta.notice.close}><Icon name="close" /></button></div>
  </div>;
}
