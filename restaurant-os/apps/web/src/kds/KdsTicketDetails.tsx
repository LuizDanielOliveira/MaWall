import { CheckCircle2 } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "../ui/components/Modal";
import type { KdsMode, KdsTicketVM } from "./kds-model";
import { ExitPresence } from "../ui/exit-presence";
import { kdsExitPresenceEntities, kdsItemPresenceId, KDS_PRESENCE_ATTRIBUTES } from "./kds-exit-presence";

/** Full instructions remain reachable when the operational board fits a preview. */
export function KdsTicketDetails({
  vm, mode, busy, canReady, demo, onClose, onItemReady,
}: {
  vm: KdsTicketVM;
  mode: KdsMode;
  busy: boolean;
  canReady: boolean;
  demo: boolean;
  onClose: () => void;
  onItemReady: (vm: KdsTicketVM, orderItemId: string) => void;
}) {
  const { t } = useTranslation();
  const bodyRef = useRef<HTMLDivElement>(null);
  return (
    <Modal
      title={`${t("kds.panel.aria")} · ${vm.code}`}
      subtitle={[vm.tableLabel, vm.stationName].filter(Boolean).join(" · ")}
      onClose={onClose}
      bodyClassName="kds-board kds-details-body"
    >
      <ExitPresence rootRef={bodyRef} attributes={KDS_PRESENCE_ATTRIBUTES}
        entities={kdsExitPresenceEntities([vm], new Map())} layoutKey={`${vm.id}|${mode}`} settled>
      <div ref={bodyRef} className={`mode-${mode}`}>
        {vm.allergy && <p className="kds-ticket-band is-allergy" role="alert">{vm.allergy}</p>}
        <ul className="kds-ticket-items">
          {(vm.ticket.items ?? []).length === 0 && <li className="kds-ticket-item is-empty">{t("kds.ticket.noItems")}</li>}
          {(vm.ticket.items ?? []).map((item) => {
            const orderItem = item.orderItem;
            const cancelled = Boolean(orderItem?.cancelledAt);
            const done = orderItem?.status === "READY" || orderItem?.status === "DELIVERED";
            const canBump = !demo && canReady && !cancelled && !done &&
              (vm.status === "OPEN" || vm.status === "IN_PREPARATION");
            return (
              <li key={item.id} data-kds-item-presence={kdsItemPresenceId(vm.id, item.orderItemId)} className={`kds-ticket-item${done ? " is-done" : ""}${cancelled ? " is-cancelled" : ""}`}>
                <div className="kds-ticket-item-row">
                  {(canBump || done) && (
                    <button
                      type="button"
                      className={`kds-item-bump${done ? " is-done" : ""}`}
                      disabled={busy || !canBump}
                      aria-pressed={done}
                      aria-label={t(done ? "kds.ticket.itemReady" : "kds.ticket.markReady")}
                      onClick={() => { if (canBump) onItemReady(vm, item.orderItemId); }}
                    >
                      <CheckCircle2 size={mode === "kiosk" ? 20 : 16} />
                    </button>
                  )}
                  <strong className="kds-ticket-qty">{orderItem?.quantity ?? 1}×</strong>
                  <span className="kds-ticket-name">{orderItem?.product?.name ?? t("kds.ticket.itemFallback", { id: item.orderItemId })}</span>
                  {cancelled && <span className="kds-ticket-cancelled-tag">{t("kds.card.cancelledItem")}</span>}
                </div>
                {(orderItem?.modifiers ?? []).length > 0 && (
                  <ul className="kds-ticket-mods">
                    {orderItem?.modifiers?.map((modifier) => <li key={modifier.id}>{modifier.nameSnapshot}</li>)}
                  </ul>
                )}
                {orderItem?.notes && <p className="kds-ticket-note">{orderItem.notes}</p>}
              </li>
            );
          })}
        </ul>
      </div>
      </ExitPresence>
    </Modal>
  );
}
