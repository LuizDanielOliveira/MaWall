import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { playAlertSound } from "../../lib/alert-sound";
import { api } from "../../lib/api";
import { brandElsewhere, remainingTime } from "../../lib/brand-elsewhere";
import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { askBrandSwitch } from "../../lib/brand-switch-guard";
import { dashboardSectionPath } from "../../lib/dashboard-route";
import { DASHBOARD_NAVIGATION_EVENT } from "../../lib/viewport-gate";
import { formatCurrency } from "../../ui/formatters";
import { channelAcceptanceDeadlineMs } from "../orders/orders.utils";
import { BrandLogo } from "./BrandLogo";
import "./brand-elsewhere.css";

const POLL_MS = 15_000;

/**
 * A faixa que nao deixa perder pedido de outra marca. Pendurada no topo do painel
 * de proposito: nao empurra a tela (a operacao nao rola) e aparece em qualquer aba.
 */
export function BrandElsewhereStrip({ token }: { token: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const lens = useBrandLens();
  const active = lens.activeBrandId;

  // As mesmas chaves de Pedidos: as duas telas leem e invalidam a mesma fila.
  const awaiting = useQuery({
    queryKey: ["channel-orders", "awaiting", "cursor-v1", "oldest", 100],
    queryFn: () =>
      api.channelOrdersAwaitingCursor(token, { limit: 100, sort: "oldest" }),
    enabled: Boolean(active),
    retry: false,
    // Sem permissao ou sem iFood ligado, a faixa so nao existe.
    refetchInterval: (query) => (query.state.error ? false : POLL_MS),
  });
  const disputes = useQuery({
    queryKey: ["channel-orders", "disputes"],
    queryFn: () => api.channelDisputes(token),
    enabled: Boolean(active),
    retry: false,
    refetchInterval: (query) => (query.state.error ? false : POLL_MS),
  });
  const orders = awaiting.data?.items;
  const notice = brandElsewhere({
    activeBrandId: active,
    orders: orders ?? [],
    disputes: disputes.data ?? [],
  });

  // Toca so pelo pedido que CHEGOU: trocar de marca muda o que e "de outra marca"
  // sem chegar nada, entao o que se guarda e a fila inteira.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!orders) return;
    const previous = seen.current;
    seen.current = new Set(orders.map((order) => order.id));
    if (!previous) return;
    const arrived = orders.some(
      (order) =>
        !previous.has(order.id) &&
        (order.brandId ?? MAIN_STORE_ID) !== active,
    );
    if (arrived) playAlertSound(true);
  }, [orders, active]);

  const [now, setNow] = useState(() => Date.now());
  const visible = Boolean(notice);
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [visible]);

  const accept = useMutation({
    mutationFn: (orderId: string) => api.acceptChannelOrder(token, orderId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["channel-orders"] });
      void client.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    setHost(document.querySelector("#main-content > .app-topbar"));
  }, []);

  if (!notice || !host) return null;

  const order = notice.order;
  const dispute = notice.dispute;
  const brand = lens.brands.find(
    (item) =>
      item.id === ((order ?? dispute)?.brandId ?? MAIN_STORE_ID),
  );
  const left = remainingTime(
    order
      ? channelAcceptanceDeadlineMs(order)
      : dispute?.expiresAt
        ? Date.parse(dispute.expiresAt)
        : null,
    now,
  );
  const more = order
    ? notice.orderCount - 1 + notice.disputeCount
    : notice.disputeCount - 1;
  const name = brand?.name ?? t("shell.brand.elsewhere.otherBrand");

  function seeOrders() {
    askBrandSwitch(() => {
      lens.selectBrand(null);
      const path = dashboardSectionPath("orders");
      if (window.location.pathname === path) return;
      window.history.pushState({ restaurantOsDashboard: true }, "", path);
      window.dispatchEvent(new PopStateEvent("popstate"));
      window.dispatchEvent(new Event(DASHBOARD_NAVIGATION_EVENT));
    });
  }

  return createPortal(
    <section
      className="ros-brand-elsewhere"
      data-urgent={left && left.unit !== "minutes" ? "true" : undefined}
      aria-label={t("shell.brand.elsewhere.label")}
    >
      {brand ? <BrandLogo brand={brand} size={32} ringed /> : null}
      <div className="ros-brand-elsewhere__text" role="status">
        <strong>
          {t(
            order
              ? "shell.brand.elsewhere.order"
              : "shell.brand.elsewhere.dispute",
            { name },
          )}
        </strong>
        <span>
          {accept.isError
            ? t("shell.brand.elsewhere.acceptFailed")
            : [
                order?.code ? `#${order.code}` : null,
                order ? formatCurrency(order.totalCents) : null,
                left ? t(`shell.brand.elsewhere.left.${left.unit}`, { count: left.value }) : null,
                more > 0
                  ? t("shell.brand.elsewhere.more", { count: more })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
        </span>
      </div>
      <div className="ros-brand-elsewhere__actions">
        <button type="button" onClick={seeOrders}>
          {t("shell.brand.elsewhere.see")}
        </button>
        {order ? (
          <button
            type="button"
            className="is-primary"
            disabled={accept.isPending}
            onClick={() => accept.mutate(order.id)}
          >
            {t(
              accept.isPending
                ? "shell.brand.elsewhere.accepting"
                : "shell.brand.elsewhere.accept",
            )}
          </button>
        ) : null}
      </div>
    </section>,
    host,
  );
}
