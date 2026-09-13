import { useCallback, useEffect, useState } from "react";
import type { KdsTicketVM } from "./kds-model";

/** The board owns the open ticket; moving/remounting its preview never closes it. */
export function useKdsTicketDetails(tickets: readonly KdsTicketVM[], scope: string) {
  const [selection, setSelection] = useState<{ id: string; scope: string } | null>(null);
  // Keep only identity. Instructions, statuses and commands always use the
  // current queue, even while the preview is behind a page or in another zone.
  const ticket = selection?.scope === scope
    ? tickets.find((candidate) => candidate.id === selection.id) ?? null
    : null;
  useEffect(() => {
    if (selection && !ticket) setSelection(null);
  }, [selection, ticket]);
  const open = useCallback((id: string) => setSelection({ id, scope }), [scope]);
  const close = useCallback(() => setSelection(null), []);
  return { ticket, open, close };
}
