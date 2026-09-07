import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { getTableLabel } from "../components/production/production.utils";
import { useDialogLifecycle } from "../ui/dialog-lifecycle";
import { formatTime } from "../ui/formatters";
import { kdsQueueApi, kdsQueueKey } from "./kds-api";
import {
  formatElapsed,
  ticketCode,
  ticketOrigin,
  type KdsKind,
} from "./kds-model";

/**
 * "Concluidos recentemente": os ultimos 10 pedidos ENTREGUES desta fila.
 *
 * Ate 07/09/2026 isto era uma secao recolhivel no pe do quadro E uma lista
 * repetida dentro do estado vazio: o mesmo dado duas vezes, ocupando a tela
 * que deveria ser da fila. Agora o historico mora numa gaveta, aberta pelo
 * botao "Historico" (barra de controle, modo cozinha e estado vazio), e nunca
 * se mistura a fila ativa.
 */
export function KdsHistory({
  token,
  kind,
}: {
  token: string | null;
  kind: KdsKind;
}) {
  const { t } = useTranslation();

  const historyQuery = useQuery({
    queryKey: [kdsQueueKey(kind), "tickets", "kds-history"],
    queryFn: () =>
      kdsQueueApi(kind).tickets(token as string, { includeFinished: true }),
    enabled: Boolean(token),
    staleTime: 15_000,
  });

  const delivered = (historyQuery.data ?? [])
    .filter((ticket) => ticket.status === "DELIVERED" && ticket.deliveredAt)
    .sort(
      (a, b) =>
        new Date(b.deliveredAt as string).getTime() -
        new Date(a.deliveredAt as string).getTime(),
    )
    .slice(0, 10);

  return (
    <div className="kds-history-body">
      {historyQuery.isLoading && (
        <p className="kds-history-empty">{t("kds.hist.loading")}</p>
      )}
      {!historyQuery.isLoading && delivered.length === 0 && (
        <p className="kds-history-empty">{t("kds.hist.empty")}</p>
      )}
      {delivered.length > 0 && (
        <table className="kds-history-table">
          <thead>
            <tr>
              <th>{t("kds.hist.order")}</th>
              <th>{t("kds.hist.origin")}</th>
              <th>{t("kds.hist.totalTime")}</th>
              <th>{t("kds.hist.deliveredAt")}</th>
              <th>{t("kds.hist.owner")}</th>
              <th>{t("kds.hist.notes")}</th>
            </tr>
          </thead>
          <tbody>
            {delivered.map((ticket) => {
              const created = new Date(ticket.createdAt).getTime();
              const deliveredAt = new Date(
                ticket.deliveredAt as string,
              ).getTime();
              const readyAt = ticket.readyAt
                ? new Date(ticket.readyAt).getTime()
                : deliveredAt;
              const targetMs =
                ((ticket.items ?? [])
                  .map(
                    (item) => item.orderItem?.product?.preparationTimeMinutes,
                  )
                  .filter((n): n is number => typeof n === "number" && n > 0)
                  .reduce((max, n) => Math.max(max, n), 0) || 0) * 60_000;
              const wasLate = targetMs > 0 && readyAt - created > targetMs;

              return (
                <tr key={ticket.id}>
                  <td>
                    <strong>{ticketCode(ticket)}</strong> ·{" "}
                    {getTableLabel(ticket)}
                  </td>
                  <td>{t(`kds.card.origin.${ticketOrigin(ticket)}`)}</td>
                  <td>{formatElapsed(deliveredAt - created)}</td>
                  <td>{formatTime(ticket.deliveredAt as string)}</td>
                  <td>{ticket.order?.session?.waiterName ?? "—"}</td>
                  <td>
                    {wasLate ? (
                      <span className="kds-hist-late">
                        {t("kds.hist.wasLate")}
                      </span>
                    ) : (
                      t("kds.hist.onTime")
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// Saida animada na mola de gaveta do sistema (kds.css). Movimento reduzido ou
// aba oculta: desmonta na hora.
const CLOSE_MS = 220;

function useDeferredClose(open: boolean) {
  const [closing, setClosing] = useState(false);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      setClosing(false);
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const reduce =
      document.hidden ||
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
        false);
    if (reduce) return;
    setClosing(true);
    const timer = window.setTimeout(() => setClosing(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  return closing;
}

/**
 * A gaveta do historico. Mesmo ciclo acessivel dos dialogos do sistema
 * (Escape, foco devolvido ao gatilho), com geometria e folha proprias do KDS
 * para nao depender da folha lazy da Ajuda.
 */
export function KdsHistoryDrawer({
  token,
  kind,
  open,
  onClose,
}: {
  token: string | null;
  kind: KdsKind;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const canRender = open && typeof document !== "undefined";
  const closing = useDeferredClose(open);
  useDialogLifecycle(dialogRef, onClose, canRender);

  if (!canRender && !closing) return null;

  return createPortal(
    <div
      className={`kds-drawer-backdrop${closing ? " is-closing" : ""}`}
      // Portal em document.body: os tokens do tema escuro so valem dentro de
      // [data-ui-version="2"], entao a raiz da gaveta reentra nesse escopo
      // (mesmo padrao dos dialogos do caixa e da entrega).
      data-ui-version="2"
      aria-hidden={closing || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={dialogRef}
        className="kds-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="kds-drawer-head">
          <div>
            <h2 id={titleId}>{t("kds.hist.title")}</h2>
            <p id={descriptionId}>{t("kds.hist.description")}</p>
          </div>
          <button
            type="button"
            className="kds-drawer-close"
            aria-label={t("kds.hist.close")}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="kds-drawer-body">
          {canRender && <KdsHistory token={token} kind={kind} />}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
