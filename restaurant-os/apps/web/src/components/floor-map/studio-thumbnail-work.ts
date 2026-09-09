export type StudioThumbnailVisibility = { ids: Set<string>; selection: boolean };

/** Observe the actual scroll-clipped cards, including horizontal mobile shelves. */
export function observeStudioThumbnailTargets(root: HTMLElement, onChange: (state: StudioThumbnailVisibility) => void): () => void {
  const doc = root.ownerDocument, view = doc.defaultView!;
  const targets = [...root.querySelectorAll<HTMLElement>('[data-studio-catalog-id], .studio-selected-thumbnail')];
  const entries = new Map<HTMLElement, boolean>();
  let disposed = false;
  const publish = () => {
    if (disposed) return;
    const ids = new Set<string>(); let selection = false;
    if (doc.visibilityState !== 'hidden') for (const [target, visible] of entries) {
      if (!visible || target.hidden) continue;
      if (target.dataset.studioCatalogId) ids.add(target.dataset.studioCatalogId);
      else selection = true;
    }
    onChange({ ids, selection });
  };
  const Observer = view.IntersectionObserver;
  const observer = Observer ? new Observer(changes => {
    for (const entry of changes) if (entries.has(entry.target as HTMLElement)) entries.set(entry.target as HTMLElement, entry.isIntersecting);
    publish();
  }, { threshold: 0 }) : undefined;
  for (const target of targets) { entries.set(target, !observer); observer?.observe(target); }
  doc.addEventListener('visibilitychange', publish); publish();
  return () => { disposed = true; observer?.disconnect(); entries.clear(); doc.removeEventListener('visibilitychange', publish); };
}

/** Never construct a thumbnail mesh in the input/scroll event that requested it.
 * Selection previews settle briefly; category cards use the browser's idle time. */
export function scheduleStudioThumbnailWork(doc: Document, work: () => void, settleMs = 0): () => void {
  const view = doc.defaultView!;
  let cancelled = false, timer: number | undefined, idle: number | undefined;
  const run = () => { if (!cancelled && doc.visibilityState !== 'hidden') work(); };
  const queue = () => {
    if (cancelled || doc.visibilityState === 'hidden') return;
    if (typeof view.requestIdleCallback === 'function') idle = view.requestIdleCallback(run, { timeout: 1000 });
    else timer = view.setTimeout(run, 32);
  };
  if (settleMs > 0) timer = view.setTimeout(queue, settleMs); else queue();
  return () => { cancelled = true; if (timer !== undefined) view.clearTimeout(timer); if (idle !== undefined) view.cancelIdleCallback(idle); };
}
