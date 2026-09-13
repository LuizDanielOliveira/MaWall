import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { KdsTicketVM } from "./kds-model";

/** The board owns the open ticket; moving/remounting its preview never closes it. */
export function useKdsTicketDetails(
  tickets: readonly KdsTicketVM[],
  scope: string,
  boardRef?: RefObject<HTMLElement | null>,
) {
  const [selection, setSelection] = useState<{ id: string; scope: string } | null>(null);
  const restorePending = useRef<{ id: string; scope: string } | null>(null);
  // Keep only identity. Instructions, statuses and commands always use the
  // current queue, even while the preview is behind a page or in another zone.
  const ticket = selection?.scope === scope
    ? tickets.find((candidate) => candidate.id === selection.id) ?? null
    : null;
  useEffect(() => {
    if (selection && !ticket) {
      restorePending.current = selection;
      setSelection(null);
    }
  }, [selection, ticket]);
  useEffect(() => {
    if (selection || !restorePending.current) return;
    const pending = restorePending.current;
    restorePending.current = null;
    if (pending.scope !== scope || !boardRef) return;
    // Let Modal's lifecycle restore the original launcher first. Only repair
    // the missing-launcher case after its portal and scroll lock are gone.
    const frame = window.requestAnimationFrame(() => {
      const board = boardRef.current;
      if (!board?.isConnected) return;
      const doc = board.ownerDocument;
      if (doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement) return;
      if (doc.documentElement.dataset.overlayOpen === "true") return;
      if ([...doc.querySelectorAll<HTMLElement>("[role='dialog'], [role='alertdialog']")].some(
        (dialog) => !dialog.contains(board) && dialog.getClientRects().length > 0,
      )) return;
      const card = [...board.querySelectorAll<HTMLElement>("[data-kds-ticket-id]")]
        .find((candidate) => candidate.getAttribute("data-kds-ticket-id") === pending.id);
      const launcher = card?.querySelector<HTMLElement>(".kds-ticket-details-trigger");
      const target = launcher?.isConnected && launcher.getClientRects().length > 0 &&
        !launcher.closest("[hidden], [inert], [aria-hidden='true']") ? launcher : board;
      target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selection, scope, boardRef]);
  const open = useCallback((id: string) => setSelection({ id, scope }), [scope]);
  const close = useCallback(() => {
    restorePending.current = selection;
    setSelection(null);
  }, [selection]);
  return { ticket, open, close };
}
