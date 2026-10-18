type Request = { start: () => void; cancelled: boolean };
const pending: Request[] = [];
let active: Request | null = null;

function advance() {
  if (active) return;
  const next = pending.shift();
  if (!next) return;
  if (next.cancelled) {
    advance();
    return;
  }
  active = next;
  next.start();
}

/** One printable DOM surface per device tab, including automatic fiscal receipts. */
export function enqueueDocumentPreview(start: () => void): () => void {
  const request: Request = { start, cancelled: false };
  pending.push(request);
  queueMicrotask(advance);
  return () => {
    if (request.cancelled) return;
    request.cancelled = true;
    if (active === request) active = null;
    const index = pending.indexOf(request);
    if (index >= 0) pending.splice(index, 1);
    // Let React remove the previous surface and restore focus before the next.
    queueMicrotask(advance);
  };
}
